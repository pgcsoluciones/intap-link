#!/usr/bin/env node
// KAW-R4-GOOGLE-PROD. Config-only activation; owner authorized 2026-12-06.
// Existing exact main, existing deployed artifact, 32 inherited bindings, +3 Google bindings.
// No Pages upload, code changes, D1 writes, migration, routing changes or Preview changes.
// Only real ID-only Places and Maps Embed HTTP tests before staging; never print or persist credentials.
// If an attempt marker exists, STOP and reconcile manually; never automatically retry.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const MAIN='588800b037baf3f86111bedf224bbc71da561f21'
const ACTIVE='b76cdb94-c26f-40ba-8e71-6f239dadf728'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319'
const DB='3a2d724d-5938-4777-a63e-423bb41862c0'
const AGENTS_DB='93c7f5d9-7c44-454b-9e62-073322127c46'
const WORKER='intap-api'
const PAGES={'intap-link':'d03097b3-5cc7-4aa7-8670-01d07dcfa17c','intap-web2':'1fb7c82f-65b5-488e-9401-3023bc30e7c7'}
const NAMES=['GOOGLE_PLACES_API_KEY','GOOGLE_MAPS_EMBED_KEY','GOOGLE_REVIEWS_SEARCH_ENABLED']
const EXPECTED_SECRETS=['GOOGLE_CLIENT_SECRET','INSTAGRAM_APP_ID','INSTAGRAM_APP_SECRET','INSTAGRAM_TOKEN_ENCRYPTION_KEY','OPENAI_API_KEY','RESEND_API_KEY','TURNSTILE_SECRET','VAPID_PRIVATE_JWK'].sort()
const RUNTIME=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports']
const TAG='KAWVO-R4-GOOGLE-'+MAIN.slice(0,12)
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit')
const previous=join(homedir(),'intap-release-logs','r4-production-release-'+MAIN.slice(0,12))
const folder=join(homedir(),'intap-release-logs','r4-google-activation-'+MAIN.slice(0,12))
const source=join(previous,'source')
const sha=b=>createHash('sha256').update(b).digest('hex')
const json=p=>JSON.parse(readFileSync(p,'utf8'))
const order=x=>Array.isArray(x)?x.map(order):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,order(x[k])])):x
const same=(a,b)=>JSON.stringify(order(a))===JSON.stringify(order(b))
const need=(x,msg)=>{if(!x)throw Error('BLOCKED: '+msg)}
const save=(name,v)=>writeFileSync(join(folder,name),JSON.stringify(v,null,2)+'\n',{mode:0o600,flag:'wx'})
const marker=(name,v={})=>save(name+'-attempt.json',{main:MAIN,time:new Date().toISOString(),...v})
const env={...process.env,WRANGLER_SEND_METRICS:'false',CI:'true'}
const run=(bin,args,cwd=root,extra={})=>{
 try{return execFileSync(bin,args,{cwd,env:{...env,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000,maxBuffer:8*1024*1024}).trim()}
 catch{throw Error('BLOCKED: fallo en '+bin+'; conservar evidencia, no repetir una escritura')}
}
const git=(...args)=>run('git',args)
const ordered=bs=>[...bs].sort((a,b)=>a.name.localeCompare(b.name))
const validKey=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{20,200}$/.test(x)
const runtimeValue=(v,k)=>k==='compatibility_flags'?v[k]||[]:v[k]??null
function verifyModule(v,modules){
 need(v.main_module==='preview-free-entry.js'&&v.modules?.length===1&&modules.length===1,'entrypoint/módulo distinto')
 need(v.modules[0].name===v.main_module&&modules[0].name===v.main_module&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(modules[0].content_base64,'base64')),'bytes API distintos al artefacto aprobado')
 need(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'runtime adicional fuera de alcance')
}
function validateOld(v,modules){
 need(v.id===ACTIVE,'versión anterior distinta')
 verifyModule(v,modules)
 need(v.bindings?.length===32&&new Set(v.bindings.map(b=>b.name)).size===32,'bindings anteriores distintos')
 const get=n=>v.bindings.find(b=>b.name===n)
 need(get('ENVIRONMENT')?.text==='production'&&get('ENVIRONMENT')?.type==='plain_text','entorno incorrecto')
 need(get('DB')?.type==='d1'&&(get('DB').id||get('DB').database_id)===DB,'D1 incorrecta')
 need(get('AGENTS_DB')?.type==='d1'&&(get('AGENTS_DB').id||get('AGENTS_DB').database_id)===AGENTS_DB,'AGENTS D1 incorrecta')
 need(get('BUCKET')?.type==='r2_bucket'&&get('BUCKET').bucket_name==='intap-r2','R2 incorrecto')
 need(same(v.bindings.filter(b=>b.type==='secret_text').map(b=>b.name).sort(),EXPECTED_SECRETS),'secretos anteriores distintos')
 need(!v.bindings.some(b=>NAMES.includes(b.name)||b.name==='GOOGLE_REVIEWS_SEARCH_DAILY_LIMIT'),'Google ya configurado')
 need(v.annotations?.['workers/tag']==='KAWVO-R4-'+MAIN.slice(0,12),'tag R4 distinto')
}
function payload(old,modules,places,embed){
 validateOld(old,modules)
 need(validKey(places)&&validKey(embed)&&places!==embed,'claves no válidas o iguales')
 const out={main_module:old.main_module,modules,bindings:[...old.bindings.map(({name})=>({name,type:'inherit',version_id:ACTIVE})),{name:NAMES[0],type:'secret_text',text:places},{name:NAMES[1],type:'secret_text',text:embed},{name:NAMES[2],type:'plain_text',text:'1'}],annotations:{'workers/tag':TAG,'workers/message':'R4 owner authorized Google search config only; exact main '+MAIN+'; same code; FREE_ONLY'}}
 for(const k of RUNTIME)if(old[k]!=null)out[k]=structuredClone(old[k])
 return out
}
function verifyNew(old,v,modules,id){
 need(v.id===id&&id!==ACTIVE&&v.annotations?.['workers/tag']===TAG,'versión Stage distinta')
 verifyModule(v,modules)
 need(v.bindings?.length===35&&new Set(v.bindings.map(b=>b.name)).size===35,'cantidad de bindings incorrecta')
 need(same(ordered(old.bindings),ordered(v.bindings.filter(b=>!NAMES.includes(b.name)))),'bindings heredados distintos')
 for(const name of NAMES.slice(0,2))need(v.bindings.find(b=>b.name===name)?.type==='secret_text','clave sin protección')
 const flag=v.bindings.find(b=>b.name===NAMES[2])
 need(flag?.type==='plain_text'&&flag.text==='1','flag incorrecto')
 for(const k of RUNTIME)need(same(runtimeValue(old,k),runtimeValue(v,k)),'runtime distinto: '+k)
}
function auth(){
 const who=run(join(root,'node_modules/.bin/wrangler'),['whoami'])
 need(who.includes(ACCOUNT),'cuenta Cloudflare distinta')
 const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(x=>join(homedir(),x)).filter(existsSync)
 need(process.env.CLOUDFLARE_API_TOKEN||paths.length===1,'sesión Wrangler ambigua')
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'sesión Wrangler no disponible')
 return async(path,method='GET',body)=>{
  const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(120000)})
  const z=await r.json().catch(()=>null)
  need(r.ok&&z?.success===true,'Cloudflare '+method+' HTTP '+r.status+'; NO repetir escritura')
  return z.result
 }
}
const versionPath=id=>'/workers/workers/'+WORKER+'/versions/'+id+'?include=modules'
const deploymentsPath='/workers/scripts/'+WORKER+'/deployments'
function traffic(result,id){
 const d=result?.deployments?.[0]
 need(d?.id&&d.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100,'tráfico Worker distinto')
 return d.id
}
async function pages(cf){
 for(const [name,id] of Object.entries(PAGES)){
  const p=await cf('/pages/projects/'+name)
  need(p.name===name&&p.canonical_deployment?.id===id&&p.source?.config?.production_deployments_enabled===false,'Pages drift: '+name)
 }
}
async function query(cf,sql){
 const r=await cf('/d1/database/'+DB+'/query','POST',{sql})
 need(r?.length===1&&r[0].success===true&&r[0].meta?.changed_db===false&&Number(r[0].meta?.rows_written||0)===0&&Number(r[0].meta?.changes||0)===0&&Array.isArray(r[0].results),'D1 lectura no acreditada')
 return r[0].results
}
async function schema(cf){
 const m=await query(cf,"SELECT code,is_active,effects_json FROM modules WHERE code='reviews_google'")
 need(m.length===1&&m[0].is_active===1&&same(JSON.parse(m[0].effects_json),{includedPlans:['free','basic']}),'catálogo R4 distinto')
 const t=await query(cf,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('profile_review_settings','review_google_search_usage','sponsored_review_settings','sponsored_review_events') ORDER BY name")
 need(same(t.map(x=>x.name),['profile_review_settings','review_google_search_usage','sponsored_review_events','sponsored_review_settings']),'tablas de reseñas faltantes')
 const inventory=await query(cf,"SELECT plan_id,COALESCE(template_id,'') AS template_id,COUNT(*) AS total FROM profiles WHERE is_active=1 AND is_published=1 GROUP BY plan_id,template_id ORDER BY plan_id,template_id")
 return {catalog:JSON.parse(m[0].effects_json),tables:t.map(x=>x.name),inventory}
}
function promptKey(label){
 try{return execFileSync('/bin/bash',['-c','printf "%s: " "$1" >/dev/tty; IFS= read -r -s x </dev/tty || exit 1; printf "\\n" >/dev/tty; printf "%s" "$x"','key',label],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}
 catch{throw Error('BLOCKED: no se pudo leer la clave en terminal privada')}
}
async function providerTest(places,embed,request=fetch){
 need(validKey(places)&&validKey(embed)&&places!==embed,'claves no válidas o iguales')
 const r=await request('https://places.googleapis.com/v1/places:searchText',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':places,'X-Goog-FieldMask':'places.id'},body:JSON.stringify({textQuery:'Palacio Nacional, Santo Domingo, República Dominicana',languageCode:'es',regionCode:'DO',pageSize:5}),redirect:'manual',signal:AbortSignal.timeout(10000)})
 // HTTP status only; never print the provider's body, URL with key, or key.
 need(r.ok,'Places API (New) rechazó la consulta IDs-only: HTTP '+r.status+'; revisar facturación/restricciones; no se modificó producción')
 const b=await r.json().catch(()=>null)
 need(b&&!b.error&&Array.isArray(b.places)&&b.places.length>0&&b.places.length<=5&&b.places.every(x=>typeof x.id==='string'&&/^[A-Za-z0-9_-]{1,1024}$/.test(x.id)),'respuesta real de Google sin IDs válidos')
 const mapUrl=new URL('https://www.google.com/maps/embed/v1/place')
 mapUrl.searchParams.set('key',embed)
 mapUrl.searchParams.set('q','place_id:'+b.places[0].id)
 const map=await request(mapUrl.href,{headers:{Referer:'https://app.intaprd.com/'},redirect:'manual',signal:AbortSignal.timeout(10000)})
 need(map.ok&&/^text\/html/i.test(map.headers.get('content-type')||''),'Maps Embed rechazó la consulta desde el dominio productivo: HTTP '+map.status+'; producción intacta')
 const html=await map.text()
 need(html.length>0&&!/Google Maps Platform rejected your request|API key not valid|API project is not authorized|billing has not been enabled/i.test(html),'Maps Embed reportó rechazo; producción intacta')
 return {httpStatus:r.status,results:b.places.length,mask:'places.id',policy:'FREE_ONLY',embedHttpStatus:map.status,embedReferrer:'https://app.intaprd.com/',mapVisual:'PENDING browser QA'}
}
function smoke(){
 const h=JSON.parse(run('curl',['-4','-fsS','--max-time','30','https://api.intaprd.com/api/health']))
 need(h.ok===true,'health API falló')
 for(const p of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account','/api/v1/me/profile/reviews/00000000-0000-0000-0000-000000000000']){
  need(run('curl',['-4','-sS','--max-time','25','-o','/dev/null','-w','%{http_code}','https://app.intaprd.com'+p])==='401','endpoint sin sesión distinto: '+p)
 }
}
function selfTest(){
 const modules=[{name:'preview-free-entry.js',content_type:'application/javascript+module',content_base64:Buffer.from('same-code').toString('base64')}]
 const old={id:ACTIVE,main_module:modules[0].name,modules,annotations:{'workers/tag':'KAWVO-R4-'+MAIN.slice(0,12)},compatibility_date:'2026-01-01',bindings:[{name:'ENVIRONMENT',type:'plain_text',text:'production'},{name:'DB',type:'d1',id:DB},{name:'BUCKET',type:'r2_bucket',bucket_name:'intap-r2'},{name:'AGENTS_DB',type:'d1',id:AGENTS_DB},...EXPECTED_SECRETS.map(name=>({name,type:'secret_text'})),...Array.from({length:20},(_,i)=>({name:'VAR_'+i,type:'plain_text',text:'x'}))]}
 const p=payload(old,modules,'test-only-places-1234567890','test-only-embed-1234567890')
 assert.equal(p.bindings.length,35);assert.equal(p.bindings.filter(b=>b.type==='inherit').length,32);assert.equal(p.bindings.filter(b=>b.type==='inherit'&&b.version_id===ACTIVE).length,32)
 const id='11111111-1111-1111-1111-111111111111'
 const v={...old,id,annotations:{'workers/tag':TAG},bindings:[...old.bindings,{name:NAMES[0],type:'secret_text'},{name:NAMES[1],type:'secret_text'},{name:NAMES[2],type:'plain_text',text:'1'}]}
 verifyNew(old,v,modules,id)
 assert.throws(()=>verifyNew(old,{...v,bindings:v.bindings.slice(1)},modules,id))
 assert.throws(()=>verifyNew(old,{...v,modules:[{...modules[0],content_base64:'YXQ='}]},modules,id))
 assert.throws(()=>verifyNew(old,{...v,compatibility_date:'2026-01-02'},modules,id))
 assert.throws(()=>payload(old,modules,'test-only-places-1234567890','test-only-places-1234567890'))
 return (async()=>{const a=await providerTest('test-only-places-1234567890','test-only-embed-1234567890',async(url,options)=>{if(url.startsWith('https://www.google.com/maps/embed/v1/place?')){assert.equal(options.headers.Referer,'https://app.intaprd.com/');assert.equal(new URL(url).searchParams.get('q'),'place_id:ChIJtest-only-id-12345');return new Response('<html>mock map</html>',{status:200,headers:{'Content-Type':'text/html'}})}assert.equal(url,'https://places.googleapis.com/v1/places:searchText');assert.equal(options.headers['X-Goog-FieldMask'],'places.id');assert.equal(options.redirect,'manual');return new Response(JSON.stringify({places:[{id:'ChIJtest-only-id-12345'}]}),{status:200})});assert.equal(a.results,1);assert.equal(a.embedHttpStatus,200);await assert.rejects(providerTest('test-only-places-1234567890','test-only-embed-1234567890',async()=>new Response('{}',{status:403})));await assert.rejects(providerTest('test-only-places-1234567890','test-only-embed-1234567890',async(url)=>url.startsWith('https://places.googleapis.com/')?new Response(JSON.stringify({places:[{id:'ChIJtest-only-id-12345'}]}),{status:200}):new Response('denied',{status:403})));console.log('SELF_TEST_PASS (mock only)')})()
}
async function main(){
 if(process.argv[2]==='--self-test')return selfTest()
 process.umask(0o077)
 need(process.version==='v22.12.0'&&process.argv[2]==='--activate','Node 22.12.0 y --activate requeridos')
 need(process.env.INTAP_PRODUCTION_APPROVAL==='SÍ'&&process.env.INTAP_APPROVED_COMMIT===MAIN,'autorización exacta ausente')
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto distinto')
 const checkMain=()=>need(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===MAIN,'main remoto distinto')
 checkMain()
 need(run('git',['rev-parse','HEAD'],source)===MAIN&&run('git',['status','--porcelain','--untracked-files=no'],source)==='','source de release alterado')
 run('python3',['scripts/production_approval_guard.py'],source,{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1'})
 const receipt=json(join(previous,'deploy-pass.json')),prep=json(join(previous,'prepared.json'))
 need(receipt.main===MAIN&&receipt.api===ACTIVE&&receipt.web?.id===PAGES['intap-link']&&receipt.app?.id===PAGES['intap-web2'],'recibo productivo distinto')
 const moduleFile=join(previous,'api-modules.private.json')
 need(prep.main===MAIN&&sha(readFileSync(moduleFile))===prep.apiModules,'artefacto API alterado')
 const modules=json(moduleFile)
 if(!existsSync(folder))mkdirSync(folder,{mode:0o700})
 need(!readdirSync(folder).some(n=>n.endsWith('-attempt.json')),'intento de escritura previo: reconciliar; NO repetir')
 const stamp=new Date().toISOString().replace(/[:.]/g,'-')
 console.log('EVIDENCIA PRIVADA:',folder)
 const cf=auth()
 const baselineTraffic=traffic(await cf(deploymentsPath),ACTIVE)
 const old=await cf(versionPath(ACTIVE));validateOld(old,modules)
 await pages(cf);const d1=await schema(cf);smoke()
 save('preflight-'+stamp+'.json',{main:MAIN,active:ACTIVE,traffic:baselineTraffic,pages:PAGES,moduleSha:sha(Buffer.from(modules[0].content_base64,'base64')),bindingCount:32,d1})
 console.log('BASELINE_PASS; catálogo e inventario:',JSON.stringify(d1))
 console.log('Introduce las dos claves existentes de Google Cloud. No se mostrarán ni se escribirán en disco.')
 const places=promptKey('Kawlink Places Backend'),embed=promptKey('Kawlink Maps Embed')
 const probe=await providerTest(places,embed);save('google-provider-pass-'+stamp+'.json',probe)
 console.log('GOOGLE_PLACES_REAL_PASS',probe.results,'IDs; FREE_ONLY');console.log('GOOGLE_EMBED_HTTP_PASS; visual QA pending')
 checkMain();need(traffic(await cf(deploymentsPath),ACTIVE)===baselineTraffic,'tráfico cambió antes de Stage');await pages(cf)
 marker('stage',{rollback:ACTIVE})
 const posted=await cf('/workers/workers/'+WORKER+'/versions?deploy=false','POST',payload(old,modules,places,embed))
 need(/^[a-f0-9-]{36}$/.test(posted?.id||'')&&posted.id!==ACTIVE,'Stage ambiguo')
 save('stage-id.json',{id:posted.id})
 verifyNew(old,await cf(versionPath(posted.id)),modules,posted.id)
 save('stage-pass.json',{id:posted.id,bindingCount:35,added:NAMES})
 console.log('STAGE_PASS',posted.id)
 checkMain();need(traffic(await cf(deploymentsPath),ACTIVE)===baselineTraffic,'tráfico cambió antes de activar');await pages(cf)
 marker('activate',{id:posted.id,rollback:ACTIVE})
 await cf(deploymentsPath,'POST',{strategy:'percentage',versions:[{version_id:posted.id,percentage:100}]})
 traffic(await cf(deploymentsPath),posted.id)
 verifyNew(old,await cf(versionPath(posted.id)),modules,posted.id)
 await pages(cf);smoke()
 save('activation-pass.json',{main:MAIN,id:posted.id,rollback:ACTIVE,pages:PAGES,bindings:35,qa:'PENDING authenticated search/map/manual link and role checks'})
 console.log('GOOGLE_SEARCH_PRODUCTION_PASS',posted.id,'; QA AUTENTICADO PENDIENTE')
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name+'; conservar evidencia, NO repetir');console.error('EVIDENCIA:',folder);process.exitCode=1})

