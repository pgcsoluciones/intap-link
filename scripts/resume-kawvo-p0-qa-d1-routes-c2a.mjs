// C2a-R1: reconcile proven zero-write block; preserve case 001 and permit only exact synthetic session heartbeat.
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
const JOURNAL=path.join(ROOT,'p0-qa-d1-c2a-resume-journal')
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
function heartbeatAllowed(items,asBatch,sessionId,sessionIds){
 return !asBatch&&items.length===1&&items[0].sql===HEARTBEAT_SQL&&items[0].params?.length===1&&typeof sessionId==='string'&&sessionIds.has(sessionId)&&items[0].params[0]===sessionId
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
const policies={
 beneficiary:['sponsored_profiles','sponsor_artifacts','intap_artifacts','artifact_activation_codes'],
 master:['sponsor_members','sponsored_profiles'],
 trialFixture:['trial_identity_claims'],
 physical:['intap_artifacts','artifact_activation_codes','artifact_activation_intents','artifact_activation_claims']
}
function testWire(){
 assert.deepEqual(wire("SELECT '?' AS a,?, ?,?",['x',null,2]),{sql:"SELECT '?' AS a,?, NULL,CAST(? AS INTEGER)",params:['x','2']})
 assert.throws(()=>wire('SELECT 1; DELETE FROM users'))
 assert.throws(()=>wire('SELECT ?'))
 assert.equal(writeTable('INSERT INTO sponsored_profiles(id) VALUES(?)'),'sponsored_profiles')
 assert.equal(writeTable('UPDATE intap_artifacts SET status=?'),'intap_artifacts')
 assert.equal(writeTable('DELETE FROM users'),undefined)
 const ids=new Set(['qa-session-a','qa-session-b'])
 const hb=wire(HEARTBEAT_SQL,['qa-session-a'])
 assert.equal(heartbeatAllowed([hb],false,'qa-session-a',ids),true)
 assert.equal(heartbeatAllowed([hb],false,'qa-session-b',ids),false)
 assert.equal(heartbeatAllowed([hb],false,null,ids),false)
 assert.equal(heartbeatAllowed([hb],true,'qa-session-a',ids),false)
 assert.equal(heartbeatAllowed([wire("UPDATE auth_sessions SET revoked_at=datetime('now') WHERE id=?",['qa-session-a'])],false,'qa-session-a',ids),false)
 assert.equal(heartbeatAllowed([wire(HEARTBEAT_SQL,['not-qa'])],false,'not-qa',ids),false)
}
const value=r=>{need(r.results.length===1&&r.results[0].n!=null&&Number.isSafeInteger(Number(r.results[0].n)),'count invalid');return Number(r.results[0].n)}
async function execute(plan,fixture,app,transport,reconciled){
 const f=fixture.f,{users,devices,sponsor,trial,leadId,leadToken,intent}=f
 const token=credential(),nativeQuery=BASE+'/'+QA+'/query'
 let requests=0,writeBatches=0,writeStatements=0,phase='read',fatal=false,journal=false
 let heartbeatAttempts=0,heartbeatConfirmed=0,activeSessionId=null,activeCase=null,heartbeatInCase=0,failure=null
 const sessionByUser=new Map(f.rows.filter(x=>x.table==='auth_sessions').map(x=>[x.row.user_id,x.row.id]))
 const sessionIds=new Set(sessionByUser.values()),heartbeatSessions=new Set(),pendingHeartbeats=[]
 need(sessionIds.size===5&&sessionByUser.size===5,'synthetic session inventory mismatch')
 const cases=[],stmtData=new WeakMap()
 async function remote(url,method,body){
  need((method==='GET'&&[PROD,PREVIEW,QA].some(x=>url===BASE+'/'+x)&&body===undefined)||(method==='POST'&&url===nativeQuery&&typeof body==='string'),'remote target forbidden')
  need(++requests<=350,'request budget exceeded')
  const res=await transport(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON; HTTP '+res.status)}
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; D1 operation not confirmed')
  return data.result
 }
 async function query(items,asBatch=false){
  try{
   need(!fatal&&Array.isArray(items)&&items.length>=1&&items.length<=10,'adapter stopped or batch bounds')
   if(items.some(o=>o.sql===HEARTBEAT_SQL)){
    need(journal&&activeCase&&heartbeatAllowed(items,asBatch,activeSessionId,sessionIds),'heartbeat outside exact active synthetic session')
    need(++heartbeatInCase<=2&&++heartbeatAttempts<=42,'heartbeat budget exceeded')
    const seq='heartbeat-'+String(heartbeatAttempts).padStart(3,'0'),encoded=JSON.stringify(items[0]),target=activeSessionId
    save(seq+'-intent.json',{case:activeCase,sqlHash:HEARTBEAT_HASH,sessionHash:hash(target),bodyHash:hash(encoded),at:new Date().toISOString()})
    const result=await remote(nativeQuery,'POST',encoded)
    need(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results)&&Number(result[0].meta?.changes)===1,'heartbeat write outcome not confirmed')
    heartbeatConfirmed++;heartbeatSessions.add(target)
    save(seq+'-done.json',{status:'HEARTBEAT_PASS',changes:1})
    return result
   }
   const reads=items.map(o=>isRead(o.sql)),writes=items.filter((o,i)=>!reads[i]).map(o=>writeTable(o.sql))
   if(writes.length){
    need(journal&&writes.length===items.length&&policies[phase]&&writes.every(t=>policies[phase].includes(t)),'unexpected candidate write in '+phase)
    if(phase==='beneficiary'||phase==='physical')need(asBatch&&writes.join(',')===policies[phase].join(','),'claim batch shape differs')
    else need(!asBatch&&writes.length===1,'unexpected single-write shape')
    need(++writeBatches<=5&&(writeStatements+=writes.length)<=11,'write budget exceeded')
   }
   const encoded=JSON.stringify(asBatch?{batch:items}:items[0])
   need(Buffer.byteLength(encoded)<=80000,'query body exceeds limit')
   const seq=String(writeBatches).padStart(3,'0')
   if(writes.length)save(seq+'-intent.json',{phase,tables:writes,bodyHash:hash(encoded),at:new Date().toISOString()})
   const result=await remote(nativeQuery,'POST',encoded)
   need(Array.isArray(result)&&result.length===items.length,'D1 result count mismatch')
   for(let i=0;i<result.length;i++){
    const r=result[i]
    need(r.success===true&&Array.isArray(r.results)&&r.meta,'D1 result not confirmed')
    if(reads[i])need(r.meta.changed_db===false&&r.meta.rows_written!=null&&Number(r.meta.rows_written)===0,'read unexpectedly mutated')
    else need(r.meta.changes!=null&&Number.isSafeInteger(Number(r.meta.changes))&&Number(r.meta.changes)>=1&&Number(r.meta.changes)<=20,'unexpected write changes')
   }
   if(writes.length)save(seq+'-done.json',{status:'WRITE_PASS',phase,statements:items.length,changes:result.map(r=>Number(r.meta.changes))})
   return result
  }catch(e){fatal=true;failure={kind:'query',message:e instanceof Error?e.message:'D1 adapter failure',sqlHashes:items.map(x=>hash(x.sql))};throw Error(failure.message)}
 }
 const first=async(sql,...args)=>(await query([wire(sql,args)]))[0].results[0]??null
 const all=async(sql,...args)=>(await query([wire(sql,args)]))[0].results
 const count=async(sql,...args)=>Number((await first(sql,...args))?.n)
 const run=async(sql,...args)=>(await query([wire(sql,args)]))[0]
 function runStatement(data){
  const p=query([data]).then(r=>r[0])
  if(data.sql===HEARTBEAT_SQL){pendingHeartbeats.push(p);p.catch(()=>{})}
  return p
 }
 const adapter=Object.freeze({
  prepare(sql){
   const make=(args)=>{
    let data
    try{data=wire(sql,args)}catch(e){fatal=true;throw e}
    const stmt=Object.freeze({
     bind(...v){return make(v)},
     async first(col){need(isRead(data.sql),'first is read-only');const r=(await query([data]))[0].results[0]??null;return col?(r?.[col]??null):r},
     async all(){need(isRead(data.sql),'all is read-only');return (await query([data]))[0]},
     run(){return runStatement(data)}
    })
    stmtData.set(stmt,data);return stmt
   }
   const pending=Object.freeze({
    bind(...v){return make(v)},
    async first(col){return make([]).first(col)},
    async all(){return make([]).all()},
    async run(){return make([]).run()}
   })
   if(!sql.includes('?'))stmtData.set(pending,wire(sql,[]))
   return pending
  },
  async batch(stmts){need(Array.isArray(stmts)&&stmts.every(s=>stmtData.has(s)),'unrecognized batch statements');return query(stmts.map(s=>stmtData.get(s)),true)}
 })
 const env=Object.freeze({ENVIRONMENT:'preview',APP_URL:'https://qa.invalid',WEB_URL:'https://qa.invalid',API_URL:'https://qa.invalid',DB:adapter,ADMIN_EMAILS:''})
 async function verifyCounts(expected){
  let k=0
  for(const group of chunks(plan.tables)){
   const r=await query(group.map(o=>wire(countSQL(o))),true)
   for(const x of r)need(value(x)===expected[k++].n,'unexpected table count')
  }
  need(k===110,'incomplete count')
 }
 async function schema(){
  need(same(await all(SQL),plan.rows),'schema drift')
  need((await all(FK)).length===0,'FK violation')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await remote(BASE+'/'+uuid,'GET')
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 await schema()
 await verifyCounts(fixture.counts)
 for(const group of chunks(f.rows)){
  const result=await query(group.map(o=>{const v=verification(o);return wire(v.sql,v.params)}),true)
  need(result.every(x=>value(x)===1),'fixture baseline mismatch')
 }
 for(const key of Object.keys(users)){
  const u=users[key],session=f.rows.find(x=>x.table==='auth_sessions'&&x.row.user_id===u.id)
  need(session?.row.session_hash===createHash('sha256').update(u.raw).digest('hex'),'session secret mismatch')
 }
 console.log('C2A_REMOTE_BASELINE_PASS',26,'fixtures')
 fs.mkdirSync(JOURNAL,{mode:0o700})
 save('intent.json',{status:'C2A_RESUME_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,fixtureRows:26,originalJournalHash:OLD_JOURNAL_HASH,reconciliationHash:reconciled.reconciliationHash,baselineHash:reconciled.baselineHash,heartbeatSqlHash:HEARTBEAT_HASH,at:new Date().toISOString()})
 cases.push({...reconciled.case001,reusedFrom:'p0-qa-d1-c2a-routes-journal/case-001.json'})
 save('case-001.json',cases[0])
 console.log('RETAINED PASS',cases[0].label,cases[0].status)
 journal=true
 console.log('C2A_INTENT',JOURNAL)
 async function call(route,key,body,expected,label,mode='read',extra=''){
  phase=mode
  activeCase=label;activeSessionId=key?sessionByUser.get(users[key].id):null;heartbeatInCase=0
  const before=writeBatches,beforeHeartbeat=heartbeatConfirmed
  need(!key||sessionIds.has(activeSessionId),'unknown active session')
  const headers=new Headers({'Content-Type':'application/json'})
  if(key)headers.set('Cookie','intap_preview_session_id='+users[key].raw+extra)
  let response
  try{response=await app.fetch(new Request('https://qa.invalid'+route,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env)}
  finally{
   const settled=await Promise.allSettled(pendingHeartbeats.splice(0))
   if(settled.some(x=>x.status==='rejected'))fatal=true
   activeSessionId=null;activeCase=null
  }
  let j
  try{j=await response.json()}catch{throw Error(label+': response not JSON')}
  need(!fatal,label+': adapter blocked — '+(failure?.message??'unconfirmed heartbeat or SQL guard'))
  need(response.status===expected,label+': expected '+expected+', received '+response.status)
  if(mode==='read')need(writeBatches===before,label+': unexpected mutation')
  phase='read'
  cases.push({label,status:response.status,writeBatches:writeBatches-before,sessionHeartbeats:heartbeatConfirmed-beforeHeartbeat})
  save('case-'+String(cases.length).padStart(3,'0')+'.json',cases.at(-1))
  console.log('PASS',label,response.status)
  return j
 }
 const claim='/api/v1/me/sponsored-profile/claim',scan='/api/v1/me/artifacts/scan/confirm',home='/api/v1/me/home-route',masterClaim='/api/v1/me/sponsored/master-claim',trialStart='/api/v1/me/trials/online/start'
 const body=(key,code)=>({public_code:code,confirm_account:true,confirm_email:users[key].email,consent_accepted:true,consent_version:'sponsored-v1.1-2026-09-17'})
 const {benefit,master,physical}=devices
 const original=f.rows.find(o=>o.table==='profiles'&&o.row.user_id===users.link.id).row
 try{
  const missing=await call(claim,'link',{public_code:benefit.code},422,'missing confirmation rejected')
  need(missing.code==='sponsored_confirmation_required','missing confirmation code mismatch')
  await call(claim,'link',body('other',benefit.code),403,'wrong email rejected')
  await call(claim,'link',body('link',benefit.code),409,'existing Link collision rejected')
  need((await first('SELECT status FROM artifact_activation_codes WHERE id=?',benefit.activation))?.status==='active','negative claim consumed code')
  need(await count('SELECT COUNT(*) n FROM sponsored_profiles WHERE artifact_id=?',benefit.id)===0,'negative claim created profile')
  await call(claim,'new',body('new',benefit.code),201,'new beneficiary exact owner','beneficiary')
  const sp=await first('SELECT id,user_id,consent_version FROM sponsored_profiles WHERE artifact_id=?',benefit.id)
  need(sp?.user_id===users.new.id&&sp.consent_version==='sponsored-v1.1-2026-09-17','beneficiary ownership/consent mismatch')
  need(await count("SELECT COUNT(*) n FROM sponsor_artifacts WHERE artifact_id=? AND beneficiary_user_id=? AND sponsored_profile_id=? AND status='activated'",benefit.id,users.new.id,sp.id)===1,'sponsor device link mismatch')
  need(await count("SELECT COUNT(*) n FROM intap_artifacts WHERE id=? AND owner_user_id=? AND status='activated'",benefit.id,users.new.id)===1,'artifact owner mismatch')
  need((await first('SELECT status FROM artifact_activation_codes WHERE id=?',benefit.activation))?.status==='used','code not consumed')
  await call(claim,'other',body('other',benefit.code),409,'other owner rejected')
  const resume=await call(claim,'new',body('new',benefit.code),200,'owner resume idempotent')
  need(resume.data?.id===sp.id&&await count('SELECT COUNT(*) n FROM sponsored_profiles WHERE artifact_id=?',benefit.id)===1,'idempotency mismatch')
  need((await call(home,'link',undefined,200,'original Free home')).data?.kind==='free','Link home changed')
  const mixed=await call(home,'mixed',undefined,200,'existing mixed account chooser')
  need(mixed.data?.kind==='mixed_link_sponsored'&&mixed.data?.choices?.length===2,'mixed chooser mismatch')
  const inspect=await call('/api/v1/public/artifacts/scan/status','master',{public_code:master.code},200,'Master inspection read-only')
  need(inspect.confirmation_required===true&&await count('SELECT COUNT(*) n FROM sponsor_members WHERE sponsor_id=?',sponsor)===0,'Master inspect mutated')
  await call(masterClaim,'master',body('other',master.code),403,'Master wrong identity')
  await call(masterClaim,'master',body('master',master.code),201,'Master explicit claim','master')
  need(await count("SELECT COUNT(*) n FROM sponsor_members WHERE sponsor_id=? AND user_id=? AND role='owner' AND status='active'",sponsor,users.master.id)===1,'Master membership mismatch')
  need(await count("SELECT COUNT(*) n FROM sponsored_profiles WHERE sponsor_id=? AND user_id=? AND profile_role='sponsor_owner'",sponsor,users.master.id)===1,'Master seed missing')
  await call(trialStart,'link',{...body('link',''),lead_token:leadToken},409,'Trial mismatched lead email')
  need((await first('SELECT status FROM trial_leads WHERE id=?',leadId))?.status==='received','Trial lead modified')
  await call(trialStart,'link',{confirm_account:true,confirm_email:users.link.email},200,'existing Trial explicit resume')
  phase='trialFixture'
  await run('INSERT INTO trial_identity_claims(id,trial_id,user_id,identity_type,identity_normalized) VALUES(?,?,?,?,?)',randomUUID(),trial,users.link.id,'phone','18095550199')
  phase='read'
  const conflict=await call(trialStart,'other',{confirm_account:true,confirm_email:users.other.email,phone:'18095550199'},409,'Trial collision hides previous owner')
  need(conflict.code==='trial_already_used'&&conflict.data===undefined&&!JSON.stringify(conflict).includes(trial),'Trial owner disclosure')
  const cookie='; intap_preview_scan_activation_v2='+intent
  await call(scan,'link',body('link','QATESTZZZ2'),403,'physical wrong product','read',cookie)
  await call(scan,'link',body('other',physical.code),403,'physical wrong identity','read',cookie)
  need((await first('SELECT status FROM artifact_activation_codes WHERE id=?',physical.activation))?.status==='active','negative physical consumed code')
  await call(scan,'link',body('link',physical.code),201,'physical confirmed owner','physical',cookie)
  need(await count("SELECT COUNT(*) n FROM intap_artifacts WHERE id=? AND owner_user_id=? AND profile_id=? AND status='activated'",physical.id,users.link.id,original.id)===1,'physical ownership mismatch')
  need((await first('SELECT status FROM artifact_activation_codes WHERE id=?',physical.activation))?.status==='used','physical code mismatch')
  need((await first('SELECT status FROM artifact_activation_intents WHERE artifact_id=?',physical.id))?.status==='consumed','physical intent mismatch')
  need(await count('SELECT COUNT(*) n FROM artifact_activation_claims WHERE artifact_id=? AND user_id=? AND profile_id=? AND ok=1',physical.id,users.link.id,original.id)===1,'physical claim missing')
  await call(scan,'other',body('other',physical.code),409,'physical used intent rejected','read',cookie)
  for(const route of ['/api/v1/public/artifacts/activation/inspect','/api/v1/me/artifacts/activate','/api/v1/me/artifacts/activate-direct'])await call(route,'link',{},410,'retired '+route)
  need(await count('SELECT COUNT(*) n FROM profiles WHERE id=? AND user_id=? AND slug=? AND is_published=0',original.id,users.link.id,original.slug)===1,'original Link modified')
  await schema()
  const adds={sponsored_profiles:2,sponsor_members:1,trial_identity_claims:1,artifact_activation_claims:1}
  await verifyCounts(fixture.counts.map(x=>({name:x.name,n:x.n+(adds[x.name]??0)})))
  for(const row of f.rows.filter(x=>x.table==='auth_sessions')){
   const v=verification(row)
   need(await count(v.sql,...v.params)===1,'session identity or expiry changed')
  }
  for(const sid of heartbeatSessions)need(await count("SELECT COUNT(*) n FROM auth_sessions WHERE id=? AND last_seen_at IS NOT NULL",sid)===1,'heartbeat not persisted')
  need(cases.length===22&&writeBatches===5&&writeStatements===11&&!fatal&&heartbeatAttempts===heartbeatConfirmed&&heartbeatConfirmed>=1,'case or write budget mismatch')
  const report={status:'P0_QA_D1_C2A_ROUTES_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,cases,passed:cases.length,verifiedTables:110,fixtureRowsBefore:26,fixtureRowsAfter:31,foreignKeyViolations:0,writeBatches,writeStatements,sessionHeartbeatAttempts:heartbeatAttempts,sessionHeartbeatsConfirmed:heartbeatConfirmed,sessionHeartbeatDistinctSessions:heartbeatSessions.size,reusedCases:1,executedCases:21,originalJournalHash:OLD_JOURNAL_HASH,reconciliationHash:reconciled.reconciliationHash,requests,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,limitations:['Local candidate bundle with REST-backed real D1, not native Worker binding','Sequential cases only; special email and concurrent claims pending'],createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_C2A_ROUTES_PASS — stop before concurrent and special cases')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',cases,writeBatches,writeStatements,heartbeatAttempts,heartbeatConfirmed,adapterFailure:failure,reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('C2a requires reconciliation; no retry; see '+JOURNAL+' — '+(e instanceof Error?e.message:'unknown error'))
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--preflight')||(args.length===2&&args[0]==='--resume-routes'&&args[1]==='AUTORIZO REANUDAR C2A kawvo-p0-qa-db'),'invalid mode or authorization')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',SHA+'^{commit}')===SHA,'candidate absent')
 need(git('hash-object','package-lock.json')===git('rev-parse',SHA+':package-lock.json'),'local lockfile mismatch')
 need(!fs.existsSync(JOURNAL),'C2a journal exists; reconcile, no retry')
 selfTest();testWire()
 const plan=load();verifySchemaReceipt();verifyC1()
 const reconciled=reconcileReceipt(),fixture=loadFixtures(plan)
 const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
 need(Number.isFinite(free)&&free>=4*1024*1024,'minimum 4 GiB free')
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild')
 const gitDir=path.join(root,'.git')
 need(fs.statSync(gitDir).isDirectory(),'ordinary repository required')
 const work=fs.mkdtempSync(path.join(gitDir,'p0-c2a-src-'))
 const transport=globalThis.fetch.bind(globalThis)
 try{
  const archive=execFileSync('git',['archive',SHA,'api/src','shared'],{cwd:root,maxBuffer:64*1024*1024})
  execFileSync('tar',['-xf','-','-C',work],{input:archive})
  const bundle=path.join(work,'worker.mjs')
  await esbuild.build({absWorkingDir:work,entryPoints:[path.join(work,'api/src/preview-free-entry.ts')],bundle:true,platform:'node',format:'esm',target:'node20',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
  globalThis.fetch=async()=>{throw Error('NETWORK_BLOCKED_IN_C2A')}
  const {default:app}=await import(pathToFileURL(bundle).href)
  need(typeof app.fetch==='function','candidate app unavailable')
  console.log('P0_QA_D1_C2A_PREFLIGHT_PASS')
  if(args[0]==='--resume-routes')await execute(plan,fixture,app,transport,reconciled)
 }finally{
  fs.rmSync(work,{recursive:true,force:true})
 }
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
