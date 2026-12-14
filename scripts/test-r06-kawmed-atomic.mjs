import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir=mkdtempSync(join(tmpdir(),'kawmed-atomic-'))
try {
 const file=join(dir,'worker.mjs')
 await build({entryPoints:['api/src/preview-free-entry.ts'],bundle:true,platform:'node',format:'esm',external:['cloudflare:*'],outfile:file})
 const {default:worker}=await import(pathToFileURL(file))
 const hash=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex')
 async function scenario({race='',special=false,existing=false,program=false}={}){
  const db=new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL);
   CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,user_id TEXT,session_hash TEXT,expires_at TEXT,revoked_at TEXT,last_seen_at TEXT);
   CREATE TABLE profiles(id TEXT PRIMARY KEY,user_id TEXT);
   CREATE TABLE sponsored_profiles(id TEXT PRIMARY KEY,user_id TEXT);
   CREATE TABLE medical_profiles(id TEXT PRIMARY KEY,user_id TEXT,slug TEXT NOT NULL UNIQUE,name TEXT NOT NULL,specialty TEXT NOT NULL,email TEXT,status TEXT,created_at TEXT,updated_at TEXT);
   CREATE TABLE medical_sponsor_programs(id TEXT PRIMARY KEY,sponsor_id TEXT,enabled INTEGER,vademecum_url TEXT,vademecum_label TEXT);
   CREATE TABLE sponsor_tenants(id TEXT PRIMARY KEY,is_active INTEGER);
   CREATE TABLE medical_access_codes(id TEXT PRIMARY KEY,code TEXT UNIQUE,status TEXT NOT NULL,claimed_by_user_id TEXT,medical_profile_id TEXT,program_id TEXT,claimed_at TEXT,updated_at TEXT);
   CREATE TABLE medical_profile_sponsors(medical_profile_id TEXT PRIMARY KEY,sponsor_id TEXT,program_id TEXT,vademecum_url TEXT,vademecum_label TEXT,enabled INTEGER,updated_at TEXT);
   INSERT INTO medical_access_codes(id,code,status,program_id) VALUES('code','MED-ABC-DEF','available',NULL);`)
  const email=special?'intapcard@gmail.com':'owner@example.com'
  db.prepare('INSERT INTO users VALUES (?,?)').run('u',email)
  db.prepare("INSERT INTO auth_sessions VALUES ('s','u',?,'2099-01-01',NULL,NULL)").run(await hash('test'))
  if(existing)db.exec("INSERT INTO medical_profiles(id,user_id,slug,name,specialty,status) VALUES('existing','u','existing','Doctor','Medicina','draft')")
  if(program)db.exec("INSERT INTO sponsor_tenants VALUES('sponsor',1); INSERT INTO medical_sponsor_programs VALUES('program','sponsor',1,'',''); UPDATE medical_access_codes SET program_id='program'")
  const adapter={prepare(sql){let args=[];return{bind(...a){args=a;return this},async first(){return db.prepare(sql).get(...args)??null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){const x=db.prepare(sql).run(...args);return{success:true,meta:{changes:Number(x.changes)}}}}},async batch(stmts){
   if(race==='free')db.exec("INSERT INTO profiles VALUES('late','u')")
   if(race==='sponsored')db.exec("INSERT INTO sponsored_profiles VALUES('late','u')")
   if(race==='claimed')db.exec("UPDATE medical_access_codes SET status='claimed',claimed_by_user_id='other' WHERE id='code'")
   if(race==='medical')db.exec("INSERT INTO medical_profiles(id,user_id,slug,name,specialty,status) VALUES('late','u','late','Late','Medicina','draft')")
   if(race==='program')db.exec("UPDATE medical_sponsor_programs SET enabled=0")
   if(race==='sponsor-write')db.exec('DROP TABLE medical_profile_sponsors')
   db.exec('BEGIN');try{const result=[];for(const stmt of stmts)result.push(await stmt.run());db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
  }}
  const original=console.error;console.error=()=>{}
  let res;try{res=await worker.fetch(new Request('https://app.preview.intaprd.com/api/v1/me/kawmed/claim',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'intap_preview_session_id=test'},body:JSON.stringify({code:'MED-ABC-DEF',confirm_account:true,confirm_email:email})}),{ENVIRONMENT:'preview',DB:adapter,INTAPCARD_MULTI_PROFILE_ENABLED:'1'})}finally{console.error=original}
  const result=await res.json();assert.equal(res.status,race?409:201,JSON.stringify({race,special,existing,program,result}))
  const row=db.prepare("SELECT * FROM medical_access_codes WHERE id='code'").get()
  assert.equal(row.status,race==='claimed'?'claimed':race?'available':'claimed')
  if(race&&race!=='claimed')assert.equal(row.claimed_by_user_id,null)
  if(!race){assert.equal(row.claimed_by_user_id,'u');if(existing&&!special)assert.equal(row.medical_profile_id,'existing');if(existing&&special)assert.notEqual(row.medical_profile_id,'existing');if(program)assert.equal(db.prepare('SELECT COUNT(*) n FROM medical_profile_sponsors').get().n,1)}
  assert.equal(db.prepare('SELECT COUNT(*) n FROM medical_profiles').get().n,race==='medical'?1:race?Number(existing):(special&&existing?2:1))
  db.close();console.log('PASS',JSON.stringify({race,special,existing,program}))
 }
 await scenario();await scenario({existing:true});await scenario({program:true});await scenario({special:true});await scenario({special:true,existing:true});
 for(const race of ['free','sponsored','claimed','medical'])await scenario({race})
 await scenario({race:'program',program:true})
 await scenario({race:'sponsor-write',program:true})
}finally{rmSync(dir,{recursive:true,force:true})}
