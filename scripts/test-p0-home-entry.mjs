import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
const read=p=>readFileSync(p,'utf8')
const home=read('api/src/account-home-route.ts')
assert.ok(home.includes("kind:'mixed_link_sponsored'")&&home.includes("route:'/admin/home'"))
assert.ok(home.includes('existingLink=await c.env.DB.prepare'))
assert.ok(home.includes("route:free?'/admin/free':'/admin?account=paid'"))
const manifest=JSON.parse(read('app/public/manifest.webmanifest'))
assert.equal(manifest.id,'/admin/free/home')
assert.equal(manifest.start_url,'/admin/home?source=pwa')
assert.ok(manifest.shortcuts.every(x=>x.url==='/admin/home?source=pwa'))
const entry=read('app/src/components/admin/AccountHomeEntry.tsx')
assert.ok(entry.includes("apiGet('/me')")&&entry.includes("apiGet('/me/home-route')")&&entry.includes('routes.has(route)'))
assert.ok(read('app/src/App.tsx').includes('<Route path="/admin/home"'))
assert.ok(read('api/src/index.ts').includes("c.req.method==='POST'&&String(c.req.path||'')==='/api/v1/me/sponsored-profile/claim'"))
assert.ok(read('app/src/components/admin/sponsored/SponsoredActivation.tsx').includes("if(email==='intapcard@gmail.com'){clearPending();navigate('/admin/accounts'"))
const app=read('app/src/App.tsx')
assert.ok(app.includes("get('source')==='pwa'?<AccountHomeEntry/>"))
assert.ok(entry.includes("get('source')==='pwa'")&&entry.includes('!isFreeDemoDelegationActive()'))
assert.ok(entry.indexOf("if(home.data?.kind==='mixed_link_sponsored')")<entry.indexOf('resolvePwaWelcomeRoute(home.data)'))
assert.ok(entry.indexOf('routes.has(route)')<entry.indexOf('resolvePwaWelcomeRoute(home.data)'))
assert.ok(entry.includes('setWelcome({me:me.data,home:resolved});return')&&entry.includes('<FreePwaHome resolvedAccount={welcome}/>'))
const welcome=read('app/src/components/admin/free/FreePwaHome.tsx')
assert.ok(welcome.includes('if(!resolvedAccount)Promise.all'))
assert.ok(welcome.includes('!resolvedAccount && me?.slug'))
assert.ok(welcome.includes('resolvedAccount?.home.route'))
assert.ok(welcome.includes('resolvedAccount ? agendaRoute : item.action_url||agendaRoute'))
const code=ts.transpileModule(read('app/src/lib/pwa-welcome-route.ts'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
const {resolvePwaWelcomeRoute:resolve}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const free={kind:'free',route:'/admin/free',plan_id:'free',public_route:'/qa-free',agenda_route:'/admin/free/agenda'}
assert.deepEqual(resolve(free),{route:'/admin/free',public_route:'/qa-free',agenda_route:'/admin/free/agenda'})
assert.deepEqual(resolve({kind:'paid',route:'/admin',plan_id:'basic',public_route:'/qa-plus',agenda_route:null}),{route:'/admin',public_route:'/qa-plus',agenda_route:null})
assert.deepEqual(resolve({kind:'sponsored',route:'/admin/sponsored',role:'beneficiary',profile_id:'owned',public_route:'/p/qa',agenda_route:'/admin/sponsored/agenda'}),{route:'/admin/sponsored',public_route:'/p/qa',agenda_route:'/admin/sponsored/agenda'})
assert.deepEqual(resolve({kind:'sponsor',route:'/admin/sponsor',profile_id:'owned',public_route:'/p/qa',agenda_route:'/admin/sponsored/agenda?scope=master'}),{route:'/admin/sponsor',public_route:'/p/qa',agenda_route:'/admin/sponsored/agenda?scope=master'})
for(const bad of [null,{}, {...free,route:'/admin'}, {...free,plan_id:'pro'}, {...free,multiple_profiles:true}, {...free,choices:[]}, {kind:'paid',route:'/admin',plan_id:'pro'}, {kind:'sponsored',route:'/admin/sponsored/select',multiple_profiles:true}, {kind:'sponsor',route:'/admin/sponsor'}, {kind:'mixed_link_sponsored',route:'/admin/home'}, {kind:'multiaccount',route:'/admin/accounts'}, {kind:'none',route:'/admin/free/onboarding/welcome'}, {kind:'kawmed',route:'/admin/medical'}, {kind:'kawmed_sponsor',route:'/admin/sponsor/kawmed'}])assert.equal(resolve(bad),null)
for(const path of ['//evil.test','/p/wrong','/admin/free','/../qa','/qa?x=1','https://evil.test']) {
  // A single segment is a legitimate canonical profile slug, never a relative admin destination.
  assert.equal(resolve({...free,public_route:path,agenda_route:'/admin/sponsored/agenda'}).public_route,null)
}
assert.deepEqual(resolve({...free,public_route:null,agenda_route:'/admin/sponsored/agenda'}),{route:'/admin/free',public_route:null,agenda_route:null})
console.log('PASS neutral PWA entry, explicit account selection, and authorized welcome routes')
