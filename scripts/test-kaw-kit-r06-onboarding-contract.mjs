import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = path => fs.readFileSync(path, 'utf8')
const app = read('app/src/App.tsx')
const onboarding = read('app/src/components/admin/free/onboarding/FreeActivationOnboarding.tsx')
const scanEntry = read('app/src/components/admin/ScanActivationEntry.tsx')
const scanStatus = read('api/src/scan-status.ts')
const scanClaim = read('api/src/scan-to-claim.ts')
const publicResolver = read('web/src/components/ArtifactLinkResolver.tsx')
const ownerDecision = read('docs/architecture/KAW-KIT-R06.md')

assert.match(app, /\/admin\/free\/onboarding\/quick/)
assert.match(app, /<FreeOwnerOnly><AdminGuard requireProfile=\{false\} planScope="free"><FreeActivationOnboarding\/>/)
assert.match(scanEntry, /navigate\('\/admin\/free\/onboarding\/quick'/)
assert.match(scanClaim, /physical_activation_onboarding.*in_progress/s)
assert.match(scanStatus, /LEFT JOIN artifact_inventory_classification ic/)
assert.match(scanStatus, /activation_mode: activationMode/)
assert.match(scanStatus, /resumeOnboarding/)
assert.match(publicResolver, /artifact\?\.activation_mode === 'team'/)
assert.match(publicResolver, /\/public\/team\/code\/inspect-v2/)
for (const step of ['Tus datos','Tu apariencia','Tu actividad']) assert.ok(onboarding.includes(step), 'Missing step: ' + step)
for (const route of ['/me/profile','/me/contact','/me/links','/me/profile/free-appearance','/me/products','/profile/gallery/upload']) {
  assert.ok(onboarding.includes(route), 'Wizard does not save through existing API: ' + route)
}
assert.match(onboarding, /status: 'complete'/)
assert.doesNotMatch(onboarding, /is_published:\s*true/)
assert.match(onboarding, /navigate\('\/admin\/free'/)
assert.match(ownerDecision, /KIT MED queda diferido a una fase futura y no bloquea R06/)
assert.match(ownerDecision, /Continuar activación diferenciada Link y onboarding de tres pasos/)
console.log('KAW-KIT-R06 activation mode and three-step onboarding contract PASS')
