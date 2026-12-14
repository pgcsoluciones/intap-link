import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
const source=readFileSync('api/src/sponsored-consent-claim.ts','utf8')
const match=source.match(/prepare\(`(INSERT INTO sponsored_profiles \(id,sponsor_id,artifact_id,user_id,status,profile_role,consent_version,consent_accepted_at,consent_sponsor_name\).*?)`\)/s)
assert.ok(match,'No se encontró SQL real de activación patrocinada')
const sql=match[1]
function scenario(conflict,special){
 const db=new DatabaseSync(':memory:')
 db.exec(`CREATE TABLE profiles(user_id TEXT); CREATE TABLE medical_profiles(user_id TEXT);
 CREATE TABLE sponsored_profiles(id TEXT,sponsor_id TEXT NOT NULL,artifact_id TEXT,user_id TEXT,status TEXT,profile_role TEXT,consent_version TEXT,consent_accepted_at TEXT,consent_sponsor_name TEXT);
 CREATE TABLE codes(status TEXT); INSERT INTO codes VALUES('active');`)
 if(conflict==='medical')db.exec("INSERT INTO medical_profiles VALUES('owner')")
 if(conflict==='link')db.exec("INSERT INTO profiles VALUES('owner')")
 const values=['profile',special?1:0,'owner','owner','sponsor','device','owner','v1','Sponsor']
 db.exec('BEGIN')
 try{
  db.prepare(sql).run(...values);db.exec("UPDATE codes SET status='used'");db.exec('COMMIT')
  assert.ok(!conflict || special)
 }catch(e){db.exec('ROLLBACK');assert.ok(conflict&&!special);assert.match(String(e),/NOT NULL/)}
 assert.equal(db.prepare('SELECT status FROM codes').get().status,conflict&&!special?'active':'used')
 assert.equal(db.prepare('SELECT COUNT(*) n FROM sponsored_profiles').get().n,conflict&&!special?0:1)
 db.close()
}
for(const conflict of [null,'link','medical'])for(const special of [false,true])scenario(conflict,special)
console.log('PASS sponsored real INSERT: Free/Medical conflict rolls back, device code intact; authorized multi exception')
