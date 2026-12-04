import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const s=readFileSync('api/src/sponsored-scan.ts','utf8'),u=readFileSync('app/src/components/admin/sponsored/SponsoredAccessEntry.tsx','utf8')
const i=s.indexOf("app.post('/api/v1/public/artifacts/scan/status'"),j=s.indexOf("app.post('/api/v1/me/sponsored/master-claim'")
assert.ok(i>=0&&j>i)
const inspect=s.slice(i,j),claim=s.slice(j)
assert.doesNotMatch(inspect,/\b(?:INSERT INTO|UPDATE sponsor_members|\.run\(|\.batch\(|ensureSponsorOwnerProfileBase\()/)
assert.ok(inspect.includes('confirmation_required:eligible'))
assert.ok(claim.indexOf('confirmedIdentity(body,email)')<claim.indexOf('INSERT INTO sponsor_members'))
assert.ok(claim.includes("role='owner' AND status='active'")&&claim.includes("ON CONFLICT(sponsor_id,user_id) DO NOTHING"))
assert.ok(u.includes("apiPost('/me/sponsored/master-claim'")&&u.includes('confirm_account:true,confirm_email:currentEmail'))
assert.ok(u.includes('verify.status!==401'))
console.log('PASS Master inspection read-only and explicit owner claim contract')
