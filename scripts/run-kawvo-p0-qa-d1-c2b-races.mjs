// C2b.2: deterministic two-session candidate races, isolated real D1, no new fixtures.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
const SHA='4ed50f4d9f46fa44dfe494650be56cea9f57470b'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const PROD='3a2d724d-5938-4777-a63e-423bb41862c0'
const PREVIEW='e9f46214-623f-48da-af13-74198e12b222'
const QA='820ab72e-c7c3-4eab-90a0-0eec7604a1e1'
const NAME='kawvo-p0-qa-db'
const HASH='e66026d6d20ad8f0f422384f15bb110eb0049eb4c869f2d99d12864db1303ac2'
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database'
const SQL="SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view') ORDER BY type,name"
const FK='PRAGMA foreign_key_check'
const ROOT=path.join(os.homedir(),'intap-release-logs')
const A=path.join(ROOT,'p0-qa-d1-inspect-cRoX4U')
const B1=path.join(ROOT,'p0-qa-d1-b1-create-journal')
const B2A=path.join(ROOT,'p0-qa-d1-b2a-schema-journal')
const B2B=path.join(ROOT,'p0-qa-d1-b2b-fixtures-journal')
const C1=path.join(ROOT,'p0-qa-d1-c1-rollback-journal')
const OLD_JOURNAL=path.join(ROOT,'p0-qa-d1-c2a-routes-journal')
const RECON=path.join(ROOT,'p0-qa-d1-c2a-reconcile-IVTken')
const C2A=path.join(ROOT,'p0-qa-d1-c2a-resume-journal')
const C2B1=path.join(ROOT,'p0-qa-d1-c2b-fixtures-journal')
const JOURNAL=path.join(ROOT,'p0-qa-d1-c2b-races-journal')
const OLD_JOURNAL_HASH='757de37c18fd18024306c32fb21dec8ca66ee99e1c5a8037f02f79345c3cab1b'
const HEARTBEAT_SQL="UPDATE auth_sessions SET last_seen_at = datetime('now') WHERE id = ?"
const HEARTBEAT_HASH='04ca2bb22029ad1a7f32103d7eca5ae04859b3f0b2f5e065e6bf7a751bd79ccd'
const need=(v,m)=>{if(!v)throw Error(m)}
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const readJSON=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const id=x=>x?.uuid??x?.id
const userObjects=rows=>rows.filter(x=>!/^sqlite_|^_cf_|^d1_migrations$/i.test(x.name))
const canonical=rows=>userObjects(rows).map(x=>({type:x.type,name:x.name,sql:x.sql})).sort((a,b)=>a.type<b.type?-1:a.type>b.type?1:a.name<b.name?-1:a.name>b.name?1:0)
const same=(a,b)=>hash(canonical(a))===hash(canonical(b))
const quote=s=>'"'+s.replaceAll('"','""')+'"'
const countSQL=o=>'SELECT COUNT(*) AS n FROM '+quote(o.name)
const rank={table:0,index:1,view:2,trigger:3}
function batches(items){
 const out=[]
 for(const item of items){
  const n=Buffer.byteLength(item.sql)
  need(n>0&&n<=80000,'DDL statement exceeds conservative size limit')
  const last=out.at(-1)
  if(!last||last[0].type!==item.type||last.length>=10||last.reduce((a,x)=>a+Buffer.byteLength(x.sql),0)+n>80000)out.push([item])
  else last.push(item)
 }
 return out
}
function load(){
 const a=readJSON(path.join(A,'report.json')),b=readJSON(path.join(B1,'report.json'))
 const i=readJSON(path.join(B1,'intent.json')),c=readJSON(path.join(B1,'created.json'))
 need(a.status==='P0_QA_D1_INSPECT_PASS'&&a.account===ACCOUNT&&a.candidate===SHA&&a.schemaHash===HASH&&a.explicitObjects===288&&a.customerRows===0&&a.remoteWrites===0,'A receipt mismatch')
 need(b.status==='P0_QA_D1_B1_CREATED_PASS'&&b.account===ACCOUNT&&b.candidate===SHA&&b.schemaHash===HASH&&b.uuid===QA&&b.name===NAME&&b.empty===true&&b.explicitObjects===0&&b.createdResources===1&&b.customerRowsCopied===0&&b.remoteSqlWrites===0&&b.productionWrites===0&&b.previewWrites===0,'B1 receipt mismatch')
 need(i.status==='CREATE_INTENT'&&i.account===ACCOUNT&&i.name===NAME&&i.candidate===SHA&&c.status==='CREATE_RESPONSE_CONFIRMED'&&c.uuid===QA&&c.account===ACCOUNT&&c.name===NAME&&!fs.existsSync(path.join(B1,'blocked.json')),'B1 journal inconsistent')
 const rows=readJSON(path.join(A,'schema-metadata.json'))
 need(Array.isArray(rows)&&rows.length===288&&hash(rows)===HASH,'approved DDL hash mismatch')
 const names=new Set()
 for(const o of rows){
  need(Object.hasOwn(rank,o.type)&&typeof o.name==='string'&&o.name.length>0&&!names.has(o.name)&&typeof o.sql==='string'&&/^\s*CREATE\s+/i.test(o.sql)&&userObjects([o]).length===1,'invalid approved DDL metadata')
  names.add(o.name)
 }
 need(QA!==PROD&&QA!==PREVIEW,'protected database')
 const sorted=[...rows].sort((a,b)=>rank[a.type]-rank[b.type]||a.name.localeCompare(b.name))
 return {rows,sorted,groups:batches(sorted),tables:sorted.filter(o=>o.type==='table')}
}
function guard(url,method,body,allowed){
 if(method==='GET'&&body===undefined)return [PROD,PREVIEW,QA].some(x=>url===BASE+'/'+x)
 return method==='POST'&&url===BASE+'/'+QA+'/query'&&allowed.has(body)
}
function selfTest(){
 const allow=new Set([JSON.stringify({sql:SQL})])
 assert.equal(guard(BASE+'/'+QA+'/query','POST',JSON.stringify({sql:SQL}),allow),true)
 assert.equal(guard(BASE+'/'+PROD+'/query','POST',JSON.stringify({sql:SQL}),allow),false)
 assert.equal(guard(BASE+'/'+PREVIEW+'/query','POST',JSON.stringify({sql:SQL}),allow),false)
 assert.equal(guard(BASE,'POST',JSON.stringify({name:NAME}),allow),false)
 assert.equal(guard(BASE+'/'+QA+'/query','POST',JSON.stringify({sql:'DROP TABLE users'}),allow),false)
 assert.equal(guard(BASE+'/'+QA,'DELETE',undefined,allow),false)
 assert.equal(batches(Array.from({length:11},()=>({type:'table',sql:'CREATE TABLE t(x)'}))).length,2)
 assert.equal(batches([{type:'table',sql:'CREATE TABLE t(x)'},{type:'trigger',sql:'CREATE TRIGGER t1 AFTER INSERT ON t BEGIN SELECT 1; END'}]).length,2)
}
function credential(){
 need(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'alternate credentials present')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>path.join(os.homedir(),p)).filter(fs.existsSync)
 need(configs.length===1,'Wrangler config absent or ambiguous')
 const token=fs.readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'Wrangler OAuth missing')
 return token
}
function save(file,value){fs.writeFileSync(path.join(JOURNAL,file),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'})}

const sha=s=>createHash('sha256').update(s).digest('hex')
const secret=()=> 'synthetic-'+randomBytes(32).toString('hex')
function verifySchemaReceipt(){
 const b=readJSON(path.join(B2A,'report.json'))
 need(b.status==='P0_QA_D1_B2A_SCHEMA_PASS'&&b.candidate===SHA&&b.account===ACCOUNT&&b.uuid===QA&&b.name===NAME&&b.schemaHash===HASH&&b.canonicalSchemaHash===HASH&&b.explicitObjects===288&&b.batches===30&&b.emptyTablesVerified===110&&b.foreignKeyViolations===0&&b.customerRowsCopied===0&&b.fixtureRows===0&&b.productionWrites===0&&b.previewWrites===0&&!fs.existsSync(path.join(B2A,'blocked.json')),'B2a receipt mismatch')
 for(let i=1;i<=30;i++){
  const n=String(i).padStart(3,'0')
  const intent=readJSON(path.join(B2A,n+'-intent.json')),done=readJSON(path.join(B2A,n+'-done.json'))
  need(done.status==='BATCH_PASS'&&Array.isArray(intent.objects)&&intent.objects.length===done.objects,'B2a batch journal incomplete')
 }
}
function insertion(o){
 const keys=Object.keys(o.row)
 need(/^[a-z_]+$/.test(o.table)&&keys.every(k=>/^[a-z_]+$/.test(k)),'invalid fixture identifier')
 return {sql:'INSERT INTO '+quote(o.table)+'('+keys.map(quote).join(',')+') VALUES('+keys.map(()=>'?').join(',')+')',params:keys.map(k=>String(o.row[k]))}
}
function verification(o){
 const keys=Object.keys(o.row)
 return {sql:'SELECT COUNT(*) AS n FROM '+quote(o.table)+' WHERE '+keys.map(k=>quote(k)+' = ?').join(' AND '),params:keys.map(k=>String(o.row[k]))}
}
function chunks(items,n=10){
 const out=[]
 for(let j=0;j<items.length;j+=n)out.push(items.slice(j,j+n))
 return out
}

function loadFixtures(plan){
 const report=readJSON(path.join(B2B,'report.json'))
 need(report.status==='P0_QA_D1_B2B_FIXTURES_PASS'&&report.candidate===SHA&&report.account===ACCOUNT&&report.uuid===QA&&report.name===NAME&&report.schemaHash===HASH&&report.explicitObjects===288&&report.verifiedTables===110&&report.fixtureRows===26&&report.batches===3&&report.foreignKeyViolations===0&&report.customerRowsCopied===0&&report.productionWrites===0&&report.previewWrites===0&&report.externalSends===0&&report.specialEmailDeferred===true&&!fs.existsSync(path.join(B2B,'blocked.json')),'B2b receipt mismatch')
 const file=path.join(B2B,'private-fixtures.json'),stat=fs.lstatSync(file)
 need(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'fixture file permissions unsafe')
 const f=readJSON(file)
 need(f.candidate===SHA&&f.account===ACCOUNT&&f.uuid===QA&&f.specialEmailDeferred===true&&f.expiration===report.sessionExpiry&&Date.parse(f.expiration.replace(' ','T')+'Z')>Date.now()&&Array.isArray(f.rows)&&f.rows.length===26,'private fixture receipt mismatch or expired')
 const groups=chunks(f.rows)
 for(let j=0;j<groups.length;j++){
  const n=String(j+1).padStart(3,'0')
  const i=readJSON(path.join(B2B,n+'-intent.json')),d=readJSON(path.join(B2B,n+'-done.json'))
  need(i.bodyHash===hash(JSON.stringify({batch:groups[j].map(insertion)}))&&i.rows===groups[j].length&&d.status==='BATCH_PASS'&&d.rows===i.rows,'B2b fixture journal mismatch')
 }
 const users=f.rows.filter(x=>x.table==='users').map(x=>x.row)
 need(users.length===5&&users.every(x=>/^qa-[a-z]+-owner@example\.invalid$/.test(x.email))&&users.some(x=>x.id===f.users.new.id&&x.email===f.users.new.email),'synthetic user identity mismatch')
 const activation=f.rows.find(x=>x.table==='artifact_activation_codes'&&x.row.id===f.devices.benefit.activation)?.row
 need(activation?.status==='active'&&activation.artifact_id===f.devices.benefit.id,'synthetic activation fixture missing')
 const counts=plan.tables.map(x=>({name:x.name,n:f.rows.filter(o=>o.table===x.name).length}))
 need(counts.reduce((a,x)=>a+x.n,0)===26&&hash(counts.filter(x=>x.n>0))===hash(report.nonemptyTables),'fixture table counts mismatch')
 return {f,counts,activation,user:f.users.new}
}

function verifyC1(){
 const r=readJSON(path.join(C1,'report.json'))
 need(r.status==='P0_QA_D1_C1_ROLLBACK_PASS'&&r.candidate===SHA&&r.account===ACCOUNT&&r.uuid===QA&&r.name===NAME&&r.schemaHash===HASH&&r.explicitObjects===288&&r.verifiedTables===110&&r.fixtureRowsBefore===26&&r.fixtureRowsAfter===26&&r.foreignKeyViolations===0&&r.constraintRejected===true&&r.firstStatementRolledBack===true&&r.successfulFixtureChanges===0&&r.productionWrites===0&&r.previewWrites===0&&r.externalSends===0&&!fs.existsSync(path.join(C1,'blocked.json')),'C1 receipt mismatch')
}
// REST documents string parameters. Preserve NULL and numeric type using SQL
// NULL and casts of bound strings. Reject multiple statements and comments.
function reconcileReceipt(){
 const i=readJSON(path.join(OLD_JOURNAL,'intent.json')),b=readJSON(path.join(OLD_JOURNAL,'blocked.json')),c=readJSON(path.join(OLD_JOURNAL,'case-001.json'))
 need(i.status==='C2A_INTENT'&&i.candidate===SHA&&i.account===ACCOUNT&&i.uuid===QA&&i.name===NAME&&i.schemaHash===HASH&&i.fixtureRows===26,'old C2a intent mismatch')
 need(b.status==='BLOCKED_RECONCILE_NO_RETRY'&&b.writeBatches===0&&b.writeStatements===0&&b.reason==='missing confirmation rejected: adapter blocked'&&b.cases?.length===1&&hash(b.cases[0])===hash(c),'old blocked journal mismatch')
 need(c.label==='anonymous sponsored rejected'&&c.status===401&&c.writeBatches===0&&hash({intent:i,blocked:b,case:c})===OLD_JOURNAL_HASH,'old case or journal fingerprint mismatch')
 need(fs.readdirSync(OLD_JOURNAL).sort().join(',')==='blocked.json,case-001.json,intent.json','unexpected old journal files')
 const base=readJSON(path.join(RECON,'baseline.json')),d=readJSON(path.join(RECON,'report.json'))
 for(const r of [base,d])need(r.candidate===SHA&&r.account===ACCOUNT&&r.uuid===QA&&r.name===NAME&&r.schemaHash===HASH&&r.originalJournalHash===OLD_JOURNAL_HASH&&r.fixtureRows===26&&r.verifiedTables===110&&r.foreignKeyViolations===0&&r.remoteWriteAttempts===0&&r.productionWrites===0&&r.previewWrites===0,'reconciliation receipt mismatch')
 need(base.status==='P0_QA_D1_C2A_RECONCILED_NO_WRITES'&&d.status==='P0_QA_D1_C2A_DIAG_BLOCKED'&&d.httpStatus===422&&d.responseCode==='sponsored_confirmation_required'&&d.adapterBlocked===true&&d.blockedWriteRequests===1&&d.candidateErrors===0&&d.routeError===null,'diagnostic evidence mismatch')
 const blocked=d.trace?.filter(x=>x.guardMessage==='read-only diagnostic rejects write')
 need(blocked?.length===1&&blocked[0].queries?.length===1&&blocked[0].queries[0].sqlHash===HEARTBEAT_HASH&&blocked[0].queries[0].paramCount===1,'heartbeat diagnosis mismatch')
 need(hash(HEARTBEAT_SQL)===HEARTBEAT_HASH,'heartbeat SQL hash mismatch')
 return {case001:c,reconciliationHash:hash(d),baselineHash:hash(base)}
}

function verifyC2a(reconciled){
 const r=readJSON(path.join(C2A,'report.json'))
 need(r.status==='P0_QA_D1_C2A_ROUTES_PASS'&&r.candidate===SHA&&r.account===ACCOUNT&&r.uuid===QA&&r.name===NAME&&r.schemaHash===HASH&&r.passed===22&&r.verifiedTables===110&&r.fixtureRowsBefore===26&&r.fixtureRowsAfter===31&&r.foreignKeyViolations===0&&r.writeBatches===5&&r.writeStatements===11&&r.sessionHeartbeatAttempts===19&&r.sessionHeartbeatsConfirmed===19&&r.sessionHeartbeatDistinctSessions===5&&r.reusedCases===1&&r.executedCases===21&&r.originalJournalHash===OLD_JOURNAL_HASH&&r.reconciliationHash===reconciled.reconciliationHash&&r.reconciliationHash==='32a859ad3c0efd4c22db17c052d148e1ba2c2b0271768515c1673e4bcc4806b0'&&r.customerRowsCopied===0&&r.productionWrites===0&&r.previewWrites===0&&r.externalSends===0&&!fs.existsSync(path.join(C2A,'blocked.json')),'C2a final receipt mismatch')
 const intent=readJSON(path.join(C2A,'intent.json'))
 need(intent.status==='C2A_RESUME_INTENT'&&intent.candidate===SHA&&intent.account===ACCOUNT&&intent.uuid===QA&&intent.schemaHash===HASH&&intent.reconciliationHash===r.reconciliationHash,'C2a resume intent mismatch')
 const statuses=[401,422,403,409,201,409,200,200,200,200,403,201,409,200,409,403,403,201,409,410,410,410]
 need(r.cases?.length===22,'C2a case count mismatch')
 for(let j=0;j<22;j++){
  const n=String(j+1).padStart(3,'0'),c=readJSON(path.join(C2A,'case-'+n+'.json'))
  need(hash(c)===hash(r.cases[j])&&c.status===statuses[j],'C2a case journal mismatch '+n)
 }
 let statements=0
 for(let j=1;j<=5;j++){
  const n=String(j).padStart(3,'0'),i=readJSON(path.join(C2A,n+'-intent.json')),d=readJSON(path.join(C2A,n+'-done.json'))
  need(d.status==='WRITE_PASS'&&d.phase===i.phase&&d.statements===i.tables.length&&d.changes.length===d.statements&&d.changes.every(x=>x>=1),'C2a business journal mismatch')
  statements+=d.statements
 }
 need(statements===11,'C2a business statement count mismatch')
 for(let j=1;j<=19;j++){
  const n='heartbeat-'+String(j).padStart(3,'0'),i=readJSON(path.join(C2A,n+'-intent.json')),d=readJSON(path.join(C2A,n+'-done.json'))
  need(i.sqlHash===HEARTBEAT_HASH&&d.status==='HEARTBEAT_PASS'&&d.changes===1,'C2a heartbeat journal mismatch')
 }
 return r
}
function baselineRows(f){
 const {benefit,physical}=f.devices
 const rows=f.rows.map(o=>({table:o.table,row:{...o.row}}))
 const original=f.rows.find(o=>o.table==='profiles'&&o.row.user_id===f.users.link.id).row
 for(const o of rows){
  const r=o.row
  if(o.table==='intap_artifacts'&&r.id===benefit.id)Object.assign(r,{status:'activated',owner_user_id:f.users.new.id})
  if(o.table==='intap_artifacts'&&r.id===physical.id)Object.assign(r,{status:'activated',owner_user_id:f.users.link.id,profile_id:original.id})
  if(o.table==='artifact_activation_codes'&&[benefit.activation,physical.activation].includes(r.id))r.status='used'
  if(o.table==='sponsor_artifacts'&&r.artifact_id===benefit.id)Object.assign(r,{status:'activated',beneficiary_user_id:f.users.new.id})
  if(o.table==='artifact_activation_intents'&&r.artifact_id===physical.id)r.status='consumed'
 }
 const extra=[
  {sql:"SELECT COUNT(*) AS n FROM sponsored_profiles p JOIN sponsor_artifacts a ON a.sponsored_profile_id=p.id AND a.artifact_id=p.artifact_id WHERE p.artifact_id=? AND p.user_id=? AND p.sponsor_id=? AND p.profile_role='beneficiary' AND p.status='draft' AND p.consent_version='sponsored-v1.1-2026-09-17'",params:[benefit.id,f.users.new.id,f.sponsor]},
  {sql:"SELECT COUNT(*) AS n FROM sponsored_profiles WHERE sponsor_id=? AND user_id=? AND profile_role='sponsor_owner' AND status='draft'",params:[f.sponsor,f.users.master.id]},
  {sql:"SELECT COUNT(*) AS n FROM sponsor_members WHERE sponsor_id=? AND user_id=? AND role='owner' AND status='active'",params:[f.sponsor,f.users.master.id]},
  {sql:"SELECT COUNT(*) AS n FROM trial_identity_claims WHERE trial_id=? AND user_id=? AND identity_type='phone' AND identity_normalized='18095550199'",params:[f.trial,f.users.link.id]},
  {sql:"SELECT COUNT(*) AS n FROM artifact_activation_claims WHERE artifact_id=? AND activation_code_id=? AND user_id=? AND profile_id=? AND intent_hash=? AND ok=1",params:[physical.id,physical.activation,f.users.link.id,original.id,sha(f.intent)]}
 ]
 need(rows.length===26&&extra.length===5,'baseline row inventory mismatch')
 return [...rows.map(verification),...extra]
}
function wire(sql,args=[]){
 need(typeof sql==='string'&&sql.length<=50000&&Array.isArray(args)&&args.length<=100,'SQL bounds')
 let out='',q='',i=0
 const params=[]
 for(let j=0;j<sql.length;j++){
  const ch=sql[j],next=sql[j+1]
  if(q){
   out+=ch
   if(ch===q){if(next===q){out+=next;j++}else q=''}
   continue
  }
  if(ch==="'"||ch==='"'||ch===String.fromCharCode(96)){q=ch;out+=ch;continue}
  need(ch!==';'&&!(ch==='-'&&next==='-')&&!(ch==='/'&&next==='*'),'multiple statements or SQL comment refused')
  if(ch!=='?'){out+=ch;continue}
  need(!/\d/.test(next??'')&&i<args.length,'unsupported placeholder')
  const v=args[i++]
  if(v===null)out+='NULL'
  else if(typeof v==='string'){out+='?';params.push(v)}
  else if(typeof v==='number'&&Number.isFinite(v)){out+=Number.isSafeInteger(v)?'CAST(? AS INTEGER)':'CAST(? AS REAL)';params.push(String(v))}
  else throw Error('unsupported bind type')
 }
 need(!q&&i===args.length,'SQL parameter mismatch')
 return {sql:out,params}
}
const writeTable=s=>/^\s*(?:INSERT(?:\s+OR\s+IGNORE)?\s+INTO|UPDATE)\s+"?([a-z_]+)"?(?=\s|\()/i.exec(s)?.[1]?.toLowerCase()
const isRead=s=>/^\s*SELECT\b/i.test(s)||s===FK
const BATCH_SQL={
  "beneficiary": [
    "INSERT INTO sponsored_profiles (id,sponsor_id,artifact_id,user_id,status,profile_role,consent_version,consent_accepted_at,consent_sponsor_name) VALUES (?,?,?,?, 'draft','beneficiary',?,datetime('now'),?)",
    "UPDATE sponsor_artifacts SET status='activated',beneficiary_user_id=?,sponsored_profile_id=?,activated_at=datetime('now') WHERE artifact_id=? AND status='available'",
    "UPDATE intap_artifacts SET status='activated',owner_user_id=?,activated_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status IN ('available','unassigned')",
    "UPDATE artifact_activation_codes SET status='used',used_at=datetime('now') WHERE id=? AND status='active'"
  ],
  "physical": [
    "UPDATE intap_artifacts\n          SET owner_user_id = ?, profile_id = ?, status = 'activated',\n              activated_at = ?, updated_at = ?\n        WHERE id = ?\n          AND owner_user_id IS NULL\n          AND status IN ('available', 'unassigned')\n          AND NOT EXISTS(SELECT 1 FROM sponsor_artifacts sa WHERE sa.artifact_id=intap_artifacts.id)\n          AND NOT EXISTS(SELECT 1 FROM team_members tm WHERE tm.artifact_id=intap_artifacts.id)\n          AND EXISTS (\n            SELECT 1 FROM artifact_activation_intents i\n             WHERE i.intent_hash = ?\n               AND i.artifact_id = intap_artifacts.id\n               AND i.activation_code_id = ?\n               AND i.status = 'active'\n               AND i.revoked_at IS NULL\n               AND i.expires_at > ?\n          )\n          AND EXISTS (\n            SELECT 1 FROM profiles p\n             WHERE p.id = ? AND p.user_id = ? AND p.is_active = 1\n          )",
    "UPDATE artifact_activation_codes\n          SET status = 'used', used_at = ?\n        WHERE id = ?\n          AND artifact_id = ?\n          AND status = 'active'\n          AND (expires_at IS NULL OR expires_at > ?)\n          AND EXISTS (\n            SELECT 1 FROM intap_artifacts a\n             WHERE a.id = ?\n               AND a.owner_user_id = ?\n               AND a.profile_id = ?\n               AND a.status = 'activated'\n               AND a.activated_at = ?\n          )",
    "UPDATE artifact_activation_intents\n          SET status = 'consumed', consumed_at = ?\n        WHERE intent_hash = ?\n          AND artifact_id = ?\n          AND activation_code_id = ?\n          AND status = 'active'\n          AND revoked_at IS NULL\n          AND expires_at > ?\n          AND EXISTS (\n            SELECT 1 FROM artifact_activation_codes ac\n             WHERE ac.id = ? AND ac.status = 'used' AND ac.used_at = ?\n          )",
    "INSERT INTO artifact_activation_claims\n        (intent_hash, artifact_id, activation_code_id, user_id, profile_id, claim_at, ok)\n       VALUES (?, ?, ?, ?, ?, ?, CASE WHEN EXISTS (\n         SELECT 1\n           FROM intap_artifacts a\n           JOIN artifact_activation_codes ac ON ac.id = ? AND ac.artifact_id = a.id\n           JOIN artifact_activation_intents i ON i.intent_hash = ? AND i.artifact_id = a.id\n          WHERE a.id = ?\n            AND a.owner_user_id = ?\n            AND a.profile_id = ?\n            AND a.status = 'activated'\n            AND a.activated_at = ?\n            AND ac.status = 'used'\n            AND ac.used_at = ?\n            AND i.status = 'consumed'\n            AND i.consumed_at = ?\n       ) THEN 1 ELSE 0 END)"
  ]
}

function loadRaceFixtures(plan,fixture,c2a){
 const r=readJSON(path.join(C2B1,'report.json')),i=readJSON(path.join(C2B1,'intent.json')),d=readJSON(path.join(C2B1,'done.json'))
 need(r.status==='P0_QA_D1_C2B_FIXTURES_PASS'&&r.candidate===SHA&&r.account===ACCOUNT&&r.uuid===QA&&r.name===NAME&&r.schemaHash===HASH&&r.c2aReceiptHash===hash(c2a)&&r.c2aReceiptHash==='24358a6ce3bc8bc4942d5fb5f755af4c96b02773c6b065a8b1a2a720ace82b2f'&&r.fixtureRowsBefore===31&&r.newFixtures===10&&r.fixtureRowsAfter===41&&r.verifiedTables===110&&r.explicitObjects===288&&r.foreignKeyViolations===0&&r.writeBatchesAttempted===1&&r.writeStatements===10&&r.raceTestsExecuted===0&&r.customerRowsCopied===0&&r.productionWrites===0&&r.previewWrites===0&&r.externalSends===0&&r.specialEmailDeferred===true&&!fs.existsSync(path.join(C2B1,'blocked.json')),'C2b fixture receipt mismatch')
 need(i.status==='C2B_FIXTURE_INTENT'&&i.candidate===SHA&&i.account===ACCOUNT&&i.uuid===QA&&i.name===NAME&&i.schemaHash===HASH&&i.c2aReceiptHash===r.c2aReceiptHash&&i.fixtureRowsBefore===31&&i.newFixtures===10&&d.status==='C2B_FIXTURE_BATCH_PASS'&&d.statements===10,'C2b fixture journal mismatch')
 const file=path.join(C2B1,'private-fixtures.json'),stat=fs.lstatSync(file)
 need(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'race fixture file permissions unsafe')
 const g=readJSON(file)
 need(g.candidate===SHA&&g.account===ACCOUNT&&g.uuid===QA&&g.sponsor===fixture.f.sponsor&&g.expiration===fixture.f.expiration&&g.expiration===r.sessionExpiry&&g.specialEmailDeferred===true&&g.rows?.length===10&&hash(JSON.stringify({batch:g.rows.map(insertion)}))===i.bodyHash,'race private fixtures mismatch')
 need(hash(g.physicalActors)===hash(['link','mixed'])&&hash(g.beneficiaryActors)===hash(['racea','raceb']),'actor inventory mismatch')
 for(const k of ['racea','raceb']){
  const u=g.users[k]
  need(u.email==='qa-'+k+'-owner@example.invalid'&&g.rows.some(o=>o.table==='users'&&o.row.id===u.id&&o.row.email===u.email)&&g.rows.some(o=>o.table==='auth_sessions'&&o.row.id===u.sessionId&&o.row.user_id===u.id&&o.row.session_hash===sha(u.raw)&&o.row.expires_at===g.expiration),'race session mismatch')
 }
 const {benefitRace,physicalRace}=g.devices
 need(benefitRace.code==='QATESTABC6'&&physicalRace.code==='QATESTABC7'&&benefitRace.id!==physicalRace.id,'race device mismatch')
 for(const dev of [benefitRace,physicalRace]){
  need(g.rows.some(o=>o.table==='intap_artifacts'&&o.row.id===dev.id&&o.row.public_code===dev.code&&o.row.status==='available')&&g.rows.some(o=>o.table==='artifact_activation_codes'&&o.row.id===dev.activation&&o.row.artifact_id===dev.id&&o.row.status==='active'),'race activation fixture mismatch')
 }
 need(g.rows.some(o=>o.table==='artifact_activation_intents'&&o.row.artifact_id===physicalRace.id&&o.row.activation_code_id===physicalRace.activation&&o.row.intent_hash===sha(g.intent)&&o.row.status==='active'),'race intent mismatch')
 const adds={sponsored_profiles:2,sponsor_members:1,trial_identity_claims:1,artifact_activation_claims:1}
 const counts=fixture.counts.map(x=>({name:x.name,n:x.n+(adds[x.name]??0)+g.rows.filter(o=>o.table===x.name).length}))
 need(counts.reduce((a,x)=>a+x.n,0)===41&&hash(counts.filter(x=>x.n>0))===hash(r.nonemptyTables),'race table counts mismatch')
 return {g,counts,receiptHash:hash(r)}
}
function eq(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function uuid(s){return typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)}
function validateBatch(mode,items,ctx){
 need(items.length===4&&eq(items.map(o=>o.sql),BATCH_SQL[mode]),'unexpected race SQL shape')
 const [a,b,c,d]=items.map(o=>o.params),u=ctx.user.id,dev=ctx.dev
 if(mode==='beneficiary'){
  const pid=a[0]
  need(uuid(pid)&&eq(a,[pid,ctx.sponsor,dev.id,u,'sponsored-v1.1-2026-09-17','QA Synthetic sponsor'])&&eq(b,[u,pid,dev.id])&&eq(c,[u,dev.id])&&eq(d,[dev.activation]),'beneficiary race binding mismatch')
 }else{
  const pid=ctx.profile.id,t=a[2],ih=ctx.intentHash
  need(typeof t==='string'&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/.test(t),'physical claim time invalid')
  need(eq(a,[u,pid,t,t,dev.id,ih,dev.activation,t,pid,u])&&eq(b,[t,dev.activation,dev.id,t,dev.id,u,pid,t])&&eq(c,[t,ih,dev.id,dev.activation,t,dev.activation,t])&&eq(d,[ih,dev.id,dev.activation,u,pid,t,dev.activation,ih,dev.id,u,pid,t,t,t]),'physical race binding mismatch')
 }
}
function barrier(){
 const arrivals=new Set()
 let release,reject,closed=false
 const ready=new Promise((resolve,rej)=>{release=resolve;reject=rej})
 ready.catch(()=>{})
 const timer=setTimeout(()=>abort('both sessions did not reach claim barrier'),90000)
 function abort(reason){
  if(!closed){closed=true;clearTimeout(timer);reject(Error(reason))}
 }
 return {
  arrivals,
  async wait(actor){
   need(!closed&&!arrivals.has(actor),'race barrier closed or duplicate')
   arrivals.add(actor)
   if(arrivals.size===2){closed=true;clearTimeout(timer);release()}
   await ready
  },
  abort
 }
}
function safeConstraint(data){
 const raw=Array.isArray(data.errors)?data.errors.map(x=>String(x.message??'')).join(' '):''
 const m=raw.match(/UNIQUE constraint failed:\s*(?:sponsored_profiles\.(?:artifact_id|user_id)|artifact_activation_claims\.intent_hash)(?:,\s*[a-z_]+\.[a-z_]+)*/i)
 if(m)return m[0]
 const named=raw.match(/\b(?:sponsored_account_already_linked|ux_sponsored_profiles_one_beneficiary_per_user|activation_claim_failed|artifact_activation_claim_failed)\b/i)
 if(named)return named[0]
 // Do not convert a network failure or an unknown SQL error into an expected conflict.
 if(/constraint failed|SQLITE_CONSTRAINT/i.test(raw))return 'D1 explicit constraint failure'
 return null
}
async function execute(plan,fixture,race,app,transport){
 const f=fixture.f,g=race.g,token=credential(),target=BASE+'/'+QA+'/query'
 let requests=0,writeAttempts=0,heartbeatAttempts=0,heartbeatConfirmed=0,journal=false
 const outcomes=[],batchLog=[],failures=[]
 const value=x=>{need(x.results.length===1&&Number.isSafeInteger(Number(x.results[0].n)),'count invalid');return Number(x.results[0].n)}
 async function remote(url,method,body){
  need((method==='GET'&&[PROD,PREVIEW,QA].some(id=>url===BASE+'/'+id)&&body===undefined)||(method==='POST'&&url===target&&typeof body==='string'),'remote target forbidden')
  need(++requests<=300,'request budget exceeded')
  const res=await transport(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON HTTP '+res.status)}
  return {http:res.status,ok:res.ok,data}
 }
 async function read(items,asBatch=false){
  need(items.length>=1&&items.length<=10&&items.every(o=>isRead(o.sql)),'read query guard')
  const body=JSON.stringify(asBatch?{batch:items}:items[0])
  need(Buffer.byteLength(body)<=80000,'read body bound')
  const r=await remote(target,'POST',body)
  need(r.ok&&r.data.success===true,'read HTTP '+r.http+' not confirmed')
  const rows=r.data.result
  need(Array.isArray(rows)&&rows.length===items.length&&rows.every(x=>x.success===true&&Array.isArray(x.results)&&x.meta?.changed_db===false&&x.meta?.rows_written!=null&&Number(x.meta.rows_written)===0),'read metadata not confirmed')
  return rows
 }
 const first=async(sql,...params)=>(await read([wire(sql,params)]))[0].results[0]??null
 const count=async(sql,...params)=>Number((await first(sql,...params))?.n)
 const all=async(sql,...params)=>(await read([wire(sql,params)]))[0].results
 async function verify(expected,extra){
  need(same(await all(SQL),plan.rows),'schema drift')
  need((await all(FK)).length===0,'FK violation')
  let k=0
  for(const group of chunks(plan.tables)){
   for(const x of await read(group.map(o=>wire(countSQL(o))),true))need(value(x)===expected[k++].n,'table count drift')
  }
  need(k===110,'table inventory incomplete')
  for(const group of chunks([...baselineRows(f),...extra]))need((await read(group,true)).every(x=>value(x)===1),'fixture row predicate mismatch')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const r=await remote(BASE+'/'+uuid,'GET')
  need(r.ok&&r.data.success===true&&id(r.data.result)===uuid&&r.data.result.name===name,'database identity mismatch')
 }
 await verify(race.counts,g.rows.map(verification))
 console.log('C2B_RACE_BASELINE_PASS 41 fixtures')
 fs.mkdirSync(JOURNAL,{mode:0o700});journal=true
 save('intent.json',{status:'C2B_RACES_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,fixtureReceiptHash:race.receiptHash,fixtureRowsBefore:41,at:new Date().toISOString()})
 console.log('C2B_RACES_INTENT',JOURNAL)
 function makeActor(mode,key,gate){
  const dev=mode==='beneficiary'?g.devices.benefitRace:g.devices.physicalRace
  const user=mode==='beneficiary'?g.users[key]:f.users[key]
  const session=mode==='beneficiary'?g.rows.find(o=>o.table==='auth_sessions'&&o.row.user_id===user.id)?.row:f.rows.find(o=>o.table==='auth_sessions'&&o.row.user_id===user.id)?.row
  const profile=f.rows.find(o=>o.table==='profiles'&&o.row.user_id===user.id)?.row
  need(session&&session.session_hash===sha(user.raw)&&session.expires_at===f.expiration,'race actor session mismatch')
  const ctx={dev,user,sponsor:f.sponsor,profile,intentHash:sha(g.intent)}
  const map=new WeakMap(),pending=[]
  let batchCalled=false,heartbeatCalled=0,failed=false
  function fail(kind,e){
   failed=true
   failures.push({mode,key,kind,message:String(e?.message??'unknown error').slice(0,200)})
   gate.abort('actor failed before barrier release')
  }
  async function query(items,asBatch=false){
   try{
    if(items.every(o=>isRead(o.sql)))return await read(items,asBatch)
    if(items.length===1&&!asBatch&&items[0].sql===HEARTBEAT_SQL){
     need(journal&&eq(items[0].params,[session.id])&&++heartbeatCalled<=2&&++heartbeatAttempts<=8,'heartbeat guard')
     const n=mode+'-'+key+'-heartbeat-'+heartbeatCalled,body=JSON.stringify(items[0])
     save(n+'-intent.json',{sqlHash:HEARTBEAT_HASH,bodyHash:hash(body),sessionHash:hash(session.id)})
     const r=await remote(target,'POST',body),x=r.data.result
     need(r.ok&&r.data.success===true&&Array.isArray(x)&&x.length===1&&x[0].success===true&&Number(x[0].meta?.changes)===1,'heartbeat outcome ambiguous')
     heartbeatConfirmed++;save(n+'-done.json',{status:'HEARTBEAT_PASS',changes:1})
     return x
    }
    need(journal&&asBatch&&!batchCalled,'unexpected candidate mutation')
    validateBatch(mode,items,ctx)
    batchCalled=true
    const body=JSON.stringify({batch:items}),n=mode+'-'+key+'-batch'
    need(Buffer.byteLength(body)<=80000,'batch body bound')
    save(n+'-intent.json',{mode,actor:key,sqlHashes:items.map(o=>hash(o.sql)),bodyHash:hash(body),at:new Date().toISOString()})
    await gate.wait(key)
    need(++writeAttempts<=4,'race write budget exceeded')
    save(n+'-submitted.json',{at:new Date().toISOString()})
    const r=await remote(target,'POST',body)
    if(!r.ok||r.data.success!==true){
     const constraint=safeConstraint(r.data)
     need(constraint&&[200,400,409,500].includes(r.http),'ambiguous D1 batch HTTP '+r.http)
     const out={mode,actor:key,status:'EXPLICIT_CONSTRAINT',http:r.http,constraint}
     batchLog.push(out);save(n+'-done.json',out)
     // Pass the actual recognized constraint to the candidate, not an invented conflict.
     throw Object.assign(Error(constraint),{confirmedConstraint:true})
    }
    const x=r.data.result
    need(Array.isArray(x)&&x.length===4&&x.every(o=>o.success===true&&Array.isArray(o.results)&&o.meta?.changes!=null&&Number.isInteger(Number(o.meta.changes))&&Number(o.meta.changes)>=0&&Number(o.meta.changes)<=20),'unconfirmed batch metadata')
    const out={mode,actor:key,status:'BATCH_RETURNED',http:r.http,changes:x.map(o=>Number(o.meta.changes))}
    batchLog.push(out);save(n+'-done.json',out)
    return x
   }catch(e){if(!e.confirmedConstraint)fail('query',e);throw e}
  }
  function runStmt(data){
   const task=query([data]).then(r=>r[0])
   if(data.sql===HEARTBEAT_SQL){pending.push(task);task.catch(()=>{})}
   return task
  }
  const DB=Object.freeze({
   prepare(sql){
    const make=args=>{
     let data
     try{data=wire(sql,args)}catch(e){fail('bind',e);throw e}
     const stmt=Object.freeze({
      bind(...v){return make(v)},
      async first(col){need(isRead(data.sql),'first is read only');const x=(await query([data]))[0].results[0]??null;return col?(x?.[col]??null):x},
      async all(){need(isRead(data.sql),'all is read only');return (await query([data]))[0]},
      run(){return runStmt(data)}
     })
     map.set(stmt,data);return stmt
    }
    const stmt=Object.freeze({bind(...v){return make(v)},async first(col){return make([]).first(col)},async all(){return make([]).all()},async run(){return make([]).run()}})
    if(!sql.includes('?'))map.set(stmt,wire(sql,[]))
    return stmt
   },
   async batch(stmts){need(Array.isArray(stmts)&&stmts.every(s=>map.has(s)),'invalid batch statements');return query(stmts.map(s=>map.get(s)),true)}
  })
  const env=Object.freeze({ENVIRONMENT:'preview',APP_URL:'https://qa.invalid',WEB_URL:'https://qa.invalid',API_URL:'https://qa.invalid',DB,ADMIN_EMAILS:''})
  async function run(){
   let status=null,code=null,ok=false,profileId=null
   const route=mode==='beneficiary'?'/api/v1/me/sponsored-profile/claim':'/api/v1/me/artifacts/scan/confirm'
   const cookie='intap_preview_session_id='+user.raw+(mode==='physical'?'; intap_preview_scan_activation_v2='+g.intent:'')
   try{
    const response=await app.fetch(new Request('https://qa.invalid'+route,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({public_code:dev.code,confirm_account:true,confirm_email:user.email,consent_accepted:true,consent_version:'sponsored-v1.1-2026-09-17'})}),env)
    status=response.status
    const j=await response.json()
    ok=j.ok===true
    code=typeof j.code==='string'&&/^[a-z_]{1,80}$/.test(j.code)?j.code:null
    profileId=mode==='beneficiary'?j.data?.id:j.data?.profile_id
   }catch(e){fail('route',e)}
   finally{
    if(!batchCalled)gate.abort('actor finished without reaching batch')
    const settled=await Promise.allSettled(pending)
    if(settled.some(x=>x.status==='rejected'))failed=true
   }
   const result={mode,actor:key,status,code,ok,batchReached:batchCalled,adapterFailed:failed}
   outcomes.push(result);save(mode+'-'+key+'-response.json',result)
   console.log('C2B_RESPONSE',JSON.stringify(result))
   return {result,profileId,ctx}
  }
  return {run}
 }
 let counts=race.counts.map(x=>({...x})),currentRows=g.rows.map(o=>({table:o.table,row:{...o.row}})),extra=[]
 async function runRace(mode,keys){
  const gate=barrier(),actors=keys.map(k=>makeActor(mode,k,gate))
  const prevWrites=writeAttempts
  const result=await Promise.all(actors.map(a=>a.run()))
  need(gate.arrivals.size===2&&writeAttempts-prevWrites===2,'race not demonstrated at both batch submissions')
  const dev=result[0].ctx.dev,owner=await first('SELECT owner_user_id,profile_id,status FROM intap_artifacts WHERE id=?',dev.id)
  const winner=result.find(x=>x.ctx.user.id===owner?.owner_user_id),loser=result.find(x=>x!==winner)
  const code=await first('SELECT status FROM artifact_activation_codes WHERE id=?',dev.activation)
  let state={mode,ownerActor:winner?.result.actor??null,deviceActivated:owner?.status==='activated',codeUsed:code?.status==='used',bothReached:true,submittedBatches:2}
  if(mode==='beneficiary'){
   const rows=await all('SELECT id,user_id,consent_version FROM sponsored_profiles WHERE artifact_id=?',dev.id)
   const link=await first('SELECT beneficiary_user_id,sponsored_profile_id,status FROM sponsor_artifacts WHERE artifact_id=?',dev.id)
   state={...state,profileCount:rows.length,profileMatches:!!winner&&rows.length===1&&rows[0].user_id===winner.ctx.user.id&&rows[0].id===link?.sponsored_profile_id&&link?.beneficiary_user_id===winner.ctx.user.id&&link?.status==='activated'&&rows[0].consent_version==='sponsored-v1.1-2026-09-17',responseProfileMatches:!!winner&&rows.length===1&&rows[0].id===winner.profileId}
   save(mode+'-state.json',state);console.log('C2B_STATE',JSON.stringify(state))
   need(winner&&state.deviceActivated&&state.codeUsed&&state.profileMatches&&state.responseProfileMatches,'beneficiary ownership or atomicity mismatch')
   for(const o of currentRows){
    if(o.table==='intap_artifacts'&&o.row.id===dev.id)Object.assign(o.row,{status:'activated',owner_user_id:winner.ctx.user.id})
    if(o.table==='artifact_activation_codes'&&o.row.id===dev.activation)o.row.status='used'
    if(o.table==='sponsor_artifacts'&&o.row.artifact_id===dev.id)Object.assign(o.row,{status:'activated',beneficiary_user_id:winner.ctx.user.id,sponsored_profile_id:rows[0].id})
   }
   extra.push(wire("SELECT COUNT(*) n FROM sponsored_profiles WHERE id=? AND artifact_id=? AND user_id=? AND sponsor_id=? AND profile_role='beneficiary' AND status='draft'",[rows[0].id,dev.id,winner.ctx.user.id,f.sponsor]))
   counts.find(x=>x.name==='sponsored_profiles').n++
  }else{
   const claims=await all('SELECT user_id,profile_id,ok FROM artifact_activation_claims WHERE artifact_id=?',dev.id)
   const intent=await first('SELECT status FROM artifact_activation_intents WHERE artifact_id=?',dev.id)
   state={...state,claimCount:claims.length,intentConsumed:intent?.status==='consumed',claimMatches:!!winner&&claims.length===1&&Number(claims[0].ok)===1&&claims[0].user_id===winner.ctx.user.id&&claims[0].profile_id===winner.ctx.profile.id&&owner?.profile_id===winner.ctx.profile.id,responseProfileMatches:!!winner&&winner.profileId===winner.ctx.profile.id}
   save(mode+'-state.json',state);console.log('C2B_STATE',JSON.stringify(state))
   need(winner&&state.deviceActivated&&state.codeUsed&&state.intentConsumed&&state.claimMatches&&state.responseProfileMatches,'physical ownership or atomicity mismatch')
   for(const o of currentRows){
    if(o.table==='intap_artifacts'&&o.row.id===dev.id)Object.assign(o.row,{status:'activated',owner_user_id:winner.ctx.user.id,profile_id:winner.ctx.profile.id})
    if(o.table==='artifact_activation_codes'&&o.row.id===dev.activation)o.row.status='used'
    if(o.table==='artifact_activation_intents'&&o.row.artifact_id===dev.id)o.row.status='consumed'
   }
   extra.push(wire('SELECT COUNT(*) n FROM artifact_activation_claims WHERE artifact_id=? AND activation_code_id=? AND intent_hash=? AND user_id=? AND profile_id=? AND ok=1',[dev.id,dev.activation,sha(g.intent),winner.ctx.user.id,winner.ctx.profile.id]))
   counts.find(x=>x.name==='artifact_activation_claims').n++
  }
  await verify(counts,[...currentRows.map(verification),...extra])
  need(!result.some(x=>x.result.adapterFailed),'race adapter failure; outcome not certified')
  need(winner.result.status===201&&winner.result.ok===true&&loser?.result.status===409&&loser.result.ok===false,'concurrency HTTP gate failed: '+result.map(x=>x.result.actor+'='+x.result.status).join(', '))
  const records=batchLog.filter(x=>x.mode===mode)
  need(records.length===2&&records.some(x=>x.actor===winner.result.actor&&x.status==='BATCH_RETURNED'&&x.changes.every(n=>n===1))&&records.some(x=>x.actor===loser.result.actor&&x.status==='EXPLICIT_CONSTRAINT'),'atomic winner/loser batch evidence missing')
  console.log('PASS',mode,'race',winner.result.actor+'=201',loser.result.actor+'=409')
  return state
 }
 try{
  const beneficiary=await runRace('beneficiary',g.beneficiaryActors)
  const physical=await runRace('physical',g.physicalActors)
  need(failures.length===0&&writeAttempts===4&&heartbeatAttempts===heartbeatConfirmed&&counts.reduce((a,x)=>a+x.n,0)===43,'race final accounting mismatch')
  const report={status:'P0_QA_D1_C2B_RACES_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,fixtureReceiptHash:race.receiptHash,races:2,outcomes,batches:batchLog,states:[beneficiary,physical],fixtureRowsBefore:41,fixtureRowsAfter:43,verifiedTables:110,foreignKeyViolations:0,writeAttempts,heartbeatAttempts,heartbeatConfirmed,requests,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,specialEmailDeferred:true,limitations:['Local exact candidate with REST-backed D1, not native Worker','Two sessions synchronized before submitting real D1 claim batches; no assumption about Cloudflare internal scheduling'],createdAt:new Date().toISOString()}
  save('report.json',report);console.log(JSON.stringify(report,null,2));console.log('RECEIPT',path.join(JOURNAL,'report.json'));console.log(report.status+' — stop before special identity')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',outcomes,batchLog,failures,writeAttempts,heartbeatAttempts,heartbeatConfirmed,reason:String(e?.message??'unknown error'),at:new Date().toISOString()})
  throw Error('C2b requires reconciliation; no retry; '+String(e?.message??'unknown error')+'; '+JOURNAL)
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--preflight')||(args.length===2&&args[0]==='--verify-races'&&args[1]==='AUTORIZO PRUEBAS CONCURRENCIA kawvo-p0-qa-db'),'invalid mode or authorization')
 need(!fs.existsSync(JOURNAL),'C2b race journal exists; reconcile, no retry')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',SHA+'^{commit}')===SHA,'candidate absent')
 need(git('hash-object','package-lock.json')===git('rev-parse',SHA+':package-lock.json'),'local lockfile mismatch')
 selfTest()
 assert.deepEqual(wire("SELECT '?' AS a,?, ?,?",['x',null,2]),{sql:"SELECT '?' AS a,?, NULL,CAST(? AS INTEGER)",params:['x','2']})
 assert.throws(()=>wire('SELECT 1; DELETE FROM users'))
 assert.equal(safeConstraint({errors:[{message:'UNIQUE constraint failed: sponsored_profiles.artifact_id'}]}),'UNIQUE constraint failed: sponsored_profiles.artifact_id')
 assert.equal(safeConstraint({errors:[{message:'timeout'}]}),null)
 const test=barrier();const p1=test.wait('a');need(test.arrivals.size===1,'barrier test 1');const p2=test.wait('b');await Promise.all([p1,p2]);need(test.arrivals.size===2,'barrier test 2')
 const plan=load();verifySchemaReceipt();verifyC1()
 const reconciled=reconcileReceipt(),fixture=loadFixtures(plan),c2a=verifyC2a(reconciled),race=loadRaceFixtures(plan,fixture,c2a)
 const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
 need(Number.isFinite(free)&&free>=4*1024*1024,'minimum 4 GiB free')
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),gitDir=path.join(root,'.git')
 need(fs.statSync(gitDir).isDirectory(),'ordinary repository required')
 const work=fs.mkdtempSync(path.join(gitDir,'p0-c2b-races-')),transport=globalThis.fetch.bind(globalThis)
 try{
  const archive=execFileSync('git',['archive',SHA,'api/src','shared'],{cwd:root,maxBuffer:64*1024*1024})
  execFileSync('tar',['-xf','-','-C',work],{input:archive})
  for(const [mode,file] of [['beneficiary','api/src/sponsored-consent-claim.ts'],['physical','api/src/scan-to-claim.ts']]){
   const src=fs.readFileSync(path.join(work,file),'utf8')
   need(BATCH_SQL[mode].length===4&&BATCH_SQL[mode].every(q=>src.includes(q)),'candidate SQL literal mismatch')
  }
  const bundle=path.join(work,'worker.mjs')
  await esbuild.build({absWorkingDir:work,entryPoints:[path.join(work,'api/src/preview-free-entry.ts')],bundle:true,platform:'node',format:'esm',target:'node20',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
  globalThis.fetch=async()=>{throw Error('NETWORK_BLOCKED_IN_C2B')}
  const {default:app}=await import(pathToFileURL(bundle).href)
  need(typeof app.fetch==='function','candidate app unavailable')
  console.log('P0_QA_D1_C2B_RACES_PREFLIGHT_PASS')
  if(args[0]==='--verify-races'){
   const original=console.error
   console.error=()=>{console.log('CANDIDATE_ERROR_REDACTED')}
   try{await execute(plan,fixture,race,app,transport)}finally{console.error=original}
  }
 }finally{fs.rmSync(work,{recursive:true,force:true})}
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
