// R4 UX R3 Preview activation. Adapts the G7.1 JSON recovery and R4 transport.
import {execFile,execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

process.umask(0o077)
const CANDIDATE='5ca195412f57f8754cdad42a5b21a046b131ed6b'
const WORKER='intap-api-preview'
const ACTIVE='264fa91b-3246-4fb4-bed8-d85825b23d54'
const ACTIVE_SHA='ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030'
const ACTIVE_SOURCE='508be45988a8daa5bd4a3c27fd23f6ad01a5db28'
const PROD='766e8d93-260c-4fb7-841c-a833515bf9d6'
const DB='e9f46214-623f-48da-af13-74198e12b222'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
const ROOT=process.cwd()
const STAGE=join(homedir(),'intap-release-logs','r4-ux-r3-preview-stage-'+CANDIDATE.slice(0,12))
const DIR=join(homedir(),'intap-release-logs','r4-ux-r3-preview-promotion-'+CANDIDATE.slice(0,12))
const PROD_PAGES={'intap-web2':'166657db-e27e-4a5b-9396-1232aa4d0fd0','intap-link':'f4c4990d-98ed-42a3-a989-cd082a7168f4'}
const PREVIEW_PAGES={'intap-web2':'9f94271e-f5a6-41c2-b722-e3633f1da01a','intap-link':'07aa15e6-637f-4fe5-a7da-b63b766601e3'}
const check=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)}
const sha=x=>createHash('sha256').update(x).digest('hex')
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x
const equal=(a,b)=>JSON.stringify(sort(a??null))===JSON.stringify(sort(b??null))
const save=(name,v)=>writeFileSync(join(DIR,name),JSON.stringify(v,null,2),{mode:0o600,flag:'wx'})
const load=name=>JSON.parse(readFileSync(join(DIR,name),'utf8'))
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
function auth(){
  execFileSync(join(ROOT,'node_modules/.bin/wrangler'),['whoami'],{cwd:tmpdir(),stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false'}})
  return readWranglerSession()
}
function readWranglerSession(){
  const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
  check(paths.length===1,'sesión Wrangler ausente o ambigua')
  const token=readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
  check(token,'sesión sin token legible después de whoami')
  return 'Bearer '+token
}
function curlRead(url,{token,transport=execFile}={}){
 const target=new URL(url)
 check(target.protocol==='https:'&&!target.username&&!target.password,'URL HTTPS inválida para lectura')
 check(!token||(target.origin==='https://api.cloudflare.com'&&!/[\r\n]/.test(token)),'cabecera OAuth inválida para lectura')
 const args=[
  '--disable','--ipv4','--http1.1','--proto','=https','--silent','--show-error',
  '--connect-timeout','15','--max-time','40','--retry','0','--request','GET',
  '--header','Cache-Control: no-cache',
  ...(token?['--header','@-']:[]),'--write-out','\n%{http_code}','--',target.href,
 ]
 return new Promise((resolve,reject)=>{
  const child=transport('/usr/bin/curl',args,{encoding:'buffer',maxBuffer:32*1024*1024,timeout:45000},(error,stdout)=>{
   if(error){
    const detail=Number.isInteger(error.code)?'código '+error.code:error.killed?'tiempo agotado':'error de ejecución'
    reject(Error('BLOCKED: lectura curl '+target.hostname+' ('+detail+')'))
    return
   }
   const separator=stdout.lastIndexOf(10)
   const status=stdout.subarray(separator+1).toString('ascii')
   if(separator<0||!/^\d{3}$/.test(status)){
    reject(Error('BLOCKED: respuesta curl no acreditada de '+target.hostname))
    return
   }
   resolve({status:Number(status),body:stdout.subarray(0,separator)})
  })
  child.stdin.on('error',()=>{})
  child.stdin.end(token?'Authorization: '+token+'\n':undefined)
 })
}
async function request(token,method,path,payload){return readback(()=>requestOnce(token,method,path,payload))}
async function requestOnce(token,method,path,payload){
 check(method==='GET'&&!payload&&path.startsWith('/'),'solo GET Cloudflare API; Stage por Wrangler')
 let reply=await curlRead(BASE+path,{token})
 if(reply.status===401){
  reply=await curlRead(BASE+path,{token:auth()})
 }
 let json
 try{json=JSON.parse(reply.body.toString('utf8'))}catch{}
 const codes=Array.isArray(json?.errors)?json.errors.map(e=>String(e.code)).filter(code=>/^\d{1,12}$/.test(code)):[]
 check(reply.status>=200&&reply.status<300&&json?.success===true,method+' '+path+' HTTP '+reply.status+' codes '+codes.join(','))
 return path.startsWith(VERSIONS+'?page=')?{rows:json.result,info:json.result_info}:json.result
}
async function live(token){
  const get=p=>request(token,'GET',p)
  const active=async(worker,expected)=>{
    const d=await get('/workers/scripts/'+worker+'/deployments'),current=d.deployments?.[0]
    check(current?.id&&current.versions?.length===1&&current.versions[0].version_id===expected&&Number(current.versions[0].percentage)===100,'versión activa cambió: '+worker)
    return {id:current.id,version:expected}
  }
  const preview=await active(WORKER,ACTIVE),production=await active('intap-api',PROD)
  const v=await get('/workers/workers/'+WORKER+'/versions/'+ACTIVE+'?include=modules')
  check(v.id===ACTIVE&&v.bindings?.length===39&&new Set(v.bindings.map(b=>b.name)).size===39,'inventario de bindings distinto')
  check(v.modules?.length===1&&v.main_module===v.modules[0].name&&v.main_module==='preview-frontdoor-entry.js','entrypoint original distinto')
  check(v.modules[0].content_type==='application/javascript+module'&&sha(Buffer.from(v.modules[0].content_base64,'base64'))===ACTIVE_SHA,'MIME o SHA original distinto')
  check(v.compatibility_date==='2024-02-08'&&equal(v.compatibility_flags||[],[]),'runtime no esperado')
  check(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'assets/containers/migraciones fuera de alcance')
  check(Object.entries(v.exports||{}).every(([name,x])=>name==='default'&&x.type==='worker'&&(!x.state||x.state==='created')),'exports fuera de alcance')
  const binding=n=>v.bindings.find(b=>b.name===n)
  check(binding('ENVIRONMENT')?.text==='preview'&&binding('DB')?.type==='d1'&&(binding('DB')?.id||binding('DB')?.database_id)===DB&&binding('BUCKET')?.type==='r2_bucket'&&binding('BUCKET')?.bucket_name==='intap-r2-preview','aislamiento D1/R2 no acreditado')
  const pages={}
  for(const [project,field] of [['intap-web2','APP_PAGES_ORIGIN'],['intap-link','WEB_PAGES_ORIGIN']]){
    const p=await get('/pages/projects/'+project)
    check(p.source?.config?.production_deployments_enabled===false&&p.canonical_deployment?.id===PROD_PAGES[project]&&p.canonical_deployment?.environment==='production','Pages Producción cambió: '+project)
    const d=await get('/pages/projects/'+project+'/deployments/'+PREVIEW_PAGES[project])
    check(d.id===PREVIEW_PAGES[project]&&d.environment==='preview'&&d.latest_stage?.status==='success','rollback Preview no acreditado: '+project)
    check([d.url,...(d.aliases||[])].includes(binding(field)?.text),'origen Preview no coincide: '+project)
    pages[project]={production:p.canonical_deployment.id,preview:d.id,origin:binding(field).text}
  }
  return {v,proof:{preview,production,pages,moduleSha:sha(Buffer.from(v.modules[0].content_base64,'base64'))}}
}

async function bytes(url){
 const reply=await curlRead(url)
 check(reply.status>=200&&reply.status<300,'HTTP '+reply.status+' '+url)
 return reply.body
}
async function readback(fn){let last;for(let i=0;i<5;i++){try{return await fn()}catch(e){last=e;if(i<4)await new Promise(r=>setTimeout(r,3000*(i+1)))}}throw last}
const entry=x=>x.toString().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
const surfaces=[
 {workspace:'app',project:'intap-web2',route:'/admin/login',official:'https://app.preview.intaprd.com'},
 {workspace:'web',project:'intap-link',route:'/trial',official:'https://preview.intaprd.com'},
]
async function verifySurface(origin,route,expected,readBytes=bytes){
 return readback(async()=>{
  const current=entry(await readBytes(origin+route))
  check(current&&(!expected||current===expected.entry),'entry de Pages distinto: '+origin)
  const digest=sha(await readBytes(origin+current))
  check(!expected||digest===expected.sha256,'bundle de Pages distinto: '+origin)
  return {entry:current,sha256:digest}
 })
}
async function verifyCI(){
 const url='https://api.github.com/repos/pgcsoluciones/intap-link/actions/workflows/quality.yml/runs?event=pull_request&head_sha='+CANDIDATE
 const res=await fetch(url,{headers:{Accept:'application/vnd.github+json','User-Agent':'Kawvo-R4-Preview'},redirect:'error',signal:AbortSignal.timeout(30000)})
 check(res.ok,'CI no accesible')
 const {workflow_runs}=await res.json()
 const run=workflow_runs?.find(r=>r.head_sha===CANDIDATE)
 check(run?.status==='completed'&&run.conclusion==='success','CI exacta aún no está verde')
 return run.id
}
const VERSIONS='/workers/workers/'+WORKER+'/versions'
const DEPLOYMENTS='/workers/scripts/'+WORKER+'/deployments'
const TAG='R4-UX-R3-'+CANDIDATE.slice(0,12)
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const RUNTIME=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports']
const APPROVED=[
 {workspace:'app',deployment:'9cbed209-87d0-4afa-8e31-1ad1d6be6f13',origin:'https://9cbed209.intap-web2.pages.dev',entry:'/assets/index-D_cDTOmj.js',sha256:'2495ec5e9b1e79df5a657ec3ab1e692e0cb4f204e0333dda98ffc833647d4a84',functionsSha256:'89e4efac3114c327a6c6841791efbbaf40f5e0e9fcf74e9d7960978f88d7d037',trial:null},
 {workspace:'web',deployment:'dfcb16fd-0802-4697-a0f4-7d9014835f02',origin:'https://dfcb16fd.intap-link.pages.dev',entry:'/assets/index-C_znIRET.js',sha256:'083efaad130123c7e9c5792b9bfa5448d92bf272a1936c02260b30e4cfc5b2a6',functionsSha256:'6b1e6235b6ac3464b501757c9aa5162811a147bba1d9222bac1fcbf9ac948879',trial:{entry:'/assets/KawvoTrial-FXVqDVGs.js',sha256:'fbee0f2ff1010ed65548079ea1f0d8e74eaf867047b1467cc9a7bbeabe9458c2'}},
].map((item,i)=>({...surfaces[i],...item}))
const PREVIOUS={
 app:{entry:'/assets/index-C44Gzc1q.js',sha256:'c646194bfcad24779cfc3ceebdf877ea658d01794eedbddba6d4dd8f28509b48'},
 web:{entry:'/assets/index-CJJLY5g_.js',sha256:'90e996eaed68e91e18fd00a135d186bc5f72f6facd75ad3bda1c14053022fd0e'},
}
const ORIGINS={APP_PAGES_ORIGIN:APPROVED[0].origin,WEB_PAGES_ORIGIN:APPROVED[1].origin}
const local=name=>JSON.parse(readFileSync(join(STAGE,name),'utf8'))
const exists=name=>existsSync(join(DIR,name))
const get=(token,path)=>request(token,'GET',path)
const remoteBranch='refs/heads/qa/kawvo-r4-publication-ux-r3-2026-12-05'
const repository='https://github.com/pgcsoluciones/intap-link.git'

async function inventory(token){
 const seen=new Set(),rows=[]
 for(let page=1;page<=100;page++){
  const reply=await get(token,VERSIONS+'?page='+page+'&per_page=100')
  const batch=Array.isArray(reply.rows)?reply.rows:reply.rows?.items||reply.rows?.versions
  check(Array.isArray(batch),'inventario de versiones inválido')
  for(const row of batch){
   check(ID.test(row.id)&&!seen.has(row.id),'paginación de versiones ambigua')
   seen.add(row.id);rows.push(row)
  }
  const pages=Number(reply.info?.total_pages||0),total=Number(reply.info?.total_count||0)
  if((pages>0&&page>=pages)||(total>0&&rows.length===total)||batch.length===0){
   check(!total||total===rows.length,'total de versiones distinto')
   return rows
  }
 }
 throw Error('BLOCKED: inventario de versiones incompleto')
}
function bindingPayload(base){
 return base.bindings.map(b=>Object.hasOwn(ORIGINS,b.name)
  ?{name:b.name,type:'plain_text',text:ORIGINS[b.name]}
  :{name:b.name,type:'inherit',version_id:ACTIVE})
}
function verifyNew(base,next,id){
 check(next.id===id&&next.annotations?.['workers/tag']===TAG,'versión candidata no acreditada')
 check(next.main_module===base.main_module&&next.modules?.length===1,'módulo principal distinto')
 const [part]=next.modules,[old]=base.modules
 check(part.name===old.name&&part.content_type===old.content_type&&sha(Buffer.from(part.content_base64,'base64'))===ACTIVE_SHA,'bytes de API distintos')
 for(const key of RUNTIME){
  const value=v=>key==='compatibility_flags'?(v[key]||[]):v[key]
  check(equal(value(next),value(base)),'runtime distinto: '+key)
 }
 check(next.bindings?.length===39&&new Set(next.bindings.map(b=>b.name)).size===39,'inventario de bindings distinto')
 for(const oldBinding of base.bindings){
  const expected=Object.hasOwn(ORIGINS,oldBinding.name)?{...oldBinding,text:ORIGINS[oldBinding.name]}:oldBinding
  check(equal(next.bindings.find(b=>b.name===oldBinding.name),expected),'binding distinto: '+oldBinding.name)
 }
 for(const key of ['assets','containers','migrations'])check(equal(next[key],base[key]),'metadatos distintos: '+key)
}
async function verifyStaged(token){
 for(const item of APPROVED){
  const d=await get(token,'/pages/projects/'+item.project+'/deployments/'+item.deployment)
  check(d.id===item.deployment&&d.url===item.origin&&d.environment==='preview'&&d.latest_stage?.status==='success'&&d.uses_functions===true&&d.deployment_trigger?.metadata?.branch==='qa-r4-ux-r3-'+CANDIDATE.slice(0,12)&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE,'Pages Stage distinto: '+item.workspace)
  await verifySurface(item.origin,item.route,item)
  if(item.trial)check(sha(await bytes(item.origin+item.trial.entry))===item.trial.sha256,'bundle Trial de Stage distinto')
 }
}
async function verifyOfficial(promoted){
 for(const item of APPROVED){
  await verifySurface(item.official,item.route,promoted?item:PREVIOUS[item.workspace])
  if(promoted&&item.trial)await readback(async()=>check(sha(await bytes(item.official+item.trial.entry))===item.trial.sha256,'bundle Trial oficial distinto'))
 }
}
async function checkProduction(token,proof){
 const current=(await get(token,'/workers/scripts/intap-api/deployments')).deployments?.[0]
 check(current?.id===proof.production.id&&current.versions?.length===1&&current.versions[0].version_id===PROD&&Number(current.versions[0].percentage)===100,'Producción Worker cambió')
 for(const item of APPROVED){
  const p=await get(token,'/pages/projects/'+item.project)
  check(p.canonical_deployment?.id===PROD_PAGES[item.project]&&p.canonical_deployment?.environment==='production'&&p.source?.config?.production_deployments_enabled===false,'Producción Pages cambió: '+item.project)
  const old=await get(token,'/pages/projects/'+item.project+'/deployments/'+PREVIEW_PAGES[item.project])
  check(old.id===PREVIEW_PAGES[item.project]&&old.environment==='preview'&&old.latest_stage?.status==='success'&&old.url===proof.pages[item.project].origin,'rollback Pages no acreditado: '+item.project)
 }
}
function postOnce(token,path,body,receipt,transport=execFileSync){
 check(path===VERSIONS+'?deploy=false'||path===DEPLOYMENTS,'POST fuera de alcance')
 check(/^Bearer [^\s]+$/.test(token),'cabecera OAuth inválida')
 const temporary=mkdtempSync(join(tmpdir(),'r4-ux-r3-post-'))
 let observation
 try{
  const headers=join(temporary,'headers'),payload=join(temporary,'body')
  writeFileSync(headers,'Authorization: '+token+'\nContent-Type: application/json\n',{mode:0o600})
  writeFileSync(payload,JSON.stringify(body),{mode:0o600})
  const output=transport('/usr/bin/curl',['--disable','--ipv4','--http1.1','--proto','=https','--silent','--show-error','--connect-timeout','20','--max-time','120','--retry','0','--request','POST','--header','@'+headers,'--data-binary','@'+payload,'--write-out','\n%{http_code}','--',BASE+path],{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024})
  const i=output.lastIndexOf('\n'),status=Number(output.slice(i+1))
  let json
  try{json=JSON.parse(output.slice(0,i))}catch{}
  observation={httpStatus:i>=0&&Number.isInteger(status)?status:null,success:i>=0&&status>=200&&status<300&&json?.success===true, id:ID.test(json?.result?.id)?json.result.id:null,codes:(json?.errors||[]).map(e=>String(e.code)).filter(c=>/^\d{1,12}$/.test(c))}
 }catch(error){
  observation={success:false,transportExit:Number.isInteger(error.status)?error.status:null}
 }finally{rmSync(temporary,{recursive:true,force:true})}
 save(receipt,observation)
 check(observation.success&&observation.id,'POST sin confirmación; reconciliar el marcador y '+receipt)
 return observation.id
}
async function preflight(token){
 check(git('ls-remote',repository,remoteBranch).split(/\s+/)[0]===CANDIDATE,'rama candidata cambió')
 check(git('ls-remote',repository,'refs/heads/main').split(/\s+/)[0]==='e28b934a61c669ed270a656ae42cf68c1b518a82','main cambió')
 git('diff','--exit-code',ACTIVE_SOURCE,CANDIDATE,'--','api','functions','shared','package.json','package-lock.json','app/package.json','web/package.json','docs/releases')
 const ci=await verifyCI()
 const report=local('stage-pass.json'),baseline=local('baseline.private.json')
 check(report.result==='R4_UX_R3_STAGE_APP_WEB_PASS'&&report.candidate===CANDIDATE&&report.ciRun===ci&&ci===47476379869&&report.productionUnchanged===true&&report.previewActive===false&&report.apiRecompiled===false&&report.dbWrites===0&&equal(report.rollback,baseline.proof),'recibo Stage distinto')
 for(const item of APPROVED){
  check(equal(item,report[item.workspace]),'recibo Stage distinto: '+item.workspace)
  check(sha(readFileSync(join(STAGE,item.workspace+'-functions.bundle')))===item.functionsSha256,'artefacto local Functions distinto: '+item.workspace)
 }
 check(baseline.proof.preview.id==='cb303b3e-8b0b-458d-a9c1-91dce37eb6fa'&&baseline.proof.preview.version===ACTIVE&&baseline.proof.production.id==='47af339a-99aa-4943-bf4a-9ae4b3aeff1e','rollback distinto')
 check(equal(await live(token),baseline),'baseline autenticada distinta')
 await verifyStaged(token)
 await verifyOfficial(false)
 const versions=await inventory(token)
 const index=versions.findIndex(row=>row.id===ACTIVE)
 check(index>=0,'versión de rollback ausente del inventario')
 check(!versions.some(row=>[CANDIDATE,TAG].includes(row.annotations?.['workers/tag'])),'candidato ya existe; reconciliar')
 for(const row of versions.slice(0,index)){
  const candidate=await get(token,VERSIONS+'/'+row.id)
  check(candidate.id===row.id&&Array.isArray(candidate.bindings),'versión posterior no acreditada')
  const matches=candidate.bindings.filter(b=>Object.hasOwn(ORIGINS,b.name)&&b.text===ORIGINS[b.name])
  check(matches.length===0,'versión posterior ya referencia un origen candidato; reconciliar')
 }
 return {baseline,ci,versions}
}
async function main(){
 const mode=process.argv[2]
 check(process.argv.length===3&&['--check','--resume'].includes(mode),'usar --check o --resume')
 check(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'usar OAuth habitual')
 check(!['recovery-attempt.json','recovery-upload-response.json','new-version.json','activation-attempt.json','recovery-activation-response.json','receipt.json'].some(exists),'hay intento previo de promoción; reconciliar por lectura')
 const token=auth()
 const {baseline,ci,versions}=await preflight(token)
 const base=baseline.v,bindings=bindingPayload(base)
 check(bindings.filter(b=>b.type==='inherit').length===37&&bindings.filter(b=>b.type==='plain_text').length===2,'delta distinto de dos orígenes')
 const preflightReceipt={result:'R4_UX_R3_PREVIEW_PREFLIGHT_PASS',candidate:CANDIDATE,ci,worker:WORKER,rollback:ACTIVE,origins:ORIGINS,moduleSha256:ACTIVE_SHA,bindingsInherited:37,versionsScanned:versions.length}
 if(mode==='--check'){console.log(JSON.stringify(preflightReceipt,null,2));return}
 check(equal(await live(token),baseline),'baseline cambió antes de cargar versión')
 const upload={main_module:base.main_module,modules:base.modules.map(({name,content_type,content_base64})=>({name,content_type,content_base64})),bindings,annotations:{'workers/tag':TAG,'workers/message':'R4 UX R3 App and Web Preview; rollback '+ACTIVE}}
 for(const key of RUNTIME)if(base[key]!=null)upload[key]=base[key]
 mkdirSync(DIR,{recursive:true,mode:0o700})
 save('recovery-attempt.json',{...preflightReceipt,payloadSha256:sha(JSON.stringify(sort(upload))),priorVersionIds:versions.map(row=>row.id)})
 const id=postOnce(token,VERSIONS+'?deploy=false',upload,'recovery-upload-response.json')
 verifyNew(base,await get(token,VERSIONS+'/'+id+'?include=modules'),id)
 save('new-version.json',{candidate:CANDIDATE,id,origins:ORIGINS})
 check(equal(await live(token),baseline),'baseline cambió antes de activar')
 await verifyOfficial(false)
 save('activation-attempt.json',{candidate:CANDIDATE,oldVersion:ACTIVE,newVersion:id})
 const deployment=postOnce(token,DEPLOYMENTS,{strategy:'percentage',versions:[{version_id:id,percentage:100}],annotations:{'workers/message':'R4 UX R3 App and Web Preview; rollback '+ACTIVE}},'recovery-activation-response.json')
 await readback(async()=>{
  const d=(await get(token,DEPLOYMENTS)).deployments?.[0]
  check(d?.id===deployment&&d.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100,'readback de tráfico Preview distinto')
 })
 verifyNew(base,await get(token,VERSIONS+'/'+id+'?include=modules'),id)
 await verifyOfficial(true)
 await checkProduction(token,baseline.proof)
 const receipt={...preflightReceipt,result:'R4_UX_R3_PREVIEW_ACTIVE_PASS',newVersion:id,newDeployment:deployment,traffic:100,productionUnchanged:true,dbWrites:0,authenticatedQA:'PENDING',evidence:DIR}
 save('receipt.json',receipt)
 console.log(JSON.stringify(receipt,null,2))
}
main().catch(error=>{
 const message=String(error?.message||'')
 const code=[error?.code,error?.cause?.code].find(x=>typeof x==='string'&&/^[A-Z0-9_]{1,40}$/.test(x))
 console.error(message.startsWith('BLOCKED:')?message:'BLOCKED: '+(code||error?.name||'Error'))
 console.error('Evidence: '+DIR)
 process.exitCode=1
})
