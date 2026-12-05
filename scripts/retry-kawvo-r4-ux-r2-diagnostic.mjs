// Reconcile ambiguous App-only promotion; existing version preferred, one authorized retry only after verified absence.
// No production deployment or database mutation; no repeat of Stage.
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'

process.umask(0o077)
const CANDIDATE='508be45988a8daa5bd4a3c27fd23f6ad01a5db28'
const WORKER='intap-api-preview'
const ACTIVE='efffde33-1564-477e-a812-873d40f8447a'
const ACTIVE_SHA='ae6beece382c8da607561c596e4f5c6ce4dbbd8866ca8555e80fea75e2844030'
const ACTIVE_SOURCE='246f600203745766c3cd57e25b659b1f56e18478'
const PROD='766e8d93-260c-4fb7-841c-a833515bf9d6'
const DB='e9f46214-623f-48da-af13-74198e12b222'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
const TAG='KAWVO-R4-P0-PREVIEW-'+CANDIDATE.slice(0,12)
const ROOT=process.cwd()
const STAGE=join(homedir(),'intap-release-logs','r4-p0-integrated-stage-'+CANDIDATE.slice(0,12))
const DIR=join(homedir(),'intap-release-logs','r4-p0-integrated-promotion-'+CANDIDATE.slice(0,12))
const SCHEMA=join(homedir(),'intap-release-logs','kawvo-r4-preview-schema-6kyPtiFO')
const PROD_PAGES={'intap-web2':'166657db-e27e-4a5b-9396-1232aa4d0fd0','intap-link':'f4c4990d-98ed-42a3-a989-cd082a7168f4'}
const PREVIEW_PAGES={'intap-web2':'288a867e-7e4c-4d57-b80d-b0da71c2592d','intap-link':'07aa15e6-637f-4fe5-a7da-b63b766601e3'}
const runtime=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports']
const check=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)}
const sha=x=>createHash('sha256').update(x).digest('hex')
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x
const equal=(a,b)=>JSON.stringify(sort(a??null))===JSON.stringify(sort(b??null))
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const save=(name,v)=>writeFileSync(join(DIR,name),JSON.stringify(v,null,2),{mode:0o600,flag:'wx'})
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
function auth(){
  if(process.env.CLOUDFLARE_API_TOKEN)return 'Bearer '+process.env.CLOUDFLARE_API_TOKEN
  execFileSync(join(ROOT,'node_modules/.bin/wrangler'),['whoami'],{cwd:ROOT,stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false'}})
  const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
  check(paths.length===1,'sesión Wrangler ausente o ambigua')
  const token=readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
  check(token,'sesión sin token legible después de whoami')
  return 'Bearer '+token
}
async function request(token,method,path,payload){return method==='GET'?retry(()=>requestOnce(token,method,path,payload)):requestOnce(token,method,path,payload)}
export async function requestOnce(token,method,path,payload,transport=execFileSync){
 if(method==='POST'){
  check(path==='/workers/workers/'+WORKER+'/versions?deploy=false'&&payload,'POST fuera de alcance');
  const {mkdtempSync,rmSync}=await import('node:fs');
  const dir=mkdtempSync(join(tmpdir(),'kawvo-transport-'));
  try{
   const body=join(dir,'body.json'),headers=join(dir,'headers');
   check(!/[\r\n]/.test(token),'token inválido');
   writeFileSync(body,JSON.stringify(payload),{mode:0o600,flag:'wx'});
   writeFileSync(headers,'Authorization: '+token+'\nContent-Type: application/json\n',{mode:0o600,flag:'wx'});
   let out;
   try{out=transport('/usr/bin/curl',['--disable','--http1.1','--proto','=https','--silent','--show-error','--connect-timeout','20','--max-time','120','--retry','0','--request','POST','--header','@'+headers,'--data-binary','@'+body,'--write-out','\n%{http_code}',BASE+path],{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024});}
   catch{throw Error('BLOCKED: transporte ambiguo; no repetir')}
   const i=out.lastIndexOf('\n'),status=Number(out.slice(i+1));
   let j;try{j=JSON.parse(out.slice(0,i))}catch{j=null}
   const diagnostic={httpStatus:Number.isInteger(status)?status:null,success:j?.success===true,errorCodes:Array.isArray(j?.errors)?j.errors.map(e=>String(e.code??'unknown')).filter(c=>/^[0-9]{1,12}$/.test(c)):[]}
   if(!(i>=0&&status>=200&&status<300&&j?.success===true)){const e=Error('BLOCKED: respuesta de carga no acreditada HTTP '+diagnostic.httpStatus+' codes '+diagnostic.errorCodes.join(','));e.diagnostic=diagnostic;throw e}
   return j.result;
  }finally{rmSync(dir,{recursive:true,force:true})}
 }
  check(method==='GET'&&!payload||method==='POST'&&['/workers/workers/'+WORKER+'/versions?deploy=false','/workers/scripts/'+WORKER+'/deployments'].includes(path)&&payload,'operación fuera de Stage API')
  let res=await fetch(BASE+path,{method,headers:{Authorization:token,...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined,redirect:'error',signal:AbortSignal.timeout(method==='GET'?30000:120000)})
  if(method==='GET'&&res.status===401&&!process.env.CLOUDFLARE_API_TOKEN){await res.arrayBuffer();res=await fetch(BASE+path,{method:'GET',headers:{Authorization:auth()},redirect:'error',signal:AbortSignal.timeout(30000)})}
  const j=await res.json().catch(()=>null)
  check(res.ok&&j?.success===true,method+' '+path+' HTTP '+res.status+' codes '+(j?.errors||[]).map(e=>e.code).join(','))
  return path.includes('/versions?page=')?{data:j.result,info:j.result_info||null}:j.result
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


const API=ACTIVE,API_SHA=ACTIVE_SHA
const APP={deployment:'9f94271e-f5a6-41c2-b722-e3633f1da01a',origin:'https://9f94271e.intap-web2.pages.dev',entry:'/assets/index-C44Gzc1q.js',appSha:'c646194bfcad24779cfc3ceebdf877ea658d01794eedbddba6d4dd8f28509b48',functionsSha256:'539c4566971070fe0c473c04665791e20984b4b525d8087458156ef816fb43a8'}
const WEB={deployment:PREVIEW_PAGES['intap-link'],origin:'https://07aa15e6.intap-link.pages.dev',entry:'/assets/index-CJJLY5g_.js'}
const V='/workers/workers/'+WORKER+'/versions/',D='/workers/scripts/'+WORKER+'/deployments'
const entry=b=>b.toString().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
async function bytes(url){const r=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});check(r.ok,'HTTP '+r.status+' '+url);return Buffer.from(await r.arrayBuffer())}
async function retry(fn){let error;for(let i=0;i<4;i++){try{return await fn()}catch(e){error=e;if(i<3)await new Promise(r=>setTimeout(r,3000*(i+1)))}}throw error}
async function active(token,id){const x=(await request(token,'GET',D)).deployments?.[0];check(x?.versions?.length===1&&x.versions[0].version_id===id&&Number(x.versions[0].percentage)===100,'tráfico Preview distinto');return x.id}
async function protectedProduction(token,baseline){
 const p=(await request(token,'GET','/workers/scripts/intap-api/deployments')).deployments?.[0]
 check(p?.id===baseline.proof.production.id&&p.versions?.length===1&&p.versions[0].version_id===PROD&&Number(p.versions[0].percentage)===100,'Producción API cambió')
 for(const project of ['intap-web2','intap-link']){
  const x=await request(token,'GET','/pages/projects/'+project)
  check(x.source?.config?.production_deployments_enabled===false&&x.canonical_deployment?.id===PROD_PAGES[project]&&x.canonical_deployment?.environment==='production','Producción Pages cambió')
  const old=await request(token,'GET','/pages/projects/'+project+'/deployments/'+PREVIEW_PAGES[project])
  check(old.id===PREVIEW_PAGES[project]&&old.environment==='preview'&&old.latest_stage?.status==='success','rollback Pages no disponible')
 }
}
function verifyVersion(v,id,base,promoted){
 check(v.id===id&&v.main_module===base.main_module&&v.modules?.length===1&&v.modules[0].name===base.modules[0].name&&v.modules[0].content_type===base.modules[0].content_type&&sha(Buffer.from(v.modules[0].content_base64,'base64'))===API_SHA,'módulo API distinto')
 if(promoted)check(v.annotations?.['workers/tag']===TAG,'tag de promoción distinto')
 check(v.bindings?.length===39&&new Set(v.bindings.map(b=>b.name)).size===39,'inventario bindings distinto')
 for(const b of base.bindings){
  const expected=promoted&&b.name==='APP_PAGES_ORIGIN'?{...b,text:APP.origin}:b
  check(equal(v.bindings.find(n=>n.name===b.name),expected),'binding distinto: '+b.name)
 }
 for(const k of runtime)check(equal(k==='compatibility_flags'?(v[k]||[]):v[k],k==='compatibility_flags'?(base[k]||[]):base[k]),'runtime distinto: '+k)
}
async function surface(origin,route,expected,digest){check(entry(await bytes(origin+route))===expected,'entry distinto '+origin);const h=sha(await bytes(origin+expected));if(digest)check(h===digest,'bytes distintos '+origin);return h}
async function smoke(){
 const slug='r4-p0-smoke-absent-'+CANDIDATE.slice(0,12)
 const checks={}
 for(const [name,url] of [['public','https://preview.intaprd.com/api/v1/public/profiles/'+slug+'/reviews'],['sponsored','https://preview.intaprd.com/api/v1/public/sponsored/'+slug+'/reviews']]){
 const r=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)}),j=await r.json().catch(()=>null)
 check(r.status===200&&j?.ok===true&&j.data===null,'contrato público '+name);checks[name]=r.status
 }
 for(const [name,path] of [['private','/api/v1/me/profile/reviews/'+slug],['sponsoredPrivate','/api/v1/me/sponsored-profile/reviews/'+slug],['commercial','/api/v1/sponsor/commercial/contact-message'],['directory','/api/v1/me/intapcard/accounts'],['home','/api/v1/me/home-route']]){
 const r=await fetch('https://app.preview.intaprd.com'+path,{cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(30000)})
 check([401,403].includes(r.status),'ruta privada sin sesión: '+name+' HTTP '+r.status);checks[name]=r.status
 }
 return checks
}
async function main(){
 const authorized=process.argv.length===3&&process.argv[2]==='AUTORIZO UN REINTENTO R4 UX R2 PREVIEW'
 check(authorized||process.argv.length===2,'argumento de promoción inválido')
 check(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'usar OAuth habitual')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/qa/kawvo-r4-publication-ux-r2-2026-12-05').split(/\s+/)[0]===CANDIDATE,'candidato cambió')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/main').split(/\s+/)[0]==='e28b934a61c669ed270a656ae42cf68c1b518a82','main cambió')
 const ciR=await fetch('https://api.github.com/repos/pgcsoluciones/intap-link/actions/runs/47461740279',{headers:{Accept:'application/vnd.github+json','User-Agent':'Kawvo-R4-P0'},redirect:'error',signal:AbortSignal.timeout(30000)})
 check(ciR.ok,'CI no accesible');const ci=await ciR.json()
 check(ci.head_sha===CANDIDATE&&ci.status==='completed'&&ci.conclusion==='success','CI exacta no verde')
 const previous=read(join(homedir(),'intap-release-logs','r4-p0-integrated-promotion-'+ACTIVE_SOURCE.slice(0,12),'preview-pass.json'))
 check(previous.result==='R4_P0_PREVIEW_ACTIVE_PASS'&&previous.candidate===ACTIVE_SOURCE&&previous.version===ACTIVE&&previous.moduleSha256===ACTIVE_SHA&&previous.app===PREVIEW_PAGES['intap-web2']&&previous.web===WEB.deployment&&previous.productionUnchanged===true,'recibo Preview previo distinto')
 git('diff','--exit-code',ACTIVE_SOURCE,CANDIDATE,'--','api','web','functions','shared','package.json','package-lock.json','app/package.json','api/package.json','docs/releases')
 check(equal(git('diff','--name-only',ACTIVE_SOURCE,CANDIDATE).split('\n').sort(),['app/src/components/admin/sponsored/SponsoredDashboard.tsx','scripts/test-r4-p0-ux-continuity.mjs'].sort()),'delta App distinto')
 const receipt=read(join(STAGE,'stage-pass.json')),baseline=read(join(STAGE,'baseline.private.json'))
 check(receipt.result==='R4_P0_STAGE_APP_ONLY_PASS'&&receipt.apiRecompiled===false&&receipt.candidate===CANDIDATE&&receipt.apiVersion===API&&receipt.apiModuleSha256===API_SHA&&equal(receipt.app,APP)&&receipt.web.deployment===WEB.deployment&&receipt.web.origin===WEB.origin&&receipt.web.reused===true&&receipt.dbWrites===0&&receipt.productionUnchanged===true&&receipt.previewActive===false&&equal(receipt.rollback,baseline.proof),'recibo Stage distinto')
 check(baseline.v.id===ACTIVE&&baseline.proof.preview.version===ACTIVE&&baseline.proof.preview.id==='627cd143-f195-44f1-81c7-d27e2d7a6f8c'&&baseline.proof.moduleSha===ACTIVE_SHA,'baseline distinta')
 check(sha(readFileSync(join(STAGE,'source/app/dist',APP.entry.slice(1))))===APP.appSha&&sha(readFileSync(join(STAGE,'app-functions.bundle')))===APP.functionsSha256,'artefactos Stage cambiaron')
 let token=auth()
 const base=await request(token,'GET',V+ACTIVE+'?include=modules')
 check(equal(base,baseline.v),'baseline remota distinta')
 const staged=base;verifyVersion(staged,API,base,false)
 await protectedProduction(token,baseline)
 const app=await request(token,'GET','/pages/projects/intap-web2/deployments/'+APP.deployment)
 check(app.id===APP.deployment&&app.url===APP.origin&&app.environment==='preview'&&app.latest_stage?.status==='success'&&app.uses_functions===true&&app.deployment_trigger?.metadata?.commit_hash===CANDIDATE&&app.deployment_trigger?.metadata?.branch==='qa-r4-p0-'+CANDIDATE.slice(0,12),'Stage App distinto')
 await retry(()=>surface(APP.origin,'/admin/login',APP.entry,APP.appSha))
 const webHash=await retry(()=>surface(WEB.origin,'/',WEB.entry))
 const info={candidate:CANDIDATE,rollback:ACTIVE,reusedApi:API,apiRecompiled:false,moduleSha256:API_SHA,app:APP.deployment,web:WEB.deployment,bindings:39}
 mkdirSync(DIR,{recursive:true,mode:0o700})
 const inactivePath=join(DIR,'inactive.json'),attempt=join(DIR,'activate-attempt.json'),upload=join(DIR,'upload-attempt.json')
 let id
 if(existsSync(inactivePath)){
 const r=read(inactivePath);for(const [k,v] of Object.entries(info))check(r[k]===v,'recibo inactivo distinto')
 id=r.version;check(/^[a-f0-9-]{36}$/i.test(id||'')&&id!==ACTIVE&&id!==API,'ID inactivo inválido')
 verifyVersion(await request(token,'GET',V+id+'?include=modules'),id,base,true)
 }else{
 check(!existsSync(attempt),'activación previa registrada')
 check(equal(await live(token),baseline),'baseline activa cambió')
 const oldOrigin=baseline.proof.pages['intap-web2'].origin,oldEntry=entry(await retry(()=>bytes(oldOrigin+'/admin/login')))
 check(oldEntry,'entry anterior ausente')
 const oldHash=await retry(()=>surface(oldOrigin,'/admin/login',oldEntry))
 await retry(()=>surface('https://app.preview.intaprd.com','/admin/login',oldEntry,oldHash))
 await retry(()=>surface('https://preview.intaprd.com','/',WEB.entry,webHash))
 const payload={main_module:staged.main_module,modules:staged.modules.map(({name,content_type,content_base64})=>({name,content_type,content_base64})),bindings:base.bindings.map(b=>b.name==='APP_PAGES_ORIGIN'?{name:b.name,type:'plain_text',text:APP.origin}:{name:b.name,type:'inherit',version_id:ACTIVE}),annotations:{'workers/tag':TAG,'workers/message':'R4 P0 cumulative Preview; rollback '+ACTIVE}}
 for(const k of runtime)if(base[k]!=null)payload[k]=base[k]
 const payloadSha256=sha(JSON.stringify(sort(payload)))
 if(existsSync(upload))check(equal(read(upload),{...info,payloadSha256}),'payload del intento original distinto')
 async function inventory(){
   const rows=[],seen=new Set();let complete=false
   for(let page=1;page<=100;page++){
     const {data,info:pagination}=await request(token,'GET','/workers/workers/'+WORKER+'/versions?page='+page+'&per_page=100')
     const batch=Array.isArray(data)?data:data?.items||data?.versions
     check(Array.isArray(batch),'inventario API no reconocido')
     for(const row of batch){check(/^[a-f0-9-]{36}$/i.test(row?.id||'')&&!seen.has(row.id)&&Number.isInteger(row.number),'paginación o número ambiguo');seen.add(row.id);rows.push(row)}
     const pages=Number(pagination?.total_pages||0),total=Number(pagination?.total_count||0)
     if((pages>0&&page>=pages)||(total>0&&rows.length===total)||batch.length===0){check(!total||rows.length===total,'total de versiones distinto');complete=true;break}
   }
   check(complete&&rows.some(x=>x.id===ACTIVE),'inventario incompleto o baseline ausente')
   return rows
 }
 const rows=await inventory(),activeNumber=rows.find(x=>x.id===ACTIVE).number
 const inspect=rows.filter(x=>x.number>activeNumber||x.annotations?.['workers/tag']===TAG)
 const matches=[]
 for(const row of inspect){
   const detail=await request(token,'GET',V+row.id+'?include=modules')
   check(detail.id===row.id&&Array.isArray(detail.modules)&&detail.modules.length>0&&detail.modules.every(m=>typeof m.content_base64==='string')&&Array.isArray(detail.bindings),'versión posterior no verificable')
   const tagged=detail.annotations?.['workers/tag']===TAG||row.annotations?.['workers/tag']===TAG
   const sameOrigin=detail.bindings.some(b=>b.name==='APP_PAGES_ORIGIN'&&b.text===APP.origin)
   // API bytes are deliberately identical to the current version; origin and tag distinguish the candidate.
   if(tagged||sameOrigin){verifyVersion(detail,row.id,base,true);matches.push(detail)}
 }
 console.log(JSON.stringify({result:'R4_PREVIEW_RECONCILED_INVENTORY',candidate:CANDIDATE,versionsScanned:rows.length,versionsInspected:inspect.length,matchingVersions:matches.map(x=>x.id),active:ACTIVE,production:PROD,app:APP.deployment}))
 check(matches.length<=1,'múltiples versiones de promoción; no repetir')
 if(matches.length){id=matches[0].id;console.log('RECONCILE: versión existente verificada; no repetir carga')}
 else{
   check(authorized,'ausencia comprobada; falta autorización de único reintento')
   check(existsSync(upload)&&equal(read(upload),{...info,payloadSha256}),'intento original no acreditado')
   check(equal(read(join(DIR,'transport-upload-attempt.json')),{...info,payloadSha256,versionsScanned:473}),'journal original distinto')
   check(equal(read(join(DIR,'transport-upload-response.json')),{errorName:'Error',causeCode:'unknown'}),'respuesta original distinta')
   check(!existsSync(join(DIR,'diagnostic-upload-attempt.json'))&&!existsSync(join(DIR,'diagnostic-upload-response.json')),'transporte ya intentado; no repetir')
   token=auth();check(equal(await live(token),baseline),'baseline cambió antes de reintento')
   const again=await inventory()
   check(equal(again.map(x=>x.id).sort(),rows.map(x=>x.id).sort()),'inventario cambió; no repetir')
   check(equal(await live(token),baseline),'baseline cambió después del inventario')
   save('diagnostic-upload-attempt.json',{...info,payloadSha256,versionsScanned:rows.length})
   console.log('RECONCILE: ausencia comprobada; único reintento de versión inactiva')
   try{
     const result=await request(token,'POST','/workers/workers/'+WORKER+'/versions?deploy=false',payload)
     id=result?.id
     save('diagnostic-upload-response.json',{id:id||null})
   }catch(e){save('diagnostic-upload-response.json',{errorName:String(e?.name||'Error'),causeCode:String(e?.cause?.code||e?.code||'unknown'),diagnostic:e?.diagnostic||null});throw e}
 }
 check(/^[a-f0-9-]{36}$/i.test(id||'')&&id!==ACTIVE,'ID de promoción ambiguo')
 verifyVersion(await request(token,'GET',V+id+'?include=modules'),id,base,true)
 if(authorized)save('inactive.json',{...info,version:id})

 }
 check(!existsSync(attempt),'activación previa registrada')
 await active(token,ACTIVE);await protectedProduction(token,baseline)
 console.log(JSON.stringify({result:'R4_P0_TRANSPORT_INACTIVE_PASS',...info,version:id,activated:false,productionUnchanged:true}))
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{const msg=String(e?.message||'');console.error(msg.startsWith('BLOCKED:')?msg:'BLOCKED: '+(e?.code||e?.name||'Error'));process.exitCode=1})
