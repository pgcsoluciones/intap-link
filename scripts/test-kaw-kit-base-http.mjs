import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

globalThis.fetch=async()=>{
  throw Error('NETWORK_BLOCKED_IN_KIT_TEST')
}

const {default:app}=await import(
  pathToFileURL(process.env.KAWVO_P0_TEST_BUNDLE ||
    '/tmp/kawvo-ai-api.mjs').href
)

const sql=new DatabaseSync(':memory:')

sql.exec(`
  PRAGMA foreign_keys=ON;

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
    status TEXT,
    profile_id TEXT REFERENCES profiles(id),
    owner_user_id TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE artifact_kit_metadata(
    artifact_id TEXT PRIMARY KEY,
    destination TEXT
  );

  INSERT INTO profiles VALUES
    ('p1','owner','negocio-original',1,1);

  INSERT INTO intap_artifacts
    (id,public_code,status,profile_id,owner_user_id)
  VALUES
    ('base','ABCDEFGH23','activated','p1','owner'),
    ('legacy','JKLMNPQR23','activated','p1','owner'),
    ('extra','STUVWXYZ23','activated','p1','owner');

  INSERT INTO artifact_kit_metadata
    VALUES ('extra','reviews');
`)

sql.exec(readFileSync(
  'docs/releases/kawvo-kit-proposed-migrations/0156_artifact_base_kits.sql',
  'utf8'
))

sql.exec(`
  INSERT INTO artifact_base_kits(artifact_id)
    VALUES ('base');
`)

const DB={
  prepare(query){
    let args=[]
    return {
      bind(...values){args=values;return this},
      async first(){
        return sql.prepare(query).get(...args)||null
      },
      async all(){
        return {results:sql.prepare(query).all(...args)}
      },
      async run(){
        throw Error('UNEXPECTED_WRITE')
      }
    }
  },
  async batch(){
    throw Error('UNEXPECTED_BATCH')
  }
}

async function resolve(code,status,path){
  const response=await app.fetch(
    new Request(
      'https://app.preview.intaprd.com/api/v1/public/artifacts/'+
      encodeURIComponent(code)+'/resolve'
    ),
    {ENVIRONMENT:'preview',DB,ADMIN_EMAILS:''}
  )

  const data=await response.json()

  assert.equal(
    response.status,status,
    code+': '+JSON.stringify(data)
  )

  if(status===200){
    assert.equal(data.ok,true)
    assert.equal(data.data.redirect_path,path)
    assert.match(
      response.headers.get('Cache-Control')||'',
      /no-store/
    )
  }else{
    assert.equal(data.ok,false)
    assert.equal(data.data,undefined)
  }

  console.log('PASS',code,status,path||'blocked')
}

try{
  await resolve('ABCDEFGH23',200,'/negocio-original')

  await resolve('bk-ABCDEFGH23',200,
    '/negocio-original?share=bancos#bancos')

  await resolve('rs-ABCDEFGH23',200,
    '/negocio-original?src=reviews-qr#resenas')

  sql.exec(`
    UPDATE profiles SET slug='negocio-nuevo'
    WHERE id='p1'
  `)

  await resolve('ABCDEFGH23',200,'/negocio-nuevo')

  await resolve('bk-ABCDEFGH23',200,
    '/negocio-nuevo?share=bancos#bancos')

  await resolve('rs-ABCDEFGH23',200,
    '/negocio-nuevo?src=reviews-qr#resenas')

  await resolve('JKLMNPQR23',200,'/negocio-nuevo')
  await resolve('bk-JKLMNPQR23',404)
  await resolve('rs-JKLMNPQR23',404)

  await resolve('STUVWXYZ23',200,
    '/negocio-nuevo?src=reviews-qr#resenas')

  await resolve('bk-STUVWXYZ23',404)
  await resolve('xx-ABCDEFGH23',404)
  await resolve('bk-INVALID',404)

  sql.exec(`
    UPDATE intap_artifacts SET status='available'
    WHERE id='base'
  `)

  await resolve('bk-ABCDEFGH23',410)
  await resolve('rs-ABCDEFGH23',410)

  sql.exec(`
    UPDATE intap_artifacts SET status='activated'
    WHERE id='base';
    UPDATE profiles SET is_published=0 WHERE id='p1';
  `)

  await resolve('bk-ABCDEFGH23',409)
  await resolve('rs-ABCDEFGH23',409)

  sql.exec(`
    UPDATE profiles SET is_published=1,is_active=0
    WHERE id='p1'
  `)

  await resolve('bk-ABCDEFGH23',409)
  await resolve('rs-ABCDEFGH23',409)

  sql.exec(`
    UPDATE profiles SET is_active=1 WHERE id='p1';
    UPDATE intap_artifacts SET status='revoked'
    WHERE id='base';
  `)

  await resolve('bk-ABCDEFGH23',410)
  await resolve('rs-ABCDEFGH23',410)

  console.log('PASS: 21 controles HTTP del resolver KIT')
}finally{
  sql.close()
}
