import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
const source=readFileSync(new URL('../api/src/intap-active-account.ts',import.meta.url),'utf8').replace("import { cookieNames } from './lib/cookies'", "const cookieNames=()=>({session:'session'})")
const {resolveClassicEditorProfile}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'))
const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222', token='a'.repeat(32)
const fingerprint=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('session-value'))).toString('hex').slice(0,24)
function ctx({email='intapcard@gmail.com',id=a,kind='free',header=token,owner='u',cookie=true}={}){
 const rows=[{id:a,user_id:'u',plan_id:'free'},{id:b,user_id:'u',plan_id:'free'}]
 return {req:{header(n){return n==='Cookie'?'session=session-value'+(cookie?`; kawvo_intap_active_account_v1=${kind}:${id}:${fingerprint}:${token}`:''):header}},env:{DB:{prepare(sql){return {bind(...args){return {async first(){if(sql.includes('FROM users'))return {email};if(args.length===1)return rows.find(r=>r.user_id===args[0]);return rows.find(r=>r.user_id===args[0]&&r.id===args[1]&&args[2]==='free'&&owner==='u')||null}}}}}}}}
}
assert.equal((await resolveClassicEditorProfile(ctx(),'u')).id,a)
assert.equal((await resolveClassicEditorProfile(ctx({id:b}),'u')).id,b)
assert.equal(await resolveClassicEditorProfile(ctx({header:'old'}),'u'),null)
assert.equal(await resolveClassicEditorProfile(ctx({cookie:false}),'u'),null)
assert.equal(await resolveClassicEditorProfile(ctx({kind:'sponsored'}),'u'),null)
assert.equal(await resolveClassicEditorProfile(ctx({owner:'other'}),'u'),null)
assert.equal((await resolveClassicEditorProfile(ctx({email:'normal@example.com',cookie:false}),'u')).id,a)
console.log('R06 scope: 7 resolver cases passed (mock DB)')
