import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'
const compiled=await build({entryPoints:['api/src/sponsored-claim-authority.ts'],bundle:true,write:false,platform:'node',format:'esm'})
const {sponsoredClaimAuthority:guard}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'))
function context(email,link,medical=false){
 const queries=[]
 return {queries,env:{DB:{prepare(sql){assert.match(sql,/^SELECT /);return {bind(id){assert.equal(id,'owner');queries.push(sql);return {first:async()=>sql.includes('FROM users')?(email?{email}:null):sql.includes('FROM medical_profiles')?(medical?{id:'medical'}:null):link?{id:'link'}:null}}}}}}}
}
const yes={confirm_account:true,confirm_email:'owner@example.com'}
for(const body of [{},{confirm_account:false,confirm_email:'owner@example.com'},{confirm_account:'true',confirm_email:'owner@example.com'}]){
 const c=context('owner@example.com',false);assert.equal((await guard(c,'owner',body,false)).code,'sponsored_confirmation_required')
}
assert.equal((await guard(context('other@example.com',false),'owner',yes,false)).code,'sponsored_account_mismatch')
assert.equal((await guard(context('',false),'owner',yes,false)).code,'sponsored_account_mismatch')
assert.equal((await guard(context('owner@example.com',true),'owner',yes,false)).code,'sponsored_existing_link')
assert.equal((await guard(context('owner@example.com',false,true),'owner',yes,false)).code,'sponsored_existing_medical')
assert.equal((await guard(context('owner@example.com',false,true),'owner',yes,true)).ok,true)
assert.equal((await guard(context('owner@example.com',false),'owner',yes,false)).ok,true)
assert.equal((await guard(context('owner@example.com',true),'owner',yes,true)).ok,true)
assert.equal((await guard(context('owner@example.com',true),'owner',{},true)).ok,false)
const read=p=>readFileSync(p,'utf8')
const claim=read('api/src/sponsored-consent-claim.ts'),legacy=read('api/src/sponsored-profiles.ts'),ui=read('app/src/components/admin/sponsored/SponsoredActivation.tsx')
assert.equal((claim.match(/app\.post\('\/api\/v1\/me\/sponsored-profile\/claim'/g)||[]).length,1)
assert.ok(!legacy.includes("app.post('/api/v1/me/sponsored-profile/claim'"))
assert.ok(claim.indexOf('sponsoredClaimAuthority(c,userId,body,multiProfileAllowed)')<claim.indexOf('await c.env.DB.batch'))
assert.ok(ui.includes('confirm_account:true,confirm_email:email'))
assert.ok(ui.includes('verify.status!==401'))
assert.ok(ui.includes('!identityConfirmed||!accepted'))
assert.ok(!ui.includes("if(json?.code==='sponsored_account_already_linked'"))
console.log('PASS sponsored claim authority: identity, Link collision, special exception, canonical route, no writes in guard')
