// C2a reconciliation: read-only, preserve original journal; diagnose only failed route.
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
const JOURNAL=path.join(ROOT,'p0-qa-d1-c2a-routes-journal')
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

const isRead=s=>/^\s*SELECT\b/i.test(s)||s===FK
function blockedJournal(){
 const i=readJSON(path.join(JOURNAL,'intent.json')),b=readJSON(path.join(JOURNAL,'blocked.json')),c=readJSON(path.join(JOURNAL,'case-001.json'))
 need(i.status==='C2A_INTENT'&&i.candidate===SHA&&i.account===ACCOUNT&&i.uuid===QA&&i.name===NAME&&i.schemaHash===HASH&&i.fixtureRows===26,'C2a intent mismatch')
 need(b.status==='BLOCKED_RECONCILE_NO_RETRY'&&b.writeBatches===0&&b.writeStatements===0&&Array.isArray(b.cases)&&b.cases.length===1&&b.reason==='missing confirmation rejected: adapter blocked','unexpected C2a outcome; manual reconcile')
 need(c.label==='anonymous sponsored rejected'&&c.status===401&&c.writeBatches===0&&hash(c)===hash(b.cases[0]),'C2a case receipt mismatch')
 need(fs.readdirSync(JOURNAL).sort().join(',')==='blocked.json,case-001.json,intent.json','unexpected C2a journal files; manual reconcile')
 return hash({intent:i,blocked:b,case:c})
}
function safeError(e){
 const msg=String(e?.message??e??'')
 if(/no such column/i.test(msg))return 'NO_SUCH_COLUMN'
 if(/no such table/i.test(msg))return 'NO_SUCH_TABLE'
 if(/bind|parameter|placeholder/i.test(msg))return 'PARAMETER_ERROR'
 if(/multiple statements|SQL comment/i.test(msg))return 'SQL_GUARD'
 if(/timeout|timed out|aborted/i.test(msg))return 'TIMEOUT'
 if(/read.only|unexpectedly mutated/i.test(msg))return 'READ_METADATA_REJECTED'
 if(/fetch|network/i.test(msg))return 'NETWORK_ERROR'
 if(/JSON/i.test(msg))return 'NON_JSON'
 return 'OTHER_ERROR'
}
async function diagnose(plan,fixture,app,transport,journalHash){
 const token=credential(),url=BASE+'/'+QA+'/query',trace=[]
 let requests=0,diagnostic=false,fatal=false,blockedWrites=0
 const stmtData=new WeakMap()
 const value=r=>{need(r.results.length===1&&r.results[0].n!=null&&Number.isSafeInteger(Number(r.results[0].n)),'invalid count');return Number(r.results[0].n)}
 function event(item){trace.push(item);console.log('C2A_DIAG',JSON.stringify(item))}
 async function remote(target,method,body){
  need((method==='GET'&&[PROD,PREVIEW,QA].some(x=>target===BASE+'/'+x)&&body===undefined)||(method==='POST'&&target===url&&typeof body==='string'),'remote target forbidden')
  need(++requests<=80,'request budget exceeded')
  const res=await transport(target,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body})})
  let data
  try{data=await res.json()}catch{throw Error('response not JSON; HTTP '+res.status)}
  return {httpStatus:res.status,ok:res.ok,data}
 }
 async function query(items,asBatch=false){
  const details=items.map(o=>({sqlHash:hash(o.sql),table:/\bFROM\s+"?([a-z_]+)/i.exec(o.sql)?.[1]??null,paramCount:o.params?.length??0}))
  try{
   need(!fatal&&Array.isArray(items)&&items.length>=1&&items.length<=10,'adapter stopped or batch bounds')
   if(!items.every(o=>isRead(o.sql))){blockedWrites++;throw Error('read-only diagnostic rejects write')}
   const body=JSON.stringify(asBatch?{batch:items}:items[0])
   need(Buffer.byteLength(body)<=80000,'query body bound')
   const {httpStatus,ok,data}=await remote(url,'POST',body)
   const r=data.result
   if(diagnostic)event({queries:details,batch:asBatch,httpStatus,success:data.success===true,errorCodes:(Array.isArray(data.errors)?data.errors:[]).map(e=>e.code).filter(Number.isInteger),errorKinds:(Array.isArray(data.errors)?data.errors:[]).map(e=>safeError(e)),results:Array.isArray(r)?r.map(x=>({success:x.success===true,hasResults:Array.isArray(x.results),resultCount:Array.isArray(x.results)?x.results.length:null,changedDb:x.meta?.changed_db??null,rowsWritten:x.meta?.rows_written??null,changes:x.meta?.changes??null})):null})
   need(ok&&data.success===true,'D1 operation not confirmed HTTP '+httpStatus)
   need(Array.isArray(r)&&r.length===items.length,'D1 result count mismatch')
   for(const x of r){
    need(x.success===true&&Array.isArray(x.results)&&x.meta,'D1 result not confirmed')
    need(x.meta.changed_db===false&&x.meta.rows_written!=null&&Number(x.meta.rows_written)===0,'read unexpectedly mutated')
   }
   return r
  }catch(e){
   fatal=true
   if(diagnostic)event({queries:details,adapterError:safeError(e),guardMessage:['D1 result count mismatch','D1 result not confirmed','read unexpectedly mutated','read-only diagnostic rejects write','adapter stopped or batch bounds','query body bound'].includes(e.message)?e.message:null})
   throw Error('diagnostic query blocked')
  }
 }
 const all=async(sql,...args)=>(await query([wire(sql,args)]))[0].results
 for(const [uuid,name] of [[PROD,'intap_db'],[PREVIEW,'intap_db_preview'],[QA,NAME]]){
  const r=await remote(BASE+'/'+uuid,'GET')
  need(r.ok&&r.data.success===true&&id(r.data.result)===uuid&&r.data.result.name===name,'database identity mismatch')
 }
 need(same(await all(SQL),plan.rows),'schema drift')
 need((await all(FK)).length===0,'FK violation')
 let k=0
 for(const g of chunks(plan.tables)){
  const r=await query(g.map(o=>wire(countSQL(o))),true)
  for(const x of r)need(value(x)===fixture.counts[k++].n,'fixture table count mismatch')
 }
 need(k===110,'incomplete counts')
 for(const g of chunks(fixture.f.rows)){
  const r=await query(g.map(o=>{const v=verification(o);return wire(v.sql,v.params)}),true)
  need(r.every(x=>value(x)===1),'fixture row mismatch')
 }
 const dir=fs.mkdtempSync(path.join(ROOT,'p0-qa-d1-c2a-reconcile-'))
 const saveReceipt=(name,obj)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(obj,null,2)+'\n',{mode:0o600,flag:'wx'})
 const base={candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,schemaHash:HASH,originalJournalHash:journalHash,fixtureRows:26,verifiedTables:110,foreignKeyViolations:0,remoteWriteAttempts:0,productionWrites:0,previewWrites:0}
 saveReceipt('baseline.json',{status:'P0_QA_D1_C2A_RECONCILED_NO_WRITES',...base,at:new Date().toISOString()})
 console.log('P0_QA_D1_C2A_RECONCILED_NO_WRITES',path.join(dir,'baseline.json'))
 const adapter=Object.freeze({
  prepare(sql){
   const make=args=>{
    let data
    try{data=wire(sql,args)}catch(e){fatal=true;event({wireError:safeError(e),sqlHash:hash(sql),paramCount:args.length});throw Error('wire blocked')}
    const stmt=Object.freeze({
     bind(...v){return make(v)},
     async first(col){need(isRead(data.sql),'first read-only');const r=(await query([data]))[0].results[0]??null;return col?(r?.[col]??null):r},
     async all(){need(isRead(data.sql),'all read-only');return (await query([data]))[0]},
     async run(){return (await query([data]))[0]}
    })
    stmtData.set(stmt,data);return stmt
   }
   const pending=Object.freeze({bind(...v){return make(v)},async first(col){return make([]).first(col)},async all(){return make([]).all()},async run(){return make([]).run()}})
   if(!sql.includes('?'))stmtData.set(pending,wire(sql,[]))
   return pending
  },
  async batch(stmts){need(Array.isArray(stmts)&&stmts.every(s=>stmtData.has(s)),'unrecognized batch statements');return query(stmts.map(s=>stmtData.get(s)),true)}
 })
 const env=Object.freeze({ENVIRONMENT:'preview',APP_URL:'https://qa.invalid',WEB_URL:'https://qa.invalid',API_URL:'https://qa.invalid',DB:adapter,ADMIN_EMAILS:''})
 const u=fixture.f.users.link
 const session=fixture.f.rows.find(x=>x.table==='auth_sessions'&&x.row.user_id===u.id)
 need(session?.row.session_hash===createHash('sha256').update(u.raw).digest('hex'),'session secret mismatch')
 diagnostic=true
 let status=null,code=null,routeError=null,candidateErrors=0
 const oldError=console.error
 console.error=()=>{candidateErrors++}
 try{
  const response=await app.fetch(new Request('https://qa.invalid/api/v1/me/sponsored-profile/claim',{method:'POST',headers:{'Content-Type':'application/json','Cookie':'intap_preview_session_id='+u.raw},body:JSON.stringify({public_code:fixture.f.devices.benefit.code})}),env)
  status=response.status
  const j=await response.json()
  code=typeof j.code==='string'&&/^[a-z_]{1,80}$/.test(j.code)?j.code:null
 }catch(e){routeError=safeError(e)}
 finally{console.error=oldError}
 const pass=!fatal&&blockedWrites===0&&status===422&&code==='sponsored_confirmation_required'
 const report={status:pass?'P0_QA_D1_C2A_DIAG_CASE_PASS':'P0_QA_D1_C2A_DIAG_BLOCKED',...base,httpStatus:status,responseCode:code,adapterBlocked:fatal,blockedWriteRequests:blockedWrites,candidateErrors,routeError,requests,trace,createdAt:new Date().toISOString()}
 saveReceipt('report.json',report)
 console.log(JSON.stringify(report,null,2))
 console.log('RECEIPT',path.join(dir,'report.json'))
 console.log(report.status+' — original C2a journal preserved; stop')
}
try{
 const args=process.argv.slice(2)
 need(args.length===1&&args[0]==='--reconcile-readonly','only read-only reconciliation mode')
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',SHA+'^{commit}')===SHA,'candidate absent')
 need(git('hash-object','package-lock.json')===git('rev-parse',SHA+':package-lock.json'),'local lockfile mismatch')
 const j=blockedJournal()
 selfTest()
 const plan=load();verifySchemaReceipt();verifyC1()
 const fixture=loadFixtures(plan)
 const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
 need(Number.isFinite(free)&&free>=4*1024*1024,'minimum 4 GiB free')
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),gitDir=path.join(root,'.git')
 need(fs.statSync(gitDir).isDirectory(),'ordinary repository required')
 const work=fs.mkdtempSync(path.join(gitDir,'p0-c2a-diag-'))
 const transport=globalThis.fetch.bind(globalThis)
 try{
  const archive=execFileSync('git',['archive',SHA,'api/src','shared'],{cwd:root,maxBuffer:64*1024*1024})
  execFileSync('tar',['-xf','-','-C',work],{input:archive})
  const bundle=path.join(work,'worker.mjs')
  await esbuild.build({absWorkingDir:work,entryPoints:[path.join(work,'api/src/preview-free-entry.ts')],bundle:true,platform:'node',format:'esm',target:'node20',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
  globalThis.fetch=async()=>{throw Error('NETWORK_BLOCKED_IN_C2A_DIAG')}
  const {default:app}=await import(pathToFileURL(bundle).href)
  await diagnose(plan,fixture,app,transport,j)
 }finally{fs.rmSync(work,{recursive:true,force:true})}
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
