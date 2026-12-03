// Reconcile deployed QA Worker after first HTTP 404; never upload or modify remote configuration.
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

try{
 need(process.argv.slice(2).join(' ')==='--reconcile-existing-worker','invalid mode')
 const {c,g}=load(),token=credential(),i=read(path.join(J,'intent.json')),u=read(path.join(J,'upload.json')),b=read(path.join(J,'blocked.json')),p=privateRead(path.join(J,'private-access.json'))
 need(i.status==='QA_NATIVE_WORKER_INTENT'&&i.candidate===SHA&&i.account===ACCOUNT&&i.uuid===QA&&i.name===NAME&&i.origin===p.origin&&i.expires===EXPIRES&&i.c2cReceiptHash===hash(c)&&i.existingPlanOnly===true&&/^[a-f0-9]{64}$/.test(i.bundleSha256)&&u.status==='WORKER_UPLOAD_CONFIRMED'&&b.status==='BLOCKED_RECONCILE_NO_RETRY'&&b.writeAttempts===2&&b.reason==='native smoke failed: /__qa/health HTTP 404'&&p.expires===EXPIRES&&/^[a-f0-9]{64}$/.test(p.key)&&!fs.existsSync(path.join(J,'report.json')),'journal mismatch')
 const allowed=new Set([BASE+'/workers/subdomain',WORKER+'/settings',WORKER+'/subdomain'])
 async function api(url){
  need(allowed.has(url),'forbidden target')
  const r=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)})
  const d=await r.json().catch(()=>({}))
  need(r.ok&&d.success===true,'Cloudflare metadata HTTP '+r.status)
  return d.result
 }
 const sub=await api(BASE+'/workers/subdomain')
 need(typeof sub.subdomain==='string'&&/^[a-z0-9-]+$/.test(sub.subdomain),'invalid account subdomain')
 const origin='https://'+NAME+'.'+sub.subdomain+'.workers.dev'
 need(origin===i.origin,'origin mismatch')
 const vars={ENVIRONMENT:'preview',WORKER_NAME:NAME,APP_URL:origin,WEB_URL:origin,API_URL:origin,ADMIN_EMAILS:''}
 const settings=await api(WORKER+'/settings'),bindings=settings.bindings
 need(Array.isArray(bindings)&&bindings.length===8&&bindings.some(x=>x.type==='d1'&&x.name==='DB'&&x.id===QA)&&bindings.some(x=>x.type==='secret_text'&&x.name==='QA_ACCESS_KEY')&&Object.entries(vars).every(([name,text])=>bindings.some(x=>x.type==='plain_text'&&x.name===name&&x.text===text)),'binding mismatch')
 const state=await api(WORKER+'/subdomain')
 need(state.enabled===true&&state.previews_enabled===false,'subdomain not enabled or preview aliases active')
 console.log('QA_WORKER_CONFIG_PASS',origin)
 async function smoke(route,expected,access=false,actor=null,check=()=>true){
  const r=await fetch(origin+route,{headers:{...(access?{'X-Kawvo-QA-Key':p.key}:{}),...(actor?{Cookie:'intap_preview_session_id='+actor.raw}:{})},redirect:'error',signal:AbortSignal.timeout(30000)})
  const j=await r.json().catch(()=>null)
  const marker={route,http:r.status,contentType:r.headers.get('content-type'),cfRayPresent:!!r.headers.get('cf-ray'),json:!!j,passed:r.status===expected&&check(j)}
  console.log('QA_SMOKE',JSON.stringify(marker))
  need(marker.passed,'native smoke failed: '+route+' HTTP '+r.status)
  return {route,http:r.status,passed:true}
 }
 const smokes=[]
 smokes.push(await smoke('/__qa/health',403,false,null,j=>j?.ok===false&&Object.keys(j).length===1))
 smokes.push(await smoke('/__qa/health',200,true,null,j=>j?.candidate===SHA&&j?.mode==='native-api-only'))
 smokes.push(await smoke('/api/v1/me/intapcard/accounts',200,true,g.user,j=>j?.data?.items?.length===3&&j.data.items.filter(x=>x.kind==='sponsored').length===2&&j.data.items.some(x=>x.kind==='free'&&x.id===g.profileId)))
 const report={status:'P0_QA_NATIVE_WORKER_PASS',existingPlanOnly:true,candidate:SHA,account:ACCOUNT,uuid:QA,name:NAME,origin,expires:EXPIRES,c2cReceiptHash:hash(c),bundleSha256:i.bundleSha256,smokes,workerWrites:2,reconciliationWorkerWrites:0,productionWrites:0,officialPreviewWrites:0,externalServiceSecrets:0,cronConfigured:false,customRoutesConfigured:false,apiOnly:true,reconciled404:true,createdAt:new Date().toISOString()}
 save('report.json',report);console.log(JSON.stringify(report,null,2));console.log('RECEIPT',path.join(J,'report.json'))
}catch(e){console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
