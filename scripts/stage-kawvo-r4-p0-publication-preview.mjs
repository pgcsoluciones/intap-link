// R4: compile exact CI-approved candidate, upload inactive API only.
// Operational branch is separate from the product candidate. Never activates traffic.
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'

process.umask(0o077)
const CANDIDATE='49e6bf9ee60948e792860ad5deadc6af7bf7b563'
const WORKER='intap-api-preview'
const ACTIVE='9856e7de-7a7f-4883-9e13-d02d7730411b'
const ACTIVE_SHA='5441dfd563a608fba84ff1db8849ce3f11b2b29a0f9a7ff65b886c6938bb0e2f'
const ACTIVE_SOURCE='f012ddc2d510dcd8f520e75c30fe68e7df42b13b'
const PROD='766e8d93-260c-4fb7-841c-a833515bf9d6'
const DB='e9f46214-623f-48da-af13-74198e12b222'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
const TAG='KAWVO-R4-P0-STAGE-'+CANDIDATE.slice(0,12)
const ROOT=process.cwd()
const DIR=join(homedir(),'intap-release-logs','r4-p0-integrated-stage-'+CANDIDATE.slice(0,12))
const SCHEMA=join(homedir(),'intap-release-logs','kawvo-r4-preview-schema-6kyPtiFO')
const PROD_PAGES={'intap-web2':'166657db-e27e-4a5b-9396-1232aa4d0fd0','intap-link':'f4c4990d-98ed-42a3-a989-cd082a7168f4'}
const PREVIEW_PAGES={'intap-web2':'7e1e0c04-4b7f-46b3-bf1b-ba9cbc9da21a','intap-link':'07aa15e6-637f-4fe5-a7da-b63b766601e3'}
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
  check(method==='GET'&&!payload||method==='POST'&&path==='/workers/workers/'+WORKER+'/versions?deploy=false'&&payload,'operación fuera de Stage API')
  let res=await fetch(BASE+path,{method,headers:{Authorization:token,...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined,redirect:'error',signal:AbortSignal.timeout(method==='GET'?30000:120000)})
  if(method==='GET'&&res.status===401&&!process.env.CLOUDFLARE_API_TOKEN){await res.arrayBuffer();res=await fetch(BASE+path,{method:'GET',headers:{Authorization:auth()},redirect:'error',signal:AbortSignal.timeout(30000)})}
  const j=await res.json().catch(()=>null)
  check(res.ok&&j?.success===true,method+' '+path+' HTTP '+res.status+' codes '+(j?.errors||[]).map(e=>e.code).join(','))
  return j.result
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
async function readback(fn){let last;for(let i=0;i<5;i++){try{return await fn()}catch(e){last=e;if(i<4)await new Promise(r=>setTimeout(r,3000*(i+1)))}}throw last}
const entry=x=>x.toString().match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
async function main(){
 check(process.argv.length===3&&process.argv[2]==='AUTORIZO STAGE R4 P0 PREVIEW','autorización Stage requerida')
 check(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'usar OAuth habitual')
 check(git('rev-parse',CANDIDATE+'^{commit}')===CANDIDATE,'falta candidato exacto')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/qa/kawvo-r4-p0-ux-corrections-2026-12-04').split(/\s+/)[0]===CANDIDATE,'candidato cambió')
 check(git('ls-remote','https://github.com/pgcsoluciones/intap-link.git','refs/heads/main').split(/\s+/)[0]==='e28b934a61c669ed270a656ae42cf68c1b518a82','main cambió')
 git('diff','--exit-code',ACTIVE_SOURCE,CANDIDATE,'--','web','functions','package.json','package-lock.json','app/package.json','api/package.json','docs/releases/kawvo-r4-proposed-migrations','docs/releases/kawvo-sponsor-contact-proposed-migrations')
 check(git('diff','--name-only',ACTIVE_SOURCE,CANDIDATE,'--','shared')==='shared/sponsored-publication-readiness.ts','cambio shared fuera del alcance aprobado')
 const allowed=['.github/workflows/quality.yml','api/src/sponsored-profiles.ts','app/src/components/admin/sponsored/SponsoredDashboard.tsx','app/src/lib/sponsored-publication-readiness.ts','scripts/test-r4-p0-ux-continuity.mjs','scripts/test-sponsored-publication-readiness.mjs','shared/sponsored-publication-readiness.ts'].sort()
 check(equal(git('diff','--name-only',ACTIVE_SOURCE,CANDIDATE).split('\n').sort(),allowed),'delta de publicación distinto')
 git('diff','--exit-code','HEAD',CANDIDATE,'--','package.json','package-lock.json','app/package.json','api/package.json')
 check(!existsSync(DIR),'Stage journal existe; reconciliar, no repetir')
 check(Number(execFileSync('df',['-Pk',homedir()],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])>=2*1024*1024,'espacio libre inferior a 2 GiB')
 const ciR=await fetch('https://api.github.com/repos/pgcsoluciones/intap-link/actions/runs/47426556937',{headers:{Accept:'application/vnd.github+json','User-Agent':'Kawvo-R4-P0'},redirect:'error',signal:AbortSignal.timeout(30000)})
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
 mkdirSync(DIR,{mode:0o700});save('baseline.private.json',before)
 mkdirSync(SOURCE,{mode:0o700})
 execFileSync('tar',['-x','-C',SOURCE],{input:execFileSync('git',['archive',CANDIDATE],{cwd:ROOT,maxBuffer:256*1024*1024}),stdio:['pipe','pipe','pipe']})
 for(const rel of ['node_modules','app/node_modules','api/node_modules','web/node_modules'])if(existsSync(join(ROOT,rel)))symlinkSync(join(ROOT,rel),join(SOURCE,rel),'dir')
 // Same archived candidate and locally installed dependencies, no new installation.
 console.log('STAGE PREPARE API + APP; Web vigente se conserva')
 const esbuild=createRequire(join(ROOT,'package.json'))('esbuild')
 const bundle=join(DIR,'preview-frontdoor-entry.js')
 await esbuild.build({absWorkingDir:SOURCE,entryPoints:[join(SOURCE,'api/src/preview-frontdoor-entry.ts')],bundle:true,platform:'browser',conditions:['workerd','worker','browser'],format:'esm',target:'es2022',external:['cloudflare:*'],outfile:bundle,nodePaths:[join(ROOT,'node_modules')],logLevel:'warning'})
 const code=readFileSync(bundle)
 execFileSync(process.execPath,['--input-type=module','--check'],{input:code,stdio:['pipe','pipe','pipe']})
 for(const marker of ['kawvo_sponsored_oauth_code','business_name IS ?','sponsored_device_already_linked','sponsored_confirmation_required','/api/v1/me/home-route','/api/v1/me/intapcard/accounts','profile_review_settings','sponsored_review_settings','sponsor_commercial_contact_settings','/api/v1/sponsor/commercial/contact-message'])check(code.includes(marker),'bundle sin marcador '+marker)
 const module={name:before.v.main_module,content_type:before.v.modules[0].content_type,content_base64:code.toString('base64')}
 command('npm',['run','build:preview','-w','app'],SOURCE,'app-build.private.log')
 const wr=join(ROOT,'node_modules/.bin/wrangler')
 command(wr,['pages','functions','build','functions','--outfile',join(DIR,'app-functions.bundle'),'--output-routes-path',join(DIR,'app-functions-routes.json'),'--build-output-directory','app/dist'],SOURCE,'app-functions-build.private.log')
 const appEntry=entry(readFileSync(join(SOURCE,'app/dist/index.html')));check(appEntry,'App entry missing')
 const appSha=sha(readFileSync(join(SOURCE,'app/dist',appEntry.slice(1)))),functionsSha256=sha(readFileSync(join(DIR,'app-functions.bundle')))
 save('prepared.json',{candidate:CANDIDATE,moduleSha256:sha(code),appEntry,appSha,functionsSha256})
 token=auth();const current=await live(token);check(equal(current,before),'baseline cambió durante preparación')
 const history=await request(token,'GET','/workers/workers/'+WORKER+'/versions')
 const rows=Array.isArray(history)?history:history?.items||history?.versions
 check(Array.isArray(rows)&&!rows.some(x=>x.annotations?.['workers/tag']===TAG),'Stage API ya existe')
 const project=await request(token,'GET','/pages/projects/intap-web2')
 check(project.production_branch!==BRANCH&&project.source?.config?.production_deployments_enabled===false&&!before.proof.pages['intap-web2'].origin.includes(BRANCH+'.'),'rama Stage insegura')
 const list=await request(token,'GET','/pages/projects/intap-web2/deployments?env=preview&per_page=20')
 const pagesRows=Array.isArray(list)?list:list?.items
 check(Array.isArray(pagesRows)&&!pagesRows.some(d=>d.deployment_trigger?.metadata?.branch===BRANCH),'rama Stage ya usada')
 const body={main_module:before.v.main_module,modules:[module],bindings:before.v.bindings.map(b=>({name:b.name,type:'inherit',version_id:ACTIVE})),annotations:{'workers/tag':TAG,'workers/message':'R4 P0 inactive stage '+CANDIDATE}}
 for(const k of runtime)if(before.v[k]!=null)body[k]=before.v[k]
 token=auth();check(equal(await live(token),before),'baseline cambió antes de cargar API')
 console.log('STAGE API — versión inactiva')
 save('api-attempt.json',{candidate:CANDIDATE,baseline:ACTIVE,tag:TAG,payloadSha256:sha(JSON.stringify(sort(body)))})
 let result
 try{result=await request(token,'POST','/workers/workers/'+WORKER+'/versions?deploy=false',body)}catch(e){save('api-error.json',{error:String(e?.message||'unknown').slice(0,500)});throw e}
 check(/^[a-f0-9-]{36}$/i.test(result?.id||'')&&result.id!==ACTIVE,'respuesta API ambigua; no repetir')
 save('api-upload.json',{id:result.id})
 const v=await request(token,'GET','/workers/workers/'+WORKER+'/versions/'+result.id+'?include=modules')
 check(v.id===result.id&&v.annotations?.['workers/tag']===TAG&&v.main_module===before.v.main_module&&v.modules?.length===1&&v.modules[0].name===module.name&&v.modules[0].content_type===module.content_type&&sha(Buffer.from(v.modules[0].content_base64,'base64'))===sha(code),'bytes Stage API distintos')
 check(v.bindings?.length===39&&equal([...v.bindings].sort((a,b)=>a.name.localeCompare(b.name)),[...before.v.bindings].sort((a,b)=>a.name.localeCompare(b.name))),'bindings Stage distintos')
 for(const k of runtime)check(equal(k==='compatibility_flags'?(v[k]||[]):v[k],k==='compatibility_flags'?(before.v[k]||[]):before.v[k]),'runtime distinto: '+k)
 save('api-stage-pass.json',{result:'R4_STAGE_API_PASS',candidate:CANDIDATE,version:result.id,baseline:ACTIVE,moduleSha256:sha(code),bindings:39,trafficUnchanged:true})
 console.log('PASS: Stage API inactiva verificada: '+result.id)
 token=auth();check(equal(await live(token),before),'baseline cambió antes de cargar App')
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
 save('app-upload.json',{deployment:d.id,origin:d.url})
 await readback(async()=>check(entry(await bytes(d.url+'/admin/login'))===appEntry&&sha(await bytes(d.url+appEntry))===appSha,'App Stage bytes distintos'))
 save('app-stage-pass.json',{result:'R4_STAGE_APP_PASS',candidate:CANDIDATE,project:'intap-web2',branch:BRANCH,deployment:d.id,origin:d.url,entry:appEntry,appSha,functionsSha256})
 const after=await live(auth());check(equal(after,before),'baseline cambió; no activar')
 const report={result:'R4_P0_STAGE_PASS',candidate:CANDIDATE,apiVersion:result.id,apiModuleSha256:sha(code),app:{deployment:d.id,origin:d.url,entry:appEntry,appSha,functionsSha256},web:{deployment:PREVIEW_PAGES['intap-link'],origin:before.proof.pages['intap-link'].origin,reused:true},rollback:before.proof,previewActive:false,productionUnchanged:true,dbWrites:0,authenticatedQA:'PENDING',evidence:DIR}
 save('stage-pass.json',report);console.log(JSON.stringify(report,null,2))
}
main().catch(e=>{console.error(String(e?.message||'BLOCKED'));console.error('Evidence: '+DIR+'; no repetir intento ambiguo');process.exitCode=1})
