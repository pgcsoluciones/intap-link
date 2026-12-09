import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import worker from '/tmp/kawvo-ai-api.mjs'

const db=new DatabaseSync(':memory:')

db.exec(`
PRAGMA foreign_keys=ON;

CREATE TABLE users(
 id TEXT PRIMARY KEY,
 email TEXT
);

CREATE TABLE auth_sessions(
 id TEXT PRIMARY KEY,
 user_id TEXT,
 session_hash TEXT,
 expires_at TEXT,
 revoked_at TEXT
);

CREATE TABLE admin_users(
 user_id TEXT PRIMARY KEY,
 role TEXT,
 notes TEXT
);

CREATE TABLE profiles(
 id TEXT PRIMARY KEY,
 user_id TEXT,
 slug TEXT,
 is_active INTEGER,
 is_published INTEGER
);

CREATE TABLE intap_artifacts(
 id TEXT PRIMARY KEY,
 public_code TEXT UNIQUE,
 product_type TEXT,
 status TEXT,
 owner_user_id TEXT,
 profile_id TEXT,
 activated_at TEXT,
 created_at TEXT,
 updated_at TEXT
);

CREATE TABLE artifact_display_identifiers(
 artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id),
 display_code TEXT UNIQUE,
 product_line TEXT,
 sequence_number INTEGER,
 UNIQUE(product_line,sequence_number)
);

CREATE TABLE artifact_activation_codes(
 id TEXT PRIMARY KEY,
 artifact_id TEXT REFERENCES intap_artifacts(id),
 activation_code_hash TEXT,
 status TEXT,
 expires_at TEXT,
 created_at TEXT
);

INSERT INTO users VALUES
 ('admin','admin@example.test'),
 ('owner','owner@example.test');

INSERT INTO admin_users VALUES
 ('admin','super_admin','Synthetic test');

INSERT INTO profiles VALUES
 ('profile-1','owner','negocio-prueba',1,1);
`)

for(const migration of [
 '0155_artifact_kit_metadata.sql',
 '0156_artifact_base_kits.sql'
]){
 db.exec(readFileSync(
  'docs/releases/kawvo-kit-proposed-migrations/'+migration,
  'utf8'
 ))
}

for(const user of ['admin','owner']){
 const hash=createHash('sha256')
  .update(user+'-session').digest('hex')

 db.prepare(`
 INSERT INTO auth_sessions
 VALUES (?,?,?,datetime('now','+1 day'),NULL)
 `).run(user+'-id',user,hash)
}

function prepared(sql,args=[]){
 return {
  bind(...values){return prepared(sql,values)},
  async first(column){
   const row=db.prepare(sql).get(...args)
   return column ? row?.[column]??null : row??null
  },
  async all(){
   return {
    success:true,
    results:db.prepare(sql).all(...args)
   }
  },
  async run(){
   const result=db.prepare(sql).run(...args)
   return {
    success:true,
    meta:{changes:Number(result.changes)}
   }
  }
 }
}

const DB={
 prepare:sql=>prepared(sql),
 async batch(statements){
  db.exec('BEGIN')
  try{
   const results=[]
   for(const statement of statements){
    results.push(await statement.run())
   }
   db.exec('COMMIT')
   return results
  }catch(error){
   db.exec('ROLLBACK')
   throw error
  }
 }
}

const env={
 DB,
 ENVIRONMENT:'preview',
 ADMIN_EMAILS:'admin@example.test',
 APP_URL:'https://app.preview.intaprd.com',
 WEB_URL:'https://preview.intaprd.com'
}

globalThis.fetch=async()=>{
 throw new Error('External network disabled in test')
}

const ctx={
 waitUntil(){},
 passThroughOnException(){}
}

async function post(path,body,user='admin'){
 const headers={'Content-Type':'application/json'}

 if(user){
  headers.Cookie=
   'intap_preview_session_id='+user+'-session'
 }

 const response=await worker.fetch(
  new Request(
   'https://app.preview.intaprd.com/api/v1'+path,
   {
    method:'POST',
    headers,
    body:JSON.stringify(body)
   }
  ),
  env,
  ctx
 )

 return {
  status:response.status,
  body:await response.json()
 }
}

