import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'
const b=await build({entryPoints:['api/src/activation-confirmation.ts'],bundle:true,write:false,platform:'node',format:'esm'})
const {confirmedIdentity,confirmedProduct}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'))
const yes={confirm_account:true,confirm_email:'one@example.com',public_code:'ABCDEFGH'}
assert.equal(confirmedIdentity(yes,'ONE@example.com'),true)
assert.equal(confirmedIdentity(yes,'two@example.com'),false)
assert.equal(confirmedIdentity({},'one@example.com'),false)
assert.equal(confirmedIdentity({confirm_account:'true',confirm_email:'one@example.com'},'one@example.com'),false)
assert.equal(confirmedProduct(yes,'one@example.com','ABCDEFGH'),true)
assert.equal(confirmedProduct(yes,'one@example.com','ABCDEFGJ'),false)
const read=p=>readFileSync(p,'utf8')
const trial=read('api/src/trial-online.ts'),start=trial.slice(trial.indexOf("app.post('/api/v1/me/trials/online/start'"))
assert.ok(start.indexOf('confirmedIdentity(body,authEmail)')<start.indexOf('UPDATE trial_leads'))
assert.ok(start.indexOf('authEmail!==registrationEmail')<start.indexOf('const existing='))
const view=read('app/src/components/trial/TrialActivate.tsx')
assert.ok(!view.slice(0,view.indexOf('async function activate()')).includes("apiPost('/me/trials/online/start'"))
const scan=read('api/src/scan-to-claim.ts'),confirm=scan.slice(scan.indexOf("app.post('/api/v1/me/artifacts/scan/confirm'"))
assert.ok(confirm.indexOf('confirmedProduct(body')<confirm.indexOf('const statements'))
assert.ok(confirm.includes('NOT EXISTS(SELECT 1 FROM sponsor_artifacts')&&confirm.includes('NOT EXISTS(SELECT 1 FROM team_members'))
for(const p of ['app/src/components/admin/ScanActivationEntry.tsx','app/src/components/admin/free/onboarding/FreeArtifactActivation.tsx'])assert.ok(read(p).includes('confirm_account:true,confirm_email:'))
console.log('PASS identity/product confirmation and Trial pre-write guards')
