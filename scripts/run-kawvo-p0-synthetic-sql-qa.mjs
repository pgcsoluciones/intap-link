// P0-QA SQL integration, exact candidate, no Cloudflare mutation.
// The only remote request is a fixed sqlite_master metadata SELECT.
// All account/activation mutations execute on an in-memory synthetic database.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
const SHA='4ed50f4d9f46fa44dfe494650be56cea9f57470b', ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', D1='3a2d724d-5938-4777-a63e-423bb41862c0'
const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const sha=x=>createHash('sha256').update(x).digest('hex')
const need=(v,m)=>{if(!v)throw Error('BLOCKED: '+m)}
need(git('rev-parse',SHA+'^{commit}')===SHA,'candidate missing')
need(git('hash-object','package-lock.json')===git('rev-parse',SHA+':package-lock.json'),'local lockfile differs; no install performed')
const free=Number(execFileSync('df',['-Pk',root],{encoding:'utf8'}).trim().split('\n').pop().trim().split(/\s+/)[3])
need(Number.isFinite(free)&&free>=4*1024*1024,'at least 4 GiB for bounded source-only test')
const req=createRequire(path.join(root,'package.json'))
const esbuild=req('esbuild')
const conf=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>path.join(os.homedir(),p)).filter(fs.existsSync)
need(conf.length===1,'Wrangler config ambiguous')
const token=fs.readFileSync(conf[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
need(token,'existing Wrangler session missing')
const sql="SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view') ORDER BY type,name"
const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database/'+D1+'/query',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({sql})})
const data=await response.json(),result=data.result?.[0]
need(response.ok&&data.success&&result?.success&&result.meta?.changed_db===false&&Number(result.meta?.rows_written)===0,'schema read not verified')
need(Array.isArray(result.results),'invalid schema rows')
const objects=result.results.filter(x=>!/^sqlite_|^_cf_|^d1_migrations$/i.test(x.name))
need(objects.length>=100,'schema incomplete')
console.log('SCHEMA_METADATA_PASS',objects.length,'objects; remote writes 0; customer rows 0')
const schemaHash=sha(JSON.stringify(objects))
const order={table:0,index:1,view:2,trigger:3}
objects.sort((a,b)=>order[a.type]-order[b.type]||a.name.localeCompare(b.name))
const db=new DatabaseSync(':memory:')
db.exec('PRAGMA foreign_keys=OFF')
for(const object of objects){
 need(/^\s*CREATE\s+/i.test(object.sql),'unexpected non-DDL metadata')
 try{db.exec(object.sql)}catch(e){throw Error('BLOCKED: schema DDL '+object.name+' — '+e.message)}
}
db.exec('PRAGMA foreign_keys=ON')
console.log('SYNTHETIC_SQLITE_SCHEMA_PASS',schemaHash)
const rootGit=path.join(root,'.git')
need(fs.statSync(rootGit).isDirectory(),'ordinary local repository required')
const work=fs.mkdtempSync(path.join(rootGit,'p0-qa-src-'))
const cases=[]
let success=false
try{
 const archive=execFileSync('git',['archive',SHA,'api/src','shared'],{cwd:root,maxBuffer:64*1024*1024})
 execFileSync('tar',['-xf','-','-C',work],{input:archive})
 const bundle=path.join(work,'worker.mjs')
 await esbuild.build({absWorkingDir:work,entryPoints:[path.join(work,'api/src/preview-free-entry.ts')],bundle:true,platform:'node',format:'esm',target:'node20',external:['cloudflare:*'],outfile:bundle,nodePaths:[path.join(root,'node_modules')],logLevel:'warning'})
 const {default:app}=await import(pathToFileURL(bundle).href)
 // No request from the candidate may leave this process.
 globalThis.fetch=async()=>{throw Error('NETWORK_BLOCKED_IN_SYNTHETIC_QA')}
 const run=(sql,...args)=>db.prepare(sql).run(...args)
 const first=(sql,...args)=>db.prepare(sql).get(...args)
 const all=(sql,...args)=>db.prepare(sql).all(...args)
 const exists=t=>Boolean(first("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",t))
 const insert=(table,row)=>{
  const names=Object.keys(row)
  return run('INSERT INTO '+table+'('+names.join(',')+') VALUES('+names.map(()=>'?').join(',')+')',...Object.values(row))
 }
 const adapter={prepare(sql){
  let args=[]
  return {bind(...v){args=v;return this},async first(col){const v=first(sql,...args);return col?(v?.[col]??null):(v??null)},async all(){return {success:true,results:all(sql,...args),meta:{}}},async run(){const v=run(sql,...args);return {success:true,meta:{changes:Number(v.changes),rows_written:Number(v.changes)}}}}
 },async batch(stmts){
  db.exec('BEGIN')
  try{const result=[];for(const stmt of stmts)result.push(await stmt.run());db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
 }}
 const users={}
 for(const [key,email] of Object.entries({link:'link-owner@example.invalid',new:'new-owner@example.invalid',other:'other-owner@example.invalid',master:'master-owner@example.invalid',mixed:'mixed-owner@example.invalid',special:'intapcard@gmail.com'})){
  const id=randomUUID(),raw='synthetic-'+randomUUID()
  insert('users',{id,email})
  insert('auth_sessions',{id:randomUUID(),user_id:id,session_hash:sha(raw),expires_at:'2099-01-01 00:00:00'})
  users[key]={id,email,raw}
 }
 insert('plans',{id:'free',name:'Free QA'})
 for(const key of ['link','mixed']){
  insert('profiles',{id:randomUUID(),user_id:users[key].id,slug:'synthetic-'+key,plan_id:'free',theme_id:'default',layout_id:'esencial',is_active:1,is_published:0})
 }
 const sponsor=randomUUID()
 insert('sponsor_tenants',{id:sponsor,name:'Synthetic sponsor',slug:'synthetic-sponsor',contact_email:users.master.email,is_active:1})
 function device(code,role){
  const id=randomUUID(),activation=randomUUID()
  insert('intap_artifacts',{id,public_code:code,product_type:'keychain',status:'available'})
  insert('artifact_activation_codes',{id:activation,artifact_id:id,activation_code_hash:sha('synthetic-'+activation),status:'active'})
  if(role)insert('sponsor_artifacts',{sponsor_id:sponsor,artifact_id:id,artifact_role:role,status:'available'})
  return {id,activation,code}
 }
 const benefit=device('QATESTABC2','beneficiary'),master=device('QATESTABC3','master'),physical=device('QATESTABC4')
 const special=device('QATESTABC5','beneficiary')
 insert('sponsored_profiles',{id:randomUUID(),sponsor_id:sponsor,user_id:users.mixed.id,profile_role:'beneficiary',username:'synthetic-mixed-sponsor',status:'draft'})
 const trial=randomUUID(),leadToken='a'.repeat(64),leadId=randomUUID()
 insert('trial_profiles',{id:trial,status:'draft',profile_json:'{}',created_by_admin_user_id:'online:'+users.link.id,owner_user_id:users.link.id,origin:'online'})
 insert('trial_leads',{id:leadId,token_hash:sha(leadToken),name:'Synthetic lead',phone:'0000000000',email:users.other.email,sector:'QA',expires_at:'2099-01-01 00:00:00'})
 const intent='synthetic-'+randomUUID()
 insert('artifact_activation_intents',{id:randomUUID(),intent_hash:sha(intent),artifact_id:physical.id,activation_code_id:physical.activation,status:'active',expires_at:'2099-01-01 00:00:00'})
 const env={ENVIRONMENT:'preview',APP_URL:'https://qa.invalid',WEB_URL:'https://qa.invalid',API_URL:'https://qa.invalid',DB:adapter,ADMIN_EMAILS:''}
 async function call(route,key,body,expected,label,extra=''){
  const headers=new Headers({'Content-Type':'application/json'})
  if(key)headers.set('Cookie','intap_preview_session_id='+users[key].raw+extra)
  const response=await app.fetch(new Request('https://qa.invalid'+route,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env)
  const j=await response.json()
  assert.equal(response.status,expected,label+': '+JSON.stringify(j))
  cases.push({label,status:response.status})
  console.log('PASS',label,response.status)
  return j
 }
 const claim='/api/v1/me/sponsored-profile/claim',scan='/api/v1/me/artifacts/scan/confirm',home='/api/v1/me/home-route',masterClaim='/api/v1/me/sponsored/master-claim',trialStart='/api/v1/me/trials/online/start'
 const body=(key,code)=>({public_code:code,confirm_account:true,confirm_email:users[key].email,consent_accepted:true,consent_version:'sponsored-v1.1-2026-09-17'})
 await call(claim,null,{},401,'anonymous sponsored rejected')
 await call(claim,'link',{public_code:benefit.code},422,'missing confirmation rejected')
 await call(claim,'link',body('other',benefit.code),403,'wrong email rejected')
 await call(claim,'link',body('link',benefit.code),409,'existing Link collision rejected')
 assert.equal(first('SELECT status FROM artifact_activation_codes WHERE id=?',benefit.activation).status,'active')
 assert.equal(first('SELECT COUNT(*) n FROM sponsored_profiles WHERE artifact_id=?',benefit.id).n,0)
 await call(claim,'new',body('new',benefit.code),201,'new beneficiary exact owner')
 assert.equal(first('SELECT owner_user_id FROM intap_artifacts WHERE id=?',benefit.id).owner_user_id,users.new.id)
 assert.equal(first('SELECT status FROM artifact_activation_codes WHERE id=?',benefit.activation).status,'used')
 await call(claim,'other',body('other',benefit.code),409,'other owner rejected')
 await call(claim,'new',body('new',benefit.code),200,'owner resume idempotent')
 await call(claim,'special',body('special',special.code),201,'special multicuenta new claim')
 assert.equal((await call(home,'special',undefined,200,'special directory')).data.kind,'multiaccount')
 assert.equal((await call(home,'link',undefined,200,'original Free home')).data.kind,'free')
 const mixed=await call(home,'mixed',undefined,200,'existing mixed account chooser')
 assert.equal(mixed.data.kind,'mixed_link_sponsored');assert.equal(mixed.data.choices.length,2)
 const inspect=await call('/api/v1/public/artifacts/scan/status','master',{public_code:master.code},200,'Master inspect')
 assert.equal(inspect.confirmation_required,true)
 assert.equal(first('SELECT COUNT(*) n FROM sponsor_members WHERE sponsor_id=?',sponsor).n,0)
 await call(masterClaim,'master',body('other',master.code),403,'Master wrong identity')
 await call(masterClaim,'master',body('master',master.code),201,'Master explicit claim')
 assert.equal(first('SELECT COUNT(*) n FROM sponsor_members WHERE sponsor_id=? AND user_id=?',sponsor,users.master.id).n,1)
 await call(trialStart,'link',{...body('link',''),lead_token:leadToken},409,'Trial existing owner mismatched lead email')
 assert.equal(first('SELECT status FROM trial_leads WHERE id=?',leadId).status,'received')
 await call(trialStart,'link',{confirm_account:true,confirm_email:users.link.email},200,'existing Trial explicit resume')
 insert('trial_identity_claims',{id:randomUUID(),trial_id:trial,user_id:users.link.id,identity_type:'phone',identity_normalized:'18095550199'})
 const conflict=await call(trialStart,'other',{confirm_account:true,confirm_email:users.other.email,phone:'18095550199'},409,'Trial collision hides previous owner')
 assert.equal(conflict.code,'trial_already_used')
 assert.equal(conflict.data,undefined)
 assert.ok(!JSON.stringify(conflict).includes(trial))

 const cookie='; intap_preview_scan_activation_v2='+intent
 await call(scan,'link',body('link','QATESTZZZ2'),403,'physical wrong product',cookie)
 await call(scan,'link',body('other',physical.code),403,'physical wrong identity',cookie)
 assert.equal(first('SELECT status FROM artifact_activation_codes WHERE id=?',physical.activation).status,'active')
 await call(scan,'link',body('link',physical.code),201,'physical confirmed owner',cookie)
 assert.equal(first('SELECT owner_user_id FROM intap_artifacts WHERE id=?',physical.id).owner_user_id,users.link.id)
 assert.equal(first('SELECT status FROM artifact_activation_codes WHERE id=?',physical.activation).status,'used')
 assert.equal(first('SELECT status FROM artifact_activation_intents WHERE artifact_id=?',physical.id).status,'consumed')
 await call(scan,'other',body('other',physical.code),409,'physical used intent rejected',cookie)
 for(const route of ['/api/v1/public/artifacts/activation/inspect','/api/v1/me/artifacts/activate','/api/v1/me/artifacts/activate-direct'])await call(route,'link',{},410,'retired '+route)
 assert.equal(all('PRAGMA foreign_key_check').length,0,'synthetic foreign key integrity')
 const logs=path.join(os.homedir(),'intap-release-logs')
 fs.mkdirSync(logs,{recursive:true})
 const receipt=path.join(fs.mkdtempSync(path.join(logs,'p0-sqlite-qa-')),'report.json')
 fs.writeFileSync(receipt,JSON.stringify({candidate:SHA,schemaHash,objects:objects.length,remoteWrites:0,customerRowsCopied:0,backend:'local SQLite in-memory, real Worker bundle',cases,limitations:['No Cloudflare D1 runtime','No real login, browser, PWA, NFC, Team positive or concurrent claims','No deploy']},null,2),{mode:0o600})
 success=true
 console.log('RECEIPT',receipt)
}finally{
 db.close()
 // Remove only the exact private directory created above, never a backup or dependencies.
 fs.rmSync(work,{recursive:true,force:true})
}
if(success)console.log('P0_SYNTHETIC_SQL_QA_PASS')
