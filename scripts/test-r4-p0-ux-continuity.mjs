import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {build} from 'esbuild'
const read=p=>readFileSync(p,'utf8')
async function load(p){return import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64'))}
const route=await load('app/src/lib/sponsored-activation-continuation.ts')
assert.equal(route.sponsoredContinuationPath('ABCD234567'),'/admin/sponsored/activate?public_code=ABCD234567')
for(const bad of ['https://example.org','//example.org','ABCD234567&x=1','ABCD234567/../','TEAM-ABCD-EFGH',''])assert.equal(route.sponsoredContinuationPath(bad),'')
const bundled=await build({entryPoints:['app/src/lib/sponsored-publication-readiness.ts'],bundle:true,format:'esm',platform:'node',write:false})
const ready=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'))
const row={username:'qa-test',business_name:'QA',profile_role:'beneficiary',specialization:'QA',what_we_do:'QA',phone:'',whatsapp:''}
assert.deepEqual(ready.sponsoredMissingFields(row).map(x=>x.module),['contact'])
assert.equal(ready.sponsoredMissingFields({...row,phone:'8095550100'}).length,0)
assert.equal(ready.sponsoredMissingFields({...row,profile_role:'sponsor_owner',specialization:'',what_we_do:'',phone:'8095550100'}).length,0)
const activation=read('app/src/components/admin/sponsored/SponsoredActivation.tsx')
assert.ok(activation.indexOf('verify.status!==401')<activation.indexOf('window.location.assign(sponsoredContinuationLogin(code))'))
assert.ok(activation.includes("apiPost('/public/artifacts/scan/status'")&&activation.includes('confirm_account:true,confirm_email:email'))
assert.ok(read('app/src/components/admin/AdminLogin.tsx').includes('sponsored_code:sponsoredCode'))
assert.ok(read('app/src/components/admin/AuthCallback.tsx').includes("sponsoredContinuationPath(searchParams.get('sponsored_code'))"))
const api=read('api/src/index.ts')
assert.ok(api.includes('kawvo_sponsored_oauth_code')&&api.includes("sponsoredCode?600:0")&&api.includes('sponsoredPath || (resumeActivation'))
const dash=read('app/src/components/admin/sponsored/SponsoredDashboard.tsx')
assert.ok(dash.includes('shellEnabled&&hasUsername&&')&&dash.includes("shellNavigate('profile',target)")&&dash.includes('Completar datos ahora')&&dash.includes('publicationBlocked'))
assert.ok(read('app/src/components/admin/free/KawvoFreeShellPreview.tsx').includes('go(pendingModule)'))
assert.ok(read('app/src/components/admin/AuthCallback.tsx').includes("sponsoredContinuationLogin(searchParams.get('sponsored_code'))"))
assert.ok(read('app/src/components/admin/free/onboarding/FreeOnboardingWelcome.tsx').includes("font-['Inter',sans-serif]"))
for(const anchor of ['home','master','editor','ready']){
 assert.ok(dash.includes("setPublicationConfirm('"+anchor+"')"),anchor+' request')
 assert.ok(dash.includes("publicationControls('"+anchor+"')"),anchor+' local confirmation')
}
assert.ok(dash.includes('publicationConfirm===anchor&&!publicationBlocked'))
assert.ok(dash.includes('publicationFeedback===anchor'))
assert.ok(dash.includes("{missingNotice}{publicationControls('editor')}"))
assert.ok(dash.includes('disabled:cursor-not-allowed disabled:opacity-40'))
assert.ok(dash.includes('sponsored-description-hint')&&dash.includes("fieldMissing('qué hacemos')"))
assert.ok(!dash.includes('setPublicationConfirm(true)'))
assert.ok(dash.includes('setPendingPublicationField(')&&dash.includes('field.getClientRects().length'))
assert.ok(dash.includes('[pendingPublicationField,shellTab,surface.module,viewMode]'))
assert.ok(dash.includes("id={'sponsored-confirm-'+anchor}"))
assert.ok(dash.includes("onReview={()=>setPublicationConfirm('ready')}"))
assert.ok(dash.includes("block:'nearest',behavior:'auto'"))
assert.ok(dash.includes('Descripción de tu actividad (Qué hacemos)'))
console.log('PASS R4 P0 UX continuation, publication routing and local confirmation')
