import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = path => fs.readFileSync(path, 'utf8')
const app = read('app/src/App.tsx')
const onboarding = read('app/src/components/admin/free/onboarding/FreeActivationOnboarding.tsx')
const quickActions = read('app/src/components/admin/free/FreeQuickActions.tsx')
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
for (const step of ['Cuéntanos sobre ti','Personaliza tu presentación','Muestra tus trabajos']) assert.ok(onboarding.includes(step), 'Missing step: ' + step)
for (const route of ['/me/profile','/me/contact','/me/profile/free-appearance','/me/products','/profile/gallery/upload']) {
  assert.ok(onboarding.includes(route), 'Wizard does not save through existing API: ' + route)
}
assert.ok(!onboarding.includes('<FreeQuickActions embedded'), 'Wizard must not embed the full contact actions panel')
assert.ok(onboarding.includes("apiPut('/me/free/quick-actions'"), 'Wizard must save through existing contact actions API')
assert.ok(onboarding.includes('normalizeInstagram'), 'Instagram must be normalized')
assert.ok(onboarding.includes('normalizePhone'), 'Phone and WhatsApp must be normalized')
assert.ok(onboarding.includes('<FreeLocation embedded'), 'Wizard must retain location search')
assert.ok(onboarding.includes('merged.length < 3'), 'Wizard must respect Free contact action limit')
assert.ok(onboarding.includes('current.data?.confirmed === true'), 'Wizard must preserve confirmed contact actions')
assert.ok(quickActions.includes('/me/free/quick-actions'), 'Existing contact panel must retain its API')
assert.match(onboarding, /status: 'complete'/)
assert.doesNotMatch(onboarding, /is_published:\s*true/)
assert.match(onboarding, /navigate\('\/admin\/free'/)
assert.match(ownerDecision, /KIT MED queda diferido a una fase futura y no bloquea R06/)
assert.match(ownerDecision, /Continuar activación diferenciada Link y onboarding de tres pasos/)
console.log('KAW-KIT-R06 activation mode and three-step onboarding contract PASS')

const runner = read('scripts/run-preview-kaw-kit-r06.sh')
assert.match(runner, /name = "intap-api-preview"/)
assert.match(runner, /database_name = "intap_db_preview"/)
assert.match(runner, /database_id = "e9f46214-623f-48da-af13-74198e12b222"/)
assert.ok(runner.includes('d1 migrations apply intap_db_preview --remote --config wrangler.preview.toml'))
assert.ok(runner.includes('CONFIG="$ROOT/api/wrangler.preview.toml"'), 'Preview config restoration must use an absolute path')
assert.ok(!runner.includes('d1 migrations apply intap_db_preview --remote --config wrangler.preview.toml --yes'))
assert.match(runner, /pages deploy app\/dist --project-name intap-web2/)
assert.match(runner, /pages deploy web\/dist --project-name intap-link/)
assert.match(runner, /PAGES_BRANCH='r06-kaw-kit'/)
assert.doesNotMatch(runner, /deploy:production/)

// Intapcard direct scans must not bypass the historical selector restriction.
// Preserve the historical rejection and the authorized
// multi-profile exception before preparing claim writes.
const rejection = scanClaim.indexOf("code: 'intap_existing_free_profile'")
const writeGuard = scanClaim.indexOf("const statements = commercialClaimGuard(c.env, 'kawlink', artifactId)", rejection)
const multiProfile = scanClaim.indexOf('const multiProfileEnabled =')
const resetProfile = scanClaim.indexOf('if (multiProfileEnabled) profile = null', multiProfile)

assert.ok(rejection >= 0, 'Historical rejection must exist')
assert.ok(writeGuard > rejection, 'Reject incompatible claims before preparing writes')
assert.ok(multiProfile >= 0 && resetProfile > multiProfile && resetProfile < rejection,
  'Authorized multi-profile selection must precede historical rejection')

const multiProfilePolicy = scanClaim.slice(multiProfile, resetProfile)
assert.match(multiProfilePolicy, /INTAPCARD_MULTI_PROFILE_ENABLED/)
assert.ok(multiProfilePolicy.includes("=== '1'"))
assert.ok(multiProfilePolicy.includes("=== 'intapcard@gmail.com'"))

assert.match(scanClaim.slice(resetProfile, rejection),
  /if\s*\(String\(\(identity as any\)\?\.email \|\| ''\)\.trim\(\)\.toLowerCase\(\) === 'intapcard@gmail.com' && profile\)/)

assert.match(scanEntry, /apiPost\('\/me\/intapcard\/active-account', \{\s*kind: 'free', id: String\(result.data\?\.profile_id/)
assert.ok(scanEntry.indexOf('sessionStorage.setItem(INTAP_ACTIVE_TAB_STORAGE, token)') < scanEntry.indexOf("const meAfterActivation"))
console.log('Intapcard scan selection and overwrite guard contract PASS')
