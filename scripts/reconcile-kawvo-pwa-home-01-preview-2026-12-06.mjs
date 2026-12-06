#!/usr/bin/env node
// PWA-HOME-01 reconciliation: GET-only Cloudflare API, no deploy/retry, preserve attempt marker.
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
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
  const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(60000)})
  const j=await r.json();check(r.ok&&j.success,'lectura Cloudflare falló');return j
 }
 const pp='/pages/projects/'+PROJECT
 const p=(await get(pp)).result
 check(p.name===PROJECT&&p.production_branch==='main'&&p.canonical_deployment?.id===PROD&&p.source?.config?.production_deployments_enabled===false,'baseline producción cambió o no verificable')
 console.log('PRODUCTION_BASELINE_PASS',PROD)
 const matching=[]
 let scanned=0,complete=false
 for(let page=1;page<=10;page++){
  const r=await get(pp+'/deployments?env=preview&per_page=25&page='+page)
  check(Array.isArray(r.result),'lista deployments inválida')
  scanned+=r.result.length
  for(const d of r.result)if(d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===CANDIDATE)matching.push(d)
  if(r.result.length<25||Number(r.result_info?.total_count||Infinity)<=scanned){complete=true;break}
 }
 console.log('PREVIEW_RECONCILIATION',JSON.stringify({scanned,complete,matches:matching.map(d=>({id:d.id,status:d.latest_stage?.status,environment:d.environment,created:d.created_on}))}))
 if(matching.length!==1||matching[0].environment!=='preview'||matching[0].latest_stage?.status!=='success'){
  console.log('RECONCILIATION_PENDING; no upload performed; marker retained')
  return
 }
 const d=matching[0],origin=new URL(d.url).origin
 check(/^https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev$/.test(origin),'origen no acreditado')
 const html=await fetch(origin+'/admin/home?source=pwa',{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(html.ok&&(await html.text()).includes(a.entry),'HTML Preview distinto')
 const remote=await fetch(origin+a.entry,{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(remote.ok&&hash(Buffer.from(await remote.arrayBuffer()))===a.localHash,'bundle Preview distinto')
 const now=(await get(pp)).result
 check(now.canonical_deployment?.id===PROD,'baseline producción cambió')
 const receipt=join(expected,'preview-pass.json')
 if(!existsSync(receipt))writeFileSync(receipt,JSON.stringify({candidate:CANDIDATE,project:PROJECT,branch:BRANCH,id:d.id,origin,entry:a.entry,localHash:a.localHash,productionUnchanged:PROD,officialPreviewFrontdoorChanged:false,reconciled:true},null,2),{flag:'wx',mode:0o600})
 console.log('APP_PREVIEW_STAGE_PASS',d.id,origin)
 console.log('QA AUTENTICADO PENDIENTE; no se publicó ni se modificó producción')
}
main().catch(e=>{console.error('BLOCKED: '+safeError(String(e.message)).slice(0,400));process.exitCode=1})
