#!/usr/bin/env node
// PWA-HOME-01: immutable App Pages Preview ONLY. No Worker/official Preview frontdoor/D1/Web/production writes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, symlinkSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
const BASE='588800b037baf3f86111bedf224bbc71da561f21'
const CANDIDATE='12e758cedd3953cda29bb42d6c9be86ee3eb35e0'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const PROD='1fb7c82f-65b5-488e-9401-3023bc30e7c7'
const PROJECT='intap-web2'
const BRANCH='pwa-home-01-preview-2026-12-06'
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit')
const logs=join(homedir(),'intap-release-logs')
const approved=['app/src/components/admin/AccountHomeEntry.tsx','app/src/components/admin/free/FreePwaHome.tsx','app/src/lib/pwa-welcome-route.ts','docs/releases/KAWVO_PWA_HOME_01_2026-12-06.md','scripts/test-p0-home-entry.mjs'].sort()
const wrangler=join(root,'node_modules/.bin/wrangler')
const env={...process.env,WRANGLER_SEND_METRICS:'false',CI:'true'}
const check=(condition,msg)=>{if(!condition)throw Error('BLOCKED: '+msg)}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
mkdirSync(logs,{recursive:true,mode:0o700})
const dir=mkdtempSync(join(logs,'pwa-home-01-preview-'))
const source=join(dir,'source')
const attemptMarker=join(logs,'pwa-home-01-stage-'+CANDIDATE.slice(0,12)+'.attempt.json')
const privateWrite=(name,value)=>writeFileSync(join(dir,name),typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx',mode:0o600})
function cmd(binary,args,cwd=root,label){
 try{
  const value=execFileSync(binary,args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,timeout:20*60*1000})
  if(label)privateWrite(label,value)
  return value.trim()
 }catch(e){
  if(label)privateWrite(label+'.error',String(e.stdout||'')+'\n'+String(e.stderr||''))
  throw Error('BLOCKED: '+(label||binary)+'; revisar evidencia privada; no repetir despliegue a ciegas')
 }
}
let gitSequence=0
const git=(...args)=>{
 const label='git-'+String(++gitSequence).padStart(2,'0')+'-'+args[0]+'.log'
 return cmd('git',args,root,label)
}
const projectPath='/pages/projects/'+PROJECT
async function main(){
 console.log('EVIDENCIA PRIVADA:',dir)
 check(process.argv.includes('--deploy-preview'),'modo Preview obligatorio')
 check(!existsSync(attemptMarker)&&!existsSync(join(logs,'pwa-home-01-stage-665a6ac459f1.attempt.json')),'ya existe intento de stage; reconciliar evidencia antes de repetir')
 check(process.version==='v22.12.0','Node 22.12.0 requerido')
 check(existsSync(wrangler),'Wrangler local ausente')
 check(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===BASE,'main remoto cambió')
 check(git('ls-remote','github','refs/heads/fix/pwa-home-01-2026-12-06').split(/\s+/)[0]===CANDIDATE,'candidato remoto cambió')
 check(git('rev-parse',CANDIDATE+'^{commit}')===CANDIDATE,'candidato no disponible')
 git('merge-base','--is-ancestor',BASE,CANDIDATE)
 const changed=git('diff','--name-only',BASE,CANDIDATE).split('\n').sort()
 check(JSON.stringify(changed)===JSON.stringify(approved),'delta fuera de alcance')
 git('diff','--check',BASE,CANDIDATE)
 check(cmd(wrangler,['whoami']).includes(ACCOUNT),'cuenta Cloudflare distinta')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
 check(process.env.CLOUDFLARE_API_TOKEN||configs.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 check(token,'sesión Wrangler ausente')
 async function cf(path){
  const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(60000)})
  const j=await r.json()
  check(r.ok&&j.success,'lectura Cloudflare falló')
  return j.result
 }
 function validateProject(p){
  check(p.name===PROJECT&&p.production_branch==='main'&&p.production_branch!==BRANCH,'proyecto/rama incorrectos')
  check(p.canonical_deployment?.id===PROD,'baseline App producción cambió')
  check(p.source?.config?.production_deployments_enabled===false,'auto deploy productivo activo o indeterminado')
 }
 validateProject(await cf(projectPath))
 console.log('PREFLIGHT_GIT_AND_PROJECT_PASS')
 console.log('BUILD App Preview')
 cmd('git',['worktree','add','--detach',source,CANDIDATE],root,'git-worktree.log')
 // Reuse the dependency tree already used for the successful R4 production build.
 // Do not reinstall or alter the operator's packages; the candidate changes no dependency manifests.
 const manifests=['package.json','package-lock.json','app/package.json','web/package.json','api/package.json']
 git('diff','--exit-code','HEAD',CANDIDATE,'--',...manifests)
 git('diff','--exit-code','HEAD','--',...manifests)
 for(const rel of manifests)check(readFileSync(join(root,rel)).equals(readFileSync(join(source,rel))),'manifest local distinto: '+rel)
 check(existsSync(join(root,'node_modules','typescript','package.json')),'dependencias TypeScript locales ausentes')
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){
  const from=join(root,rel),to=join(source,rel)
  if(existsSync(from)&&!existsSync(to))symlinkSync(from,to,'dir')
 }
 check(existsSync(join(source,'node_modules','typescript','package.json')),'dependencias no disponibles para candidato')
 console.log('DEPENDENCIES_REUSED_PASS; lockfile y manifests idénticos; sin instalación')
 console.log(cmd('node',['scripts/test-p0-home-entry.mjs'],source,'pwa-test.log'))
 cmd('npm',['run','build:preview','-w','app'],source,'app-build.log')
 check(cmd('git',['rev-parse','HEAD'],source)===CANDIDATE&&cmd('git',['status','--porcelain','--untracked-files=no'],source)==='','fuente cambió durante build')
 const entry=readFileSync(join(source,'app/dist/index.html'),'utf8').match(/\/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0]
 check(entry,'bundle App ausente')
 const localHash=hash(readFileSync(join(source,'app/dist',entry)))
 const manifest=JSON.parse(readFileSync(join(source,'app/dist/manifest.webmanifest'),'utf8'))
 check(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','manifest cambió')
 validateProject(await cf(projectPath))
 privateWrite('attempt.json',{candidate:CANDIDATE,branch:BRANCH,project:PROJECT,localHash,entry})
 writeFileSync(attemptMarker,JSON.stringify({dir,candidate:CANDIDATE,branch:BRANCH}),{flag:'wx',mode:0o600})
 console.log('DEPLOY aislado App Preview')
 const output=cmd(wrangler,['pages','deploy','app/dist','--project-name',PROJECT,'--branch',BRANCH,'--commit-hash',CANDIDATE,'--commit-dirty=false'],source,'preview-deploy.log')
 const origin=output.match(/https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev/)?.[0]
 check(origin,'URL inmutable no identificada; revisar recibo')
 const idPrefix=new URL(origin).hostname.split('.')[0]
 let deployment
 for(let i=0;i<10;i++){
  const list=await cf(projectPath+'/deployments?env=preview&per_page=25')
  deployment=list.find(d=>d.id?.startsWith(idPrefix)&&d.url&&new URL(d.url).origin===origin&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE)
  if(deployment?.latest_stage?.status==='success')break
  await new Promise(r=>setTimeout(r,3000))
 }
 check(deployment?.environment==='preview'&&deployment?.latest_stage?.status==='success'&&deployment.deployment_trigger.metadata.branch===BRANCH,'deployment no acreditado como Preview')
 validateProject(await cf(projectPath))
 const response=await fetch(origin+'/admin/home?source=pwa',{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(response.ok&&(await response.text()).includes(entry),'HTML Preview distinto')
 const bundle=await fetch(origin+entry,{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(bundle.ok&&hash(Buffer.from(await bundle.arrayBuffer()))===localHash,'bundle Preview distinto')
 privateWrite('preview-pass.json',{candidate:CANDIDATE,project:PROJECT,branch:BRANCH,id:deployment.id,origin,entry,localHash,productionUnchanged:PROD,officialPreviewFrontdoorChanged:false})
 console.log('APP_PREVIEW_STAGE_PASS',deployment.id,origin)
 console.log('QA AUTENTICADO PENDIENTE: requiere origen oficial Preview; no se modificó Worker ni producción.')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
