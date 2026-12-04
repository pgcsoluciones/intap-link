// Exhaustive paginated recovery; one expressly authorized inactive retry only when absent; Stage App once.
// Operational branch is separate from the product candidate. Never activates traffic.
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'

process.umask(0o077)
const CANDIDATE='f012ddc2d510dcd8f520e75c30fe68e7df42b13b'
const WORKER='intap-api-preview'
const ACTIVE='28ffd395-c5ac-4700-935a-342f5a929919'
const ACTIVE_SHA='590b49363c881763fdc1840ceea65bc83e197df21ffd8bb480d054d8b47762cd'
const ACTIVE_SOURCE='518ac286fab1cb34828724113bbf19d52c1cc60a'
const PROD='766e8d93-260c-4fb7-841c-a833515bf9d6'
const DB='e9f46214-623f-48da-af13-74198e12b222'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
const TAG='KAWVO-R4-P0-STAGE-'+CANDIDATE.slice(0,12)
const ROOT=process.cwd()
const DIR=join(homedir(),'intap-release-logs','r4-p0-integrated-stage-'+CANDIDATE.slice(0,12))
const SCHEMA=join(homedir(),'intap-release-logs','kawvo-r4-preview-schema-6kyPtiFO')
const PROD_PAGES={'intap-web2':'166657db-e27e-4a5b-9396-1232aa4d0fd0','intap-link':'f4c4990d-98ed-42a3-a989-cd082a7168f4'}
const PREVIEW_PAGES={'intap-web2':'3096cfd4-0281-4916-a9e4-5b4f90194d65','intap-link':'07aa15e6-637f-4fe5-a7da-b63b766601e3'}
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
async function request(token,method,path,payload){
  check(method==='GET'&&!payload||method==='POST'&&path==='/workers/workers/'+WORKER+'/versions?deploy=false'&&payload,'operación fuera de Stage inactivo')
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

const BRANCH='qa-r4-p0-'+CANDIDATE.slice(0,12)
const SOURCE=join(DIR,'source')
const ENV={...process.env,CLOUDFLARE_ACCOUNT_ID:ACCOUNT,WRANGLER_SEND_METRICS:'false'}
delete ENV.KAWVO_QA_ORIGIN
function command(bin,args,cwd,log){
 try{const out=execFileSync(bin,args,{cwd,env:ENV,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024,timeout:900000});writeFileSync(join(DIR,log),out,{mode:0o600,flag:'wx'});return out}
 catch(e){if(!existsSync(join(DIR,log)))writeFileSync(join(DIR,log),String(e.stdout||'')+String(e.stderr||''),{mode:0o600,flag:'wx'});throw Error('BLOCKED: '+log+'; conservar evidencia, no repetir upload ambiguo')}
}
async function bytes(url){const r=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});check(r.ok,'HTTP '+r.status+' '+url);return Buffer.from(await r.arrayBuffer())}
const entry=x=>x.toString().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
async function main(){
 check(process.argv.length===3&&process.argv[2]==='AUTORIZO RECONCILIAR Y UN REINTENTO API INACTIVO SI AUSENTE','autorización Stage requerida')
 check(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'usar OAuth habitual')
 check(git('rev-parse',CANDIDATE+'^{commit}')===CANDIDATE,'falta candidato exacto')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/qa/kawvo-r4-p0-ux-corrections-2026-12-04').split(/\s+/)[0]===CANDIDATE,'candidato cambió')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/main').split(/\s+/)[0]==='e28b934a61c669ed270a656ae42cf68c1b518a82','main cambió')
 git('diff','--exit-code',ACTIVE_SOURCE,CANDIDATE,'--','web','functions','shared','package.json','package-lock.json','app/package.json','api/package.json','docs/releases/kawvo-r4-proposed-migrations','docs/releases/kawvo-sponsor-contact-proposed-migrations')
 git('diff','--exit-code','HEAD',CANDIDATE,'--','package.json','package-lock.json','app/package.json','api/package.json')
 check(existsSync(DIR)&&existsSync(join(DIR,'api-attempt.json'))&&existsSync(join(DIR,'prepared.json'))&&existsSync(join(DIR,'baseline.private.json')),'journal incompleto')
 check(!['api-stage-pass.json','app-attempt.json','app-stage-pass.json','stage-pass.json'].some(n=>existsSync(join(DIR,n))),'existen recibos posteriores; reconciliar sin repetir')
 check(existsSync(join(DIR,'source','app','dist','index.html')),'App preparada ausente')
 const ciR=await fetch('https://api.github.com/repos/pgcsoluciones/intap-link/actions/runs/47250332439',{headers:{Accept:'application/vnd.github+json','User-Agent':'Kawvo-R4-P0'},redirect:'error',signal:AbortSignal.timeout(30000)})
 check(ciR.ok,'CI no accesible');const ci=await ciR.json()
 check(ci.head_sha===CANDIDATE&&ci.status==='completed'&&ci.conclusion==='success','CI exacta no verde')
 // Existing accepted schema and Web are inherited, not migrated or uploaded again.
 const prior=read(join(homedir(),'intap-release-logs','r4-p0-integrated-promotion-'+ACTIVE_SOURCE.slice(0,12),'preview-pass.json'))
 check(prior.result==='R4_P0_PREVIEW_ACTIVE_PASS'&&prior.candidate===ACTIVE_SOURCE&&prior.version===ACTIVE&&prior.productionUnchanged===true&&prior.web===PREVIEW_PAGES['intap-link']&&prior.app===PREVIEW_PAGES['intap-web2'],'recibo Preview previo distinto')
 let token=auth()
 const before=await live(token)
 for(const [project,route,official] of [['intap-web2','/admin/login','https://app.preview.intaprd.com'],['intap-link','/','https://preview.intaprd.com']]){
  const origin=before.proof.pages[project].origin,a=entry(await bytes(origin+route)),b=entry(await bytes(official+route))
  check(a&&a===b,'origen oficial distinto: '+project)
 }
 const journal=read(join(DIR,'baseline.private.json'))
 check(equal(journal,before),'baseline del journal distinta de Cloudflare')
 const prepared=read(join(DIR,'prepared.json')),attempt=read(join(DIR,'api-attempt.json'))
 check(prepared.candidate===CANDIDATE&&attempt.candidate===CANDIDATE&&attempt.baseline===ACTIVE&&attempt.tag===TAG,'identidad del journal distinta')
 const code=readFileSync(join(DIR,'preview-frontdoor-entry.js'))
 const module={name:before.v.main_module,content_type:before.v.modules[0].content_type,content_base64:code.toString('base64')}
 const appEntry=entry(readFileSync(join(SOURCE,'app/dist/index.html')))
 check(appEntry&&appEntry===prepared.appEntry,'entry App distinto')
 const appSha=sha(readFileSync(join(SOURCE,'app/dist',appEntry.slice(1)))),functionsSha256=sha(readFileSync(join(DIR,'app-functions.bundle')))
 check(prepared.moduleSha256===sha(code)&&prepared.appSha===appSha&&prepared.functionsSha256===functionsSha256,'artefactos preparados distintos')
 const wr=join(ROOT,'node_modules/.bin/wrangler')
 async function inventory(){
   const rows=[],seen=new Set()
   let complete=false
   for(let page=1;page<=100;page++){
     const {data,info}=await request(token,'GET','/workers/workers/'+WORKER+'/versions?page='+page+'&per_page=100')
     const batch=Array.isArray(data)?data:data?.items||data?.versions
     check(Array.isArray(batch),'inventario API no reconocido')
     for(const row of batch){
       check(/^[a-f0-9-]{36}$/i.test(row?.id||'')&&!seen.has(row.id)&&Number.isInteger(row.number),'paginación o número de versión ambiguo')
       seen.add(row.id);rows.push(row)
     }
     const pages=Number(info?.total_pages||0),total=Number(info?.total_count||0)
     if(pages>0&&page>=pages||total>0&&rows.length===total||batch.length===0){complete=true;break}
     // Continue even after a short page: a service may cap the requested page size.
   }
   check(complete&&rows.some(x=>x.id===ACTIVE),'inventario incompleto o baseline ausente')
   return rows
 }
 const rows=await inventory(),activeNumber=rows.find(x=>x.id===ACTIVE).number
 const inspect=rows.filter(x=>x.number>activeNumber||x.annotations?.['workers/tag']===TAG||String(x.annotations?.['workers/message']||'').includes(CANDIDATE))
 const matches=[]
 for(const row of inspect){
   const detail=await request(token,'GET','/workers/workers/'+WORKER+'/versions/'+row.id+'?include=modules')
   check(detail.id===row.id&&Array.isArray(detail.modules)&&detail.modules.length>0&&detail.modules.every(m=>typeof m.content_base64==='string'),'versión posterior no verificable')
   const hash=detail.modules.length===1?sha(Buffer.from(detail.modules[0].content_base64,'base64')):null
   const tagged=detail.annotations?.['workers/tag']===TAG||row.annotations?.['workers/tag']===TAG||String(detail.annotations?.['workers/message']||'').includes(CANDIDATE)
   check(!tagged||hash===sha(code),'etiqueta o mensaje coincide pero bytes distintos; no repetir')
   if(hash===sha(code))matches.push(detail)
 }
 console.log(JSON.stringify({candidate:CANDIDATE,versionsScanned:rows.length,versionsInspected:inspect.length,matchingVersions:matches.map(x=>({id:x.id,tag:x.annotations?.['workers/tag']||null})),active:ACTIVE,production:PROD,moduleSha256:sha(code)}))
 check(matches.length<=1,'múltiples versiones con bytes exactos; no repetir')
 check(!matches.length||matches[0].annotations?.['workers/tag']===TAG,'versión exacta sin etiqueta; conservar y reconciliar, no duplicar')

 const project=await request(token,'GET','/pages/projects/intap-web2')
 check(project.production_branch!==BRANCH&&project.source?.config?.production_deployments_enabled===false&&!before.proof.pages['intap-web2'].origin.includes(BRANCH+'.'),'rama Stage insegura')
 const list=await request(token,'GET','/pages/projects/intap-web2/deployments?env=preview&per_page=20')
 const pagesRows=Array.isArray(list)?list:list?.items
 check(Array.isArray(pagesRows)&&!pagesRows.some(d=>d.deployment_trigger?.metadata?.branch===BRANCH),'rama Stage ya usada')
 const body={main_module:before.v.main_module,modules:[module],bindings:before.v.bindings.map(b=>({name:b.name,type:'inherit',version_id:ACTIVE})),annotations:{'workers/tag':TAG,'workers/message':'R4 P0 inactive stage '+CANDIDATE}}
 for(const k of runtime)if(before.v[k]!=null)body[k]=before.v[k]
 check(attempt.payloadSha256===sha(JSON.stringify(sort(body))),'payload original no coincide')
 let result=matches[0]
 if(!result){
   check(!['api-upload.json','api-retry-attempt.json','api-retry-response.json'].some(n=>existsSync(join(DIR,n))),'intento adicional ya registrado; no repetir')
   const fresh=await live(auth());check(equal(fresh,before),'baseline cambió antes del reintento')
   const again=await inventory();check(equal(again.map(x=>x.id).sort(),rows.map(x=>x.id).sort()),'inventario cambió; no repetir')
   save('api-retry-attempt.json',{candidate:CANDIDATE,baseline:ACTIVE,tag:TAG,payloadSha256:attempt.payloadSha256,inventoryCount:rows.length,inspected:inspect.map(x=>x.id),moduleSha256:sha(code)})
   console.log('STAGE API — ausencia comprobada en inventario; único reintento inactivo')
   token=auth()
   try{
     result=await request(token,'POST','/workers/workers/'+WORKER+'/versions?deploy=false',body)
     save('api-retry-response.json',{id:result?.id||null})
   }catch(e){
     save('api-retry-response.json',{error:String(e?.message||'unknown').slice(0,500)})
     throw e
   }
 }else console.log('RECONCILE API — versión existente; sin repetir carga')
 check(/^[a-f0-9-]{36}$/i.test(result?.id||'')&&result.id!==ACTIVE,'identidad API ambigua')
 if(existsSync(join(DIR,'api-upload.json')))check(read(join(DIR,'api-upload.json')).id===result.id,'recibo upload no coincide')
 const v=await request(token,'GET','/workers/workers/'+WORKER+'/versions/'+result.id+'?include=modules')
 check(v.id===result.id&&v.annotations?.['workers/tag']===TAG&&v.main_module===before.v.main_module&&v.modules?.length===1&&v.modules[0].name===module.name&&v.modules[0].content_type===module.content_type&&sha(Buffer.from(v.modules[0].content_base64,'base64'))===sha(code),'bytes Stage API distintos')
 check(v.bindings?.length===39&&equal([...v.bindings].sort((a,b)=>a.name.localeCompare(b.name)),[...before.v.bindings].sort((a,b)=>a.name.localeCompare(b.name))),'bindings Stage distintos')
 for(const k of runtime)check(equal(k==='compatibility_flags'?(v[k]||[]):v[k],k==='compatibility_flags'?(before.v[k]||[]):before.v[k]),'runtime distinto: '+k)
 if(!existsSync(join(DIR,'api-upload.json')))save('api-upload.json',{id:result.id,recovered:matches.length===1})
 save('api-stage-pass.json',{result:'R4_STAGE_API_PASS',candidate:CANDIDATE,version:result.id,baseline:ACTIVE,moduleSha256:sha(code),bindings:39,trafficUnchanged:true})
 const rechecked=await live(auth());check(equal(rechecked,before),'baseline cambió antes de Stage App')
 console.log('STAGE APP — proyecto histórico intap-web2')
 save('app-attempt.json',{candidate:CANDIDATE,project:'intap-web2',branch:BRANCH,appEntry,appSha,functionsSha256})
 const out=command(wr,['pages','deploy','app/dist','--project-name','intap-web2','--branch',BRANCH,'--commit-hash',CANDIDATE,'--commit-dirty=false'],SOURCE,'app-deploy.private.log')
 check(/Uploading Functions bundle/i.test(out),'Functions no acreditadas; no repetir')
 const urls=[...new Set((out.match(/https:\/\/[a-f0-9]{8,}\.[a-z0-9-]+\.pages\.dev/g)||[]).filter(u=>u.endsWith('.intap-web2.pages.dev')))]
 check(urls.length===1,'URL inmutable ambigua; no repetir')
 let d
 for(let i=0;i<4&&!d;i++){
  const list=await request(token,'GET','/pages/projects/intap-web2/deployments?env=preview&per_page=20')
  const records=Array.isArray(list)?list:list?.items
  d=records?.find(x=>x.url===urls[0])
  if(!d&&i<3)await new Promise(r=>setTimeout(r,3000))
 }
 check(d?.environment==='preview'&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE&&d.latest_stage?.status==='success'&&d.uses_functions===true,'metadata Stage App no acreditada')
 check(entry(await bytes(d.url+'/admin/login'))===appEntry&&sha(await bytes(d.url+appEntry))===appSha,'App Stage bytes distintos')
 save('app-stage-pass.json',{result:'R4_STAGE_APP_PASS',candidate:CANDIDATE,project:'intap-web2',branch:BRANCH,deployment:d.id,origin:d.url,entry:appEntry,appSha,functionsSha256})
 const after=await live(auth());check(equal(after,before),'baseline cambió; no activar')
 const report={result:'R4_P0_STAGE_PASS',candidate:CANDIDATE,apiVersion:result.id,apiModuleSha256:sha(code),app:{deployment:d.id,origin:d.url,entry:appEntry,appSha,functionsSha256},web:{deployment:PREVIEW_PAGES['intap-link'],origin:before.proof.pages['intap-link'].origin,reused:true},rollback:before.proof,previewActive:false,productionUnchanged:true,dbWrites:0,authenticatedQA:'PENDING',evidence:DIR}
 save('stage-pass.json',report);console.log(JSON.stringify(report,null,2))
}
main().catch(e=>{console.error(String(e?.message||'BLOCKED'));console.error('Evidence: '+DIR+'; no repetir intento ambiguo');process.exitCode=1})
