import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {default as app} from 'file:///tmp/kawvo-ai-api.mjs'
const read=p=>readFileSync(p,'utf8')
const index=read('api/src/index.ts')
for(const path of ["app.post('/api/v1/public/artifacts/activation/inspect'","me.post('/artifacts/activate'","me.post('/artifacts/activate-direct'"]){
 const segment=index.slice(index.indexOf(path),index.indexOf(path)+350)
 assert.ok(segment.includes('legacy_activation_retired')&&segment.includes('410'))
}
assert.ok(!read('app/src/components/admin/ArtifactActivation.tsx').includes('export function ArtifactActivationAuthenticated'))
assert.ok(!read('app/src/components/admin/free/onboarding/FreeOnboardingProduct.tsx').includes('<input'))
class DB {
 constructor(email='owner@example.com',trialConflict=false){this.email=email;this.trialConflict=trialConflict;this.writes=[];this.sessionTouches=[];this.queries=[]}
 prepare(sql){
  const db=this;let args=[]
  return {bind(...a){args=a;return this},async first(){db.queries.push({sql,args})
   if(sql.includes('FROM auth_sessions'))return {id:'session-fixture',user_id:'owner'}
   if(sql.includes('FROM users'))return {email:db.email}
   if(sql.includes('FROM trial_identity_claims')&&db.trialConflict)return {trial_id:'private-trial-fixture',user_id:'another-owner'}
   if(sql.includes('FROM trial_profiles WHERE id=')&&db.trialConflict)return {id:'private-trial-fixture',owner_user_id:'another-owner',profile_json:'{"profile":{"email":"private@example.invalid"}}'}
   if(sql.includes('FROM intap_artifacts a JOIN sponsor_artifacts sa'))return {id:'artifact',status:'available',owner_user_id:null,sponsor_id:'sponsor',sponsor_artifact_status:'available',artifact_role:'beneficiary',is_active:1}
   if(sql.includes('FROM artifact_activation_intents i'))return {intent_id:'intent',artifact_id:'artifact',activation_code_id:'secret',public_code:'ABCDEFGH'}
   return null
  },async all(){return {results:[]}},async run(){if(sql.trim()==="UPDATE auth_sessions SET last_seen_at = datetime('now') WHERE id = ?"&&args.length===1&&args[0]==='session-fixture'){db.sessionTouches.push(sql);return {success:true,meta:{changes:1}}}db.writes.push(sql);throw Error('unexpected mutation: '+sql)}}
 }
 async batch(s){this.writes.push(s);throw Error('unexpected batch')}
}
const base='https://app.preview.intaprd.com'
async function call(path,body,db,cookie=true){
 const headers={'Content-Type':'application/json'}
 if(cookie)headers.Cookie='intap_preview_session_id=test-session'
 const response=await app.fetch(new Request(base+path,{method:'POST',headers,body:JSON.stringify(body)}),{ENVIRONMENT:'preview',DB:db,ADMIN_EMAILS:''})
 return {status:response.status,data:await response.json()}
}
for(const [path,body,status] of [
 ['/api/v1/public/artifacts/activation/inspect',{activation_code:'TEST'},410],
 ['/api/v1/me/sponsored-profile/claim',{public_code:'ABCDEFGH',confirm_account:true,confirm_email:'wrong@example.com'},403],
 ['/api/v1/me/sponsored/master-claim',{public_code:'ABCDEFGH',confirm_account:true,confirm_email:'wrong@example.com'},403],
 ['/api/v1/me/trials/online/start',{confirm_account:true,confirm_email:'wrong@example.com'},403]
]){
 const db=new DB(),res=await call(path,body,db)
 assert.equal(res.status,status,path+': '+JSON.stringify(res.data))
 assert.deepEqual(db.writes,[],path)
}
for(const path of ['/api/v1/me/sponsored-profile/claim','/api/v1/me/sponsored/master-claim','/api/v1/me/trials/online/start','/api/v1/me/artifacts/scan/confirm']){
 const db=new DB(),res=await call(path,{},db,false)
 assert.equal(res.status,401,path)
 assert.equal(db.writes.length,0,path)
}
{
 const db=new DB('owner@example.com',true)
 const res=await call('/api/v1/me/trials/online/start',{confirm_account:true,confirm_email:'owner@example.com',phone:'0000000000'},db)
 assert.equal(res.status,409)
 assert.equal(res.data.code,'trial_already_used')
 assert.equal(res.data.data,undefined)
 assert.ok(!JSON.stringify(res.data).includes('private-trial-fixture'))
 assert.ok(!db.queries.some(q=>q.sql.includes('FROM trial_profiles WHERE id=')))
 assert.deepEqual(db.writes,[])
}
for(const path of ['app/src/components/admin/KawMedClaim.tsx','app/src/components/admin/KawMedMasterClaim.tsx']){
 const source=read(path),i=source.indexOf('switchAccount'),j=source.indexOf('window.location.assign',i)
 assert.ok(i>=0&&j>i&&source.slice(i,j).includes('verify.status!==401'),path)
}
console.log('PASS actual bundled Worker negative routes: no session, wrong email, retired public secret inspection; no account/device/lead mutation (only exact existing session touch allowed)')
