// Functional QA stage: existing isolated D1 + Worker, two compatible Pages origins.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
const SHA='6f683817d9d934b7bfec9d783bd7f37eb880d4bd', PARENT='4ed50f4d9f46fa44dfe494650be56cea9f57470b'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319',QA='820ab72e-c7c3-4eab-90a0-0eec7604a1e1',DBNAME='kawvo-p0-qa-db',NAME='kawvo-p0-qa'
const HASH='e66026d6d20ad8f0f422384f15bb110eb0049eb4c869f2d99d12864db1303ac2',EXPIRES='2026-12-08T06:28:00Z'
const ROOT=path.join(os.homedir(),'intap-release-logs'),J=path.join(ROOT,'p0-qa-native-worker-journal')
const BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT,WORKER=BASE+'/workers/scripts/'+NAME
const need=(v,m)=>{if(!v)throw Error(m)},hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),sha=x=>createHash('sha256').update(x).digest('hex')
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const save=(n,v)=>fs.writeFileSync(path.join(J,n),JSON.stringify(v,null,2)+'\n',{mode:0o600,flag:'wx'})
function privateRead(f){const st=fs.lstatSync(f);need(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0,'private fixture permissions unsafe');return read(f)}
function credential(){
 need(!['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'].some(k=>process.env[k]),'alternate credentials present')
 const configs=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>path.join(os.homedir(),p)).filter(fs.existsSync)
 need(configs.length===1,'Wrangler config absent or ambiguous')
 const token=fs.readFileSync(configs[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
 need(token,'Wrangler OAuth missing');return token
}
function load(){
 const c=read(path.join(ROOT,'p0-qa-d1-c2c-authority-journal','report.json')),f=read(path.join(ROOT,'p0-qa-d1-c2c-fixtures-journal','report.json'))
 need(c.status==='P0_QA_D1_C2C_AUTHORITY_PASS'&&c.candidate===SHA&&c.parentCandidate===PARENT&&c.account===ACCOUNT&&c.uuid===QA&&c.name===DBNAME&&c.schemaHash===HASH&&c.casesPassed===15&&c.fixtureRowsAfter===62&&c.verifiedTables===110&&c.foreignKeyViolations===0&&c.syntheticIdentityOnly===true&&c.specialBeneficiaries===2&&c.linkProfilePreserved===true&&c.ordinaryExceptionDenied===true&&c.directoryVerified===true&&c.customerRowsCopied===0&&c.productionWrites===0&&c.previewWrites===0&&c.externalSends===0&&c.fixtureReceiptHash===hash(f)&&c.fixtureReceiptHash==='a8c181d3ed0a98cb72570942158d4420701330395c965b0838e34183ae639c25'&&!fs.existsSync(path.join(ROOT,'p0-qa-d1-c2c-authority-journal','blocked.json')),'C2c closure receipt mismatch')
 const g=privateRead(path.join(ROOT,'p0-qa-d1-c2c-fixtures-journal','private-fixtures.json')),old=privateRead(path.join(ROOT,'p0-qa-d1-b2b-fixtures-journal','private-fixtures.json'))
 need(g.candidate===SHA&&g.account===ACCOUNT&&g.uuid===QA&&g.syntheticIdentityOnly===true&&old.account===ACCOUNT&&old.uuid===QA&&g.expiration===old.expiration&&g.expiration.replace(' ','T')+'Z'===EXPIRES&&Date.parse(EXPIRES)>Date.now()+3600000,'synthetic fixtures invalid or near expiry')
 const valid=(u,rows)=>/^synthetic-[a-f0-9]{64}$/.test(u.raw)&&rows.some(o=>o.table==='auth_sessions'&&o.row.user_id===u.id&&o.row.session_hash===sha(u.raw))
 need(valid(g.user,g.rows)&&valid(old.users.link,old.rows),'synthetic session mismatch')
 return {c,g,ordinary:old.users.link}
}
const ENTRY="import app from './preview-free-entry'\nconst CANDIDATE='6f683817d9d934b7bfec9d783bd7f37eb880d4bd'\nconst BUILD='1064f245fa473b8bc3cc26ec2b5b5d4ce7c46c9c'\nconst EXPIRES='2026-12-08T06:28:00Z'\nconst ORIGIN='https://kawvo-p0-qa.fliaprince.workers.dev'\nconst GATE='__Host-kawvo_qa'\nconst SESSION='intap_preview_session_id'\nconst actorNames=['link','new','other','master','mixed','special']\nfunction sameKey(a,b){\n if(typeof b!=='string'||b.length!==64||a.length!==b.length)return false\n let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i)\n return n===0\n}\nfunction cookie(req,name){return (req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||''}\nfunction headers(type='application/json'){\n return new Headers({'Content-Type':type,'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':\"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob: data:; frame-src 'self'; worker-src 'self' blob:; form-action 'self'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'\"})\n}\nfunction json(body,status=200){return new Response(JSON.stringify(body),{status,headers:headers()})}\nfunction loginPage(allowed=false,error=''){\n const opts=actorNames.map(k=>'<option value=\"'+k+'\">'+({link:'Link ordinario',new:'Beneficiario',other:'Otra cuenta',master:'Master',mixed:'Cuenta mixta',special:'Intapcard sintético'}[k])+'</option>').join('')\n return new Response('<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Kawvo Preview QA</title><style>body{font:16px system-ui;max-width:520px;margin:60px auto;padding:24px}label,input,select,button{display:block;width:100%;margin:12px 0;box-sizing:border-box}input,select,button{font:inherit;padding:12px}button{background:#152c38;color:white;border:0;border-radius:8px}</style><h1>Kawvo Preview QA</h1><p>Solo identidades de prueba. No utilices credenciales ni dispositivos reales.</p>'+(error?'<p>Acceso no autorizado.</p>':'')+'<form method=\"post\" action=\"/__qa/login\">'+(allowed?'':'<label>Clave QA<input type=\"password\" name=\"key\" required autocomplete=\"off\"></label>')+'<label>Identidad de prueba<select name=\"actor\">'+opts+'</select></label><button>Entrar</button></form><p><a href=\"/admin/home\">Volver al inicio QA</a></p></html>',{status:error?403:200,headers:headers('text/html; charset=utf-8')})\n}\nasync function sha256(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('')}\nconst appRoute=/^\\/(?:admin(?:\\/|$)|superadmin(?:\\/|$)|auth(?:\\/|$)|claim(?:\\/|$)|team-access(?:\\/|$)|activate-product(?:\\/|$)|activate(?:\\/|$)|trial\\/(?:login|activate|check-email)(?:\\/|$))/\nconst appAssets=new Set(['/sw.js','/manifest.webmanifest','/logo.png','/kawvo-icon.svg','/kawvo-icon-192.png','/kawvo-apple-touch-icon.png','/kawvo-apple-touch-icon.svg'])\nconst posts=new Set(['/api/v1/auth/logout','/api/v1/me/intapcard/active-account','/api/v1/me/intapcard/leave-account','/api/v1/me/intapcard/medical-context','/api/v1/sponsor/context','/api/v1/me/sponsored-profile/claim','/api/v1/me/sponsored/master-claim','/api/v1/public/artifacts/identify','/api/v1/public/artifacts/activation/inspect','/api/v1/public/artifacts/scan/status','/api/v1/public/artifacts/scan/start','/api/v1/me/artifacts/scan/confirm','/api/v1/public/team/code/inspect','/api/v1/me/team/join','/api/v1/me/kawmed/claim','/api/v1/me/kawmed-master/claim','/api/v1/me/trials/online/start'])\nfunction apiAllowed(path,method){\n if(method==='POST')return posts.has(path)\n if(method!=='GET'&&method!=='HEAD')return false\n if(/(?:\\/auth\\/|\\/superadmin\\/|\\/admin\\/|\\/billing\\/|\\/agents\\/|\\/instagram\\/|\\/payment-link\\/|\\/discovery\\/|\\/assets\\/|\\/ai\\/)/i.test(path))return false\n return /^\\/api\\/v1\\/(?:me(?:\\/|$)|entitlements(?:\\/|$)|profile\\/me(?:\\/|$)|profile\\/stats(?:\\/|$)|public\\/(?:artifacts|profiles|kawmed|kawmed-master|trials|trial|team|vcard)(?:\\/|$)|sponsor(?:\\/|$))/.test(path)\n}\nfunction safePageOrigin(s,name){try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&new RegExp('^[a-f0-9]{8,32}\\\\.'+name+'\\\\.pages\\\\.dev$').test(u.hostname)}catch{return false}}\nasync function pages(req,env,kind,p){\n const origin=kind==='app'?env.APP_PAGES_ORIGIN:env.WEB_PAGES_ORIGIN\n if(!safePageOrigin(origin,'kawvo-p0-qa-'+kind))return json({ok:false},503)\n const target=new URL(p,origin)\n if(target.origin!==origin)return json({ok:false},403)\n // Static origins never receive identity cookies or QA access credentials.\n const upstream=await fetch(target,{method:req.method,headers:{Accept:req.headers.get('Accept')||'*/*'},redirect:'manual'})\n if(upstream.status>=300&&upstream.status<400)return json({ok:false,error:'qa_static_redirect_blocked'},502)\n const h=headers(upstream.headers.get('content-type')||'application/octet-stream')\n return new Response(upstream.body,{status:upstream.status,headers:h})\n}\nexport default {async fetch(req,env,ctx){\n const url=new URL(req.url),p=url.pathname,m=req.method.toUpperCase()\n if(url.origin!==ORIGIN||env.APP_URL!==ORIGIN||env.WEB_URL!==ORIGIN||env.API_URL!==ORIGIN||Date.now()>=Date.parse(EXPIRES))return json({ok:false},403)\n const gate=sameKey(cookie(req,GATE),env.QA_ACCESS_KEY)||sameKey(req.headers.get('X-Kawvo-QA-Key')||'',env.QA_ACCESS_KEY)\n if(p==='/__qa/login'&&m==='GET')return loginPage(gate)\n if(p==='/__qa/login'&&m==='POST'){\n  if(req.headers.get('Origin')!==ORIGIN||Number(req.headers.get('Content-Length')||0)>4096)return json({ok:false},403)\n  const form=await req.formData().catch(()=>null)\n  if(!form||(!gate&&!sameKey(String(form.get('key')||''),env.QA_ACCESS_KEY)))return loginPage(false,'denied')\n  const actor=String(form.get('actor')||'')\n  if(!actorNames.includes(actor))return json({ok:false},400)\n  const actors=JSON.parse(env.QA_ACTORS||'{}'),a=actors[actor]\n  if(!a?.id||!a?.email)return json({ok:false},403)\n  const user=await env.DB.prepare('SELECT id,email FROM users WHERE id=? AND email=?').bind(a.id,a.email).first()\n  if(!user||user.id!==a.id)return json({ok:false},403)\n  const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_sessions').first()\n  if(Number(count?.n||0)>=80)return json({ok:false,error:'qa_session_limit'},429)\n  const raw=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join('')\n  const expiry=EXPIRES.replace('T',' ').replace('Z','')\n  const created=await env.DB.prepare('INSERT INTO auth_sessions (id,user_id,session_hash,expires_at) VALUES (?,?,?,?)').bind(crypto.randomUUID(),a.id,await sha256(raw),expiry).run()\n  if(!created.success||Number(created.meta?.changes)!==1)return json({ok:false},500)\n  const h=headers('text/plain');h.set('Location','/admin/home')\n  const attrs='; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+Math.max(1,Math.floor((Date.parse(EXPIRES)-Date.now())/1000))\n  h.append('Set-Cookie',GATE+'='+env.QA_ACCESS_KEY+attrs);h.append('Set-Cookie',SESSION+'='+raw+attrs)\n  return new Response(null,{status:303,headers:h})\n }\n if(!gate)return json({ok:false},403)\n if(p==='/__qa/health'&&m==='GET')return json({ok:true,candidate:CANDIDATE,build:BUILD,mode:'functional-preview'})\n if(p.startsWith('/api/')){\n  if(!apiAllowed(p,m))return json({ok:false,error:'qa_route_not_enabled'},403)\n  if(m!=='GET'&&m!=='HEAD'&&req.headers.get('Origin')!==ORIGIN)return json({ok:false},403)\n  const h=new Headers(req.headers);h.delete('X-Kawvo-QA-Key')\n  h.set('Cookie',(h.get('Cookie')||'').split(';').map(x=>x.trim()).filter(x=>!x.startsWith(GATE+'=')).join('; '))\n  const r=await app.fetch(new Request(req,{headers:h}),env,ctx)\n  const location=r.headers.get('Location')\n  if(location&&new URL(location,ORIGIN).origin!==ORIGIN)return json({ok:false,error:'qa_external_redirect_blocked'},403)\n  const rh=new Headers(r.headers);rh.set('Cache-Control','no-store');rh.set('X-Robots-Tag','noindex, nofollow');rh.set('Referrer-Policy','no-referrer')\n  return new Response(r.body,{status:r.status,headers:rh})\n }\n if(m!=='GET'&&m!=='HEAD')return json({ok:false},405)\n if(p==='/')return new Response(null,{status:302,headers:{Location:'/admin/home','Cache-Control':'no-store'}})\n if(p.startsWith('/__qa/app/')||p.startsWith('/__qa/web/')){\n  const kind=p.startsWith('/__qa/app/')?'app':'web',asset=p.slice(('/__qa/'+kind).length)\n  if(asset.includes('..')||asset.includes('\\\\')||asset.startsWith('//'))return json({ok:false},400)\n  return pages(req,env,kind,asset)\n }\n if(appAssets.has(p))return pages(req,env,'app',p)\n if(p.startsWith('/assets/')||p.startsWith('/bank-logos/'))return pages(req,env,'web',p)\n if(p.startsWith('/__qa/'))return json({ok:false},404)\n return pages(req,env,appRoute.test(p)?'app':'web','/')\n}}\n"

const BUILD='1064f245fa473b8bc3cc26ec2b5b5d4ce7c46c9c',ORIGIN='https://kawvo-p0-qa.fliaprince.workers.dev'
const STAGE=path.join(ROOT,'p0-qa-functional-preview-journal')
const PROJECTS={app:'kawvo-p0-qa-app',web:'kawvo-p0-qa-web'}
const saveStage=(n,v)=>fs.writeFileSync(path.join(STAGE,n),JSON.stringify(v,null,2)+'\n',{flag:'wx',mode:0o600})
try{
 need(process.argv.length===4&&process.argv[2]==='--stage-functional-preview'&&process.argv[3]==='AUTORIZO STAGE APP WEB QA KAWVO','invalid authorization')
 need(!fs.existsSync(STAGE),'functional stage journal exists; reconcile, no retry')
 const {c,g}=load(),p=privateRead(path.join(J,'private-access.json')),native=read(path.join(J,'report.json')),old=privateRead(path.join(ROOT,'p0-qa-d1-b2b-fixtures-journal','private-fixtures.json'))
 need(native.status==='P0_QA_NATIVE_WORKER_PASS'&&native.candidate===SHA&&native.account===ACCOUNT&&native.uuid===QA&&native.origin===ORIGIN&&native.c2cReceiptHash===hash(c)&&native.smokes?.length===3&&native.smokes.every(x=>x.passed===true)&&native.productionWrites===0&&native.officialPreviewWrites===0&&p.origin===ORIGIN&&p.expires===EXPIRES&&/^[a-f0-9]{64}$/.test(p.key),'native receipt mismatch')
 const actors={}
 for(const k of ['link','new','other','master','mixed','special']){
  const a=k==='special'?g.user:old.users[k],rows=k==='special'?g.rows:old.rows
  need(a&&rows.some(o=>o.table==='users'&&o.row.id===a.id&&o.row.email===a.email),'actor fixture mismatch')
  actors[k]={id:a.id,email:a.email}
 }
 const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim(),git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
 need(git('rev-parse',BUILD+'^')===SHA&&git('hash-object','package-lock.json')===git('rev-parse',BUILD+':package-lock.json')&&git('diff','--name-only',SHA,BUILD)==='.github/workflows/quality.yml\napp/tsconfig.node.json\napp/vite.config.ts\nshared/qa-preview-build.ts\nweb/tsconfig.node.json\nweb/vite.config.ts','QA build candidate mismatch')
 need(Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])>=4*1024*1024,'minimum 4 GiB free')
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),vite=path.join(root,'node_modules/.bin/vite'),wrangler=path.join(root,'node_modules/.bin/wrangler')
 need(fs.existsSync(vite)&&fs.existsSync(wrangler),'existing tools missing')
 const work=fs.mkdtempSync(path.join(root,'.git','p0-functional-'))
 let journal=false,writes=0
 const apiAllowed=new Set(['GET '+WORKER+'/settings','GET '+WORKER+'/subdomain','PUT '+WORKER,...Object.values(PROJECTS).flatMap(n=>['GET '+BASE+'/pages/projects/'+n,'GET '+BASE+'/pages/projects/'+n+'/deployments','POST '+BASE+'/pages/projects'])])
 async function api(url,method='GET',body,missing=false){
  need(apiAllowed.has(method+' '+url),'Cloudflare target forbidden')
  if(method!=='GET')need(journal&&++writes<=3,'resource write bound')
  const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(90000),headers:{Authorization:'Bearer '+credential(),...(typeof body==='string'?{'Content-Type':'application/json'}:{})},...(body===undefined?{}:{body})})
  const d=await res.json().catch(()=>({}))
  if(missing&&res.status===404&&d.success===false)return null
  need(res.ok&&d.success===true,'Cloudflare '+method+' HTTP '+res.status+'; inspect before retry')
  return d.result
 }
 try{
  const archive=execFileSync('git',['archive',BUILD,'api/src','app','web','shared','package.json','package-lock.json'],{cwd:root,maxBuffer:256*1024*1024})
  execFileSync('tar',['-xf','-','-C',work],{input:archive})
  fs.symlinkSync(path.join(root,'node_modules'),path.join(work,'node_modules'),'dir')
  const clientFolders=['1A eventos','1aeventos','adonisg','aycdom','biopestrd','rentaord']
  for(const n of clientFolders)fs.rmSync(path.join(work,'web/public/assets',n),{recursive:true,force:true})
  const env={...process.env,KAWVO_QA_ORIGIN:ORIGIN,CLOUDFLARE_ACCOUNT_ID:ACCOUNT}
  for(const k of ['CLOUDFLARE_API_TOKEN','CF_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_KEY'])delete env[k]
  for(const k of ['app','web']){
   console.log('BUILD_QA',k)
   execFileSync(vite,['build','--mode','preview'],{cwd:path.join(work,k),env,stdio:'inherit'})
   const dist=path.join(work,k,'dist'),html=fs.readFileSync(path.join(dist,'index.html'),'utf8')
   need(html.includes('/__qa/'+k+'/assets/'),'QA asset base not applied')
   for(const n of ['_redirects','_routes.json'])fs.rmSync(path.join(dist,n),{force:true})
   fs.writeFileSync(path.join(dist,'_headers'),'/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n')
  }
  const source=path.join(work,'api/src/qa-functional-entry.ts'),bundle=path.join(work,'worker.mjs')
  fs.writeFileSync(source,ENTRY)
  await esbuild.build({absWorkingDir:work,entryPoints:[source],bundle:true,platform:'browser',conditions:['workerd','worker','browser'],format:'esm',target:'es2022',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
  const script=fs.readFileSync(bundle)
  need(script.length>0&&script.length<=10*1024*1024,'bundle size bound')
  const oldVars={ENVIRONMENT:'preview',WORKER_NAME:NAME,APP_URL:ORIGIN,WEB_URL:ORIGIN,API_URL:ORIGIN,ADMIN_EMAILS:''}
  const current=await api(WORKER+'/settings'),bindings=current.bindings,state=await api(WORKER+'/subdomain')
  need(bindings?.length===8&&bindings.some(x=>x.type==='d1'&&x.name==='DB'&&x.id===QA)&&bindings.some(x=>x.type==='secret_text'&&x.name==='QA_ACCESS_KEY')&&Object.entries(oldVars).every(([name,text])=>bindings.some(x=>x.type==='plain_text'&&x.name===name&&x.text===text))&&state.enabled===true&&state.previews_enabled===false,'existing Worker binding drift')
  const health=await fetch(ORIGIN+'/__qa/health',{headers:{'X-Kawvo-QA-Key':p.key},redirect:'error'})
  const h=await health.json().catch(()=>null)
  need(health.status===200&&h?.candidate===SHA&&h?.mode==='native-api-only','existing Worker is not accepted native stage')
  for(const n of Object.values(PROJECTS))need(await api(BASE+'/pages/projects/'+n,'GET',undefined,true)===null,'QA Pages project already exists; reconcile')
  fs.mkdirSync(STAGE,{mode:0o700})
  saveStage('intent.json',{status:'QA_FUNCTIONAL_STAGE_INTENT',candidate:SHA,build:BUILD,account:ACCOUNT,uuid:QA,origin:ORIGIN,projects:PROJECTS,nativeReceiptHash:hash(native),bundleSha256:sha(script),existingPlanOnly:true,at:new Date().toISOString()})
  journal=true
  const origins={}
  for(const [k,n] of Object.entries(PROJECTS)){
   const project=await api(BASE+'/pages/projects','POST',JSON.stringify({name:n,production_branch:'qa'}))
   need(project.name===n&&project.production_branch==='qa'&&project.subdomain===n+'.pages.dev'&&!project.source,'unexpected Pages project')
   saveStage(k+'-project.json',{name:n,subdomain:project.subdomain,id:project.id??null})
   console.log('STAGE_PAGES',n)
   // Direct upload to the new, explicitly named project only. No repository integration.
   execFileSync(wrangler,['pages','deploy',path.join(work,k,'dist'),'--project-name',n,'--branch','qa','--commit-hash',BUILD,'--commit-dirty=true'],{cwd:work,env,stdio:'inherit'})
   const deployments=await api(BASE+'/pages/projects/'+n+'/deployments')
   need(Array.isArray(deployments),'deployment list missing')
   const matches=deployments.filter(d=>d.deployment_trigger?.metadata?.commit_hash===BUILD&&d.deployment_trigger?.metadata?.branch==='qa'&&d.latest_stage?.status==='success')
   need(matches.length===1,'exact Pages upload not confirmed')
   const d=matches[0],u=new URL(d.url)
   need(u.protocol==='https:'&&u.pathname==='/'&&new RegExp('^[a-f0-9]{8,32}\\.'+n+'\\.pages\\.dev$').test(u.hostname),'immutable Pages origin mismatch')
   origins[k]=u.origin;saveStage(k+'-deployment.json',{project:n,id:d.id,origin:u.origin,build:BUILD})
  }
  const vars={...oldVars,APP_PAGES_ORIGIN:origins.app,WEB_PAGES_ORIGIN:origins.web,QA_ACTORS:JSON.stringify(actors)}
  const metadata={main_module:'worker.mjs',compatibility_date:'2024-02-08',bindings:[{type:'d1',name:'DB',id:QA},{type:'secret_text',name:'QA_ACCESS_KEY',text:p.key},...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))],keep_bindings:[],logpush:false}
  const form=new FormData()
  form.set('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json')
  form.set('worker.mjs',new Blob([script],{type:'application/javascript+module'}),'worker.mjs')
  saveStage('worker-intent.json',{name:NAME,origins,bundleSha256:sha(script)})
  const result=await api(WORKER,'PUT',form)
  saveStage('worker-upload.json',{id:result.id??null,version:result.version_id??null})
  const settings=await api(WORKER+'/settings'),bs=settings.bindings
  need(bs?.length===metadata.bindings.length&&bs.some(x=>x.type==='d1'&&x.name==='DB'&&x.id===QA)&&bs.some(x=>x.type==='secret_text'&&x.name==='QA_ACCESS_KEY')&&Object.entries(vars).every(([name,text])=>bs.some(x=>x.type==='plain_text'&&x.name===name&&x.text===text)),'functional Worker binding mismatch')
  const smoke=async(route,access)=>fetch(ORIGIN+route,{headers:access?{'X-Kawvo-QA-Key':p.key}:{},redirect:'error',signal:AbortSignal.timeout(30000)})
  const unauth=await smoke('/admin/home',false)
  need(unauth.status===403,'functional gate not confirmed')
  let confirmed=false
  for(let attempt=0;attempt<4;attempt++){
   const response=await smoke('/__qa/health',true),status=await response.json().catch(()=>null)
   if(response.status===200&&status?.build===BUILD&&status?.mode==='functional-preview'){confirmed=true;break}
   if(attempt<3)await new Promise(resolve=>setTimeout(resolve,4000))
  }
  need(confirmed,'functional Worker propagation or build mismatch')
  for(const [route,k] of [['/admin/home','app'],['/l/QATESTABCA','web']]){
   const r=await smoke(route,true),html=await r.text()
   need(r.status===200&&html.includes('/__qa/'+k+'/assets/'),'functional '+k+' HTML not confirmed')
  }
  const report={status:'P0_QA_FUNCTIONAL_PREVIEW_READY',candidate:SHA,build:BUILD,account:ACCOUNT,uuid:QA,origin:ORIGIN,login:ORIGIN+'/__qa/login',origins,resourceWrites:writes,pagesUploads:2,productionWrites:0,officialPreviewWrites:0,externalServiceSecrets:0,existingPlanOnly:true,limitations:['Manual browser QA pending','Test identity selector uses synthetic sessions; actual OAuth/email not enabled','No R2 or push credentials in this stage; media/push validation pending'],at:new Date().toISOString()}
  saveStage('report.json',report);console.log(JSON.stringify(report,null,2));console.log('RECEIPT',path.join(STAGE,'report.json'))
 }catch(e){if(journal)saveStage('blocked.json',{status:'BLOCKED_RECONCILE_NO_RETRY',writes,reason:String(e?.message??'unknown error'),at:new Date().toISOString()});throw e}
 finally{fs.rmSync(work,{recursive:true,force:true})}
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
