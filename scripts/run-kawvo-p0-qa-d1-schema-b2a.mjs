// P0-QA-D1.B2a: schema only, exact approved metadata; no fixtures, deployments or production queries.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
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
const JOURNAL=path.join(ROOT,'p0-qa-d1-b2a-schema-journal')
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
function offline(plan){
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON')
  need(Number(db.prepare('PRAGMA foreign_keys').get().foreign_keys)===1,'foreign keys not enforced')
  for(const group of plan.groups){
   db.exec('BEGIN')
   try{
    for(const o of group){try{db.exec(o.sql)}catch{throw Error('local DDL failed: '+o.type+' '+o.name)}}
    db.exec('COMMIT')
   }catch(e){db.exec('ROLLBACK');throw e}
  }
  const local=db.prepare(SQL).all()
  need(same(local,plan.rows),'local DDL metadata differs from approved source')
  need(db.prepare(FK).all().length===0,'local FK check failed')
  for(const table of plan.tables)need(Number(db.prepare(countSQL(table)).get().n)===0,'unexpected local rows')
 }finally{db.close()}
 return {status:'P0_QA_D1_B2A_OFFLINE_PASS',schemaHash:HASH,objects:plan.rows.length,tables:plan.tables.length,batches:plan.groups.length,foreignKeys:true,customerRows:0}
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
async function apply(plan,summary){
 need(!fs.existsSync(JOURNAL),'B2a journal already exists; reconcile, do not retry')
 const token=credential()
 const allowed=new Set([JSON.stringify({sql:SQL}),JSON.stringify({sql:FK})])
 // Only exact validated DDL batch bodies and generated read-only count batches.
 const writes=plan.groups.map(g=>JSON.stringify({batch:g.map(o=>({sql:o.sql}))}))
 const counts=[]
 for(let j=0;j<plan.tables.length;j+=10)counts.push(JSON.stringify({batch:plan.tables.slice(j,j+10).map(o=>({sql:countSQL(o)}))}))
 for(const b of [...writes,...counts])allowed.add(b)
 async function call(url,method='GET',body){
  need(guard(url,method,body,allowed),'request outside fixed QA allowlist')
  const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response not JSON; HTTP '+res.status)}
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; request not confirmed')
  return data.result
 }
 const query=b=>call(BASE+'/'+QA+'/query','POST',b)
 function readResults(r,n){
  need(Array.isArray(r)&&r.length===n&&r.every(x=>x.success===true&&x.meta?.changed_db===false&&x.meta?.rows_written!=null&&Number(x.meta.rows_written)===0&&Array.isArray(x.results)),'read-only result not verified')
  return r
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await call(BASE+'/'+uuid)
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 const initial=readResults(await query(JSON.stringify({sql:SQL})),1)[0].results
 need(userObjects(initial).length===0,'QA database not empty; reconcile, no schema writes')
 fs.mkdirSync(JOURNAL,{mode:0o700})
 save('intent.json',{...summary,candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,at:new Date().toISOString(),status:'SCHEMA_INTENT'})
 console.log('B2A_SCHEMA_INTENT',JOURNAL)
 try{
  for(let j=0;j<writes.length;j++){
   const group=plan.groups[j],n=String(j+1).padStart(3,'0')
   save(n+'-intent.json',{objects:group.map(o=>({type:o.type,name:o.name})),bodyHash:hash(writes[j])})
   const result=await query(writes[j])
   need(Array.isArray(result)&&result.length===group.length&&result.every(x=>x.success===true),'DDL batch outcome not verified')
   save(n+'-done.json',{status:'BATCH_PASS',objects:group.length})
   console.log('B2A_BATCH_PASS',j+1,'/',writes.length,group[0].type,group.length)
  }
  const actual=readResults(await query(JSON.stringify({sql:SQL})),1)[0].results
  need(userObjects(actual).length===288&&same(actual,plan.rows),'remote schema differs from approved DDL')
  const fk=readResults(await query(JSON.stringify({sql:FK})),1)[0].results
  need(fk.length===0,'remote FK check failed')
  let verified=0
  for(const body of counts){
   const r=readResults(await query(body),JSON.parse(body).batch.length)
   need(r.every(x=>x.results.length===1&&x.results[0].n!=null&&Number(x.results[0].n)===0),'unexpected data rows in schema-only QA')
   verified+=r.length
  }
  need(verified===plan.tables.length,'table counts incomplete')
  const report={status:'P0_QA_D1_B2A_SCHEMA_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,canonicalSchemaHash:hash(canonical(actual)),explicitObjects:288,batches:writes.length,emptyTablesVerified:verified,foreignKeyViolations:0,customerRowsCopied:0,fixtureRows:0,productionWrites:0,previewWrites:0,createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_B2A_SCHEMA_PASS — stop before fixtures')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('schema outcome requires reconciliation; no retry; see '+JOURNAL)
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--preflight')||(args.length===2&&args[0]==='--apply-schema'&&args[1]==='AUTORIZO ESQUEMA kawvo-p0-qa-db'),'invalid mode or authorization')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 need(execFileSync('git',['rev-parse',SHA+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()===SHA,'candidate absent')
 selfTest()
 const plan=load(),summary=offline(plan)
 console.log(JSON.stringify(summary,null,2))
 if(args[0]==='--apply-schema')await apply(plan,summary)
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
