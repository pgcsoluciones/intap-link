#!/usr/bin/env node
// PWA-HOME-01 recovery: reuse verified build, reconcile the original attempt time window, at most one guarded upload; never modify production.
import {existsSync,readFileSync,writeFileSync,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const CANDIDATE='12e758cedd3953cda29bb42d6c9be86ee3eb35e0'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319',PROJECT='intap-web2',BRANCH='pwa-home-01-preview-2026-12-06'
const PROD='1fb7c82f-65b5-488e-9401-3023bc30e7c7'
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit')
const logs=join(homedir(),'intap-release-logs')
const marker=join(logs,'pwa-home-01-stage-'+CANDIDATE.slice(0,12)+'.attempt.json')
const expected=join(logs,'pwa-home-01-preview-JCAxH3')
const check=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)}
const read=p=>JSON.parse(readFileSync(p,'utf8'))
const hash=b=>createHash('sha256').update(b).digest('hex')
function safeError(s){
 return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g,'')
 .replace(/https?:\/\/[^\s"'<>]+/gi,u=>{try{const p=new URL(u);return p.origin+'/[redacted]'}catch{return '[URL]'}})
 .replace(/(authorization|bearer|token|api[_-]?key|secret|password|cookie)(\s*[:=]?\s*)[^\s,;]+/gi,'$1$2[redacted]')
 .replace(/[A-Za-z0-9_+/=-]{45,}/g,'[redacted]')
}
async function main(){
 check(process.version==='v22.12.0','Node 22.12.0 requerido')
 check(existsSync(marker),'no existe marker; no repetir')
 const m=read(marker)
 check(m.dir===expected&&m.candidate===CANDIDATE&&m.branch===BRANCH,'marker inesperado')
 const a=read(join(expected,'attempt.json'))
 check(a.candidate===CANDIDATE&&a.branch===BRANCH&&a.project===PROJECT&&/^\/assets\/index-[A-Za-z0-9_-]+\.js$/.test(a.entry)&&/^[a-f0-9]{64}$/.test(a.localHash),'recibo inesperado')
 const bundle=readFileSync(join(expected,'source','app/dist',a.entry))
 check(hash(bundle)===a.localHash,'artefacto local distinto')
 console.log('LOCAL_BUILD_RECEIPT_PASS',CANDIDATE)
 const errorPath=join(expected,'preview-deploy.log.error')
 if(existsSync(errorPath)){
  const log=readFileSync(errorPath,'utf8')
  console.log('WRANGLER_ERROR_SUMMARY')
  const lines=safeError(log).split('\n').filter(l=>/error|warn|fail|upload|deploy|unsupported|not found|permission|denied|invalid|function|wrangler|timeout|ENOSPC|EACCES|ECONN/i.test(l))
  console.log(lines.slice(-25).map(l=>l.slice(0,400)).join('\n')||'Sin diagnóstico en las líneas filtradas')
 }
 const w=join(root,'node_modules/.bin/wrangler')
 const who=execFileSync(w,['whoami'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,WRANGLER_SEND_METRICS:'false'},timeout:120000})
 check(who.includes(ACCOUNT),'cuenta Cloudflare distinta')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync)
 check(process.env.CLOUDFLARE_API_TOKEN||configs.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 check(token,'sesión Wrangler ausente')
 const get=async path=>{
  // Only GET operations are retried; never retry an ambiguous upload.
  for(let i=0;i<3;i++){
   let r
   try{
    r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)})
   }catch(e){
    if(i===2)throw Error('transporte GET Cloudflare falló; sin upload')
    await new Promise(resolve=>setTimeout(resolve,1000*(i+1)));continue
   }
   if((r.status===429||r.status>=500)&&i<2){await new Promise(resolve=>setTimeout(resolve,1000*(i+1)));continue}
   const j=await r.json();check(r.ok&&j.success,'lectura Cloudflare falló HTTP '+r.status);return j
  }
 }
 const pp='/pages/projects/'+PROJECT
 const p=(await get(pp)).result
 check(p.name===PROJECT&&p.production_branch==='main'&&p.canonical_deployment?.id===PROD&&p.source?.config?.production_deployments_enabled===false,'baseline producción cambió o no verificable')
 console.log('PRODUCTION_BASELINE_PASS',PROD)
 const source=join(expected,'source')
 const git=(...args)=>execFileSync('git',args,{cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000}).trim()
 const BASE='588800b037baf3f86111bedf224bbc71da561f21'
 check(git('rev-parse','HEAD')===CANDIDATE&&git('status','--porcelain','--untracked-files=no')==='','fuente local alterada')
 check(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===BASE,'main remoto cambió')
 check(git('ls-remote','github','refs/heads/fix/pwa-home-01-2026-12-06').split(/\s+/)[0]===CANDIDATE,'candidato remoto cambió')
 check(readFileSync(join(source,'app/dist/index.html'),'utf8').includes(a.entry),'HTML local distinto')
 const manifest=read(join(source,'app/dist/manifest.webmanifest'))
 check(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','manifest local distinto')
 const recoveryMarker=join(expected,'recovery-attempt.json')
 const validateProject=async()=>{
  const x=(await get(pp)).result
  check(x.name===PROJECT&&x.production_branch==='main'&&x.canonical_deployment?.id===PROD&&x.source?.config?.production_deployments_enabled===false,'baseline producción cambió o no verificable')
 }
 // The original marker was created immediately before the first upload.
 // A 24h margin protects against operator clock skew. Never scan older history.
 const attempted=statSync(marker).mtimeMs
 check(Number.isFinite(attempted)&&attempted>0&&attempted<=Date.now()+300000,'fecha de intento no verificable')
 const cutoff=attempted-24*60*60*1000
 console.log('PREVIEW_ATTEMPT_WINDOW',new Date(cutoff).toISOString())
 const scan=async()=>{
  const matching=[],seen=new Set()
  let scanned=0,complete=false,firstId=null,lastTime=Infinity,boundaryPage=0
  for(let page=1;page<=12;page++){
   const r=await get(pp+'/deployments?env=preview&per_page=25&page='+page)
   check(Array.isArray(r.result),'lista deployments inválida')
   check(r.result_info?.page==null||Number(r.result_info.page)===page,'paginación incoherente')
   if(page===1)firstId=r.result[0]?.id??null
   for(const d of r.result){
    check(typeof d.id==='string'&&!seen.has(d.id),'paginación repetida o inestable')
    seen.add(d.id)
    const time=Date.parse(d.created_on)
    check(Number.isFinite(time)&&time<=lastTime,'listado no ordenado por creación; no subir')
    lastTime=time
    if(d.deployment_trigger?.metadata?.branch===BRANCH||d.aliases?.includes('https://'+BRANCH+'.'+PROJECT+'.pages.dev'))matching.push(d)
   }
   scanned+=r.result.length
   const totalPages=Number(r.result_info?.total_pages)
   if(r.result.length===0||(Number.isSafeInteger(totalPages)&&totalPages>0&&page>=totalPages)){complete=true;break}
   if(lastTime<cutoff){
    if(boundaryPage&&page>boundaryPage){complete=true;break}
    boundaryPage=page
   }
  }
  const head=(await get(pp+'/deployments?env=preview&per_page=25&page=1')).result
  check(Array.isArray(head)&&(head[0]?.id??null)===firstId,'listado cambió durante consulta; no subir')
  return {matching,complete,scanned,firstId}
 }
 const first=await scan()
 check(first.complete,'ventana de intento incompleta; no upload performed')
 const second=await scan()
 check(second.complete&&first.firstId===second.firstId&&first.scanned===second.scanned&&JSON.stringify(first.matching.map(d=>d.id))===JSON.stringify(second.matching.map(d=>d.id)),'inventario reciente inestable; no subir')
 let {matching,complete}=second
 console.log('PREVIEW_WINDOW_RECONCILED',JSON.stringify({scanned:second.scanned,complete,matches:matching.map(d=>({id:d.id,status:d.latest_stage?.status,environment:d.environment,created:d.created_on}))}))
 check(matching.every(d=>d.environment==='preview'&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE),'rama Preview ocupada por otro candidato')
 if(matching.length===0){
  check(!existsSync(recoveryMarker),'recuperación ya intentada; no upload performed')
  check(process.argv.includes('--recover-preview'),'modo de recuperación explícito requerido')
  await validateProject()
  check(hash(readFileSync(join(source,'app/dist',a.entry)))===a.localHash,'bundle cambió')
  writeFileSync(recoveryMarker,JSON.stringify({candidate:CANDIDATE,project:PROJECT,branch:BRANCH,localHash:a.localHash,startedAt:new Date().toISOString()},null,2),{flag:'wx',mode:0o600})
  console.log('RECOVERY_PREFLIGHT_PASS; reutilizando build existente; un solo intento Preview')
  let output
  try{
   output=execFileSync(w,['pages','deploy','app/dist','--project-name',PROJECT,'--branch',BRANCH,'--commit-hash',CANDIDATE,'--commit-dirty=false'],{cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},timeout:20*60*1000,maxBuffer:64*1024*1024})
   writeFileSync(join(expected,'recovery-deploy.log'),output,{flag:'wx',mode:0o600})
  }catch(e){
   const details=safeError(String(e.stdout||'')+'\n'+String(e.stderr||''))
   writeFileSync(join(expected,'recovery-deploy.log.error'),details,{flag:'wx',mode:0o600})
   console.log(details.split('\n').filter(l=>/error|fail|upload|timeout/i.test(l)).slice(-15).join('\n'))
   await validateProject()
   console.log('RECOVERY_UPLOAD_UNCONFIRMED; marker retained; no automatic retry')
   process.exitCode=1;return
  }
  const origin=output.match(/https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev/)?.[0]
  check(origin,'publicación sin URL inmutable; marker retained')
  for(let i=0;i<10;i++){
   const list=(await get(pp+'/deployments?env=preview&per_page=25&page=1')).result
   matching=list.filter(d=>d.url&&new URL(d.url).origin===origin&&d.environment==='preview'&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE)
   if(matching.length===1&&matching[0].latest_stage?.status==='success')break
   await new Promise(r=>setTimeout(r,3000))
  }
 }
 check(matching.length===1&&matching[0].environment==='preview'&&matching[0].latest_stage?.status==='success','deployment no acreditado; no repetir')
 const d=matching[0],origin=new URL(d.url).origin
 check(/^https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev$/.test(origin),'origen no acreditado')
 const html=await fetch(origin+'/admin/home?source=pwa',{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(html.ok&&(await html.text()).includes(a.entry),'HTML Preview distinto')
 const remote=await fetch(origin+a.entry,{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(remote.ok&&hash(Buffer.from(await remote.arrayBuffer()))===a.localHash,'bundle Preview distinto')
 await validateProject()
 const receipt=join(expected,'preview-pass.json')
 if(!existsSync(receipt))writeFileSync(receipt,JSON.stringify({candidate:CANDIDATE,project:PROJECT,branch:BRANCH,id:d.id,origin,entry:a.entry,localHash:a.localHash,productionUnchanged:PROD,officialPreviewFrontdoorChanged:false,reconciled:true},null,2),{flag:'wx',mode:0o600})
 console.log('APP_PREVIEW_STAGE_PASS',d.id,origin)
 console.log('QA AUTENTICADO PENDIENTE; no se modificó producción ni frontdoor oficial Preview')
}
main().catch(e=>{console.error('BLOCKED: '+safeError(String(e.message)).slice(0,400));process.exitCode=1})
