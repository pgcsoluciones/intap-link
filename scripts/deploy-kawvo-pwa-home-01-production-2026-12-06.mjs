#!/usr/bin/env node
// PWA-HOME-01 approved production release: only intap-web2 Pages, exact main.
// No Worker, Web Pages, D1, secrets, routing, Preview or other remote writes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,symlinkSync,readdirSync,lstatSync,statfsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

const MAIN='f1115b5d2d8f01a3d339682897c50840ed2b7aee', BASE='588800b037baf3f86111bedf224bbc71da561f21', CANDIDATE='12e758cedd3953cda29bb42d6c9be86ee3eb35e0'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', PROJECT='intap-web2'
const BASE_APP='1fb7c82f-65b5-488e-9401-3023bc30e7c7', BASE_WEB='d03097b3-5cc7-4aa7-8670-01d07dcfa17c', BASE_API='71f54726-8c83-4f0b-9ccd-b66520843a53'
const PREVIEW_API='5810b062-e770-4280-a675-e9cdd1f6f075', PREVIEW_APP='5df017c8-1f2d-4596-a646-31788c351450'
const APP='https://app.intaprd.com', WEB='https://intaprd.com', API='https://api.intaprd.com'
const route='/admin/home?source=pwa'
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit'), logs=join(homedir(),'intap-release-logs')
const marker=join(logs,'pwa-home-01-production-'+MAIN.slice(0,12)+'.attempt.json')
const wrangler=join(root,'node_modules/.bin/wrangler')
const env={...process.env,WRANGLER_SEND_METRICS:'false',CI:'true',NODE_OPTIONS:'--dns-result-order=ipv4first'}
const approved=['app/src/components/admin/AccountHomeEntry.tsx','app/src/components/admin/free/FreePwaHome.tsx','app/src/lib/pwa-welcome-route.ts','docs/releases/KAWVO_PWA_HOME_01_2026-12-06.md','scripts/test-p0-home-entry.mjs'].sort()
const need=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)}
const sha=b=>createHash('sha256').update(b).digest('hex')
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
let dir,source
function save(name,x){writeFileSync(join(dir,name),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx',mode:0o600})}
function cmd(bin,args,cwd=root,label,extra={}){
 try{
  const r=execFileSync(bin,args,{cwd,env:{...env,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,timeout:20*60*1000})
  if(label)save(label,r);return r.trim()
 }catch(e){
  if(label)save(label+'.error',String(e.stdout||'')+'\n'+String(e.stderr||''))
  throw Error('BLOCKED: '+(label||bin)+'; conservar evidencia; no repetir despliegue')
 }
}
const git=(...a)=>cmd('git',a)
function mainHead(){need(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===MAIN,'main remoto cambió')}
function guardSource(){
 need(cmd('git',['rev-parse','HEAD'],source)===MAIN,'worktree SHA distinto')
 need(cmd('git',['status','--porcelain','--untracked-files=no'],source)==='','fuente alterada')
}
function manifest(folder){
 const result={}
 function walk(relative=''){
  for(const n of readdirSync(join(folder,relative)).sort()){
   const rel=relative?relative+'/'+n:n,p=join(folder,rel),s=lstatSync(p)
   need(!s.isSymbolicLink(),'symlink en dist')
   if(s.isDirectory())walk(rel);else{need(s.isFile(),'archivo especial');result[rel]=sha(readFileSync(p))}
  }
 }
 walk();need(Object.keys(result).length>0,'dist vacío');return result
}
function curl(url){
 try{return execFileSync('curl',['-4','-fsS','--connect-timeout','10','--max-time','60',url],{stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024})}catch{throw Error('BLOCKED: lectura HTTP '+new URL(url).origin)}
}
function entry(html){const m=html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);need(m,'entry no identificado');return m[0]}
function served(origin,path=route){const e=entry(curl(origin+path).toString());return {entry:e,sha:sha(curl(origin+e))}}
function checkProject(p,name,id){
 need(p.name===name&&p.production_branch==='main','proyecto/rama incorrecto '+name)
 need(p.source?.config?.production_deployments_enabled===false,'auto deploy productivo no desactivado '+name)
 need(p.canonical_deployment?.id===id,'baseline Pages distinto '+name)
}
function checkDeployment(d,name,id,commit,environment,branch){
 need(d.id===id&&d.environment===environment&&d.latest_stage?.status==='success'&&d.uses_functions===true,'deployment Pages inválido '+name)
 need(d.deployment_trigger?.metadata?.branch===branch&&d.deployment_trigger?.metadata?.commit_hash===commit,'SHA/rama Pages distinto '+name)
 const origin='https://'+id.slice(0,8)+'.'+name+'.pages.dev'
 need(new URL(d.url).origin===origin,'origen no canónico')
 return origin
}
function authenticate(){
 need(cmd(wrangler,['whoami']).includes(ACCOUNT),'cuenta Cloudflare distinta')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
 need(process.env.CLOUDFLARE_API_TOKEN||configs.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token&&/^[A-Za-z0-9._~+\/=\-]+$/.test(token),'sesión Wrangler no disponible')
 // Read-only API via IPv4; no token printed, saved or passed in argv.
 return function get(path){
  for(let i=0;i<3;i++){
   try{
    const raw=execFileSync('curl',['-4','-fsS','--connect-timeout','10','--max-time','60','--config','-','https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path],{input:'header = "Authorization: Bearer '+token+'"\n',stdio:['pipe','pipe','pipe'],maxBuffer:32*1024*1024,encoding:'utf8'})
    const j=JSON.parse(raw);need(j.success===true,'Cloudflare GET no exitoso');return j.result
   }catch(e){if(i===2)throw Error('BLOCKED: Cloudflare GET '+path+'; sin reintento de escritura')}
  }
 }
}
const pp=name=>'/pages/projects/'+name
function active(get,worker,id){
 const d=get('/workers/scripts/'+worker+'/deployments')?.deployments?.[0]
 need(d?.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100,'Worker traffic distinto '+worker)
 return d.id
}
function checkProtected(get,appId){
 const a=get(pp(PROJECT)),w=get(pp('intap-link'))
 checkProject(a,PROJECT,appId);checkProject(w,'intap-link',BASE_WEB)
 return {prod:active(get,'intap-api',BASE_API),preview:active(get,'intap-api-preview',PREVIEW_API),app:appId,web:BASE_WEB}
}
function smoke(){
 const health=JSON.parse(curl(API+'/api/health').toString());need(health.ok===true,'API health falló')
 for(const endpoint of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account']){
  const s=cmd('curl',['-4','-sS','--max-time','25','-o','/dev/null','-w','%{http_code}',APP+endpoint])
  need(s==='401','autoridad sin sesión: '+endpoint)
 }
 for(const u of [WEB+'/novi',WEB+'/sitemap.xml',WEB+'/api/v1/public/profiles/novi'])need(curl(u).length>0,'smoke Web vacío')
}
async function main(){
 process.umask(0o077)
 need(process.argv[2]==='--deploy'&&process.version==='v22.12.0','modo/Node 22.12.0 requerido')
 need(process.env.INTAP_PRODUCTION_APPROVAL==='SÍ'&&process.env.INTAP_APPROVED_COMMIT===MAIN,'autorización exacta ausente')
 need(!existsSync(marker),'intento previo: reconciliar; NO repetir upload')
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto incorrecto')
 mainHead()
 need(git('rev-parse',MAIN+'^{tree}')===git('rev-parse',CANDIDATE+'^{tree}'),'árbol candidato no idéntico al integrado')
 need(eq(git('diff','--name-only',BASE,MAIN).split('\n').sort(),approved),'delta fuera del alcance App')
 git('diff','--check',BASE,MAIN)
 need(git('status','--porcelain')==='','checkout original con cambios')
 git('diff','--exit-code','HEAD',MAIN,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json')
 need(existsSync(wrangler),'Wrangler local ausente')
 mkdirSync(logs,{recursive:true,mode:0o700})
 const disk=statfsSync(logs);need(disk.bavail*disk.bsize>=5*1024**3,'espacio disponible inferior a 5 GiB')
 dir=mkdtempSync(join(logs,'pwa-home-01-production-'));source=join(dir,'source')
 console.log('EVIDENCIA PRIVADA:',dir)
 const get=authenticate(), before=checkProtected(get,BASE_APP)
 const oldApp=checkDeployment(get(pp(PROJECT)+'/deployments/'+BASE_APP),PROJECT,BASE_APP,BASE,'production','main')
 const oldWeb=checkDeployment(get(pp('intap-link')+'/deployments/'+BASE_WEB),'intap-link',BASE_WEB,BASE,'production','main')
 const preview=checkDeployment(get(pp(PROJECT)+'/deployments/'+PREVIEW_APP),PROJECT,PREVIEW_APP,CANDIDATE,'preview','pwa-home-01-preview-2026-12-06')
 const qa=read(join(logs,'pwa-home-01-official-'+CANDIDATE.slice(0,12),'promotion-pass.json'))
 need(qa.candidate===CANDIDATE&&qa.stage===PREVIEW_APP&&qa.newVersion===PREVIEW_API&&qa.result==='PWA_HOME_OFFICIAL_PREVIEW_PASS'&&qa.productionUnchanged===true&&qa.apiBytesUnchanged===true,'recibo Preview oficial no coincide')
 const previewBundle=served(preview),officialPreview=served('https://app.preview.intaprd.com')
 need(eq(previewBundle,officialPreview),'Preview aprobado no coincide')
 const oldBundle=served(oldApp),oldWebBundle=served(oldWeb,'/')
 need(eq(oldBundle,served(APP))&&eq(oldWebBundle,served(WEB,'/')),'baseline oficial no coincide')
 smoke();save('baseline.json',{before,oldApp,oldWeb,oldBundle,oldWebBundle,previewBundle,main:MAIN})
 console.log('PRODUCTION_BASELINE_PASS; App rollback',BASE_APP)
 console.log('BUILD App producción')
 cmd('git',['worktree','add','--detach',source,MAIN])
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){
  const from=join(root,rel),to=join(source,rel)
  if(existsSync(from)&&!existsSync(to))symlinkSync(from,to,'dir')
 }
 guardSource()
 console.log(cmd('python3',['scripts/production_approval_guard.py'],source,'approval.log',{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1'}))
 console.log(cmd('node',['scripts/test-p0-home-entry.mjs'],source,'pwa-test.log'))
 // Same production build environment as the verified R4 release.
 const buildEnv={VITE_API_URL:API,VITE_APP_URL:APP,VITE_WEB_URL:WEB,VITE_PUBLIC_ORIGIN:WEB,VITE_ENVIRONMENT:'production'}
 cmd('npm',['run','build','-w','app'],source,'app-build.log',buildEnv)
 cmd(wrangler,['pages','functions','build','functions','--outfile',join(dir,'app-functions.bundle'),'--output-routes-path',join(dir,'app-functions-routes.json'),'--build-output-directory','app/dist'],source,'app-functions-build.log')
 const dist=join(source,'app/dist'), files=manifest(dist)
 const e=entry(readFileSync(join(dist,'index.html'),'utf8')),local={entry:e,sha:files[e.slice(1)]}
 need(local.sha&&local.sha!==oldBundle.sha,'bundle nuevo no acreditado')
 need(Object.keys(files).some(n=>n.startsWith('assets/')&&n.endsWith('.js')&&readFileSync(join(dist,n),'utf8').includes(API)),'API production no incluida')
 const m=read(join(dist,'manifest.webmanifest'));need(m.id==='/admin/free/home'&&m.start_url==='/admin/home?source=pwa','manifest alterado')
 save('prepared.json',{main:MAIN,files,local,functions:sha(readFileSync(join(dir,'app-functions.bundle'))),routes:sha(readFileSync(join(dir,'app-functions-routes.json')))})
 guardSource();mainHead();need(eq(files,manifest(dist)),'dist alterado')
 need(eq(before,checkProtected(get,BASE_APP)),'baseline cambió durante build')
 need(eq(oldBundle,served(APP))&&eq(oldWebBundle,served(WEB,'/'))&&eq(previewBundle,served('https://app.preview.intaprd.com')),'frontdoor cambió durante build')
 writeFileSync(marker,JSON.stringify({main:MAIN,project:PROJECT,branch:'main',dir,rollback:BASE_APP,local,started:new Date().toISOString()}),{flag:'wx',mode:0o600})
 console.log('PWA_HOME_PRODUCTION_PREFLIGHT_PASS; upload App único')
 const output=cmd(wrangler,['pages','deploy','app/dist','--project-name',PROJECT,'--branch','main','--commit-hash',MAIN,'--commit-dirty=false'],source,'app-deploy.log')
 need(output.includes('Uploading Functions bundle'),'Functions upload no acreditado')
 const origins=[...new Set(output.match(/https:\/\/[a-f0-9]{8,}\.intap-web2\.pages\.dev/g)||[])]
 need(origins.length===1,'URL Pages ambigua')
 let result
 for(let i=0;i<12;i++){
  try{
   const p=get(pp(PROJECT)),id=p.canonical_deployment?.id;need(id&&id!==BASE_APP,'propagación pendiente')
   checkProject(p,PROJECT,id)
   const origin=checkDeployment(get(pp(PROJECT)+'/deployments/'+id),PROJECT,id,MAIN,'production','main')
   need(origin===origins[0]&&eq(local,served(origin))&&eq(local,served(APP)),'bundle oficial distinto')
   result={id,origin,bundle:local};break
  }catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}
 }
 const after=checkProtected(get,result.id)
 need(after.prod===before.prod&&after.preview===before.preview&&after.web===before.web,'cambio fuera de App')
 need(eq(oldWebBundle,served(WEB,'/'))&&eq(previewBundle,served('https://app.preview.intaprd.com')),'Web/Preview cambió')
 smoke()
 save('production-pass.json',{main:MAIN,candidate:CANDIDATE,app:result,rollback:BASE_APP,protected:after,qa:'PENDING authenticated mobile'})
 console.log('PWA_HOME_APP_PRODUCTION_PASS',result.id,result.origin)
 console.log('API_WEB_PREVIEW_UNCHANGED; QA PRODUCTIVO PENDIENTE')
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name+'; conservar evidencia, no repetir');if(dir)console.error('EVIDENCIA:',dir);process.exitCode=1})
