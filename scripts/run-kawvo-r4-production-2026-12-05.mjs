#!/usr/bin/env node
// KAW-R4-SP-PROD: exact approved main; prepare local artifacts; deploy only after CI guard PASS.
// No restore of D1, no seed, no Preview writes, no routing/settings changes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,lstatSync,symlinkSync,statfsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

export const MAIN='588800b037baf3f86111bedf224bbc71da561f21'
const CI_APPROVED=true // Exact main quality run 47575157229, job 145853665316: success; production_approval_guard.py: success; 47/47 steps.
const CANDIDATE='5ca195412f57f8754cdad42a5b21a046b131ed6b'
const ACTIVE='766e8d93-260c-4fb7-841c-a833515bf9d6'
const BASE_MODULE='cfe4688f683a238594e6b1356700ff29e366c6b9f1ad5934db949e0e80ad7970'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const DB='3a2d724d-5938-4777-a63e-423bb41862c0'
const AGENTS_DB='93c7f5d9-7c44-454b-9e62-073322127c46'
const WORKER='intap-api'
const LAYERS=[
 {project:'intap-link',key:'web',target:'f4c4990d-98ed-42a3-a989-cd082a7168f4',host:'https://intaprd.com',route:'/'},
 {project:'intap-web2',key:'app',target:'166657db-e27e-4a5b-9396-1232aa4d0fd0',host:'https://app.intaprd.com',route:'/admin/login'}
]
const SQL_FILES=[
 ['01-review-settings.sql','docs/releases/kawvo-r4-proposed-migrations/review-settings.sql'],
 ['02-google-search-usage.sql','docs/releases/kawvo-r4-proposed-migrations/google-search-usage.sql'],
 ['03-sponsored-reviews.sql','docs/releases/kawvo-r4-proposed-migrations/sponsored-reviews.sql'],
 ['04-contact-message.sql','docs/releases/kawvo-sponsor-contact-proposed-migrations/contact-message.sql']
]
const NEW_TABLES=['profile_review_settings','review_google_search_usage','sponsored_review_settings','sponsored_review_events','sponsor_commercial_contact_settings']
const NEW_INDEXES=['idx_review_google_search_user','idx_review_google_search_profile','idx_review_google_search_ip','idx_review_google_search_created','idx_sponsored_review_events_period']
const RUNTIME=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports']
const EXPECTED_SECRETS=['GOOGLE_CLIENT_SECRET','INSTAGRAM_APP_ID','INSTAGRAM_APP_SECRET','INSTAGRAM_TOKEN_ENCRYPTION_KEY','OPENAI_API_KEY','RESEND_API_KEY','TURNSTILE_SECRET','VAPID_PRIVATE_JWK'].sort()
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit')
const logs=join(homedir(),'intap-release-logs'), backup=join(logs,'r4-production-backup-o89f6vjy')
const folder=join(logs,'r4-production-release-'+MAIN.slice(0,12)), source=join(folder,'source')
const wrangler=join(root,'node_modules/.bin/wrangler')
const sha=b=>createHash('sha256').update(b).digest('hex')
const json=p=>JSON.parse(readFileSync(p,'utf8'))
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x
const canonical=x=>JSON.stringify(sort(x))
const same=(a,b)=>canonical(a)===canonical(b)
const need=(x,msg)=>{if(!x)throw Error('BLOCKED: '+msg)}
const save=(name,value)=>writeFileSync(join(folder,name),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'})
const fileHash=p=>sha(readFileSync(p))
const env={...process.env,WRANGLER_SEND_METRICS:'false',CI:'true'}
function cmd(binary,args,cwd=root,label=null,extra={}){
 try{
  const output=execFileSync(binary,args,{cwd,env:{...env,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,timeout:20*60*1000})
  if(label)writeFileSync(join(folder,label),output,{mode:0o600,flag:'wx'})
  return output.trim()
 }catch(e){
  if(label)writeFileSync(join(folder,label+'.error'),String(e.stdout||'')+'\n'+String(e.stderr||''),{mode:0o600,flag:'wx'})
  throw Error('BLOCKED: '+(label||binary)+'; revisar recibos privados; NO repetir escrituras')
 }
}
const git=(...a)=>cmd('git',a)
function assertMain(){need(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===MAIN,'main remoto cambió')}
function assertSource(){need(cmd('git',['rev-parse','HEAD'],source)===MAIN,'worktree distinto');need(cmd('git',['status','--porcelain','--untracked-files=no'],source)==='','código fuente alterado')}
export function validateActive(v){
 need(v.id===ACTIVE&&v.main_module==='preview-free-entry.js','Worker/version/entrypoint anterior incorrecto')
 need(v.modules?.length===1&&v.modules[0].name===v.main_module&&sha(Buffer.from(v.modules[0].content_base64,'base64'))===BASE_MODULE,'módulo anterior distinto')
 need(v.bindings?.length===32&&new Set(v.bindings.map(b=>b.name)).size===32,'bindings anteriores distintos')
 const get=n=>v.bindings.find(b=>b.name===n)
 need(get('ENVIRONMENT')?.type==='plain_text'&&get('ENVIRONMENT')?.text==='production','entorno no productivo')
 need(get('DB')?.type==='d1'&&(get('DB').id||get('DB').database_id)===DB,'D1 distinta')
 need(get('AGENTS_DB')?.type==='d1'&&(get('AGENTS_DB').id||get('AGENTS_DB').database_id)===AGENTS_DB,'AGENTS D1 distinta')
 need(get('BUCKET')?.type==='r2_bucket'&&get('BUCKET').bucket_name==='intap-r2','R2 distinto')
 need(same(v.bindings.filter(b=>b.type==='secret_text').map(b=>b.name).sort(),EXPECTED_SECRETS),'secret names drift')
 need(!v.bindings.some(b=>/GOOGLE.*(PLACES|SEARCH)/i.test(b.name)),'Google search binding inesperado')
 need(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'runtime fuera del alcance')
 need(Object.entries(v.exports||{}).every(([name,x])=>name==='default'&&x.type==='worker'&&(!x.state||x.state==='created')),'exports adicionales')
}
const ordered=v=>[...v.bindings].sort((a,b)=>a.name.localeCompare(b.name))
export function payload(v,modules){
 validateActive(v)
 need(modules.length===1&&modules[0].name===v.main_module,'módulo nuevo inesperado')
 const out={main_module:modules[0].name,modules,bindings:v.bindings.map(({name})=>({name,type:'inherit',version_id:ACTIVE})),annotations:{'workers/tag':'KAWVO-R4-'+MAIN.slice(0,12),'workers/message':'Approved exact main '+MAIN+'; inherited production bindings; inactive staging'}}
 for(const k of RUNTIME)if(v[k]!=null)out[k]=structuredClone(v[k])
 return out
}
export function verifyVersion(old,v,modules){
 need(v.id!==ACTIVE&&/^[a-f0-9-]{36}$/.test(v.id||''),'version Stage inválida')
 need(v.annotations?.['workers/tag']==='KAWVO-R4-'+MAIN.slice(0,12),'tag Stage distinto')
 need(v.main_module===modules[0].name&&v.modules?.length===modules.length,'módulos Stage distintos')
 need(modules.every(m=>v.modules.some(n=>m.name===n.name&&Buffer.from(m.content_base64,'base64').equals(Buffer.from(n.content_base64,'base64')))),'bytes Stage distintos')
 need(same(ordered(old),ordered(v)),'bindings Stage distintos')
 for(const k of RUNTIME)need(same(k==='compatibility_flags'?old[k]||[]:old[k]??null,k==='compatibility_flags'?v[k]||[]:v[k]??null),'runtime Stage distinto: '+k)
}
export function validatePages(p,d,layer,id,commit){
 need(p.name===layer.project&&p.production_branch==='main','proyecto Pages incorrecto')
 need(p.source?.config?.production_deployments_enabled===false,'auto deploy Pages activo')
 need(d.id===id&&d.environment==='production'&&d.latest_stage?.status==='success'&&d.deployment_trigger?.metadata?.branch==='main','target Pages no recuperable/main')
 need(!commit||d.deployment_trigger.metadata.commit_hash===commit,'SHA Pages distinto')
 need(d.uses_functions===true,'Functions no acreditadas')
 const u=new URL(d.url)
 need(u.protocol==='https:'&&u.hostname===id.slice(0,8)+'.'+layer.project+'.pages.dev'&&u.pathname==='/'&&!u.search&&!u.hash,'origen Pages no canónico')
 return u.origin
}
function authenticate(){
 const who=cmd(wrangler,['whoami'])
 need(who.includes(ACCOUNT),'cuenta Cloudflare distinta')
 const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(x=>join(homedir(),x)).filter(existsSync)
 need(process.env.CLOUDFLARE_API_TOKEN||paths.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'sesión Wrangler no disponible')
 return async function cf(path,method='GET',body){
  const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{method,headers:{Authorization:'Bearer '+token,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(120000)})
  const data=await response.json().catch(()=>null)
  need(response.ok&&data?.success===true,'Cloudflare '+method+' HTTP '+response.status+'; NO repetir escritura')
  return data.result
 }
}
const versionPath=id=>'/workers/workers/'+WORKER+'/versions/'+id+'?include=modules'
const deploymentsPath='/workers/scripts/'+WORKER+'/deployments'
const projectPath=l=>'/pages/projects/'+l.project
function activeTraffic(r,id){
 const d=r?.deployments?.[0]
 need(typeof d?.id==='string'&&d.id.length>0&&d?.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100,'tráfico Worker cambió')
 return {id:d.id,versions:d.versions}
}
async function baseline(cf){
 const traffic=activeTraffic(await cf(deploymentsPath),ACTIVE)
 const v=await cf(versionPath(ACTIVE));validateActive(v)
 const pages={}
 for(const l of LAYERS){
  const p=await cf(projectPath(l)),d=await cf(projectPath(l)+'/deployments/'+l.target)
  need(p.canonical_deployment?.id===l.target,'Pages producción cambió: '+l.project)
  const origin=validatePages(p,d,l,l.target)
  const a=entry(curl(l.host+l.route).toString()),b=entry(curl(origin+l.route).toString())
  const hash=sha(curl(l.host+a));need(a===b&&hash===sha(curl(origin+b)),'bundle baseline distinto: '+l.key)
  pages[l.key]={id:d.id,origin,commit:d.deployment_trigger.metadata.commit_hash,entry:a,bundleSha256:hash}
 }
 return {traffic,v,pages}
}
export function manifest(dir){
 const out={}
 const walk=(relative='')=>{
  for(const n of readdirSync(join(dir,relative)).sort()){
   const rel=relative?relative+'/'+n:n, p=join(dir,rel),s=lstatSync(p)
   need(!s.isSymbolicLink(),'symlink en artefacto')
   if(s.isDirectory())walk(rel);else {need(s.isFile(),'archivo especial en artefacto');out[rel]=fileHash(p)}
  }
 }
 walk();need(Object.keys(out).length>0,'artefacto vacío');return out
}
function backupCheck(){
 need(readFileSync(join(backup,'BACKUP_VERIFIED'),'utf8').trim()===CANDIDATE,'recibo backup distinto')
 need(fileHash(join(backup,'intap_db.sql'))==='d8a4c75f3f02ba8a650da03d7f841020f579d63bdb90aff4669b4152378f54e5','hash backup distinto')
 for(const [name,path] of SQL_FILES){need(sha(readFileSync(join(backup,name)))===sha(execFileSync('git',['show',MAIN+':'+path],{cwd:root})),'SQL aprobado distinto')}
 need(existsSync(join(backup,'migration-test.sqlite')),'ensayo ausente')
}
function entry(html){const m=html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);need(m,'bundle de entrada no identificado');return m[0]}
function curl(url,options=[]){return execFileSync('curl',['-4','-fsS','--connect-timeout','10','--max-time','40',...options,url],{encoding:'buffer',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']})}
async function compareBundle(layer,origin){
 const dist=join(source,layer.key,'dist'),expected=entry(readFileSync(join(dist,'index.html'),'utf8'))
 const expectedHash=fileHash(join(dist,expected.slice(1)))
 for(const url of [origin,layer.host]){
  const html=curl(url+layer.route).toString()
  need(entry(html)===expected,'bundle servido distinto: '+layer.key)
  need(sha(curl(url+expected))===expectedHash,'bytes bundle distintos: '+layer.key)
 }
 return expectedHash
}
function localPrepCheck(prep){
 assertSource()
 need(prep.main===MAIN,'recibo local de otro SHA')
 for(const l of LAYERS){
  need(same(prep.artifacts[l.key],manifest(join(source,l.key,'dist'))),'dist cambió: '+l.key)
  need(prep.functions[l.key]===fileHash(join(folder,l.key+'-functions.bundle')),'Functions bundle cambió')
  need(prep.routes[l.key]===fileHash(join(folder,l.key+'-functions-routes.json')),'Functions routes cambiaron')
 }
 need(prep.apiModules===fileHash(join(folder,'api-modules.private.json')),'artefacto API cambió')
}
async function prepare(cf){
 if(existsSync(join(folder,'prepared.json'))){const p=json(join(folder,'prepared.json'));localPrepCheck(p);return p}
 need(!existsSync(source),'preparación incompleta; no sobrescribir')
 const b=await baseline(cf)
 await migrationPreflight(cf)
 save('baseline.private.json',b)
 need(statfsSync(logs).bavail*statfsSync(logs).bsize>=10*1024**3,'espacio disponible inferior a 10 GiB')
 need(git('status','--porcelain')==='','checkout original con cambios; no modificar')
 git('diff','--exit-code','HEAD',MAIN,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json')
 cmd('git',['worktree','add','--detach',source,MAIN])
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){
  const from=join(root,rel),to=join(source,rel)
  if(existsSync(from)&&!existsSync(to))symlinkSync(from,to,'dir')
 }
 assertSource()
 const artifacts={},functions={},routes={}
 for(const l of LAYERS){
  console.log('BUILD',l.key)
  const buildEnv={VITE_API_URL:'https://api.intaprd.com',VITE_APP_URL:'https://app.intaprd.com',VITE_WEB_URL:'https://intaprd.com',VITE_PUBLIC_ORIGIN:'https://intaprd.com',VITE_ENVIRONMENT:'production'}
  cmd('npm',['run','build','-w',l.key],source,l.key+'-build.private.log',buildEnv)
  cmd(wrangler,['pages','functions','build','functions','--outfile',join(folder,l.key+'-functions.bundle'),'--output-routes-path',join(folder,l.key+'-functions-routes.json'),'--build-output-directory',l.key+'/dist'],source,l.key+'-functions-build.private.log')
  functions[l.key]=fileHash(join(folder,l.key+'-functions.bundle'));routes[l.key]=fileHash(join(folder,l.key+'-functions-routes.json'))
  artifacts[l.key]=manifest(join(source,l.key,'dist'))
  const e=entry(readFileSync(join(source,l.key,'dist/index.html'),'utf8'))
  need(artifacts[l.key][e.slice(1)],'entry no incluido')
 }
 for(const l of LAYERS){
  const files=Object.keys(artifacts[l.key]).filter(n=>n.startsWith('assets/')&&n.endsWith('.js'))
  need(files.some(n=>readFileSync(join(source,l.key,'dist',n),'utf8').includes('https://api.intaprd.com')),'API production not embedded: '+l.key)
 }
 const v=b.v,config=join(folder,'build-only.json'),form=join(folder,'api-compiled-form.private.bin')
 save('build-only.json',{name:WORKER,main:join(source,'api/src/preview-free-entry.ts'),compatibility_date:v.compatibility_date.slice(0,10),compatibility_flags:v.compatibility_flags||[]})
 cmd(wrangler,['versions','upload','--dry-run','--config',config,'--outdir',join(folder,'api-bundle'),'--outfile',form],source,'api-build.private.log')
 const bytes=readFileSync(form),boundary=bytes.subarray(0,bytes.indexOf('\r\n')).toString().slice(2)
 const parts=await new Response(bytes,{headers:{'content-type':'multipart/form-data; boundary='+boundary}}).formData(),metadata=JSON.parse(String(parts.get('metadata'))),modules=[]
 for(const [name,file] of parts)if(name!=='metadata'){need(typeof file!=='string','parte API inesperada');modules.push({name,content_type:file.type,content_base64:Buffer.from(await file.arrayBuffer()).toString('base64')})}
 need(metadata.main_module===v.main_module&&modules.length===1&&modules[0].name===v.main_module,'entrypoint compilado incorrecto')
 payload(v,modules);save('api-modules.private.json',modules)
 const prep={main:MAIN,artifacts,functions,routes,apiModules:fileHash(join(folder,'api-modules.private.json'))}
 localPrepCheck(prep);save('prepared.json',prep)
 return prep
}
const SCHEMA="SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY type,name"
const MODULE="SELECT code,name,effects_json,is_active FROM modules WHERE code='reviews_google'"
const FK='SELECT "table",rowid,parent,fkid FROM pragma_foreign_key_check ORDER BY "table",rowid,parent,fkid'
async function query(cf,sql){
 const r=await cf('/d1/database/'+DB+'/query','POST',{sql})
 need(r?.length===1&&r[0].success===true&&Array.isArray(r[0].results),'D1 SELECT incompleto')
 const m=r[0].meta||{}
 need(m.changed_db===false&&Number(m.rows_written||0)===0&&Number(m.changes||0)===0,'D1 SELECT reportó escritura')
 return r[0].results
}
const byName=rows=>Object.fromEntries(rows.map(r=>[r.type+':'+r.name,r]))
const normalizeSql=s=>String(s??'').replace(/\s+/g,' ').trim().replace(/;$/,'')
function marker(name,details={}){save(name+'-attempt.json',{main:MAIN,started:new Date().toISOString(),...details})}
async function migrationPreflight(cf){
 const before=await query(cf,SCHEMA),module=await query(cf,MODULE),fk=await query(cf,FK)
 need(!before.some(r=>NEW_TABLES.includes(r.name)||NEW_INDEXES.includes(r.name))&&module.length===0,'colisión D1; no repetir')
 for(const [table,col] of [['plans','id'],['plan_limits','plan_id']]){
  const rows=await query(cf,"SELECT "+col+" FROM "+table+" WHERE "+col+" IN ('free','basic') ORDER BY "+col)
  need(same(rows.map(r=>r[col]),['basic','free']),'catálogo plan faltante')
 }
 return {before,fk}
}
async function migrations(cf){
 const {before,fk}=await migrationPreflight(cf)
 save('d1-before.private.json',{schema:before,fk})
 const expected=JSON.parse(cmd('python3',['-c',"import sqlite3,json,sys; c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True); c.row_factory=sqlite3.Row; print(json.dumps([dict(x) for x in c.execute(\"SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name\")]))",join(backup,'migration-test.sqlite')]))
 for(const [name] of SQL_FILES){
  marker('d1-'+name,{sha256:fileHash(join(backup,name))})
  cmd(wrangler,['d1','execute','intap_db','--remote','--config','api/wrangler.toml','--file',join(backup,name),'--yes','--json'],source,'d1-'+name+'.private.log')
  console.log('D1 SQL aplicado:',name)
 }
 const after=await query(cf,SCHEMA),m=await query(cf,MODULE),afterFk=await query(cf,FK)
 const a=byName(after),b=byName(before),e=byName(expected)
 need(Object.keys(b).every(k=>same(b[k],a[k])),'esquema previo cambió')
 const added=Object.keys(a).filter(k=>!b[k]).sort()
 need(same(added,[...NEW_TABLES.map(n=>'table:'+n),...NEW_INDEXES.map(n=>'index:'+n)].sort()),'delta esquema inesperado')
 for(const k of added)need(e[k]&&normalizeSql(e[k].sql)===normalizeSql(a[k].sql),'DDL distinto: '+k)
 need(m.length===1&&m[0].code==='reviews_google'&&m[0].name==='Reseñas Google'&&m[0].is_active===1&&same(JSON.parse(m[0].effects_json),{includedPlans:['free','basic']}),'catálogo R4 distinto')
 need(same(fk,afterFk),'FK cambiaron')
 for(const table of NEW_TABLES)need((await query(cf,'SELECT COUNT(*) AS n FROM '+table))[0].n===0,'tabla nueva no vacía')
 save('d1-pass.json',{schema:after,foreignKeyCount:afterFk.length,delta:added})
 console.log('D1_SCHEMA_PASS')
}
async function deploy(cf,prep){
 need(!readdirSync(folder).some(n=>n.endsWith('-attempt.json')),'intento previo: NO repetir escrituras')
 localPrepCheck(prep);assertMain();backupCheck()
 // Local guard uses exact user authorization. GitHub CI must separately be PASS; the release command is issued only after verified CI.
 cmd('python3',['scripts/production_approval_guard.py'],source,'approval-guard.private.log',{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1',INTAP_PRODUCTION_APPROVAL:process.env.INTAP_PRODUCTION_APPROVAL||'',INTAP_APPROVED_COMMIT:process.env.INTAP_APPROVED_COMMIT||''})
 const b=await baseline(cf),old=b.v,modules=json(join(folder,'api-modules.private.json'))
 const previous=json(join(folder,'baseline.private.json'))
 need(same(b.traffic,previous.traffic)&&same(b.pages,previous.pages)&&same(ordered(old),ordered(previous.v)),'baseline cambió después del build')
 await migrationPreflight(cf)
 marker('api-stage',{inheritFrom:ACTIVE})
 const posted=await cf('/workers/workers/'+WORKER+'/versions?deploy=false','POST',payload(old,modules))
 need(/^[a-f0-9-]{36}$/.test(posted?.id||''),'upload API ambiguo')
 save('api-stage-id.json',{version:posted.id,main:MAIN})
 const staged=await cf(versionPath(posted.id));verifyVersion(old,staged,modules)
 need(same(b.traffic,activeTraffic(await cf(deploymentsPath),ACTIVE)),'tráfico cambió durante Stage')
 save('api-stage-pass.json',{version:staged.id,main:MAIN})
 assertMain();await migrations(cf)
 need(same(b.traffic,activeTraffic(await cf(deploymentsPath),ACTIVE)),'tráfico cambió antes de activación')
 marker('api-activate',{version:staged.id})
 await cf(deploymentsPath,'POST',{strategy:'percentage',versions:[{version_id:staged.id,percentage:100}]})
 activeTraffic(await cf(deploymentsPath),staged.id)
 verifyVersion(old,await cf(versionPath(staged.id)),modules)
 const health=JSON.parse(curl('https://api.intaprd.com/api/health').toString())
 need(health.ok===true,'API health falló')
 for(const endpoint of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account']){
  const code=cmd('curl',['-4','-sS','--max-time','20','-o','/dev/null','-w','%{http_code}','https://app.intaprd.com'+endpoint])
  need(code==='401','endpoint no exige sesión: '+endpoint)
 }
 save('api-pass.json',{version:staged.id,rollback:ACTIVE})
 console.log('API_PRODUCTION_PASS',staged.id)
 for(const l of LAYERS){
  assertMain();localPrepCheck(prep)
  const p=await cf(projectPath(l));need(p.canonical_deployment?.id===l.target,'Pages drift previo: '+l.project)
  marker(l.key+'-deploy',{project:l.project,rollback:l.target})
  const output=cmd(wrangler,['pages','deploy',l.key+'/dist','--project-name',l.project,'--branch','main','--commit-hash',MAIN,'--commit-dirty=false'],source,l.key+'-deploy.private.log')
  need(output.includes('Uploading Functions bundle'),'Functions upload no acreditado: '+l.key)
  const origins=[...new Set(output.match(new RegExp('https://[a-f0-9]{8,}\\.'+l.project+'\\.pages\\.dev','g'))||[])]
  need(origins.length===1,'URL Pages ambigua')
  let result
  for(let i=0;i<12;i++){
   try{
    const now=await cf(projectPath(l)),candidate=now.canonical_deployment
    need(candidate?.url&&new URL(candidate.url).origin===origins[0],'propagación Pages pendiente')
    const d=await cf(projectPath(l)+'/deployments/'+candidate.id)
    const origin=validatePages(now,d,l,candidate.id,MAIN)
    result={id:d.id,origin,bundleSha256:await compareBundle(l,origin)};break
   }catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}
  }
  save(l.key+'-pass.json',result)
  console.log(l.key.toUpperCase()+'_PRODUCTION_PASS',result.id,result.origin)
 }
 for(const l of LAYERS){
  const p=await cf(projectPath(l)),receipt=json(join(folder,l.key+'-pass.json'))
  need(p.canonical_deployment?.id===receipt.id,'Pages cambió después de publicar: '+l.key)
  need(await compareBundle(l,receipt.origin)===receipt.bundleSha256,'bundle final distinto: '+l.key)
 }
 activeTraffic(await cf(deploymentsPath),staged.id)
 for(const url of ['https://intaprd.com/novi','https://intaprd.com/sitemap.xml','https://intaprd.com/api/v1/public/profiles/novi']){
  need(curl(url).length>0,'smoke público vacío')
 }
 save('deploy-pass.json',{main:MAIN,api:staged.id,web:json(join(folder,'web-pass.json')),app:json(join(folder,'app-pass.json')),qa:'PENDING authenticated and SEO/GEO postrelease'})
 console.log('DEPLOY_PASS; QA PRODUCTIVO PENDIENTE')
}
async function main(){
 process.umask(0o077)
 need(process.version==='v22.12.0','Node 22.12.0 requerido')
 const mode=process.argv[2]||'--prepare';need(['--prepare','--deploy'].includes(mode),'modo inesperado')
 if(mode==='--deploy')need(CI_APPROVED===true,'CI exacta aún no acreditada; no se permite publicar')
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto inesperado')
 assertMain();git('fetch','--no-tags','github',MAIN);backupCheck()
 if(!existsSync(folder))mkdirSync(folder,{mode:0o700})
 console.log('EVIDENCIA PRIVADA:',folder)
 const cf=authenticate(),prep=await prepare(cf)
 console.log('PRODUCTION_ARTIFACTS_PREPARED',MAIN)
 if(mode==='--deploy')await deploy(cf,prep)
 else console.log('NO REMOTE WRITES; NO MIGRATIONS; NO DEPLOY')
}
if(process.argv[1]==='-'||(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url))main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name+'; conservar evidencia, no repetir');console.error('EVIDENCIA:',folder);process.exitCode=1})
