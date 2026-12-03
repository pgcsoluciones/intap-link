// C2b-R1 fixture preparation: preserve reconciled 42 rows, add 7 fresh synthetic rows only.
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

function raceJournal(race){
 const i=readJSON(path.join(JOURNAL,'intent.json')),b=readJSON(path.join(JOURNAL,'blocked.json')),state=readJSON(path.join(JOURNAL,'beneficiary-state.json'))
 need(i.status==='C2B_RACES_INTENT'&&i.candidate===SHA&&i.account===ACCOUNT&&i.uuid===QA&&i.name===NAME&&i.schemaHash===HASH&&i.fixtureReceiptHash===race.receiptHash&&i.fixtureRowsBefore===41,'race intent mismatch')
 need(b.status==='BLOCKED_RECONCILE_NO_RETRY'&&b.reason==='concurrency HTTP gate failed: racea=500, raceb=201'&&b.writeAttempts===2&&b.failures?.length===0&&b.outcomes?.length===2&&b.batchLog?.length===2&&b.heartbeatAttempts===b.heartbeatConfirmed,'unexpected blocked outcome')
 need(!fs.existsSync(path.join(JOURNAL,'report.json'))&&!fs.readdirSync(JOURNAL).some(n=>n.startsWith('physical-')),'unexpected physical execution or pass receipt')
 for(const actor of ['racea','raceb']){
  const result=readJSON(path.join(JOURNAL,'beneficiary-'+actor+'-response.json')),intent=readJSON(path.join(JOURNAL,'beneficiary-'+actor+'-batch-intent.json')),done=readJSON(path.join(JOURNAL,'beneficiary-'+actor+'-batch-done.json')),submitted=readJSON(path.join(JOURNAL,'beneficiary-'+actor+'-batch-submitted.json'))
  need(result.actor===actor&&result.mode==='beneficiary'&&result.status===(actor==='racea'?500:201)&&result.ok===(actor==='raceb')&&result.batchReached===true&&result.adapterFailed===false&&hash(result)===hash(b.outcomes.find(x=>x.actor===actor)),'race response mismatch')
  need(intent.mode==='beneficiary'&&intent.actor===actor&&hash(intent.sqlHashes)===hash(BATCH_SQL.beneficiary.map(hash))&&typeof intent.bodyHash==='string'&&typeof submitted.at==='string'&&hash(done)===hash(b.batchLog.find(x=>x.actor===actor)),'batch receipt mismatch')
  if(actor==='raceb')need(done.status==='BATCH_RETURNED'&&done.changes?.length===4&&done.changes.every(n=>n===1),'winner metadata mismatch')
  else need(done.status==='EXPLICIT_CONSTRAINT'&&typeof done.constraint==='string','loser constraint not confirmed')
 }
 need(state.mode==='beneficiary'&&state.ownerActor==='raceb'&&state.deviceActivated===true&&state.codeUsed===true&&state.bothReached===true&&state.submittedBatches===2&&state.profileCount===1&&state.profileMatches===true&&state.responseProfileMatches===true,'recorded state mismatch')
 const heartbeatFiles=fs.readdirSync(JOURNAL).filter(n=>/^beneficiary-race[ab]-heartbeat-\d+-intent\.json$/.test(n))
 need(heartbeatFiles.length===b.heartbeatAttempts,'heartbeat intent count mismatch')
 for(const n of heartbeatFiles){
  const h=readJSON(path.join(JOURNAL,n)),done=readJSON(path.join(JOURNAL,n.replace('-intent.json','-done.json'))),actor=n.includes('racea')?'racea':'raceb'
  need(h.sqlHash===HEARTBEAT_HASH&&h.sessionHash===hash(race.g.users[actor].sessionId)&&done.status==='HEARTBEAT_PASS'&&done.changes===1,'heartbeat journal mismatch')
 }
 const files=fs.readdirSync(JOURNAL).sort()
 const digest=hash(files.map(n=>({name:n,sha256:createHash('sha256').update(fs.readFileSync(path.join(JOURNAL,n))).digest('hex')})))
 return {digest,constraint:b.batchLog.find(x=>x.actor==='racea').constraint,loserHttp:b.batchLog.find(x=>x.actor==='racea').http,heartbeatConfirmed:b.heartbeatConfirmed}
}

