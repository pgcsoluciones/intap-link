// P0-QA-D1.B2b: synthetic fixtures only in exact dedicated QA D1. No external sends.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID,randomBytes} from 'node:crypto'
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
const B2A=path.join(ROOT,'p0-qa-d1-b2a-schema-journal')
const JOURNAL=path.join(ROOT,'p0-qa-d1-b2b-fixtures-journal')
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
function fixtures(){
 const rows=[],users={},devices={}
 const add=(table,row)=>{rows.push({table,row});return row}
 const expiration=new Date(Date.now()+7*86400000).toISOString().replace('T',' ').slice(0,19)
 for(const key of ['link','new','other','master','mixed']){
  const email='qa-'+key+'-owner@example.invalid',id=randomUUID(),raw=secret()
  add('users',{id,email})
  add('auth_sessions',{id:randomUUID(),user_id:id,session_hash:sha(raw),expires_at:expiration})
  users[key]={id,email,raw}
 }
 add('plans',{id:'free',name:'Free QA'})
 for(const key of ['link','mixed'])add('profiles',{id:randomUUID(),user_id:users[key].id,slug:'qa-synthetic-'+key,plan_id:'free',theme_id:'default',layout_id:'esencial',is_active:1,is_published:0})
 const sponsor=randomUUID()
 add('sponsor_tenants',{id:sponsor,name:'QA Synthetic sponsor',slug:'qa-synthetic-sponsor',contact_email:users.master.email,is_active:1})
 for(const [key,code,role] of [['benefit','QATESTABC2','beneficiary'],['master','QATESTABC3','master'],['physical','QATESTABC4',null]]){
  const id=randomUUID(),activation=randomUUID(),activationRaw=secret()
  add('intap_artifacts',{id,public_code:code,product_type:'keychain',status:'available'})
  add('artifact_activation_codes',{id:activation,artifact_id:id,activation_code_hash:sha(activationRaw),status:'active'})
  if(role)add('sponsor_artifacts',{sponsor_id:sponsor,artifact_id:id,artifact_role:role,status:'available'})
  devices[key]={id,activation,code,activationRaw}
 }
 add('sponsored_profiles',{id:randomUUID(),sponsor_id:sponsor,user_id:users.mixed.id,profile_role:'beneficiary',username:'qa-synthetic-mixed-sponsor',status:'draft'})
 const trial=randomUUID(),leadId=randomUUID(),leadToken=randomBytes(32).toString('hex')
 add('trial_profiles',{id:trial,status:'draft',profile_json:'{}',created_by_admin_user_id:'online:'+users.link.id,owner_user_id:users.link.id,origin:'online'})
 add('trial_leads',{id:leadId,token_hash:sha(leadToken),name:'QA Synthetic lead',phone:'0000000000',email:users.other.email,sector:'QA',expires_at:expiration})
 const intent=secret()
 add('artifact_activation_intents',{id:randomUUID(),intent_hash:sha(intent),artifact_id:devices.physical.id,activation_code_id:devices.physical.activation,status:'active',expires_at:expiration})
 need(rows.length===26,'fixture count mismatch')
 return {rows,users,devices,sponsor,trial,leadId,leadToken,intent,expiration,specialEmailDeferred:true}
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
function offlineFixtures(plan,f){
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON')
  for(const o of plan.sorted)db.exec(o.sql)
  need(same(db.prepare(SQL).all(),plan.rows),'local schema mismatch')
  for(const group of chunks(f.rows)){
   db.exec('BEGIN')
   try{
    for(const o of group){
     const q=insertion(o)
     try{db.prepare(q.sql).run(...q.params)}catch{throw Error('fixture local insert failed: '+o.table)}
    }
    db.exec('COMMIT')
   }catch(e){db.exec('ROLLBACK');throw e}
  }
  for(const o of f.rows){
   const q=verification(o)
   need(Number(db.prepare(q.sql).get(...q.params).n)===1,'local fixture mismatch: '+o.table)
  }
  need(db.prepare(FK).all().length===0,'local fixture FK violation')
  const counts=plan.tables.map(o=>({name:o.name,n:Number(db.prepare(countSQL(o)).get().n)}))
  need(counts.reduce((a,x)=>a+x.n,0)===f.rows.length,'unexpected trigger-generated fixture rows')
  return counts
 }finally{db.close()}
}
async function seed(plan,f,counts){
 need(!fs.existsSync(JOURNAL),'B2b journal exists; reconcile, no retry')
 const token=credential()
 const groups=chunks(f.rows)
 const writes=groups.map(g=>JSON.stringify({batch:g.map(insertion)}))
 need(writes.every(b=>Buffer.byteLength(b)<80000),'fixture batch too large')
 const schema=JSON.stringify({sql:SQL}),fk=JSON.stringify({sql:FK})
 const countGroups=chunks(plan.tables)
 const countBodies=countGroups.map(g=>JSON.stringify({batch:g.map(o=>({sql:countSQL(o)}))}))
 const verifyBodies=groups.map(g=>JSON.stringify({batch:g.map(verification)}))
 const allowed=new Set([schema,fk,...writes,...countBodies,...verifyBodies])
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
 function countValue(x){
  need(x.results.length===1&&x.results[0].n!=null&&Number.isSafeInteger(Number(x.results[0].n))&&Number(x.results[0].n)>=0,'invalid count result')
  return Number(x.results[0].n)
 }
 async function verifyCounts(expected){
  const actual=[]
  for(let j=0;j<countBodies.length;j++){
   const r=readResults(await query(countBodies[j]),countGroups[j].length)
   for(let k=0;k<r.length;k++)actual.push({name:countGroups[j][k].name,n:countValue(r[k])})
  }
  need(hash(actual)===hash(expected),'QA table counts differ; stop')
 }
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const db=await call(BASE+'/'+uuid)
  need(id(db)===uuid&&db.name===name,'database identity mismatch')
 }
 need(same(readResults(await query(schema),1)[0].results,plan.rows),'remote schema differs from approved DDL')
 need(readResults(await query(fk),1)[0].results.length===0,'initial FK violation')
 await verifyCounts(counts.map(x=>({name:x.name,n:0})))
 fs.mkdirSync(JOURNAL,{mode:0o700})
 // Credentials are separate from the shareable receipt, never printed or committed.
 save('private-fixtures.json',{candidate:SHA,account:ACCOUNT,uuid:QA,...f})
 save('intent.json',{status:'FIXTURE_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,fixtureRows:f.rows.length,batches:writes.length,at:new Date().toISOString()})
 console.log('B2B_FIXTURE_INTENT',JOURNAL)
 try{
  for(let j=0;j<writes.length;j++){
   const n=String(j+1).padStart(3,'0')
   save(n+'-intent.json',{tables:groups[j].map(o=>o.table),rows:groups[j].length,bodyHash:hash(writes[j])})
   const r=await query(writes[j])
   need(Array.isArray(r)&&r.length===groups[j].length&&r.every(x=>x.success===true&&x.meta?.changes!=null&&Number(x.meta.changes)===1),'fixture batch outcome not verified')
   save(n+'-done.json',{status:'BATCH_PASS',rows:r.length})
   console.log('B2B_BATCH_PASS',j+1,'/',writes.length,r.length)
  }
  for(let j=0;j<verifyBodies.length;j++){
   const r=readResults(await query(verifyBodies[j]),groups[j].length)
   need(r.every(x=>countValue(x)===1),'exact fixture row verification failed')
  }
  await verifyCounts(counts)
  need(readResults(await query(fk),1)[0].results.length===0,'final FK violation')
  need(same(readResults(await query(schema),1)[0].results,plan.rows),'final schema drift')
  const report={status:'P0_QA_D1_B2B_FIXTURES_PASS',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,explicitObjects:288,verifiedTables:counts.length,fixtureRows:f.rows.length,nonemptyTables:counts.filter(x=>x.n>0),batches:writes.length,foreignKeyViolations:0,customerRowsCopied:0,productionWrites:0,previewWrites:0,externalSends:0,specialEmailDeferred:true,sessionExpiry:f.expiration,createdAt:new Date().toISOString()}
  save('report.json',report)
  console.log(JSON.stringify(report,null,2))
  console.log('RECEIPT',path.join(JOURNAL,'report.json'))
  console.log('P0_QA_D1_B2B_FIXTURES_PASS — stop before real D1 functional QA')
 }catch(e){
  save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',reason:e instanceof Error?e.message:'unknown error',at:new Date().toISOString()})
  throw Error('fixture outcome requires reconciliation; no retry; see '+JOURNAL)
 }
}
try{
 const args=process.argv.slice(2)
 need((args.length===1&&args[0]==='--preflight')||(args.length===2&&args[0]==='--seed-fixtures'&&args[1]==='AUTORIZO DATOS FICTICIOS kawvo-p0-qa-db'),'invalid mode or authorization')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 need(execFileSync('git',['rev-parse',SHA+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()===SHA,'candidate absent')
 selfTest()
 const plan=load()
 verifySchemaReceipt()
 const f=fixtures(),counts=offlineFixtures(plan,f)
 const testBody=JSON.stringify({batch:[insertion(f.rows[0])]})
 assert.equal(guard(BASE+'/'+PROD+'/query','POST',testBody,new Set([testBody])),false)
 assert.equal(guard(BASE+'/'+PREVIEW+'/query','POST',testBody,new Set([testBody])),false)
 assert.equal(guard(BASE+'/'+QA+'/query','POST',testBody,new Set([testBody])),true)
 console.log(JSON.stringify({status:'P0_QA_D1_B2B_OFFLINE_PASS',schemaHash:HASH,fixtureRows:f.rows.length,verifiedTables:counts.length,batches:chunks(f.rows).length,foreignKeyViolations:0,customerRows:0,specialEmailDeferred:true},null,2))
 if(args[0]==='--seed-fixtures')await seed(plan,f,counts)
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
