// P0-QA-D1.B1: create only the isolated empty database. No schema application or deployments.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const SHA='4ed50f4d9f46fa44dfe494650be56cea9f57470b'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const PROD='3a2d724d-5938-4777-a63e-423bb41862c0'
const PREVIEW='e9f46214-623f-48da-af13-74198e12b222'
const NAME='kawvo-p0-qa-db'
const HASH='e66026d6d20ad8f0f422384f15bb110eb0049eb4c869f2d99d12864db1303ac2'
const SQL="SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view') ORDER BY type,name"
const CRITICAL='users auth_sessions profiles intap_artifacts artifact_activation_codes artifact_activation_intents sponsor_members sponsor_artifacts sponsored_profiles team_members team_link_codes trial_profiles trial_leads medical_profiles'.split(' ')
const need=(v,m)=>{if(!v)throw Error(m)}
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const id=x=>x.uuid??x.id
const validId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
const base='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database'
function allowed(url,method,body){
 if(method==='GET'&&body===undefined){
  if(url===base+'/'+PROD||url===base+'/'+PREVIEW)return true
  if(url.startsWith(base+'?')){
   const q=new URL(url).searchParams
   return [...q.keys()].join(',')==='page,per_page'&&/^[1-9]\d{0,2}$/.test(q.get('page')??'')&&q.get('per_page')==='100'
  }
 }
 return method==='POST'&&url===base+'/'+PROD+'/query'&&body===JSON.stringify({sql:SQL})
}
function client(token,transport=fetch){
 return async(url,method='GET',body)=>{
  need(allowed(url,method,body),'request outside fixed read-only allowlist')
  const res=await transport(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('Cloudflare response is not JSON; HTTP '+res.status)}
  need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; request rejected')
  return data
 }
}
async function inventory(read){
 const all=[],seen=new Set()
 let finished=false
 for(let page=1;page<=100;page++){
  const response=await read(base+'?page='+page+'&per_page=100')
  const rows=response.result,info=response.result_info
  need(Array.isArray(rows)&&info&&Number(info.page)===page,'D1 pagination unverified')
  const size=Number(info.per_page)
  need(Number.isInteger(size)&&size>0&&size<=100&&rows.length<=size,'D1 page size unverified')
  for(const row of rows){
   need(validId(id(row))&&typeof row.name==='string'&&!seen.has(id(row)),'invalid or repeated D1 inventory entry')
   seen.add(id(row));all.push(row)
  }
  const total=info.total_count==null?null:Number(info.total_count)
  const pages=info.total_pages==null?null:Number(info.total_pages)
  if(total!==null)need(Number.isInteger(total)&&total>=all.length,'D1 total count inconsistent')
  if(pages!==null)need(Number.isInteger(pages)&&pages>=page,'D1 total pages inconsistent')
  if(rows.length<size||(total!==null&&all.length===total)||(pages!==null&&page===pages)){
   need(total===null||all.length===total,'D1 inventory incomplete')
   need(pages===null||page===pages,'D1 page count incomplete')
   finished=true;break
  }
 }
 need(finished,'D1 pagination limit reached')
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview']]){
  need(all.filter(x=>id(x)===uuid&&x.name===name).length===1,'protected database identity absent from inventory')
  const response=await read(base+'/'+uuid)
  need(id(response.result??{})===uuid&&response.result.name===name,'protected database readback mismatch')
 }
 const matches=all.filter(x=>x.name.toLowerCase()===NAME)
 need(matches.length===0,'QA name already exists; reconcile manually, no reuse or creation')
 return {databaseCount:all.length,qaName:NAME,qaNameAvailable:true,protectedDatabasesVerified:2}
}
function metadata(data){
 need(Array.isArray(data.result)&&data.result.length===1,'schema result shape invalid')
 const r=data.result[0]
 need(r.success===true&&r.meta?.changed_db===false&&r.meta?.rows_written!=null&&Number(r.meta.rows_written)===0,'schema read-only receipt not verified')
 need(Array.isArray(r.results),'schema rows missing')
 const objects=r.results.filter(x=>!/^sqlite_|^_cf_|^d1_migrations$/i.test(x.name))
 need(objects.every(x=>['table','index','trigger','view'].includes(x.type)&&typeof x.name==='string'&&typeof x.sql==='string'&&/^\s*CREATE\s+/i.test(x.sql)),'invalid schema metadata')
 const tables=new Set(objects.filter(x=>x.type==='table').map(x=>x.name))
 need(CRITICAL.every(x=>tables.has(x)),'critical table missing')
 need(objects.length===288&&digest(objects)===HASH,'schema drift; stop and reconcile with approved DDL hash')
 return objects
}
async function selfTest(){
 const sample=[{uuid:PROD,name:'intap_db'},{uuid:PREVIEW,name:'intap_db_preview'}]
 const makeRead=(rows)=>async url=>{
  if(url===base+'/'+PROD)return {result:sample[0]}
  if(url===base+'/'+PREVIEW)return {result:sample[1]}
  const p=Number(new URL(url).searchParams.get('page'))
  return {result:rows.slice(p-1,p),result_info:{page:p,per_page:1,total_count:rows.length,total_pages:rows.length}}
 }
 assert.equal((await inventory(makeRead(sample))).databaseCount,2)
 await assert.rejects(()=>inventory(makeRead([...sample,{uuid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',name:NAME}])),/already exists/)
 await assert.rejects(()=>inventory(makeRead([sample[0],sample[0]])),/repeated/)
 await assert.rejects(()=>inventory(async()=>({result:sample})),/pagination/)
 assert.equal(allowed(base+'/'+PROD+'/query','POST',JSON.stringify({sql:SQL})),true)
 assert.equal(allowed(base,'POST',JSON.stringify({name:NAME})),false)
 assert.equal(allowed(base+'/'+PREVIEW+'/query','POST',JSON.stringify({sql:SQL})),false)
 assert.equal(allowed(base+'/'+PROD+'/query','POST',JSON.stringify({sql:'SELECT * FROM users'})),false)
 assert.throws(()=>metadata({result:[{success:true,meta:{changed_db:true,rows_written:1},results:[]}]}),/read-only/)
 const partial=CRITICAL.map(name=>({type:'table',name,sql:'CREATE TABLE '+name+'(id TEXT)'}))
 assert.throws(()=>metadata({result:[{success:true,meta:{changed_db:false,rows_written:0},results:partial}]}),/schema drift/)
 console.log('P0_QA_D1_INSPECT_SELFTEST_PASS')
}

const CONFIRM='AUTORIZO CREAR kawvo-p0-qa-db'
const RECEIPT=path.join(os.homedir(),'intap-release-logs','p0-qa-d1-inspect-cRoX4U')
const LOGROOT=path.join(os.homedir(),'intap-release-logs')
const JOURNAL=path.join(LOGROOT,'p0-qa-d1-b1-create-journal')
function verifyReceipt(){
 const report=JSON.parse(fs.readFileSync(path.join(RECEIPT,'report.json'),'utf8'))
 need(report.status==='P0_QA_D1_INSPECT_PASS'&&report.candidate===SHA&&report.account===ACCOUNT&&report.qaName===NAME&&report.qaNameAvailable===true&&report.protectedDatabasesVerified===2&&report.schemaHash===HASH&&report.explicitObjects===288&&report.criticalTables===14&&report.remoteWrites===0&&report.customerRows===0&&report.provisioned===false,'inspection receipt mismatch')
 const objects=JSON.parse(fs.readFileSync(path.join(RECEIPT,'schema-metadata.json'),'utf8'))
 need(Array.isArray(objects)&&objects.length===288&&digest(objects)===HASH,'DDL receipt hash mismatch')
 need(CRITICAL.every(name=>objects.some(x=>x.type==='table'&&x.name===name)),'DDL receipt critical tables mismatch')
}
function qaId(x){
 need(validId(x)&&![PROD,PREVIEW].includes(x.toLowerCase()),'QA identity invalid or protected')
 return x
}
function qaRequestAllowed(url,method,body,uuid){
 if(method==='POST'&&url===base&&body===JSON.stringify({name:NAME})&&uuid===undefined)return true
 if(!validId(uuid)||[PROD,PREVIEW].includes(uuid.toLowerCase()))return false
 return (method==='GET'&&url===base+'/'+uuid&&body===undefined)||
 (method==='POST'&&url===base+'/'+uuid+'/query'&&body===JSON.stringify({sql:SQL}))
}
async function requestQA(token,url,method,body,uuid){
 need(qaRequestAllowed(url,method,body,uuid),'QA request outside allowlist')
 const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
 let data
 try{data=await res.json()}catch{throw Error('Cloudflare response not JSON; HTTP '+res.status)}
 need(res.ok&&data.success===true,'Cloudflare HTTP '+res.status+'; request not confirmed')
 return data
}
function save(name,data){
 fs.writeFileSync(path.join(JOURNAL,name),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
}
async function provision(){
 need(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'alternate Cloudflare credentials present')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 need(execFileSync('git',['rev-parse',SHA+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()===SHA,'candidate missing')
 const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
 need(Number.isFinite(free)&&free>=4*1024*1024,'minimum 4 GiB free for metadata-only operation')
 verifyReceipt()
 need(!fs.existsSync(JOURNAL),'prior creation journal exists; reconcile manually, no retry')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>path.join(os.homedir(),p)).filter(fs.existsSync)
 need(configs.length===1,'Wrangler OAuth config absent or ambiguous')
 const token=fs.readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'existing Wrangler OAuth session missing')
 const readonly=client(token)
 // No production DDL query: only fresh paginated name/identity inventory.
 const inv=await inventory((url,method='GET',body)=>{need(method==='GET'&&body===undefined,'B1 inventory GET only');return readonly(url,method,body)})
 fs.mkdirSync(JOURNAL,{mode:0o700})
 save('intent.json',{status:'CREATE_INTENT',candidate:SHA,account:ACCOUNT,name:NAME,inspectionReceipt:path.join(RECEIPT,'report.json'),schemaHash:HASH,freeKiB:free,...inv,createdAt:new Date().toISOString()})
 console.log('CREATE_INTENT_RECORDED',JOURNAL)
 try{
  // Exactly one POST to create. Never retry, even on transport timeout.
  const result=await requestQA(token,base,'POST',JSON.stringify({name:NAME}),undefined)
  const uuid=qaId(id(result.result??{}))
  need(result.result.name===NAME,'created database name mismatch')
  save('created.json',{status:'CREATE_RESPONSE_CONFIRMED',name:NAME,uuid,account:ACCOUNT})
  const readback=await requestQA(token,base+'/'+uuid,'GET',undefined,uuid)
  need(id(readback.result??{})===uuid&&readback.result.name===NAME,'created database identity mismatch')
  const schema=await requestQA(token,base+'/'+uuid+'/query','POST',JSON.stringify({sql:SQL}),uuid)
  need(Array.isArray(schema.result)&&schema.result.length===1,'new database metadata response invalid')
  const resultSet=schema.result[0]
  need(resultSet.success===true&&resultSet.meta?.changed_db===false&&resultSet.meta?.rows_written!=null&&Number(resultSet.meta.rows_written)===0&&Array.isArray(resultSet.results),'new database metadata read not verified')
  const objects=resultSet.results.filter(x=>!/^sqlite_|^_cf_|^d1_migrations$/i.test(x.name))
  need(objects.length===0,'new database not empty; do not apply schema')
  const report={status:'P0_QA_D1_B1_CREATED_PASS',account:ACCOUNT,candidate:SHA,name:NAME,uuid,schemaHash:HASH,empty:true,explicitObjects:0,createdResources:1,customerRowsCopied:0,remoteSqlWrites:0,productionWrites:0,previewWrites:0,createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_B1_CREATED_PASS — stop before schema and fixtures')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('creation outcome requires reconciliation; do not retry; see '+JOURNAL)
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--self-test')||(args.length===2&&args[0]==='--provision-db'&&args[1]===CONFIRM),'requires --self-test or explicit authorization to create only QA database')
 await selfTest()
 const testId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
 assert.equal(qaRequestAllowed(base,'POST',JSON.stringify({name:NAME}),undefined),true)
 assert.equal(qaRequestAllowed(base,'POST',JSON.stringify({name:'intap_db'}),undefined),false)
 assert.equal(qaRequestAllowed(base+'/'+PROD+'/query','POST',JSON.stringify({sql:SQL}),PROD),false)
 assert.equal(qaRequestAllowed(base+'/'+PREVIEW,'GET',undefined,PREVIEW),false)
 assert.equal(qaRequestAllowed(base+'/'+testId+'/query','POST',JSON.stringify({sql:'CREATE TABLE forbidden(id)'}),testId),false)
 assert.equal(qaRequestAllowed(base+'/'+testId+'/query','POST',JSON.stringify({sql:SQL}),testId),true)
 assert.throws(()=>qaId(PROD),/protected/)
 verifyReceipt()
 console.log('P0_QA_D1_B1_PREFLIGHT_PASS')
 if(args[0]==='--provision-db')await provision()
}catch(e){
 console.error('BLOCKED:',e instanceof Error?e.message:'unknown error')
 process.exitCode=1
}