const FIXED='6f683817d9d934b7bfec9d783bd7f37eb880d4bd'
const R1=path.join(ROOT,'p0-qa-d1-c2b-r1-fixtures-journal')
const RECON_B=path.join(ROOT,'p0-qa-d1-c2b-reconcile-Hcc3k1','report.json')
const BLOCK_HASH='5879e9f40b900d04573db1f25719e670210b8e9d0e6c071325e8e92dd7d1c58b'
const saveR1=(file,value)=>fs.writeFileSync(path.join(R1,file),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'})
function verifyReconciliation(race,j){
 const r=readJSON(RECON_B)
 need(r.status==='P0_QA_D1_C2B_RACE_RECONCILED'&&r.candidate===SHA&&r.account===ACCOUNT&&r.uuid===QA&&r.name===NAME&&r.schemaHash===HASH&&r.fixtureReceiptHash===race.receiptHash&&r.fixtureReceiptHash==='4f8fc0cb92465d1b203349f94b073a6d1010fa9e35b18118e7a379e78150dab8'&&r.blockedJournalHash===j.digest&&j.digest===BLOCK_HASH&&r.fixtureRows===42&&r.verifiedTables===110&&r.verifiedPredicates===48&&r.foreignKeyViolations===0&&r.winningActor==='raceb'&&r.losingActor==='racea'&&r.winnerHttp===201&&r.loserHttp===500&&r.loserD1Http===400&&j.loserHttp===400&&r.loserConstraint===j.constraint&&j.constraint==='UNIQUE constraint failed: sponsored_profiles.artifact_id'&&r.confirmedDeviceUnique===true&&r.beneficiaryProfiles===1&&r.loserProfiles===0&&r.physicalDeviceUnclaimed===true&&r.physicalIntentActive===true&&r.physicalActivationActive===true&&r.priorHeartbeatConfirmed===2&&j.heartbeatConfirmed===2&&r.remoteWriteAttempts===0&&r.productionWrites===0&&r.previewWrites===0&&r.externalSends===0,'C2b reconciliation receipt mismatch')
 return r
}
function r1Fixtures(f,race){
 const rows=[],users={}
 const add=(table,row)=>rows.push({table,row})
 const expiration=f.expiration
 need(Date.parse(expiration.replace(' ','T')+'Z')>Date.now()+3600000,'synthetic sessions expire too soon')
 for(const key of ['r1a','r1b']){
  const id=randomUUID(),raw='synthetic-'+randomBytes(32).toString('hex'),sessionId=randomUUID(),email='qa-'+key+'-owner@example.invalid'
  add('users',{id,email})
  add('auth_sessions',{id:sessionId,user_id:id,session_hash:sha(raw),expires_at:expiration})
  users[key]={id,email,raw,sessionId}
 }
 const id=randomUUID(),activation=randomUUID(),activationRaw='synthetic-'+randomBytes(32).toString('hex'),code='QATESTABC8'
 need(![...Object.values(f.devices),...Object.values(race.g.devices)].some(d=>d.code===code),'fresh device code collision')
 add('intap_artifacts',{id,public_code:code,product_type:'keychain',status:'available'})
 add('artifact_activation_codes',{id:activation,artifact_id:id,activation_code_hash:sha(activationRaw),status:'active'})
 add('sponsor_artifacts',{sponsor_id:f.sponsor,artifact_id:id,artifact_role:'beneficiary',status:'available'})
 need(rows.length===7&&rows.filter(x=>x.table==='users').length===2,'R1 fixture inventory mismatch')
 return {rows,users,device:{id,activation,activationRaw,code},sponsor:f.sponsor,expiration,actors:['r1a','r1b'],specialEmailDeferred:true}
}
async function seedR1(plan,fixture,race,j,rec,g1){
 const f=fixture.f,g=race.g,dev=g.devices.benefitRace,physical=g.devices.physicalRace,w=g.users.raceb,l=g.users.racea
 const before=race.counts.map(x=>({name:x.name,n:x.n+(x.name==='sponsored_profiles'?1:0)}))
 const after=before.map(x=>({name:x.name,n:x.n+g1.rows.filter(o=>o.table===x.name).length}))
 need(before.reduce((a,x)=>a+x.n,0)===42&&after.reduce((a,x)=>a+x.n,0)===49,'expected fixture totals mismatch')
 const schema=JSON.stringify({sql:SQL}),fk=JSON.stringify({sql:FK})
 const countGroups=chunks(plan.tables),countBodies=countGroups.map(group=>JSON.stringify({batch:group.map(o=>({sql:countSQL(o)}))}))
 const rows=g.rows.map(o=>({table:o.table,row:{...o.row}}))
 for(const o of rows){
  if(o.table==='intap_artifacts'&&o.row.id===dev.id)Object.assign(o.row,{status:'activated',owner_user_id:w.id})
  if(o.table==='artifact_activation_codes'&&o.row.id===dev.activation)o.row.status='used'
  if(o.table==='sponsor_artifacts'&&o.row.artifact_id===dev.id)Object.assign(o.row,{status:'activated',beneficiary_user_id:w.id})
 }
 const checks=[
  ...baselineRows(f),
  ...rows.map(verification),
  {sql:"SELECT COUNT(*) AS n FROM sponsored_profiles p JOIN sponsor_artifacts a ON a.sponsored_profile_id=p.id AND a.artifact_id=p.artifact_id WHERE p.artifact_id=? AND p.user_id=? AND p.sponsor_id=? AND p.profile_role='beneficiary' AND p.status='draft' AND p.consent_version='sponsored-v1.1-2026-09-17' AND a.beneficiary_user_id=p.user_id AND a.status='activated'",params:[dev.id,w.id,f.sponsor]},
  {sql:'SELECT COUNT(*) AS n FROM sponsored_profiles WHERE artifact_id=?',params:[dev.id]},
  {sql:'SELECT COUNT(*) AS n FROM sponsored_profiles WHERE user_id=?',params:[l.id]},
  {sql:"SELECT COUNT(*) AS n FROM intap_artifacts WHERE id=? AND status='available' AND owner_user_id IS NULL AND profile_id IS NULL",params:[physical.id]},
  {sql:'SELECT COUNT(*) AS n FROM artifact_activation_claims WHERE artifact_id=?',params:[physical.id]},
  {sql:"SELECT COUNT(*) AS n FROM artifact_activation_intents WHERE artifact_id=? AND status='active' AND revoked_at IS NULL AND expires_at>datetime('now')",params:[physical.id]},
  {sql:"SELECT COUNT(*) AS n FROM artifact_activation_codes WHERE id=? AND artifact_id=? AND status='active' AND (expires_at IS NULL OR expires_at>datetime('now'))",params:[physical.activation,physical.id]}
 ]
 const desired=[...Array(41).fill(1),1,1,0,1,0,1,1]
 need(checks.length===48&&desired.length===48,'preserved predicates mismatch')
 const groups=chunks(checks),bodies=groups.map(group=>JSON.stringify({batch:group}))
 const newBody=JSON.stringify({batch:g1.rows.map(verification)})
 const writeBody=JSON.stringify({batch:g1.rows.map(insertion)})
 need(Buffer.byteLength(writeBody)<80000,'batch size bound')
 const reads=new Set([schema,fk,...countBodies,...bodies,newBody]),allowed=new Set([...reads,writeBody]),token=credential()
 let requests=0,writeAttempted=false,journal=false
 async function call(url,method='GET',body){
  need(guard(url,method,body,allowed),'remote query outside QA allowlist')
  need(++requests<=65,'request limit')
  if(method==='POST'&&!reads.has(body)){
   need(journal&&!writeAttempted&&body===writeBody,'unexpected or repeated write')
   writeAttempted=true
  }
  const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON HTTP '+res.status)}
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; operation not confirmed')
  return data.result
 }
 const query=b=>call(BASE+'/'+QA+'/query','POST',b)
 async function read(body,n){
  const r=await query(body)
  need(Array.isArray(r)&&r.length===n&&r.every(x=>x.success===true&&Array.isArray(x.results)&&x.meta?.changed_db===false&&x.meta?.rows_written!=null&&Number(x.meta.rows_written)===0),'read-only metadata mismatch')
  return r
 }
 function value(x){
  need(x.results.length===1&&x.results[0].n!=null&&Number.isSafeInteger(Number(x.results[0].n)),'invalid count')
  return Number(x.results[0].n)
 }
 async function baseline(counts,withNew){
  need(same((await read(schema,1))[0].results,plan.rows),'schema drift')
  need((await read(fk,1))[0].results.length===0,'FK violation')
  let k=0
  for(let n=0;n<countBodies.length;n++)for(const x of await read(countBodies[n],countGroups[n].length))need(value(x)===counts[k++].n,'table count mismatch')
  need(k===110,'incomplete table counts')
  k=0
  for(let n=0;n<bodies.length;n++)for(const x of await read(bodies[n],groups[n].length))need(value(x)===desired[k++],'preserved predicate mismatch at '+(k-1))
  need(k===48,'incomplete preserved predicates')
  if(withNew)need((await read(newBody,7)).every(x=>value(x)===1),'new fixtures not verified')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await call(BASE+'/'+uuid)
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 await baseline(before,false)
 console.log('C2B_R1_FIXTURE_BASELINE_PASS 42 preserved synthetic rows')
 fs.mkdirSync(R1,{mode:0o700})
 saveR1('private-fixtures.json',{candidate:FIXED,parentCandidate:SHA,account:ACCOUNT,uuid:QA,...g1})
 saveR1('intent.json',{status:'C2B_R1_FIXTURE_INTENT',candidate:FIXED,parentCandidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,blockedJournalHash:j.digest,reconciliationHash:hash(rec),fixtureReceiptHash:race.receiptHash,fixtureRowsBefore:42,newFixtures:7,bodyHash:hash(writeBody),at:new Date().toISOString()})
 journal=true
 console.log('C2B_R1_FIXTURE_INTENT',R1)
 try{
  const r=await query(writeBody)
  need(Array.isArray(r)&&r.length===7&&r.every(x=>x.success===true&&x.meta?.changes!=null&&Number(x.meta.changes)===1),'fixture batch outcome not confirmed')
  saveR1('done.json',{status:'C2B_R1_FIXTURE_BATCH_PASS',statements:7})
  await baseline(after,true)
  const report={status:'P0_QA_D1_C2B_R1_FIXTURES_PASS',candidate:FIXED,parentCandidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,blockedJournalHash:j.digest,reconciliationHash:hash(rec),fixtureReceiptHash:race.receiptHash,fixtureRowsBefore:42,newFixtures:7,fixtureRowsAfter:49,verifiedTables:110,verifiedPreservedPredicates:48,foreignKeyViolations:0,writeBatchesAttempted:1,writeStatements:7,requests,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,sessionExpiry:g1.expiration,specialEmailDeferred:true,physicalFixturePreserved:true,raceTestsExecuted:0,nonemptyTables:after.filter(x=>x.n>0),createdAt:new Date().toISOString()}
  saveR1('report.json',report)
  console.log(JSON.stringify(report,null,2));console.log('RECEIPT',path.join(R1,'report.json'));console.log(report.status+' — stop before races')
 }catch(e){
  saveR1('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',writeAttempted,reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('R1 fixture reconciliation required; no retry; see '+R1)
 }
}
try{
 const a=process.argv.slice(2)
 need(a.length===2&&a[0]==='--seed-r1-fixtures'&&a[1]==='AUTORIZO FIXTURES C2B R1 kawvo-p0-qa-db','invalid mode or authorization')
 need(!fs.existsSync(R1),'R1 fixture journal exists; reconcile, no retry')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',SHA+'^{commit}')===SHA&&git('rev-parse',FIXED+'^{commit}')===FIXED&&git('rev-parse',FIXED+'^')===SHA,'candidate chain mismatch')
 need(git('rev-parse',FIXED+':api/src/sponsored-consent-claim.ts')==='0941e28e61d360e0d660ccbcd995799a2eb69005'&&git('rev-parse',FIXED+':scripts/test-p0-worker-negative.mjs')==='1b3792caf5b515d91b6feb2b7823ccc2e7d872c7','candidate blob mismatch')
 need(git('diff','--name-only',SHA,FIXED)==='api/src/sponsored-consent-claim.ts\nscripts/test-p0-worker-negative.mjs','unexpected candidate changes')
 need(git('hash-object','package-lock.json')===git('rev-parse',FIXED+':package-lock.json'),'lockfile mismatch')
 selfTest()
 const plan=load();verifySchemaReceipt();verifyC1()
 const prior=reconcileReceipt(),fixture=loadFixtures(plan),c2a=verifyC2a(prior),race=loadRaceFixtures(plan,fixture,c2a),j=raceJournal(race),rec=verifyReconciliation(race,j),g1=r1Fixtures(fixture.f,race)
 const b=JSON.stringify({batch:g1.rows.map(insertion)})
 assert.equal(guard(BASE+'/'+QA+'/query','POST',b,new Set([b])),true)
 assert.equal(guard(BASE+'/'+PROD+'/query','POST',b,new Set([b])),false)
 assert.equal(guard(BASE+'/'+PREVIEW+'/query','POST',b,new Set([b])),false)
 console.log('P0_QA_D1_C2B_R1_FIXTURES_PREFLIGHT_PASS')
 await seedR1(plan,fixture,race,j,rec,g1)
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
