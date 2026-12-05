// Build and stage the pinned App and Web in their Preview Pages projects.
import {execFile,execFileSync,spawnSync} from 'node:child_process'
import {closeSync,openSync,existsSync,mkdirSync,readFileSync,writeFileSync,symlinkSync,mkdtempSync} from 'node:fs'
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
const offline=process.argv[2]==='--prepare-local'
const linuxWeb=process.argv[2]==='--stage-web-linux'
const diagnostic=process.argv[2]==='--diagnostico'
const recoverWeb=process.argv[2]==='AUTORIZO RECUPERAR SOLO WEB R4 UX R3 PREVIEW'
const reconcile=recoverWeb||process.argv[2]==='AUTORIZO RECONCILIAR Y COMPLETAR STAGE R4 UX R3 PREVIEW'
const resume=reconcile||process.argv[2]==='AUTORIZO CONTINUAR STAGE R4 UX R3 PREVIEW'
const DIR=offline||linuxWeb?mkdtempSync(join(tmpdir(),'kawvo-r3-local-')):join(homedir(),'intap-release-logs','r4-ux-r3-preview-stage-'+CANDIDATE.slice(0,12))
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
  if(process.env.CLOUDFLARE_API_TOKEN)return 'Bearer '+process.env.CLOUDFLARE_API_TOKEN
  execFileSync(join(ROOT,'node_modules/.bin/wrangler'),['whoami'],{cwd:ROOT,stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false'}})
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
 if(!diagnostic&&reply.status===401&&!process.env.CLOUDFLARE_API_TOKEN){
  reply=await curlRead(BASE+path,{token:auth()})
 }
 let json
 try{json=JSON.parse(reply.body.toString('utf8'))}catch{}
 const codes=Array.isArray(json?.errors)?json.errors.map(e=>String(e.code)).filter(code=>/^\d{1,12}$/.test(code)):[]
 check(reply.status>=200&&reply.status<300&&json?.success===true,method+' '+path+' HTTP '+reply.status+' codes '+codes.join(','))
 return json.result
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

const BRANCH='qa-r4-ux-r3-'+CANDIDATE.slice(0,12)
const SOURCE=join(DIR,'source')
const ENV={...process.env,CLOUDFLARE_ACCOUNT_ID:ACCOUNT,WRANGLER_SEND_METRICS:'false'}
delete ENV.KAWVO_QA_ORIGIN
function command(bin,args,cwd,log){
 try{const out=execFileSync(bin,args,{cwd,env:ENV,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024,timeout:900000});writeFileSync(join(DIR,log),out,{mode:0o600,flag:'wx'});return out}
 catch(e){if(!existsSync(join(DIR,log)))writeFileSync(join(DIR,log),String(e.stdout||'')+String(e.stderr||''),{mode:0o600,flag:'wx'});throw Error('BLOCKED: '+log+'; conservar evidencia, no repetir upload ambiguo')}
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
function prepare(targets=surfaces){
 mkdirSync(SOURCE,{mode:0o700})
 execFileSync('tar',['-x','-C',SOURCE],{input:execFileSync('git',['archive',CANDIDATE],{cwd:ROOT,maxBuffer:256*1024*1024}),stdio:['pipe','pipe','pipe']})
 for(const rel of ['node_modules','app/node_modules','api/node_modules','web/node_modules']){
  if(existsSync(join(ROOT,rel)))symlinkSync(join(ROOT,rel),join(SOURCE,rel),'dir')
 }
 const wrangler=join(ROOT,'node_modules/.bin/wrangler')
 return targets.map(s=>{
  const {workspace}=s
  command('npm',['run','build:preview','-w',workspace],SOURCE,workspace+'-build.private.log')
  const bundle=join(DIR,workspace+'-functions.bundle')
  command(wrangler,['pages','functions','build','functions','--outfile',bundle,'--output-routes-path',join(DIR,workspace+'-functions-routes.json'),'--build-output-directory',workspace+'/dist'],SOURCE,workspace+'-functions.private.log')
  return inspectBuild(s)
 })
}
function inspectBuild(surface){
 const {workspace}=surface
 const dist=join(SOURCE,workspace,'dist')
 const index=entry(readFileSync(join(dist,'index.html')))
 check(index,workspace+' sin bundle principal')
 const script=readFileSync(join(dist,index.slice(1)))
 const trial=workspace==='web'?script.toString('utf8').match(/assets\/(KawvoTrial-[A-Za-z0-9_-]+\.js)/)?.[0]:null
 if(workspace==='web')check(trial,'bundle diferido Trial ausente')
 return {
  ...surface,entry:index,sha256:sha(script),
  functionsSha256:sha(readFileSync(join(DIR,workspace+'-functions.bundle'))),
  trial:trial?{entry:'/'+trial,sha256:sha(readFileSync(join(dist,trial)))}:null,
 }
}
function requireNoUploadAttempt(){
 const journals=surfaces.flatMap(({workspace})=>[
  workspace+'-attempt.json',workspace+'-uploaded.json',workspace+'-deploy.private.log',
 ])
 check(![...journals,'stage-pass.json'].some(name=>existsSync(join(DIR,name))),'ya existe un intento de carga; reconciliar antes de continuar')
}
function readPrepared(ciRun){
 check(existsSync(DIR),'journal de preparación ausente')
 const receipt=load('prepared.json')
 check(receipt.candidate===CANDIDATE&&receipt.ciRun===ciRun,'candidato o CI del journal distintos')
 const prepared=surfaces.map(inspectBuild)
 check(equal(receipt.prepared,prepared),'artefactos preparados distintos del journal')
 return prepared
}
function reusePrepared(before,ciRun){
 check(equal(load('baseline.private.json'),before),'baseline remota distinta del journal')
 return readPrepared(ciRun)
}
async function listBranchDeployments(get,project){
 const perPage=10
 const seen=new Set(), matches=[]
 for(let page=1;;page++){
  const result=await get('/pages/projects/'+project+'/deployments?env=preview&per_page='+perPage+'&page='+page)
  const rows=Array.isArray(result)?result:result?.items
  check(Array.isArray(rows)&&rows.length<=perPage,'página de deployments no acreditada: '+project)
  for(const row of rows){
   check(row?.id&&!seen.has(row.id),'paginación inestable: '+project)
   seen.add(row.id)
   if(row.deployment_trigger?.metadata?.branch===BRANCH)matches.push(row)
  }
  if(rows.length<perPage)return matches
 }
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
const hasJournal=name=>existsSync(join(DIR,name))
const attemptRecord=prepared=>({candidate:CANDIDATE,branch:BRANCH,...prepared})
async function verifyDeployment(get,prepared,id,readBytes=bytes){
 const {workspace,project,route}=prepared
 check(/^[0-9a-f-]{36}$/.test(id),'identificador de deployment inválido: '+project)
 const d=await get('/pages/projects/'+project+'/deployments/'+id)
 check(d.id===id&&d.environment==='preview'&&d.latest_stage?.status==='success'&&d.uses_functions===true&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE,'metadata Stage no acreditada: '+project)
 check(new RegExp('^https://[a-f0-9]{8,}\\.'+project+'\\.pages\\.dev$').test(d.url),'origen inmutable no acreditado: '+project)
 const verified={...prepared,deployment:id,origin:d.url}
 const receipt=workspace+'-uploaded.json'
 if(hasJournal(receipt))check(equal(load(receipt),verified),'recibo de carga distinto: '+workspace)
 await verifySurface(d.url,route,prepared,readBytes)
 if(prepared.trial)await readback(async()=>check(sha(await readBytes(d.url+prepared.trial.entry))===prepared.trial.sha256,'chunk Trial distinto'))
 return verified
}
function saveUploaded(verified){
 const receipt=verified.workspace+'-uploaded.json'
 if(hasJournal(receipt))check(equal(load(receipt),verified),'recibo de carga distinto: '+verified.workspace)
 else save(receipt,verified)
}
async function reconcileSurface(get,prepared,readBytes=bytes,allowWebRecovery=false){
 const {workspace,project}=prepared
 const attempt=workspace+'-attempt.json'
 if(hasJournal(attempt))check(equal(load(attempt),attemptRecord(prepared)),'intento local distinto: '+workspace)
 const started=[attempt,workspace+'-uploaded.json',workspace+'-deploy.private.log'].some(hasJournal)
 const rows=await listBranchDeployments(get,project)
 console.log(JSON.stringify({
  result:'R4_UX_R3_STAGE_INVENTORY',workspace,project,localAttempt:started,
  deployments:rows.map(row=>({id:row.id,status:row.latest_stage?.status,commit:row.deployment_trigger?.metadata?.commit_hash})),
 }))
 check(rows.length<=1,'hay más de un deployment en la rama: '+project)
 if(rows.length===1)return verifyDeployment(get,prepared,rows[0].id,readBytes)
 if(started&&allowWebRecovery&&workspace==='web'){
  webRecoveryEligible(prepared)
  checkNoWebUploadProcess()
  return null
 }
 check(!started,'intento local sin deployment visible para '+workspace+'; conservar el journal y revisar el log privado')
 return null
}
const recoveryAttempt='web-recovery-attempt.json'
const recoveryLog='web-recovery-deploy.private.log'
function webRecoveryEligible(prepared){
 check(prepared.workspace==='web'&&prepared.project==='intap-link','recuperación limitada a Web')
 check(hasJournal('web-attempt.json')&&equal(load('web-attempt.json'),attemptRecord(prepared)),'intento original de Web no acreditado')
 check(!['web-uploaded.json','web-deploy.private.log',recoveryAttempt,recoveryLog,'stage-pass.json'].some(hasJournal),'hay nueva evidencia de Web; reconciliar antes de otra carga')
}
function checkNoWebUploadProcess(){
 let processes
 try{processes=execFileSync('/bin/ps',['-ax','-o','command='],{encoding:'utf8',stdio:['ignore','pipe','pipe']})}
 catch{throw Error('BLOCKED: no se pudo comprobar si Wrangler sigue ejecutándose')}
 check(!processes.split('\n').some(line=>/\bwrangler\b/i.test(line)&&/\bpages\s+deploy\b/i.test(line)&&(/\bweb\/dist\b/.test(line)||/--project-name(?:=|\s+)intap-link(?:\s|$)/.test(line))),'ya hay una carga de Web en ejecución')
}
function deployRecovery(args,prepared){
 checkNoWebUploadProcess()
 webRecoveryEligible(prepared)
 save(recoveryAttempt,attemptRecord(prepared))
 const log=openSync(join(DIR,recoveryLog),'wx',0o600)
 let result
 try{
  result=spawnSync(join(ROOT,'node_modules/.bin/wrangler'),args,{
   cwd:SOURCE,env:ENV,stdio:['ignore',log,log],timeout:900000,
  })
 }finally{closeSync(log)}
 const detail=Number.isInteger(result.status)?'salida '+result.status:result.signal||result.error?.code||'estado desconocido'
 check(!result.error&&result.status===0,'Wrangler Web recuperación ('+detail+'); consultar '+recoveryLog)
}
async function stage(token,before,prepared,recover=false,readBaseline=live){
 const {workspace,project}=prepared
 const get=p=>request(token,'GET',p)
 const config=await get('/pages/projects/'+project)
 check(config.production_branch&&config.production_branch!==BRANCH&&config.source?.config?.production_deployments_enabled===false,'rama Stage insegura: '+project)
 const deployments=()=>listBranchDeployments(get,project)
 check((await deployments()).length===0,'rama Stage ya usada: '+project)
 check(equal(await readBaseline(auth()),before),'baseline cambió antes de cargar '+workspace)
 const args=['pages','deploy',workspace+'/dist','--project-name',project,'--branch',BRANCH,'--commit-hash',CANDIDATE,'--commit-dirty=false']
 if(recover)deployRecovery(args,prepared)
 else{
  save(workspace+'-attempt.json',attemptRecord(prepared))
  command(join(ROOT,'node_modules/.bin/wrangler'),args,SOURCE,workspace+'-deploy.private.log')
 }
 const deployment=await readback(async()=>{
  const rows=await deployments()
  check(rows.length===1,'deployment ambiguo o aún no visible: '+project)
  return rows[0]
 })
 const verified=await readback(()=>verifyDeployment(get,prepared,deployment.id))
 saveUploaded(verified)
 return verified
}

function safeFailure(error){
 const message=String(error?.message||'')
 if(message.startsWith('BLOCKED:'))return {reason:message.slice(9)}
 const code=[error?.code,error?.cause?.code].find(value=>typeof value==='string'&&/^[A-Z0-9_]{1,40}$/.test(value))
 return {
  error:['Error','TypeError','SyntaxError','TimeoutError','AbortError'].includes(error?.name)?error.name:'Error',
  ...(code?{code}:{}),
  ...(Number.isInteger(error?.status)?{exitStatus:error.status}:{}),
 }
}
function verifyGitScope(){
 check(git('rev-parse',CANDIDATE+'^{commit}')===CANDIDATE,'falta candidato exacto')
 const protectedChanged=git('diff','--name-only',ACTIVE_SOURCE,CANDIDATE,'--','api','functions','shared','package.json','package-lock.json','app/package.json','web/package.json','api/package.json','docs/releases')
 check(!protectedChanged,'el candidato modifica archivos fuera del Stage App/Web')
 const dependenciesChanged=git('diff','--name-only','HEAD',CANDIDATE,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json')
 check(!dependenciesChanged,'los manifiestos o el lockfile de HEAD difieren del candidato')
}
function journalSummary(){
 return surfaces.map(({workspace})=>{
  const log=workspace==='web'&&hasJournal(recoveryLog)?recoveryLog:workspace+'-deploy.private.log'
  const raw=hasJournal(log)?readFileSync(join(DIR,log),'utf8'):''
  return {
   workspace,attempt:hasJournal(workspace+'-attempt.json'),
   uploaded:hasJournal(workspace+'-uploaded.json'),
   deployLog:hasJournal(log),deployLogBytes:Buffer.byteLength(raw),
   indicators:[
    [/Unknown argument|Unknown option/i,'opción de Wrangler no reconocida'],
    [/not a git repository/i,'Wrangler no encontró un repositorio Git'],
    [/unauthorized|not authenticated|authentication error/i,'autenticación rechazada'],
    [/certificate|ETIMEDOUT|ECONNRESET|ENOTFOUND|failed to fetch/i,'fallo de red o TLS'],
    [/Uploading Functions bundle/i,'Wrangler inició carga de Functions'],
    [/Deployment complete/i,'Wrangler informó despliegue completo'],
   ].filter(([pattern])=>pattern.test(raw)).map(([,label])=>label),
  }
 })
}
async function diagnose(){
 const report=(step,status,detail={})=>console.log(JSON.stringify({result:'R4_UX_R3_DIAGNOSTIC',step,status,...detail}))
 async function probe(step,fn){
  try{
   const value=await fn()
   report(step,'PASS',value?.detail)
   return value
  }catch(error){
   report(step,'BLOCKED',safeFailure(error))
   process.exitCode=1
   return undefined
  }
 }
 await probe('registro-local',()=>({detail:{prepared:hasJournal('prepared.json'),baseline:hasJournal('baseline.private.json'),completed:hasJournal('stage-pass.json'),projects:journalSummary()}}))
 await probe('git-alcance',verifyGitScope)
 await probe('wrangler-instalado',()=>check(existsSync(join(ROOT,'node_modules/.bin/wrangler')),'Wrangler no está instalado'))
 const ci=await probe('ci-candidato',async()=>({detail:{run:await verifyCI()}}))
 const session=await probe('sesión-oauth-local',()=>({token:readWranglerSession()}))
 const local=await probe('artefactos-locales',()=>{
  const receipt=load('prepared.json')
  check(receipt.candidate===CANDIDATE,'candidato del journal distinto')
  if(ci)check(receipt.ciRun===ci.detail.run,'CI del journal distinta')
  const prepared=surfaces.map(inspectBuild)
  check(equal(receipt.prepared,prepared),'artefactos preparados distintos del journal')
  return {prepared}
 })
 if(!session)return
 const get=p=>requestOnce(session.token,'GET',p)
 await Promise.all(surfaces.map(surface=>probe('inventario-'+surface.workspace,async()=>{
  const deployments=await listBranchDeployments(get,surface.project)
  const detail={project:surface.project,deployments:deployments.map(row=>({
   id:row.id,status:row.latest_stage?.status,commit:row.deployment_trigger?.metadata?.commit_hash,
  }))}
  report('resultados-'+surface.workspace,'OBSERVED',detail)
  check(deployments.length<=1,'más de un deployment en la rama')
  if(deployments.length===1&&local){
   const build=local.prepared.find(item=>item.workspace===surface.workspace)
   await verifyDeployment(get,build,deployments[0].id)
  }
  const attempt=journalSummary().find(item=>item.workspace===surface.workspace)
  check(deployments.length||!attempt.attempt&&!attempt.uploaded&&!attempt.deployLog,'intento local sin deployment visible')
 })))
 await probe('baseline-remota',async()=>{
  const before=await live(session.token)
  check(equal(load('baseline.private.json'),before),'baseline remota distinta del journal')
  return {detail:{preview:before.proof.preview.version,production:before.proof.production.version}}
 })
}

async function stageWebOnLinux(){
 check(process.platform==='linux'&&process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='pgcsoluciones/intap-link'&&process.env.GITHUB_REF==='refs/heads/ops/kawvo-r4-ux-r3-web-stage-linux'&&process.env.GITHUB_RUN_ATTEMPT==='1','runner o intento de GitHub Actions fuera del alcance')
 check(process.env.CLOUDFLARE_API_TOKEN&&process.env.CLOUDFLARE_ACCOUNT_ID===ACCOUNT,'credencial o cuenta Cloudflare no acreditada')
 verifyGitScope()
 check(git('rev-parse','HEAD')===CANDIDATE,'checkout candidato distinto')
 const ciRun=await verifyCI()
 const token=auth(),get=path=>request(token,'GET',path)
 const [appSurface,webSurface]=surfaces
 async function pagesBaseline(){
  const records=await Promise.all(surfaces.map(async surface=>{
   const {project,official,route}=surface
   const config=await get('/pages/projects/'+project)
   check(config.production_branch&&config.production_branch!==BRANCH&&config.source?.config?.production_deployments_enabled===false&&config.canonical_deployment?.id===PROD_PAGES[project]&&config.canonical_deployment?.environment==='production','Pages Producción no acreditada: '+project)
   const prior=await get('/pages/projects/'+project+'/deployments/'+PREVIEW_PAGES[project])
   check(prior.id===PREVIEW_PAGES[project]&&prior.environment==='preview'&&prior.latest_stage?.status==='success'&&new RegExp('^https://[a-f0-9]{8,}\\.'+project+'\\.pages\\.dev$').test(prior.url),'origen previo no acreditado: '+project)
   const assets=await verifySurface(prior.url,route)
   await verifySurface(official,route,assets)
   return [project,{production:config.canonical_deployment.id,preview:prior.id,origin:prior.url,assets}]
  }))
  return Object.fromEntries(records)
 }
 const before=await pagesBaseline()
 const appBuild={...appSurface,entry:'/assets/index-D_cDTOmj.js',sha256:'2495ec5e9b1e79df5a657ec3ab1e692e0cb4f204e0333dda98ffc833647d4a84',functionsSha256:'0f19cbf751159d7576a897cca90778e25a33876edbf7725d1220bd37d180f4c6',trial:null}
 const app=await verifyDeployment(get,appBuild,'9cbed209-87d0-4afa-8e31-1ad1d6be6f13')
 console.log('PASS: App verificada, Pages de Producción y rutas vigentes de Preview acreditadas. Preparando Web.')
 const [webBuild]=prepare([webSurface])
 check(webBuild.sha256==='083efaad130123c7e9c5792b9bfa5448d92bf272a1936c02260b30e4cfc5b2a6'&&webBuild.trial.sha256==='fbee0f2ff1010ed65548079ea1f0d8e74eaf867047b1467cc9a7bbeabe9458c2','build Linux no coincide con el candidato Web preparado')
 const rows=await listBranchDeployments(get,webSurface.project)
 check(rows.length<=1,'inventario Web ambiguo')
 console.log(rows.length===1?'Verificando el deployment registrado de Web.':'Inventario Web vacío. Iniciando una carga en Preview.')
 const web=rows.length===1?await verifyDeployment(get,webBuild,rows[0].id):await stage(token,before,webBuild,false,pagesBaseline)
 check(equal(await pagesBaseline(),before),'Pages o rutas oficiales cambiaron durante Stage Web')
 const result={result:'R4_UX_R3_WEB_PAGES_STAGE_PASS',candidate:CANDIDATE,ciRun,app,web,pages:before,workersBaseline:'PENDING',previewActivated:false,evidence:'https://github.com/pgcsoluciones/intap-link/actions/runs/'+process.env.GITHUB_RUN_ID}
 save('stage-pass.json',result)
 console.log(JSON.stringify(result,null,2))
}
async function main(){
 check(process.argv.length===3&&(offline||resume||process.argv[2]==='AUTORIZO STAGE R4 UX R3 PREVIEW'),'autorización Stage requerida')
 verifyGitScope()
 check(existsSync(join(ROOT,'node_modules/.bin/wrangler')),'dependencias bloqueadas o ausentes')
 if(offline){console.log(JSON.stringify({result:'R4_UX_R3_LOCAL_PREPARED',candidate:CANDIDATE,surfaces:prepare()},null,2));return}
 check(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'usar OAuth habitual')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/qa/kawvo-r4-publication-ux-r3-2026-12-05').split(/\s+/)[0]===CANDIDATE,'candidato cambió')
 if(resume&&!reconcile)requireNoUploadAttempt()
 if(!resume)check(!existsSync(DIR),'journal Stage existente; usar continuación solo si aún no hubo cargas')
 check(Number(execFileSync('df',['-Pk',homedir()],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])>=2*1024*1024,'espacio libre inferior a 2 GiB')
 const ciRun=await verifyCI()
 const token=auth()
 const existing=[]
 let prepared
 if(reconcile){
  prepared=readPrepared(ciRun)
  const get=p=>request(token,'GET',p)
  const inventory=await Promise.allSettled(prepared.map(build=>reconcileSurface(get,build,bytes,recoverWeb)))
  for(const outcome of inventory)if(outcome.status==='rejected')throw outcome.reason
  existing.push(...inventory.map(outcome=>outcome.value))
  check(!hasJournal('stage-pass.json')||existing.every(Boolean),'recibo Stage sin ambos deployments acreditados')
  if(recoverWeb)check(existing[0]?.deployment==='9cbed209-87d0-4afa-8e31-1ad1d6be6f13','deployment verificado de App distinto')
 }
 const before=await live(token)
 const previous={}
 for(const surface of surfaces){
  previous[surface.workspace]=await verifySurface(before.proof.pages[surface.project].origin,surface.route)
  await verifySurface(surface.official,surface.route,previous[surface.workspace])
 }
 if(resume){
  prepared=reusePrepared(before,ciRun)
  for(const verified of existing)if(verified)saveUploaded(verified)
  console.log('PASS: preparación anterior verificada; App y Web se reutilizan.')
 }else{
  mkdirSync(DIR,{recursive:true,mode:0o700})
  save('baseline.private.json',before)
  prepared=prepare()
  save('prepared.json',{candidate:CANDIDATE,ciRun,prepared})
 }
 const [appBuild,webBuild]=prepared
 const app=existing[0]||await stage(auth(),before,appBuild)
 const web=existing[1]||await stage(auth(),before,webBuild,recoverWeb)
 check(equal(await live(auth()),before),'baseline cambió; conservar Stage sin activar')
 for(const s of surfaces)await verifySurface(s.official,s.route,previous[s.workspace])
 const result={result:'R4_UX_R3_STAGE_APP_WEB_PASS',candidate:CANDIDATE,ciRun,app,web,rollback:before.proof,apiRecompiled:false,previewActive:false,productionUnchanged:true,dbWrites:0,authenticatedQA:'PENDING',evidence:DIR}
 if(hasJournal('stage-pass.json'))check(equal(load('stage-pass.json'),result),'recibo Stage distinto')
 else save('stage-pass.json',result)
 console.log(JSON.stringify(result,null,2))
}
const run=diagnostic&&process.argv.length===3?diagnose:linuxWeb&&process.argv.length===3?stageWebOnLinux:main
run().catch(error=>{
 console.error('BLOCKED: '+JSON.stringify(safeFailure(error)))
 if(linuxWeb)try{console.error(JSON.stringify(journalSummary()))}catch{}
 console.error('Evidence: '+DIR)
 process.exitCode=1
})
