// P0 D: one gated native QA Worker; no official Preview/Production changes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
const SHA='6f683817d9d934b7bfec9d783bd7f37eb880d4bd', PARENT='4ed50f4d9f46fa44dfe494650be56cea9f57470b'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319',QA='820ab72e-c7c3-4eab-90a0-0eec7604a1e1',DBNAME='kawvo-p0-qa-db',NAME='kawvo-p0-qa'
const HASH='e66026d6d20ad8f0f422384f15bb110eb0049eb4c869f2d99d12864db1303ac2',EXPIRES='2026-12-08T06:28:00Z'
const ROOT=path.join(os.homedir(),'intap-release-logs'),J=path.join(ROOT,'p0-qa-native-worker-journal')
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT,WORKER=BASE+'/workers/scripts/'+NAME
const need=(v,m)=>{if(!v)throw Error(m)},hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),sha=x=>createHash('sha256').update(x).digest('hex')
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const save=(n,v)=>fs.writeFileSync(path.join(J,n),JSON.stringify(v,null,2)+'\n',{mode:0o600,flag:'wx'})
function privateRead(f){const st=fs.lstatSync(f);need(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0,'private fixture permissions unsafe');return read(f)}
function credential(){
 need(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'alternate credentials present')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>path.join(os.homedir(),p)).filter(fs.existsSync)
 need(configs.length===1,'Wrangler config absent or ambiguous')
 const token=fs.readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'Wrangler OAuth missing');return token
}
function load(){
 const c=read(path.join(ROOT,'p0-qa-d1-c2c-authority-journal','report.json')),f=read(path.join(ROOT,'p0-qa-d1-c2c-fixtures-journal','report.json'))
 need(c.status==='P0_QA_D1_C2C_AUTHORITY_PASS'&&c.candidate===SHA&&c.parentCandidate===PARENT&&c.account===ACCOUNT&&c.uuid===QA&&c.name===DBNAME&&c.schemaHash===HASH&&c.casesPassed===15&&c.fixtureRowsAfter===62&&c.verifiedTables===110&&c.foreignKeyViolations===0&&c.syntheticIdentityOnly===true&&c.specialBeneficiaries===2&&c.linkProfilePreserved===true&&c.ordinaryExceptionDenied===true&&c.directoryVerified===true&&c.customerRowsCopied===0&&c.productionWrites===0&&c.previewWrites===0&&c.externalSends===0&&c.fixtureReceiptHash===hash(f)&&c.fixtureReceiptHash==='a8c181d3ed0a98cb72570942158d4420701330395c965b0838e34183ae639c25'&&!fs.existsSync(path.join(ROOT,'p0-qa-d1-c2c-authority-journal','blocked.json')),'C2c closure receipt mismatch')
 const g=privateRead(path.join(ROOT,'p0-qa-d1-c2c-fixtures-journal','private-fixtures.json')),old=privateRead(path.join(ROOT,'p0-qa-d1-b2b-fixtures-journal','private-fixtures.json'))
 need(g.candidate===SHA&&g.account===ACCOUNT&&g.uuid===QA&&g.syntheticIdentityOnly===true&&old.account===ACCOUNT&&old.uuid===QA&&g.expiration===old.expiration&&g.expiration.replace(' ','T')+'Z'===EXPIRES&&Date.parse(EXPIRES)>Date.now()+3600000,'synthetic fixtures invalid or near expiry')
 const valid=(u,rows)=>/^synthetic-[a-f0-9]{64}$/.test(u.raw)&&rows.some(o=>o.table==='auth_sessions'&&o.row.user_id===u.id&&o.row.session_hash===sha(u.raw))
 need(valid(g.user,g.rows)&&valid(old.users.link,old.rows),'synthetic session mismatch')
 return {c,g,ordinary:old.users.link}
}
const source="import app from './preview-free-entry'\nconst policy={candidate:'6f683817d9d934b7bfec9d783bd7f37eb880d4bd',expires:'2026-12-08T06:28:00Z'}\nconst routes=new Set(['/api/v1/me/home-route','/api/v1/me/intapcard/accounts'])\nfunction sameKey(a,b){\n if(typeof b!=='string'||b.length!==64||a.length!==b.length)return false\n let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i)\n return n===0\n}\nfunction response(body,status){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-robots-tag':'noindex, nofollow'}})}\nexport default {async fetch(req,env,ctx){\n const url=new URL(req.url)\n if(url.origin!==env.APP_URL||url.protocol!=='https:'||Date.now()>=Date.parse(policy.expires)||!sameKey(req.headers.get('X-Kawvo-QA-Key')||'',env.QA_ACCESS_KEY))return response({ok:false},403)\n if(req.method!=='GET'||url.search)return response({ok:false},405)\n if(url.pathname==='/__qa/health')return response({ok:true,candidate:policy.candidate,mode:'native-api-only'},200)\n if(!routes.has(url.pathname))return response({ok:false},404)\n const h=new Headers(req.headers);h.delete('X-Kawvo-QA-Key')\n const r=await app.fetch(new Request(req,{headers:h}),env,ctx)\n const headers=new Headers(r.headers);headers.set('cache-control','no-store');headers.set('x-robots-tag','noindex, nofollow')\n return new Response(r.body,{status:r.status,headers})\n}}\n"

