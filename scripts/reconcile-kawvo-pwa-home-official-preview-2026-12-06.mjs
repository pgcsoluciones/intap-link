#!/usr/bin/env node
// PWA-HOME-01: approved official Preview App pointer only. No source build, Pages upload, D1 writes, production writes or route edits.
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
const CANDIDATE='12e758cedd3953cda29bb42d6c9be86ee3eb35e0', BASELINE='588800b037baf3f86111bedf224bbc71da561f21'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319',WORKER='intap-api-preview',PROJECT='intap-web2'
const STAGE='5df017c8-1f2d-4596-a646-31788c351450',NEW='https://5df017c8.intap-web2.pages.dev',BRANCH='pwa-home-01-preview-2026-12-06'
const OFFICIAL='https://app.preview.intaprd.com',WEB='https://preview.intaprd.com'
const PROD_API='71f54726-8c83-4f0b-9ccd-b66520843a53',PROD_APP='1fb7c82f-65b5-488e-9401-3023bc30e7c7',PROD_WEB='d03097b3-5cc7-4aa7-8670-01d07dcfa17c'
const D1='e9f46214-623f-48da-af13-74198e12b222',TAG='PWA-HOME-01-PREVIEW-'+CANDIDATE.slice(0,12)
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit'),logs=join(homedir(),'intap-release-logs')
const stageDir=join(logs,'pwa-home-01-preview-JCAxH3'),dir=join(logs,'pwa-home-01-official-'+CANDIDATE.slice(0,12))
const runtime=['main_module','compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports']
let checkpoint='inicio';const step=x=>{checkpoint=x;console.log('CHECK',x)}
const check=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)}
const hash=b=>createHash('sha256').update(b).digest('hex')
const norm=v=>Array.isArray(v)?v.map(norm):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,norm(v[k])])):v
const eq=(a,b)=>JSON.stringify(norm(a??null))===JSON.stringify(norm(b??null))
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const save=(name,x)=>writeFileSync(join(dir,name+'.json'),JSON.stringify(x,null,2),{flag:'wx',mode:0o600})
const bind=(v,name)=>v.bindings.find(b=>b.name===name)
function payload(old){
 const out={main_module:old.main_module,modules:old.modules,bindings:old.bindings.map(b=>b.name==='APP_PAGES_ORIGIN'?{name:b.name,type:'plain_text',text:NEW}:{name:b.name,type:'inherit',version_id:old.id}),annotations:{'workers/tag':TAG,'workers/message':'PWA-HOME-01 App-only Preview QA; rollback '+old.id}}
 for(const k of runtime)if(k!=='main_module'&&old[k]!=null)out[k]=old[k]
 return out
}
function verify(old,v,id){
 check(v.id===id&&eq(v.modules,old.modules),'módulos API cambiaron')
 for(const k of runtime)check(eq(v[k],old[k]),'runtime cambió '+k)
 check(v.bindings?.length===old.bindings.length&&new Set(v.bindings.map(b=>b.name)).size===old.bindings.length,'inventario bindings cambió')
 for(const b of old.bindings)check(eq(bind(v,b.name),b.name==='APP_PAGES_ORIGIN'?{...b,text:NEW}:b),'binding cambió '+b.name)
 check(v.annotations?.['workers/tag']===TAG,'anotación versión no coincide')
}
async function main(){
 check(process.argv.includes('--reconcile-promote')&&process.version==='v22.12.0','modo Preview y Node 22.12.0 requeridos')
 step('journal-local')
 check(existsSync(join(dir,'upload-attempt.json'))&&!existsSync(join(dir,'activation-attempt.json')),'journal no coincide; ninguna escritura')
 const original=read(join(dir,'upload-attempt.json'))
 check(original.candidate===CANDIDATE&&original.stage===STAGE&&original.oldVersion==='6905464c-64f5-4dcd-8683-03e1f57a3421'&&original.newApp===NEW&&original.moduleSha==='ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030'&&original.bindings===39,'recibo intento anterior no coincide')
 console.log('AMBIGUOUS_UPLOAD_JOURNAL_PASS; activación nunca intentada')
 step('recibo-stage')
 const receipt=read(join(stageDir,'preview-pass.json'))
 check(receipt.candidate===CANDIDATE&&receipt.id===STAGE&&receipt.origin===NEW&&receipt.branch===BRANCH&&receipt.productionUnchanged===PROD_APP&&receipt.officialPreviewFrontdoorChanged===false,'recibo Stage no coincide')
 const dist=join(stageDir,'source/app/dist')
 check(/^\/assets\/index-[A-Za-z0-9_-]+\.js$/.test(receipt.entry)&&hash(readFileSync(join(dist,receipt.entry)))===receipt.localHash,'bundle local no coincide')
 console.log('STAGE_LOCAL_RECEIPT_PASS')
 function readCommand(binary,args,opts){for(let i=0;i<3;i++){try{return execFileSync(binary,args,opts)}catch(e){if(i===2)throw e}}}
 step('git-remoto')
 const git=(...args)=>readCommand('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000}).trim()
 check(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===BASELINE,'main cambió')
 check(git('ls-remote','github','refs/heads/fix/pwa-home-01-2026-12-06').split(/\s+/)[0]===CANDIDATE,'candidato remoto cambió')
 step('sesion-cloudflare')
 const who=readCommand(join(root,'node_modules/.bin/wrangler'),['whoami'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,WRANGLER_SEND_METRICS:'false'},timeout:120000})
 check(who.includes(ACCOUNT),'cuenta Cloudflare incorrecta')
 const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
 check(process.env.CLOUDFLARE_API_TOKEN||paths.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 check(token,'sesión Wrangler ausente')
 async function request(method,path,body){
  // Strict allowlist for writes. No POST retries.
  check(method==='GET'||(method==='POST'&&['/workers/workers/'+WORKER+'/versions?deploy=false','/workers/scripts/'+WORKER+'/deployments'].includes(path)),'operación fuera de alcance')
  for(let i=0;i<(method==='GET'?3:1);i++){
   let r;try{r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(method==='GET'?30000:120000)})}
   catch(e){if(method==='GET'&&i<2){await new Promise(r=>setTimeout(r,1000*(i+1)));continue}throw Error('BLOCKED: '+method+' transporte ambiguo; no repetir POST')}
   if(method==='GET'&&(r.status===429||r.status>=500)&&i<2){await new Promise(r=>setTimeout(r,1000*(i+1)));continue}
   const j=await r.json().catch(()=>null)
   check(r.ok&&j?.success===true,method+' HTTP '+r.status+' codes '+(j?.errors||[]).map(e=>e.code).join(',')+'; no repetir POST')
   return j.result
  }
 }
 const get=p=>request('GET',p)
 const version=id=>get('/workers/workers/'+WORKER+'/versions/'+id+'?include=modules')
 async function active(worker){
  const d=await get('/workers/scripts/'+worker+'/deployments'),v=d.deployments?.[0]?.versions
  check(v?.length===1&&Number(v[0].percentage)===100&&/^[a-f0-9-]{36}$/.test(v[0].version_id),'tráfico no acreditado '+worker)
  return v[0].version_id
 }
 async function production(){
  check(await active('intap-api')===PROD_API,'Worker producción cambió')
  for(const [project,id] of [[PROJECT,PROD_APP],['intap-link',PROD_WEB]]){
   const p=await get('/pages/projects/'+project)
   check(p.canonical_deployment?.id===id&&p.production_branch==='main'&&p.source?.config?.production_deployments_enabled===false,'Pages producción cambió '+project)
  }
 }
 function publicGet(url){
  // macOS curl IPv4, TLS verification intact. Public GET only; no cookies/token.
  check(/^https:\/\/(?:[a-z0-9-]+\.intap-(?:web2|link)\.pages\.dev|(?:app\.)?preview\.intaprd\.com)\//.test(url),'origen GET fuera de alcance')
  const data=readCommand('curl',['-4','-sS','--connect-timeout','10','--max-time','35','--retry','2','--retry-delay','1','-H','Cache-Control: no-cache','-w','\n%{http_code}','--',url],{cwd:root,stdio:['ignore','pipe','pipe'],timeout:120000,maxBuffer:64*1024*1024})
  const status=Number(data.subarray(-3).toString())
  check(Number.isInteger(status)&&data[data.length-4]===10,'respuesta HTTP inválida')
  return {status,body:data.subarray(0,-4)}
 }
 async function bytes(url){
  const r=publicGet(url)
  check(r.status===200,'HTTP asset '+r.status+' '+new URL(url).origin);return r.body
 }
 async function entry(origin,route){
  const p=(await bytes(origin+route)).toString().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
  check(p,'asset principal ausente '+origin);return {entry:p,sha:hash(await bytes(origin+p))}
 }
 async function candidateAssets(origin){
  const e=await entry(origin,'/admin/home?source=pwa');check(e.entry===receipt.entry&&e.sha===receipt.localHash,'App candidato difiere '+origin)
  const files=readdirSync(join(dist,'assets')).filter(f=>/\.(js|css)$/.test(f))
  check(files.length>0,'assets locales ausentes')
  for(const f of files)check(hash(await bytes(origin+'/assets/'+f))===hash(readFileSync(join(dist,'assets',f))),'asset difiere '+f)
  check(hash(await bytes(origin+'/manifest.webmanifest'))===hash(readFileSync(join(dist,'manifest.webmanifest'))),'manifest difiere')
  return e
 }
 async function apiGuard(){
  const r=publicGet(OFFICIAL+'/api/v1/me/home-route')
  check(r.status===401,'autoridad P0 sin sesión: HTTP '+r.status+'; no promover App')
 }
 step('baseline-produccion')
 await production()
 console.log('PRODUCTION_BASELINE_PASS')
 step('stage-pages-remoto')
 const d=await get('/pages/projects/'+PROJECT+'/deployments/'+STAGE)
 check(d.id===STAGE&&d.url===NEW&&d.environment==='preview'&&d.latest_stage?.status==='success'&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE&&d.uses_functions===true,'Stage Pages no acreditado')
 console.log('STAGE_REMOTE_PASS')
 step('worker-preview-actual')
 const oldId=await active(WORKER);check(oldId===original.oldVersion,'tráfico Preview cambió; no continuar');const old=await version(oldId)
 check(old.id===oldId&&old.main_module==='preview-frontdoor-entry.js'&&old.modules?.length===1&&old.modules[0].name===old.main_module&&old.modules[0].content_type==='application/javascript+module','estructura frontdoor inesperada')
 check(old.bindings?.length>=1&&new Set(old.bindings.map(b=>b.name)).size===old.bindings.length&&old.bindings.every(b=>b.name&&b.type!=='inherit'),'bindings incompletos')
 check(bind(old,'ENVIRONMENT')?.text==='preview'&&bind(old,'DB')?.type==='d1'&&(bind(old,'DB')?.id??bind(old,'DB')?.database_id)===D1&&bind(old,'BUCKET')?.type==='r2_bucket'&&bind(old,'BUCKET')?.bucket_name==='intap-r2-preview','aislamiento D1/R2 Preview no acreditado')
 check(!Object.keys(old.assets||{}).length&&!old.containers?.length&&!Object.keys(old.migrations||{}).length,'recursos extra no previstos')
 const module=Buffer.from(old.modules[0].content_base64,'base64')
 check(hash(module)===original.moduleSha&&old.bindings.length===original.bindings,'módulo/bindings base cambiaron')
 check(module.toString().includes('/api/v1/me/home-route'),'API Preview no tiene autoridad P0; no conectar App')
 const oldApp=bind(old,'APP_PAGES_ORIGIN')?.text,oldWeb=bind(old,'WEB_PAGES_ORIGIN')?.text
 check(/^https:\/\/[a-z0-9-]+\.intap-web2\.pages\.dev$/.test(oldApp)&&oldApp!==NEW&&bind(old,'APP_PAGES_ORIGIN')?.type==='plain_text','destino App anterior no acreditado')
 check(/^https:\/\/[a-z0-9-]+\.intap-link\.pages\.dev$/.test(oldWeb),'destino Web Preview no acreditado')
 console.log('WORKER_PREVIEW_COMPATIBLE_PASS',oldId)
 step('app-preview-anterior')
 const oldEntry=await entry(oldApp,'/admin/login'),liveOld=await entry(OFFICIAL,'/admin/login')
 check(eq(oldEntry,liveOld)&&eq(oldEntry,original.oldEntry)&&oldApp===original.oldApp,'frontdoor App no coincide con binding original')
 step('web-preview-anterior')
 const webEntry=await entry(oldWeb,'/'),liveWeb=await entry(WEB,'/')
 check(eq(webEntry,liveWeb)&&eq(webEntry,original.webEntry)&&oldWeb===original.oldWeb,'frontdoor Web no coincide con binding original')
 step('autoridad-p0-http');await apiGuard()
 step('assets-candidato');await candidateAssets(NEW)
 step('reconciliacion-version-inactiva')
 const attempted=statSync(join(dir,'upload-attempt.json')).mtimeMs,cutoff=attempted-300000
 check(attempted<=Date.now()+10000,'fecha journal incoherente')
 // Allow the previous request time to settle before considering a new upload.
 const wait=Math.max(0,90000-(Date.now()-attempted))
 if(wait){console.log('WAIT_RECONCILIATION',Math.ceil(wait/1000));await new Promise(r=>setTimeout(r,wait))}
 const history=async()=>{
  const h=await get('/workers/workers/'+WORKER+'/versions?page=1&per_page=100')
  const rows=Array.isArray(h)?h:h?.items||h?.versions
  check(Array.isArray(rows)&&rows.length>0,'historial no acreditado')
  const seen=new Set();let previous=Infinity,previousTime=Infinity
  for(const v of rows){
   check(/^[a-f0-9-]{36}$/.test(v.id)&&!seen.has(v.id)&&Number.isSafeInteger(v.number)&&v.number<previous&&Number.isFinite(Date.parse(v.created_on))&&Date.parse(v.created_on)<=previousTime,'historial versiones no ordenado o incompleto')
   seen.add(v.id);previous=v.number;previousTime=Date.parse(v.created_on)
  }
  check(seen.has(oldId)&&Date.parse(rows.at(-1).created_on)<cutoff,'ventana de reconciliación incompleta; no subir')
  return rows.map(v=>({id:v.id,number:v.number,created:v.created_on,tag:v.annotations?.['workers/tag']??null}))
 }
 const first=await history();await new Promise(r=>setTimeout(r,2000));const second=await history()
 check(eq(first,second),'historial cambió durante reconciliación')
 const matches=second.filter(v=>v.tag===TAG),recent=second.filter(v=>Date.parse(v.created)>=cutoff)
 check(matches.length<=1,'más de una versión candidata; no activar')
 // Unknown recent version means the absence of an exact tag is not enough to retry.
 check(recent.every(v=>v.tag===TAG),'otra versión reciente o posible upload sin tag; no subir')
 console.log('VERSION_RECONCILIATION_PASS',JSON.stringify({scanned:second.length,matches:matches.map(v=>v.id),recent:recent.length}))
 await production();check(await active(WORKER)===oldId,'Preview cambió durante preflight')
 const info=original
 // Direct curl IPv4 with one POST per action, token passed through stdin, not argv.
 // Payload files contain only the retained module and inherited binding references.
 function postOnce(path,body,label){
  check(['/workers/workers/'+WORKER+'/versions?deploy=false','/workers/scripts/'+WORKER+'/deployments'].includes(path),'POST fuera de alcance')
  check(/^[A-Za-z0-9._~+\/=-]+$/.test(token),'formato token no admitido')
  const file=join(dir,label+'-payload.private.json')
  writeFileSync(file,JSON.stringify(body),{flag:'wx',mode:0o600})
  let data
  try{
   data=execFileSync('curl',['-4','-sS','--connect-timeout','20','--max-time','300','--retry','0','--request','POST','--config','-','--data-binary','@'+file,'-w','\n%{http_code}','--','https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path],{cwd:root,input:'header = "Authorization: Bearer '+token+'"\nheader = "Content-Type: application/json"\n',stdio:['pipe','pipe','pipe'],timeout:320000,maxBuffer:32*1024*1024})
  }catch(e){throw Error('BLOCKED: POST IPv4 ambiguo ('+String(e.status??e.code??'transport').replace(/[^A-Za-z0-9_-]/g,'')+'); NO repetir')}
  const status=Number(data.subarray(-3).toString())
  check(data[data.length-4]===10,'respuesta POST inválida; NO repetir')
  let j;try{j=JSON.parse(data.subarray(0,-4).toString())}catch{throw Error('BLOCKED: respuesta POST no JSON; NO repetir')}
  save(label+'-response',{status,success:j.success===true,id:j.result?.id??null,codes:(j.errors||[]).map(e=>e.code)})
  check(status>=200&&status<300&&j.success===true,'POST HTTP '+status+' codes '+(j.errors||[]).map(e=>e.code).join(',')+'; NO repetir')
  return j.result
 }
 let id=matches[0]?.id
 if(id){
  console.log('INACTIVE_VERSION_RECOVERED',id)
 }else{
  check(!existsSync(join(dir,'inactive-version.json'))&&!existsSync(join(dir,'recovery-upload-attempt.json')),'intento previo adicional; NO repetir')
  check(process.argv.includes('--reconcile-promote'),'modo recuperación explícito')
  save('recovery-upload-attempt',{candidate:CANDIDATE,oldVersion:oldId,at:new Date().toISOString(),historyHead:second[0].id})
  console.log('NO_REMOTE_VERSION_FOUND; ONE_IPV4_RECOVERY_UPLOAD')
  step('upload-inactivo-ipv4')
  const up=postOnce('/workers/workers/'+WORKER+'/versions?deploy=false',payload(old),'recovery-upload')
  id=up?.id
 }
 check(/^[a-f0-9-]{36}$/.test(id)&&id!==oldId,'versión inactiva ambigua')
 if(existsSync(join(dir,'inactive-version.json')))check(read(join(dir,'inactive-version.json')).newVersion===id,'recibo versión inactiva distinto')
 else save('inactive-version',{...info,newVersion:id})
 step('readback-version-inactiva');verify(old,await version(id),id)
 await production();check(await active(WORKER)===oldId,'Preview cambió antes de activación')
 check(eq(await entry(OFFICIAL,'/admin/login'),oldEntry),'frontdoor cambió antes de activación')
 save('activation-attempt',{oldVersion:oldId,newVersion:id})
 console.log('PREVIEW_POINTER_INACTIVE_PASS',id)
 step('activacion-preview');postOnce('/workers/scripts/'+WORKER+'/deployments',{strategy:'percentage',versions:[{version_id:id,percentage:100}],annotations:{'workers/message':'PWA-HOME-01 App-only QA; rollback '+oldId}},'activation')
 step('verificacion-trafico');check(await active(WORKER)===id,'activación no acreditada; no repetir')
 verify(old,await version(id),id)
 step('verificacion-final-produccion');await production()
 step('verificacion-final-app');await candidateAssets(OFFICIAL);await apiGuard()
 check(eq(await entry(WEB,'/'),webEntry),'Web Preview cambió')
 const done={...info,newVersion:id,result:'PWA_HOME_OFFICIAL_PREVIEW_PASS',productionUnchanged:true,webUnchanged:true,apiBytesUnchanged:true,authenticatedQA:'PENDING'}
 save('promotion-pass',done);console.log(JSON.stringify(done,null,2));console.log('PWA_HOME_OFFICIAL_PREVIEW_PASS',OFFICIAL+'/admin/home?source=pwa')
}
function selftest(){
 const old={id:'old',main_module:'m',modules:[{name:'m',content_base64:'YQ=='}],bindings:[{name:'APP_PAGES_ORIGIN',type:'plain_text',text:'old'},{name:'DB',type:'d1',id:'db'},{name:'SECRET',type:'secret_text'}],compatibility_date:'2024-02-08'}
 const p=payload(old);check(p.bindings[0].text===NEW&&p.bindings[1].type==='inherit'&&p.bindings[2].version_id==='old','payload')
 const v={...old,id:'new',bindings:[{...old.bindings[0],text:NEW},...old.bindings.slice(1)],annotations:{'workers/tag':TAG}}
 verify(old,v,'new')
 for(const mutated of [{...v,modules:[]},{...v,bindings:v.bindings.map(b=>b.name==='DB'?{...b,id:'other'}:b)},{...v,compatibility_date:'2025-01-01'},{...v,bindings:v.bindings.slice(0,2)}]){
  let blocked=false;try{verify(old,mutated,'new')}catch{blocked=true}check(blocked,'guard mutation failed')
 }
 console.log('SELFTEST_PASS payload, readback, four drift guards')
}
if(process.argv.includes('--self-test'))selftest();else main().catch(e=>{const code=String(e.code||e.cause?.code||e.name||'unknown').replace(/[^A-Za-z0-9_-]/g,'').slice(0,50);console.error(String(e.message||e).startsWith('BLOCKED:')?e.message:'BLOCKED: '+checkpoint+'; código '+code+'; no repetir');console.error('PROMOTION_JOURNAL',JSON.stringify({directory:existsSync(dir),uploadAttempt:existsSync(join(dir,'upload-attempt.json')),activationAttempt:existsSync(join(dir,'activation-attempt.json'))}));process.exitCode=1})
