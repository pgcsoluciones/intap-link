// P0-QA-D1.C1: verify real D1 transactional rollback and exact synthetic baseline; no deploy or new resource.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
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
const JOURNAL=path.join(ROOT,'p0-qa-d1-c1-rollback-journal')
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
const body=x=>JSON.stringify(x)
const one=(sql,params=[])=>({sql,params})
const readOnly=(r,n)=>{
 need(Array.isArray(r)&&r.length===n&&r.every(x=>x.success===true&&x.meta?.changed_db===false&&x.meta?.rows_written!=null&&Number(x.meta.rows_written)===0&&Array.isArray(x.results)),'read result not verified')
 return r
}
async function verify(plan,fixture,summary){
 need(!fs.existsSync(JOURNAL),'C1 journal already exists; reconcile, no retry')
 const token=credential(),f=fixture.f
 const {activation,user}=fixture
 const schemaBody=body({sql:SQL}),fkBody=body({sql:FK})
 const counts=chunks(plan.tables).map(g=>body({batch:g.map(o=>({sql:countSQL(o)}))}))
 const rows=chunks(f.rows).map(g=>body({batch:g.map(verification)}))
 const state=body(one('SELECT status FROM artifact_activation_codes WHERE id=?',[activation.id]))
 const rollback=body({batch:[
  one("UPDATE artifact_activation_codes SET status='used' WHERE id=? AND status='active'",[activation.id]),
  one('INSERT INTO users(id,email) VALUES(?,?)',[user.id,user.email])
 ]})
 const allowed=new Set([schemaBody,fkBody,...counts,...rows,state,rollback])
 let requestCount=0,writeAttempted=false
 async function request(url,method='GET',b,expectConstraint=false){
  need(guard(url,method,b,allowed),'request outside fixed QA allowlist')
  need(++requestCount<=100,'request budget exceeded')
  need(expectConstraint===(b===rollback),'rollback mode mismatch')
  const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(b===undefined?{}:{body:b})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON; HTTP '+res.status)}
  if(expectConstraint){
   const errors=Array.isArray(data.errors)?data.errors:[]
   const explicit=errors.some(e=>typeof e.message==='string'&&/UNIQUE constraint failed:\s*users\.(id|email)(?:\b|$)/i.test(e.message))
   need(data.success===false&&explicit&&(res.status===400||res.status===500||res.ok),'rollback error not explicit; reconcile')
   return {constraintRejected:true,httpStatus:res.status,errorCodes:errors.map(e=>e.code).filter(Number.isInteger)}
  }
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; request not confirmed')
  return data.result
 }
 const query=b=>request(BASE+'/'+QA+'/query','POST',b)
 const value=x=>{need(x.results.length===1&&x.results[0].n!=null&&Number.isSafeInteger(Number(x.results[0].n)),'invalid row count');return Number(x.results[0].n)}
 async function baseline(){
  const schema=readOnly(await query(schemaBody),1)[0].results
  need(userObjects(schema).length===288&&same(schema,plan.rows),'remote schema drift')
  need(readOnly(await query(fkBody),1)[0].results.length===0,'FK violation')
  let n=0
  for(const b of counts){
   const r=readOnly(await query(b),JSON.parse(b).batch.length)
   for(const result of r)need(value(result)===fixture.counts[n++].n,'synthetic table count mismatch')
  }
  need(n===110,'table count incomplete')
  for(const b of rows){
   const r=readOnly(await query(b),JSON.parse(b).batch.length)
   need(r.every(x=>value(x)===1),'exact synthetic row mismatch')
  }
  const s=readOnly(await query(state),1)[0].results
  need(s.length===1&&s[0].status==='active','activation baseline mismatch')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await request(BASE+'/'+uuid)
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 await baseline()
 console.log('C1_REMOTE_BASELINE_PASS',26,'fixtures, 110 tables, schema exact, FK zero')
 fs.mkdirSync(JOURNAL,{mode:0o700})
 save('intent.json',{status:'C1_ROLLBACK_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,fixtureRows:26,bodyHash:hash(rollback),at:new Date().toISOString()})
 console.log('C1_ROLLBACK_INTENT',JOURNAL)
 try{
  writeAttempted=true
  const rejected=await request(BASE+'/'+QA+'/query','POST',rollback,true)
  save('constraint.json',rejected)
  // Re-read full fixture set: a failed duplicate insert must roll back the first UPDATE.
  await baseline()
  const report={status:'P0_QA_D1_C1_ROLLBACK_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,explicitObjects:288,verifiedTables:110,fixtureRowsBefore:26,fixtureRowsAfter:26,foreignKeyViolations:0,constraintRejected:true,firstStatementRolledBack:true,successfulFixtureChanges:0,writeBatchesAttempted:1,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,requestCount,limitations:['REST D1 transaction probe, not native Worker binding','Candidate claim routes, special email, concurrency and authenticated QA still pending'],createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_C1_ROLLBACK_PASS — stop before functional claim tests')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',writeAttempted,reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('C1 outcome requires reconciliation; no retry; see '+JOURNAL)
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--preflight')||(args.length===2&&args[0]==='--verify-rollback'&&args[1]==='AUTORIZO PRUEBA ROLLBACK kawvo-p0-qa-db'),'invalid mode or authorization')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 need(execFileSync('git',['rev-parse',SHA+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()===SHA,'candidate absent')
 selfTest()
 const plan=load()
 verifySchemaReceipt()
 const fixture=loadFixtures(plan)
 const sample=body({batch:[one('UPDATE artifact_activation_codes SET status=? WHERE id=?',['used',fixture.activation.id])]})
 assert.equal(guard(BASE+'/'+PROD+'/query','POST',sample,new Set([sample])),false)
 assert.equal(guard(BASE+'/'+PREVIEW+'/query','POST',sample,new Set([sample])),false)
 assert.equal(guard(BASE+'/'+QA+'/query','POST',sample,new Set([sample])),true)
 console.log('P0_QA_D1_C1_PREFLIGHT_PASS')
 if(args[0]==='--verify-rollback')await verify(plan,fixture)
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