try{
 const a=process.argv.slice(2)
 need(a.length===2&&a[0]==='--deploy-qa-worker'&&a[1]==='AUTORIZO STAGE QA KAWVO EN CUENTA ACTUAL','invalid authorization')
 need(!fs.existsSync(J),'QA Worker journal exists; reconcile, no retry')
 const {c,g,ordinary}=load(),token=credential()
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim(),git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',SHA+'^{commit}')===SHA&&git('rev-parse',SHA+'^')===PARENT&&git('hash-object','package-lock.json')===git('rev-parse',SHA+':package-lock.json'),'candidate/lockfile mismatch')
 const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
 need(free>=4*1024*1024,'minimum 4 GiB free')
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),work=fs.mkdtempSync(path.join(root,'.git','p0-native-qa-'))
 let journal=false,writeAttempts=0
 const allowed=new Set(['GET '+BASE+'/d1/database/'+QA,'GET '+BASE+'/workers/subdomain','GET '+WORKER+'/settings','GET '+WORKER+'/subdomain','PUT '+WORKER,'POST '+WORKER+'/subdomain'])
 async function api(url,method='GET',body,notFound=false){
  need(allowed.has(method+' '+url),'Cloudflare target forbidden')
  if(method!=='GET')need(journal&&++writeAttempts<=2,'write budget')
  const r=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(90000),headers:{Authorization:'Bearer '+token,...(typeof body==='string'?{'Content-Type':'application/json'}:{})},...(body===undefined?{}:{body})})
  const data=await r.json().catch(()=>({}))
  if(notFound&&r.status===404&&data.success===false)return null
  need(r.ok&&data.success===true,'Cloudflare '+method+' HTTP '+r.status+'; inspect before retry')
  return data.result
 }
 try{
  const archive=execFileSync('git',['archive',SHA,'api/src','shared'],{cwd:root,maxBuffer:64*1024*1024})
  execFileSync('tar',['-xf','-','-C',work],{input:archive})
  const entry=path.join(work,'api/src/qa-native-entry.ts'),bundle=path.join(work,'worker.mjs')
  fs.writeFileSync(entry,source)
  await esbuild.build({absWorkingDir:work,entryPoints:[entry],bundle:true,platform:'browser',conditions:['workerd','worker','browser'],format:'esm',target:'es2022',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
  const script=fs.readFileSync(bundle)
  need(script.length>0&&script.length<=10*1024*1024,'bundle size bound')
  const db=await api(BASE+'/d1/database/'+QA)
  need((db.uuid??db.id)===QA&&db.name===DBNAME,'QA D1 identity mismatch')
  const sub=await api(BASE+'/workers/subdomain')
  need(typeof sub.subdomain==='string'&&/^[a-z0-9-]+$/.test(sub.subdomain),'workers.dev subdomain unavailable')
  const origin='https://'+NAME+'.'+sub.subdomain+'.workers.dev'
  need(await api(WORKER+'/settings','GET',undefined,true)===null,'QA Worker already exists; do not overwrite')
  const key=randomBytes(32).toString('hex')
  const vars={ENVIRONMENT:'preview',WORKER_NAME:NAME,APP_URL:origin,WEB_URL:origin,API_URL:origin,ADMIN_EMAILS:''}
  const metadata={main_module:'worker.mjs',compatibility_date:'2024-02-08',bindings:[{type:'d1',name:'DB',id:QA},{type:'secret_text',name:'QA_ACCESS_KEY',text:key},...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))],keep_bindings:[],logpush:false}
  const form=new FormData();form.set('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json');form.set('worker.mjs',new Blob([script],{type:'application/javascript+module'}),'worker.mjs')
  fs.mkdirSync(J,{mode:0o700})
  save('private-access.json',{origin,key,expires:EXPIRES})
  save('intent.json',{status:'QA_NATIVE_WORKER_INTENT',candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,origin,expires:EXPIRES,c2cReceiptHash:hash(c),bundleSha256:sha(script),dbSizeBytes:db.file_size??null,existingPlanOnly:true,noPlanUpgrade:true,at:new Date().toISOString()})
  journal=true
  save('d1-ready.json',{status:'P0_QA_D1_READY',candidate:SHA,account:ACCOUNT,uuid:QA,name:DBNAME,fixtureRows:62,c2cReceiptHash:hash(c),existingPlanOnly:true,at:new Date().toISOString()});console.log('P0_QA_D1_READY')
  console.log('QA_NATIVE_WORKER_INTENT',NAME)
  const uploaded=await api(WORKER,'PUT',form)
  save('upload.json',{status:'WORKER_UPLOAD_CONFIRMED',id:uploaded.id??null,version:uploaded.version_id??null})
  const settings=await api(WORKER+'/settings')
  const bindings=settings.bindings
  need(Array.isArray(bindings)&&bindings.length===metadata.bindings.length&&bindings.some(b=>b.type==='d1'&&b.name==='DB'&&b.id===QA)&&bindings.some(b=>b.type==='secret_text'&&b.name==='QA_ACCESS_KEY')&&Object.entries(vars).every(([name,text])=>bindings.some(b=>b.type==='plain_text'&&b.name===name&&b.text===text)),'Worker binding readback mismatch')
  const enabled=await api(WORKER+'/subdomain','POST',JSON.stringify({enabled:true,previews_enabled:false}))
  need(enabled.enabled===true&&enabled.previews_enabled===false,'workers.dev enable not confirmed')
  const state=await api(WORKER+'/subdomain')
  need(state.enabled===true&&state.previews_enabled===false,'subdomain state mismatch')
  async function smoke(route,expected,access=false,actor=null,check=()=>true){
   const h={...(access?{'X-Kawvo-QA-Key':key}:{}),...(actor?{Cookie:'intap_preview_session_id='+actor.raw}:{})}
   const r=await fetch(origin+route,{headers:h,redirect:'error',signal:AbortSignal.timeout(30000)})
   const j=await r.json().catch(()=>null)
   need(r.status===expected&&check(j),'native smoke failed: '+route+' HTTP '+r.status)
   return {route,http:r.status,passed:true}
  }
  const smokes=[]
  smokes.push(await smoke('/__qa/health',403))
  smokes.push(await smoke('/__qa/health',200,true,null,j=>j?.candidate===SHA&&j?.mode==='native-api-only'))
  smokes.push(await smoke('/api/v1/me/intapcard/accounts',200,true,g.user,j=>j?.data?.items?.length===3&&j.data.items.filter(x=>x.kind==='sponsored').length===2&&j.data.items.some(x=>x.kind==='free'&&x.id===g.profileId)))
  const report={status:'P0_QA_NATIVE_WORKER_PASS',existingPlanOnly:true,candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,origin,expires:EXPIRES,c2cReceiptHash:hash(c),bundleSha256:sha(script),smokes,workerWrites:writeAttempts,productionWrites:0,officialPreviewWrites:0,externalServiceSecrets:0,cronConfigured:false,customRoutesConfigured:false,apiOnly:true,createdAt:new Date().toISOString()}
  save('report.json',report);console.log(JSON.stringify(report,null,2));console.log('RECEIPT',path.join(J,'report.json'));console.log('NEXT: stage compatible App/Web QA; no repeat of D1 tests')
 }catch(e){if(journal)save('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',writeAttempts,reason:String(e?.message??'unknown error'),at:new Date().toISOString()});throw e}
 finally{fs.rmSync(work,{recursive:true,force:true})}
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
