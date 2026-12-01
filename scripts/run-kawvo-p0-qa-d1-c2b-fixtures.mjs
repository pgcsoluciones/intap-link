// C2b.1: only seed bounded, new synthetic concurrency fixtures after verified C2a PASS.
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
const JOURNAL=path.join(ROOT,'p0-qa-d1-c2b-fixtures-journal')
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
function newFixtures(f){
 const rows=[],users={},devices={}
 const add=(table,row)=>rows.push({table,row})
 // Reuse the already-authorized QA lifetime; no extension of existing sessions.
 const expiration=f.expiration
 for(const key of ['racea','raceb']){
  const id=randomUUID(),raw=secret(),sessionId=randomUUID(),email='qa-'+key+'-owner@example.invalid'
  add('users',{id,email})
  add('auth_sessions',{id:sessionId,user_id:id,session_hash:sha(raw),expires_at:expiration})
  users[key]={id,email,raw,sessionId}
 }
 for(const [key,code,role] of [['benefitRace','QATESTABC6','beneficiary'],['physicalRace','QATESTABC7',null]]){
  const id=randomUUID(),activation=randomUUID(),activationRaw=secret()
  add('intap_artifacts',{id,public_code:code,product_type:'keychain',status:'available'})
  add('artifact_activation_codes',{id:activation,artifact_id:id,activation_code_hash:sha(activationRaw),status:'active'})
  if(role)add('sponsor_artifacts',{sponsor_id:f.sponsor,artifact_id:id,artifact_role:role,status:'available'})
  devices[key]={id,activation,code,activationRaw}
 }
 const intent=secret()
 add('artifact_activation_intents',{id:randomUUID(),intent_hash:sha(intent),artifact_id:devices.physicalRace.id,activation_code_id:devices.physicalRace.activation,status:'active',expires_at:expiration})
 need(rows.length===10&&rows.filter(o=>o.table==='users').every(o=>/^qa-race[ab]-owner@example\.invalid$/.test(o.row.email)),'new fixture inventory mismatch')
 need(new Set(Object.values(devices).map(o=>o.code)).size===2&&Object.values(devices).every(o=>!Object.values(f.devices).some(d=>d.code===o.code)),'device code collision')
 return {rows,users,devices,intent,expiration,sponsor:f.sponsor,physicalActors:['link','mixed'],beneficiaryActors:['racea','raceb'],specialEmailDeferred:true}
}
async function seed(plan,fixture,c2a,g){
 const beforeAdd={sponsored_profiles:2,sponsor_members:1,trial_identity_claims:1,artifact_activation_claims:1}
 const before=fixture.counts.map(x=>({name:x.name,n:x.n+(beforeAdd[x.name]??0)}))
 const after=before.map(x=>({name:x.name,n:x.n+g.rows.filter(o=>o.table===x.name).length}))
 need(before.reduce((a,x)=>a+x.n,0)===31&&after.reduce((a,x)=>a+x.n,0)===41,'fixture totals differ')
 const schema=JSON.stringify({sql:SQL}),fk=JSON.stringify({sql:FK})
 const countBodies=chunks(plan.tables).map(gr=>JSON.stringify({batch:gr.map(o=>({sql:countSQL(o)}))}))
 const oldBodies=chunks(baselineRows(fixture.f)).map(gr=>JSON.stringify({batch:gr}))
 const newBody=JSON.stringify({batch:g.rows.map(verification)})
 const writeBody=JSON.stringify({batch:g.rows.map(insertion)})
 need(Buffer.byteLength(writeBody)<80000,'write size bound')
 const reads=new Set([schema,fk,...countBodies,...oldBodies,newBody]),allowed=new Set([...reads,writeBody])
 const token=credential()
 let requests=0,writeAttempted=false,journal=false
 async function request(url,method='GET',body){
  need(guard(url,method,body,allowed),'request outside QA allowlist')
  need(++requests<=70,'request budget exceeded')
  if(method==='POST'&&!reads.has(body)){
   need(body===writeBody&&journal&&!writeAttempted,'unexpected or repeated fixture write')
   writeAttempted=true
  }
  const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON; HTTP '+res.status)}
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; operation not confirmed')
  return data.result
 }
 const query=b=>request(BASE+'/'+QA+'/query','POST',b)
 async function read(b,n){
  const r=await query(b)
  need(Array.isArray(r)&&r.length===n&&r.every(x=>x.success===true&&x.meta?.changed_db===false&&x.meta?.rows_written!=null&&Number(x.meta.rows_written)===0&&Array.isArray(x.results)),'read result unverified')
  return r
 }
 function value(r){
  need(r.results.length===1&&r.results[0].n!=null&&Number.isSafeInteger(Number(r.results[0].n))&&Number(r.results[0].n)>=0,'invalid count')
  return Number(r.results[0].n)
 }
 async function baseline(counts,withNew){
  need(same((await read(schema,1))[0].results,plan.rows),'schema drift')
  need((await read(fk,1))[0].results.length===0,'FK violation')
  let k=0
  for(const b of countBodies){
   const r=await read(b,JSON.parse(b).batch.length)
   for(const x of r)need(value(x)===counts[k++].n,'unexpected table count')
  }
  need(k===110,'incomplete table inventory')
  for(const b of oldBodies){
   const r=await read(b,JSON.parse(b).batch.length)
   need(r.every(x=>value(x)===1),'C2a preserved row mismatch')
  }
  if(withNew)need((await read(newBody,10)).every(x=>value(x)===1),'new fixture verification failed')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await request(BASE+'/'+uuid)
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 await baseline(before,false)
 console.log('C2B_FIXTURE_BASELINE_PASS',31,'preserved synthetic rows')
 fs.mkdirSync(JOURNAL,{mode:0o700})
 save('private-fixtures.json',{candidate:SHA,account:ACCOUNT,uuid:QA,...g})
 save('intent.json',{status:'C2B_FIXTURE_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,c2aReceiptHash:hash(c2a),fixtureRowsBefore:31,newFixtures:10,bodyHash:hash(writeBody),at:new Date().toISOString()})
 journal=true
 console.log('C2B_FIXTURE_INTENT',JOURNAL)
 try{
  const r=await query(writeBody)
  need(Array.isArray(r)&&r.length===10&&r.every(x=>x.success===true&&x.meta?.changes!=null&&Number(x.meta.changes)===1),'fixture batch not confirmed')
  save('done.json',{status:'C2B_FIXTURE_BATCH_PASS',statements:10})
  await baseline(after,true)
  const report={status:'P0_QA_D1_C2B_FIXTURES_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,c2aReceiptHash:hash(c2a),fixtureRowsBefore:31,newFixtures:10,fixtureRowsAfter:41,verifiedTables:110,explicitObjects:288,foreignKeyViolations:0,writeBatchesAttempted:1,writeStatements:10,requests,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,sessionExpiry:g.expiration,specialEmailDeferred:true,raceTestsExecuted:0,nonemptyTables:after.filter(x=>x.n>0),createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_C2B_FIXTURES_PASS — stop before concurrent route execution')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',writeAttempted,reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('C2b fixture reconciliation required; no retry; see '+JOURNAL)
 }
}
try{
 const a=process.argv.slice(2)
 need((a.length===1&&a[0]==='--preflight')||(a.length===2&&a[0]==='--seed-race-fixtures'&&a[1]==='AUTORIZO FIXTURES CONCURRENCIA kawvo-p0-qa-db'),'invalid mode or authorization')
 need(!fs.existsSync(JOURNAL),'C2b fixture journal exists; reconcile, no retry')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 need(execFileSync('git',['rev-parse',SHA+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()===SHA,'candidate absent')
 selfTest()
 const plan=load();verifySchemaReceipt();verifyC1()
 const reconciled=reconcileReceipt(),fixture=loadFixtures(plan),c2a=verifyC2a(reconciled),g=newFixtures(fixture.f)
 const b=JSON.stringify({batch:g.rows.map(insertion)})
 assert.equal(guard(BASE+'/'+QA+'/query','POST',b,new Set([b])),true)
 assert.equal(guard(BASE+'/'+PROD+'/query','POST',b,new Set([b])),false)
 assert.equal(guard(BASE+'/'+PREVIEW+'/query','POST',b,new Set([b])),false)
 assert.equal(guard(BASE+'/'+QA+'/query','POST',JSON.stringify({sql:'DELETE FROM users'}),new Set([b])),false)
 console.log('P0_QA_D1_C2B_FIXTURES_PREFLIGHT_PASS')
 if(a[0]==='--seed-race-fixtures')await seed(plan,fixture,c2a,g)
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