const count=table=>Number(
 db.prepare('SELECT count(*) AS n FROM '+table).get().n
)

function check(result,status,label){
 assert.equal(
  result.status,status,
  label+': '+JSON.stringify(result.body)
 )
 console.log('PASS:',label)
}

const route='/admin/artifacts'

const payload={
 product_type:'keychain',
 quantity:1,
 request_id:'base-test-request-0001'
}

check(await post(route,payload,null),401,'Sin sesion')
check(await post(route,payload,'owner'),403,'Usuario no administrador')

assert.equal(count('intap_artifacts'),0)

const single=await post(route,payload)

check(single,201,'Generacion individual')

const product=single.body.data

assert(product.public_code)
assert(product.display_code)
assert(product.kit_links.principal.endsWith('/l/'+product.public_code))
assert(product.kit_links.banks.endsWith('/l/bk-'+product.public_code))
assert(product.kit_links.reviews.endsWith('/l/rs-'+product.public_code))
assert(!('activation_code' in product))
assert(!('activation_code_hash' in product))

assert.equal(count('artifact_base_kits'),1)
assert.equal(count('artifact_activation_codes'),1)

console.log('PASS: tres enlaces y secreto exclusivamente interno')

const replay=await post(route,payload)

check(replay,200,'Repeticion idempotente')
assert.deepEqual(replay.body.data,product)
assert.equal(count('intap_artifacts'),1)

check(
 await post(route,{...payload,quantity:2}),
 409,
 'Identificador reutilizado con otro contenido'
)

for(const quantity of [0,101,1.5]){
 check(
  await post(route,{
   ...payload,
   quantity,
   request_id:'invalid-quantity-'+quantity
  }),
  400,
  'Cantidad invalida '+quantity
 )
}

const batch=await post(route,{
 product_type:'card',
 quantity:100,
 request_id:'base-test-request-0100'
})

check(batch,201,'Generacion masiva de 100 productos')

assert.equal(batch.body.data.length,100)

assert.equal(
 new Set(batch.body.data.map(x=>x.public_code)).size,
 100
)

assert.equal(
 new Set(batch.body.data.map(x=>x.display_code)).size,
 100
)

assert.equal(count('intap_artifacts'),101)
assert.equal(count('artifact_base_kits'),101)
assert.equal(count('artifact_activation_codes'),101)

for(const item of batch.body.data){
 assert(item.kit_links.principal)
 assert(item.kit_links.banks)
 assert(item.kit_links.reviews)
 assert(!('activation_code' in item))
}

const expansion={
 profile_id:'profile-1',
 product_type:'keychain',
 banks_quantity:2,
 reviews_quantity:3,
 request_id:'mixed-test-request-0001'
}

const expanded=await post(
 '/superadmin/artifacts/kit-expand',
 expansion
)

check(expanded,201,'Ampliacion simultanea 2 BK + 3 RS')

assert.equal(count('intap_artifacts'),106)
assert.equal(count('artifact_base_kits'),101)
assert.equal(count('artifact_kit_metadata'),5)

for(const [destination,quantity] of [
 ['banks',2],
 ['reviews',3]
]){
 const row=db.prepare(`
 SELECT count(*) AS n
 FROM artifact_kit_metadata
 WHERE destination=?
 `).get(destination)

 assert.equal(Number(row.n),quantity)
}

const expansionReplay=await post(
 '/superadmin/artifacts/kit-expand',
 expansion
)

check(expansionReplay,200,'Ampliacion idempotente')
assert.equal(count('intap_artifacts'),106)

check(
 await post('/superadmin/artifacts/kit-expand',{
  ...expansion,
  request_id:'mixed-test-request-zero',
  banks_quantity:0,
  reviews_quantity:0
 }),
 400,
 'Ampliacion vacia rechazada'
)

console.log('PASS: GENERACION HTTP KIT COMPLETA')
db.close()
