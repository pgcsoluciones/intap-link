import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import worker from '/tmp/kawvo-ai-api.mjs'

const db=new DatabaseSync(':memory:')

db.exec(`
PRAGMA foreign_keys=ON;

CREATE TABLE medical_access_codes(id TEXT PRIMARY KEY);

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
 name TEXT,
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
 used_at TEXT,
 created_at TEXT
);

CREATE TABLE artifact_activation_claims(
 artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id),
 claim_at TEXT
);

INSERT INTO users VALUES
 ('admin','admin@example.test'),
 ('owner','owner@example.test');

INSERT INTO admin_users VALUES
 ('admin','super_admin','Synthetic test');

INSERT INTO profiles VALUES
 ('profile-1','owner','negocio-prueba','Negocio Prueba',1,1);
`)

for(const migration of [
 '0155_artifact_kit_metadata.sql',
 '0156_artifact_base_kits.sql',
 '0157_artifact_folders.sql',
 '0158_artifact_inventory_trace.sql',
 '0159_medical_code_folders.sql'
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
  execute(){ return /^\s*SELECT\b/i.test(sql) ? this.all() : this.run() },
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
    results.push(await statement.execute())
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
 return request(path,{method:'POST',body:JSON.stringify(body)},user)
}

async function request(path,options={},user='admin'){
 const headers={'Content-Type':'application/json'}
 if(user){
  headers.Cookie=
   'intap_preview_session_id='+user+'-session'
 }

 const response=await worker.fetch(
  new Request(
   'https://app.preview.intaprd.com/api/v1'+path,
   {...options,headers}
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

for (const user of [null,'owner']) {
 const before=count('intap_artifacts')
 check(await post('/superadmin/artifacts/kit-expand',expansion,user),
  user===null?401:403,'Ampliacion sin autoridad: '+user)
 assert.equal(count('intap_artifacts'),before)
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

// Concurrent HTTP requests must not duplicate a logical expansion.
const concurrentPayload={...expansion,banks_quantity:1,reviews_quantity:1,request_id:'concurrent-test-request-0001'}
const beforeConcurrent=count('intap_artifacts')
const concurrent=await Promise.all([
 post('/superadmin/artifacts/kit-expand',concurrentPayload),
 post('/superadmin/artifacts/kit-expand',concurrentPayload)
])
assert(concurrent.some(result=>result.status===201))
assert(concurrent.every(result=>[200,201,409].includes(result.status)),JSON.stringify(concurrent))
assert.equal(count('intap_artifacts'),beforeConcurrent+2)
const concurrentReplay=await post('/superadmin/artifacts/kit-expand',concurrentPayload)
check(concurrentReplay,200,'Reintento de ampliacion concurrente')
assert.equal(count('intap_artifacts'),beforeConcurrent+2)

const inventory = '/superadmin/artifacts'
const list = await request(`${inventory}?q=bk-${product.public_code}`)
check(list,200,'Busqueda de inventario por codigo BK')
assert.deepEqual(list.body.data.items.map(item => item.id),[product.id])
assert.deepEqual(list.body.data.items[0].kit_links,product.kit_links)

const detail = await request(`${inventory}/${product.id}`)
check(detail,200,'Detalle persistido de un kit')
assert.deepEqual(detail.body.data.kit_links,product.kit_links)
assert.equal(detail.body.data.display_code,product.display_code)

const batchProducts = batch.body.data
const lastProduct = batchProducts.at(-1)
const batchPath = `${inventory}/${lastProduct.id}/batch`
check(await request(batchPath,{},null),401,'Excel del lote requiere sesion')
check(await request(batchPath,{},'owner'),403,'Excel del lote exige rol Super Admin')

db.prepare("UPDATE intap_artifacts SET status = 'revoked' WHERE id = ?").run(lastProduct.id)
const recovered = await request(batchPath)
check(recovered,200,'Recuperacion del lote desde un codigo de otra pagina')
assert.deepEqual(recovered.body.data.items.map(item => item.id),batchProducts.map(item => item.id))
assert.deepEqual(recovered.body.data.items.map(item => item.kit_links),batchProducts.map(item => item.kit_links))
assert.equal(recovered.body.data.items.at(-1).status,'revoked')

const expansionItems = expanded.body.data
const allInventory=await request(inventory+'?limit=200')
check(allInventory,200,'Inventario general incluye ampliaciones')
for(const device of expansionItems){
 const item=allInventory.body.data.items.find(x=>x.id===device.id)
 assert(item,'Dispositivo ausente del inventario: '+device.display_code)
 assert.equal(item.display_code,device.display_code)
 assert.equal(item.destination,device.destination)
 assert.equal(item.owner_user_id,'owner')
 assert.equal(item.profile_id,'profile-1')
 assert.equal(item.kit_bound,true)
 assert.equal(item.kit_links,null)
 const found=await request(inventory+'?q='+encodeURIComponent(device.display_code))
 check(found,200,'Busqueda por identificador fisico de ampliacion')
 assert(found.body.data.items.some(x=>x.id===device.id))
 const individual=await request(inventory+'/'+device.id)
 check(individual,200,'Ficha de ampliacion')
 assert.deepEqual(individual.body.data,item)
}
const expandedBatch = await request(`${inventory}/${expansionItems[0].id}/batch`)
check(expandedBatch,200,'Recuperacion de ampliacion BK y RS sin mezclar lotes')
assert.deepEqual(expandedBatch.body.data.items.map(item => item.destination),['banks','banks','reviews','reviews','reviews'])
assert.deepEqual(expandedBatch.body.data.items.map(item => item.id),expansionItems.map(item => item.id))
assert(expandedBatch.body.data.items.every(item => item.kit_links === null))
for (const item of [...recovered.body.data.items,...expandedBatch.body.data.items]) {
 assert(!('activation_code' in item))
 assert(!('activation_code_hash' in item))
}

db.exec("INSERT INTO intap_artifacts (id,public_code,product_type,status) VALUES ('legacy','LEGACY2345','card','available')")
const legacy = await request(`${inventory}/legacy`)
check(legacy,200,'Detalle de producto anterior a KIT')
assert.equal(legacy.body.data.kit_links,null)
check(await request(`${inventory}/legacy/batch`),404,'Un producto historico sin recibo no pertenece a un lote')
const missing = await request(`${inventory}?q=rs-${expansionItems[0].public_code}`)
check(missing,200,'Busqueda RS no inventa enlaces en una ampliacion')
assert.deepEqual(missing.body.data.items,[])

// KIT: private retrieval is independent of public publication.
db.prepare("UPDATE intap_artifacts SET owner_user_id='owner',profile_id='profile-1',status='activated' WHERE id=?").run(product.id)
db.exec("UPDATE profiles SET is_published=0 WHERE id='profile-1'")
const linksPath='/me/artifacts/kit-links?profile_id=profile-1'
const inventoryBefore=count('intap_artifacts')
const kitsBefore=count('artifact_base_kits')
const privateLinks=await request(linksPath,{},'owner')
check(privateLinks,200,'Propietario recupera QR antes de publicar')
assert.equal(privateLinks.body.data.profile_id,'profile-1')
assert.deepEqual(privateLinks.body.data,{profile_id:'profile-1',...product.kit_links})
const repeatLinks=await request(linksPath,{},'owner')
assert.deepEqual(repeatLinks.body,privateLinks.body)
const foreignLinks=await request(linksPath,{},'admin')
check(foreignLinks,200,'Otra cuenta no recupera enlaces privados')
assert.equal(foreignLinks.body.data,null)
check(await request(linksPath,{},null),401,'Consulta privada requiere sesion')
assert.equal(count('intap_artifacts'),inventoryBefore)
assert.equal(count('artifact_base_kits'),kitsBefore)
console.log('PASS: recuperacion repetida sin mutacion de inventario')

// Multicuenta: the selected profile and tab must match the session.
const activeId='11111111-1111-4111-8111-111111111111'
const otherId='22222222-2222-4222-8222-222222222222'
db.exec("UPDATE users SET email='intapcard@gmail.com' WHERE id='owner'")
db.prepare("UPDATE profiles SET id=? WHERE id='profile-1'").run(activeId)
db.prepare("UPDATE intap_artifacts SET profile_id=? WHERE profile_id='profile-1'").run(activeId)
db.prepare("INSERT INTO profiles VALUES (?,'owner','otro-negocio','Otro',1,1)").run(otherId)
const fingerprint=createHash('sha256').update('owner-session').digest('hex').slice(0,24)
const tab='a'.repeat(32)
async function selectedLinks(selection,token,requested=activeId){
 const headers={'Cookie':'intap_preview_session_id=owner-session'+(selection?'; kawvo_intap_active_account_v1='+encodeURIComponent(selection):'')}
 if(token) headers['X-Intap-Account-Tab']=token
 const response=await worker.fetch(new Request('https://app.preview.intaprd.com/api/v1/me/artifacts/kit-links?profile_id='+requested,{headers}),env,ctx)
 return {status:response.status,body:await response.json()}
}
const selection='free:'+activeId+':'+fingerprint+':'+tab
check(await selectedLinks('',null),404,'Multicuenta sin seleccion')
check(await selectedLinks(selection,'b'.repeat(32)),404,'Multicuenta pestaña anterior')
const selected=await selectedLinks(selection,tab,otherId)
check(selected,200,'Multicuenta conserva alcance activo')
assert.equal(selected.body.data.profile_id,activeId)
assert.equal(selected.body.data.banks,product.kit_links.banks)
check(await selectedLinks('medical:'+activeId+':'+fingerprint+':'+tab,tab),404,'Multicuenta tipo no permitido')

// R05: more than 200 inventory records, complete paging, exact filters, global counters.
const insertInventory = db.prepare("INSERT INTO intap_artifacts(id,public_code,product_type,status,created_at) VALUES(?,?,?,?,?)")
for(let i=0;i<230;i++) insertInventory.run('paging-'+i,'PAGING'+String(i).padStart(4,'0'),i%2?'card':'qr',i%3?'available':'suspended','2026-01-01')
const firstPage=await request(inventory+'?limit=15&offset=0')
check(firstPage,200,'Inventario real >200')
assert.equal(firstPage.body.data.stats.total,count('intap_artifacts'))
assert.equal(firstPage.body.data.total,count('intap_artifacts'))
const pages=[]
for(let offset=0;offset<firstPage.body.data.total;offset+=15){
 const page=await request(inventory+'?limit=15&offset='+offset)
 check(page,200,'Pagina de inventario')
 assert.equal(page.body.data.total,firstPage.body.data.total)
 pages.push(...page.body.data.items.map(item=>item.id))
}
assert.equal(new Set(pages).size,count('intap_artifacts'))
assert.equal(pages.length,count('intap_artifacts'))
const filtered=await request(inventory+'?limit=15&offset=15&q=PAGING&product_type=qr&status=suspended')
check(filtered,200,'Filtros combinados sobre inventario completo')
assert.equal(filtered.body.data.total,39)
assert.equal(filtered.body.data.stats.total,count('intap_artifacts'))
assert(filtered.body.data.items.every(item=>item.product_type==='qr'&&item.status==='suspended'&&item.public_code.startsWith('PAGING')))
check(await request(inventory+'?offset=-1'),400,'Offset invalido')
check(await request(inventory+'?product_type=invalid'),400,'Tipo invalido')
check(await request(inventory+'?limit=15',{},null),401,'Inventario requiere sesion')
for (const limit of [25,50,100]) {
 const page=await request(inventory+'?limit='+limit+'&offset='+limit)
 check(page,200,'Tamaño seleccionable')
 assert.equal(page.body.data.items.length,limit)
 assert.equal(page.body.data.offset,limit)
}
for (const destination of ['banks','reviews']) {
 const page=await request(inventory+'?limit=100&destination='+destination)
 check(page,200,'Filtro por destino')
 assert.equal(page.body.data.total,db.prepare(`
   SELECT COUNT(*) AS n FROM intap_artifacts a
   WHERE EXISTS (SELECT 1 FROM artifact_base_kits bk WHERE bk.artifact_id=a.id)
      OR EXISTS (SELECT 1 FROM artifact_kit_metadata km WHERE km.artifact_id=a.id AND km.destination=?)
 `).get(destination).n)
 assert(page.body.data.items.some(item=>item.kit_links))
 assert(page.body.data.items.every(item=>item.kit_links||item.destination===destination))
}
check(await request(inventory+'?destination=invalid'),400,'Destino inválido')
const folders='/superadmin/artifact-folders'
const write=(method,body)=>({method,body:JSON.stringify(body)})
check(await request(folders,write('POST',{name:'Producción'}),null),401,'Carpeta requiere sesión')
const createdFolder=await request(folders,write('POST',{name:'Producción'}))
check(createdFolder,201,'Crear carpeta')
const folderId=createdFolder.body.data.id
check(await request(folders,write('POST',{name:'Producción'})),409,'Nombre de carpeta único')
check(await request(folders+'/'+folderId,write('PATCH',{name:'Diciembre'})),200,'Renombrar carpeta')
const selectedIds=['paging-1','paging-2']
check(await request(folders+'/move',write('POST',{folder_id:folderId,artifact_ids:[...selectedIds,'missing']})),409,'Movimiento completo o ninguno')
assert.equal(count('artifact_folder_members'),0)
check(await request(folders+'/move',write('POST',{folder_id:folderId,artifact_ids:selectedIds})),200,'Mover selección')
const filed=await request(inventory+'?folder='+folderId+'&limit=25')
check(filed,200,'Filtrar carpeta')
assert.equal(filed.body.data.total,2)
assert.deepEqual(filed.body.data.items.map(item=>item.id).sort(),selectedIds)
const folderList=await request(folders)
assert.deepEqual(folderList.body.data,[{id:folderId,name:'Diciembre',total:2}])
const inventoryCount=count('intap_artifacts')
check(await request(folders+'/'+folderId,{method:'DELETE'}),200,'Eliminar carpeta')
assert.equal(count('intap_artifacts'),inventoryCount)
assert.equal(count('artifact_folder_members'),0)
const unfiled=await request(inventory+'?folder=unfiled')
check(unfiled,200,'Filtrar sin clasificar')
assert.equal(unfiled.body.data.total,inventoryCount)
const manufacturingFolder=await request(folders,write('POST',{name:'Fabricación'}))
check(manufacturingFolder,201,'Crear carpeta de fabricación')
const manufacturingFolderId=manufacturingFolder.body.data.id
const folderPayload={request_id:'folder-generation-0001',quantity:2,product_type:'qr',folder_id:manufacturingFolderId}
const generatedInFolder=await request(route,write('POST',folderPayload))
check(generatedInFolder,201,'Generar en carpeta')
const folderReplay=await request(route,write('POST',folderPayload))
check(folderReplay,200,'Reintento de generación en carpeta')
assert.deepEqual(folderReplay.body.data,generatedInFolder.body.data)
check(await request(route,write('POST',{...folderPayload,folder_id:null})),409,'La carpeta integra el recibo')
const generatedFolderInventory=await request(inventory+'?folder='+manufacturingFolderId)
assert.equal(generatedFolderInventory.body.data.total,2)
db.exec(`
 CREATE TABLE sponsor_tenants(id TEXT PRIMARY KEY,is_active INTEGER);
 CREATE TABLE sponsor_batches(id TEXT PRIMARY KEY,sponsor_id TEXT,name TEXT,quantity INTEGER,city TEXT,zone TEXT,notes TEXT);
 CREATE TABLE sponsor_artifacts(sponsor_id TEXT,artifact_id TEXT UNIQUE,batch_id TEXT,status TEXT,artifact_role TEXT,sponsored_profile_id TEXT);
 CREATE TABLE sponsored_profiles(id TEXT PRIMARY KEY,artifact_id TEXT,sponsor_id TEXT,user_id TEXT,status TEXT,username TEXT);
 CREATE TABLE admin_audit_log(id TEXT PRIMARY KEY,admin_user_id TEXT,action TEXT,target_type TEXT,target_id TEXT,after_json TEXT,created_at TEXT);
 INSERT INTO sponsor_tenants VALUES ('s1',1),('s2',1);
`)
const sponsorPayload={request_id:'sponsored-generation-0001',quantity:2,product_type:'qr',modality:'sponsored'}
const sponsorStock=await post(route,sponsorPayload)
check(sponsorStock,201,'Generar inventario patrocinado')
const sponsorCodes=sponsorStock.body.data.map(item=>item.public_code)
assert(sponsorStock.body.data.every(item=>item.display_code.startsWith('P')&&item.kit_links.banks&&item.kit_links.reviews))
const sponsorInventory=await request(inventory+'?sponsored_stock=1')
check(sponsorInventory,200,'Listar solo inventario patrocinado disponible')
for (const code of [sponsorCodes[0], sponsorStock.body.data[1].display_code]) {
 const manufacturing=await request(inventory+'?sponsored_stock=1&manufacturing_code='+encodeURIComponent(code.toLowerCase())+'&limit=1&offset=1')
 check(manufacturing,200,'Filtrar lote por código físico o público de un integrante')
 assert.equal(manufacturing.body.data.total,2)
 assert.equal(manufacturing.body.data.items.length,1)
 assert(sponsorCodes.includes(manufacturing.body.data.items[0].public_code))
}
const missingManufacturing=await request(inventory+'?manufacturing_code=ZZZZ')
check(missingManufacturing,200,'Un código inexistente devuelve un listado vacío')
assert.equal(missingManufacturing.body.data.total,0)
check(await request(inventory+'?manufacturing_code=invalid%20code'),400,'Validar código de fabricación')

assert.equal(sponsorInventory.body.data.total,2)
assert(sponsorInventory.body.data.items.every(item=>item.activation_code_status==='revoked'))
const artifactId=sponsorStock.body.data[0].id
check(await post(inventory+'/'+artifactId+'/activation-code/rotate',{}),409,'No activar stock antes de asignar')
const assignStock='/superadmin/sponsors/s1/assign-artifacts'
check(await post(assignStock,{public_codes:[...sponsorCodes,'MISSING00'],stock_only:true}),409,'Rechazar selección parcial')
assert.equal(count('sponsor_artifacts'),0)
check(await post(assignStock,{public_codes:sponsorCodes,stock_only:true}),200,'Asignar KIT ya generados')
assert.equal(count('sponsor_artifacts'),2)
assert.equal(count('sponsor_batches'),1)
assert.equal(count('admin_audit_log'),1)
const historyPath=inventory+'/'+artifactId+'/history'
check(await request(historyPath,{},null),401,'El historial requiere sesión')
const history=await request(historyPath)
check(history,200,'Historial individual')
assert.equal(history.body.data.find(event=>event.action==='sponsor_assigned').actor,'admin')
assert(history.body.data.some(event=>event.action==='created'))
assert(!history.body.data.some(event=>event.action==='activated'))
assert.equal((await request(inventory+'?sponsored_stock=1')).body.data.total,0)
assert.equal((await request(inventory+'/'+artifactId)).body.data.activation_code_status,'active')
check(await post('/superadmin/sponsors/s2/assign-artifacts',{public_codes:sponsorCodes,stock_only:true}),409,'No reasignar un KIT vinculado')
assert.equal(count('sponsor_batches'),1)
check(await post(route,{...sponsorPayload,modality:'standard'}),409,'No reutilizar recibo para otra modalidad')
const sponsoredResolve=destination=>request('/public/artifacts/'+destination+'-'+sponsorCodes[0]+'/resolve',{},null)
check(await sponsoredResolve('bk'),410,'El enlace complementario no inicia activación')
db.prepare("UPDATE intap_artifacts SET status='activated', owner_user_id='owner' WHERE id=?").run(artifactId)
db.prepare("UPDATE sponsor_artifacts SET status='activated', sponsored_profile_id='sponsored-profile' WHERE artifact_id=?").run(artifactId)
db.prepare("INSERT INTO sponsored_profiles VALUES ('sponsored-profile',?,'s1','owner','draft','negocio-patrocinado')").run(artifactId)
check(await sponsoredResolve('bk'),409,'No resolver el perfil patrocinado en borrador')
db.exec("UPDATE sponsored_profiles SET status='published' WHERE id='sponsored-profile'")
const sponsoredBanks=await sponsoredResolve('bk')
check(sponsoredBanks,200,'Resolver bancos en perfil patrocinado publicado')
assert.equal(sponsoredBanks.body.data.redirect_path,'/p/negocio-patrocinado?share=bancos#bancos')
const sponsoredReviews=await sponsoredResolve('rs')
check(sponsoredReviews,200,'Resolver reseñas en perfil patrocinado publicado')
assert.equal(sponsoredReviews.body.data.redirect_path,'/p/negocio-patrocinado?src=reviews-qr#resenas')
db.exec("UPDATE sponsored_profiles SET sponsor_id='s2' WHERE id='sponsored-profile'")
check(await sponsoredResolve('rs'),409,'Rechazar una asociación entre patrocinadores')

// Commercial classification and physical delivery remain separate from activation authority.
for (const modality of ['free','plus','team']) {
 const payload={request_id:'modality-test-'+modality+'-0001',modality,product_type:'card'}
 const created=await post(route,payload)
 check(created,201,'Modalidad comercial '+modality)
 assert.equal(created.body.data.modality,modality)
 const list=await request(inventory+'?modality='+modality)
 assert.equal(list.body.data.total,1)
 assert.equal(list.body.data.items[0].id,created.body.data.id)
 check(await post('/superadmin/sponsors/s1/assign-artifacts',{public_codes:[created.body.data.public_code]}),409,'No desviar stock '+modality+' a patrocinio mediante asignación manual')
 check(await post(route,{...payload,modality:'standard'}),409,'Modalidad protegida por recibo')
 const path=inventory+'/'+created.body.data.id
 check(await post(path+'/delivery',{recipient:'Cliente prueba'},'admin'),400,'Entrega exige confirmación')
 check(await post(path+'/delivery',{recipient:'Cliente prueba',confirmed:true},'owner'),403,'Entrega exige autoridad')
 check(await post(path+'/delivery',{recipient:'Cliente prueba',confirmed:true}),201,'Entrega registrada')
 check(await post(path+'/delivery',{recipient:'Cliente prueba',confirmed:true}),200,'Entrega idempotente')
 check(await post(path+'/delivery',{recipient:'Otro',confirmed:true}),409,'Entrega no sobrescribe historia')
 check(await request(path+'/status',write('PATCH',{status:'revoked'})),200,'Cambio de estado registrado')
 const history=await request(path+'/history')
 assert(history.body.data.some(event=>event.action==='classified'&&event.next===modality&&event.actor==='admin'))
 assert.equal(history.body.data.filter(event=>event.action==='delivered').length,1)
 assert(history.body.data.some(event=>event.action==='status_changed'&&event.previous==='available'&&event.next==='revoked'))
}
check(await post(route,{request_id:'invalid-modality-0001',modality:'unknown'}),400,'Modalidad desconocida')
check(await request(inventory+'?modality=unknown'),400,'Filtro de modalidad inválido')

const directPayload={request_id:'direct-sponsor-kit-0001',quantity:2,product_type:'card',batch_name:'Venta directa'}
const direct=await post('/superadmin/sponsors/s1/generate-batch',directPayload)
check(direct,201,'Generación directa de KIT patrocinados')
assert(direct.body.data.codes.every(row=>row.kit_links.banks&&row.kit_links.reviews&&row.display_code.startsWith('P')))
const directReplay=await post('/superadmin/sponsors/s1/generate-batch',directPayload)
check(directReplay,200,'Recuperación idempotente del lote directo')
assert.deepEqual(directReplay.body.data,direct.body.data)
check(await post('/superadmin/sponsors/s2/generate-batch',directPayload),409,'Recibo de venta directa no reutilizable para otro patrocinador')
const directBatch=await request(inventory+'/'+direct.body.data.codes[0].id+'/batch')
check(directBatch,200,'Recuperación del lote directo desde Productos')
assert.equal(directBatch.body.data.items.length,2)
const directHistory=await request(inventory+'/'+direct.body.data.codes[0].id+'/history')
assert(directHistory.body.data.some(event=>event.action==='sponsor_assigned'&&event.actor==='admin'))
db.exec("ALTER TABLE sponsored_profiles ADD COLUMN profile_role TEXT; ALTER TABLE sponsored_profiles ADD COLUMN created_at TEXT; UPDATE sponsored_profiles SET sponsor_id='s1',profile_role='beneficiary',created_at=datetime('now') WHERE id='sponsored-profile'")
const ownerKit='/me/sponsored-profile/kit/sponsored-profile'
check(await request(ownerKit,{},null),401,'KIT patrocinado privado requiere sesión')
check(await request(ownerKit,{},'admin'),404,'No leer KIT de otro titular')
check(await request(ownerKit,{},'owner'),403,'Multicuenta patrocinada exige selección activa')
db.exec("UPDATE users SET email='owner@example.test' WHERE id='owner'")
const privateKit=await request(ownerKit,{},'owner')
check(privateKit,200,'Patrocinado consulta su propio KIT')
assert.equal(privateKit.body.data.id,artifactId)
assert(privateKit.body.data.kit_links.banks)
check(await request(ownerKit,write('PATCH',{name:'Llavero propio',location:'Oficina'}),'owner'),200,'Patrocinado edita metadatos privados')
assert.equal((await request(ownerKit,{},'owner')).body.data.name,'Llavero propio')
check(await request(ownerKit,write('PATCH',{name:'Ajeno',location:''}),'admin'),404,'No editar KIT ajeno')
db.exec("UPDATE sponsored_profiles SET sponsor_id='s2' WHERE id='sponsored-profile'")
assert.equal((await request(ownerKit,{},'owner')).body.data,null)
check(await request(ownerKit,write('PATCH',{name:'Cruce',location:''}),'owner'),404,'Asociación cruzada no editable')
db.exec("ALTER TABLE sponsor_tenants ADD COLUMN master_artifact_id TEXT; ALTER TABLE sponsor_tenants ADD COLUMN updated_at TEXT; CREATE TABLE sponsor_members(sponsor_id TEXT,user_id TEXT,role TEXT,status TEXT)")
const masterRoute='/superadmin/sponsors/s1/generate-master'
const master=await post(masterRoute,{})
check(master,201,'Generar KIT de acceso Master')
assert(master.body.data.display_code.startsWith('P'))
assert(master.body.data.kit_links.banks&&master.body.data.kit_links.reviews)
const masterReplay=await post(masterRoute,{})
check(masterReplay,200,'Master único por patrocinador')
assert.equal(masterReplay.body.data.public_code,master.body.data.public_code)
const masterResolve=destination=>request('/public/artifacts/'+destination+'-'+master.body.data.public_code+'/resolve',{},null)
check(await masterResolve('bk'),410,'Master sin publicación no resuelve')
db.exec("INSERT INTO sponsor_members VALUES ('s1','owner','owner','active'); INSERT INTO sponsored_profiles(id,sponsor_id,user_id,status,username,profile_role,created_at) VALUES ('master-profile','s1','owner','published','master-publico','sponsor_owner',datetime('now'))")
const masterBanks=await masterResolve('bk')
check(masterBanks,200,'BK Master publicado con autoridad de propietario')
assert.equal(masterBanks.body.data.redirect_path,'/p/master-publico?share=bancos#bancos')
const masterReviews=await masterResolve('rs')
check(masterReviews,200,'RS Master publicado')
assert.equal(masterReviews.body.data.redirect_path,'/p/master-publico?src=reviews-qr#resenas')
db.exec("UPDATE sponsor_members SET status='inactive' WHERE sponsor_id='s1'")
check(await masterResolve('rs'),410,'Master con membresía retirada no resuelve')
assert.equal((await request(inventory+'?modality=sponsor_master')).body.data.total,1)
db.exec("INSERT INTO medical_access_codes VALUES ('med-1'),('med-2')")
const medFolder=await post(folders,{name:'Entrega MED'})
check(medFolder,201,'Carpeta compartida MED')
const medFolderId=medFolder.body.data.id
const medMove='/superadmin/kawmed/codes/folder'
check(await post(medMove,{medical_code_ids:['med-1','med-2'],folder_id:medFolderId},'owner'),403,'Carpetas MED exigen autoridad')
check(await post(medMove,{medical_code_ids:['med-1','missing-med'],folder_id:medFolderId}),409,'No mover selección MED parcial')
assert.equal(count('medical_code_folder_members'),0)
check(await post(medMove,{medical_code_ids:['med-1','med-2'],folder_id:medFolderId}),200,'Mover selección MED entre páginas')
assert.equal(count('medical_code_folder_members'),2)
assert.equal(count('medical_code_folder_events'),2)
check(await post(medMove,{medical_code_ids:['med-1','med-2'],folder_id:medFolderId}),200,'Mover a la misma carpeta no duplica eventos')
assert.equal(count('medical_code_folder_events'),2)
check(await request(folders+'/'+medFolderId,{method:'DELETE'}),200,'Eliminar carpeta compartida conserva códigos MED')
assert.equal(count('medical_code_folder_members'),0)
assert.equal(count('medical_access_codes'),2)
assert.equal(count('medical_code_folder_events'),4)
console.log('PASS: GENERACION HTTP KIT COMPLETA')
db.close()
