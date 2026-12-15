import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'esbuild'

const migration = '0161_commercial_enablement_foundation.sql'
const sql = readFileSync(`api/migrations/${migration}`, 'utf8')
assert.equal(sql, readFileSync(`api/migrations-preview/${migration}`, 'utf8'))

const dir = mkdtempSync(join(tmpdir(), 'kaw-gate-01-'))
const db = new DatabaseSync(':memory:')
try {
  const bundle = join(dir, 'worker.mjs')
  await build({
    entryPoints: ['api/src/preview-free-entry.ts'],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['cloudflare:*'],
  })
  const { default: worker } = await import(pathToFileURL(bundle))

  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT UNIQUE);
    CREATE TABLE admin_users(user_id TEXT PRIMARY KEY, role TEXT);
    CREATE TABLE profiles(id TEXT PRIMARY KEY);
    CREATE TABLE medical_profiles(id TEXT PRIMARY KEY);
    CREATE TABLE medical_profile_sponsors(id TEXT PRIMARY KEY);
    CREATE TABLE team_members(id TEXT PRIMARY KEY, artifact_id TEXT);
  `)
  for (const file of [
    '0015_production_auth.sql', '0027_intap_artifacts.sql',
    '0060_account_access_methods.sql', '0062_sponsored_profiles_v1.sql', '0063_sponsored_master_artifact.sql',
    '0066_sponsored_owner_profile.sql', '0095_kawmed_access_codes_programs.sql',
    '0097_kawmed_master_multiaccount.sql', '0155_artifact_kit_metadata.sql',
  ]) {
    db.exec(readFileSync(`api/migrations/${file}`, 'utf8'))
  }
  db.exec(`
    INSERT INTO users VALUES ('root','root@example.com'),('support','support@example.com'),
      ('agent','agent@example.com'),('unverified','unverified@example.com'),('revoked','revoked@example.com'),
      ('ambiguous','AGENT@example.com');
    INSERT INTO admin_users(user_id,role) VALUES ('support','support');
    INSERT INTO auth_magic_links(id,email,token_hash,expires_at,used_at)
      VALUES ('known','agent@example.com','fixture-hash','2026-12-01','2026-11-30');
    INSERT INTO intap_artifacts(id,public_code,status,created_at,owner_user_id) VALUES
      ('before','QWERTY22','available','2026-12-01 03:59:59',NULL),
      ('boundary','QWERTY23','available','2026-12-01T00:00:00-04:00',NULL),
      ('after','QWERTY24','unassigned','2026-12-01 04:00:01',NULL),
      ('linked','QWERTY25','activated','2026-12-01 04:00:01','agent'),
      ('revoked','QWERTY26','revoked','2026-11-30 00:00:00',NULL),
      ('invalid','QWERTY27','available','unknown',NULL),
      ('derived','QWERTY28','available','2026-12-01 04:00:01',NULL),
      ('master','QWERTY29','available','2026-12-01 04:00:01',NULL),
      ('sponsored','QWERTY32','available','2026-12-01 04:00:01',NULL),
      ('team','QWERTY33','available','2026-12-01 04:00:01',NULL),
      ('race','QWERTY34','available','2026-12-01 04:00:01',NULL),
      ('invalid-calendar','QWERTY35','available','2026-02-30 00:00:00',NULL);
    INSERT INTO artifact_kit_metadata(artifact_id,destination) VALUES('derived','banks');
    INSERT INTO sponsor_tenants(id,name,slug,master_artifact_id) VALUES('s','Sponsor','sponsor','master');
    INSERT INTO sponsor_artifacts(sponsor_id,artifact_id,artifact_role)
      VALUES ('s','master','master'),('s','sponsored','beneficiary');
    INSERT INTO sponsor_members(sponsor_id,user_id,role,status) VALUES('s','agent','owner','active');
    INSERT INTO sponsored_profiles(id,sponsor_id,user_id,profile_role)
      VALUES('sp','s','agent','sponsor_owner');
    INSERT INTO team_members VALUES('team-association','team');
    INSERT INTO medical_access_codes(id,code,status,created_at,claimed_by_user_id) VALUES
      ('boundary','MED-ABC-DEF','available','2026-12-01T04:00:00Z',NULL),
      ('before-med','MED-ABC-222','available','2026-12-01 03:59:59',NULL),
      ('inactive-med','MED-ABC-223','inactive','2026-12-01 04:00:01',NULL),
      ('linked-med','MED-ABC-224','claimed','2026-12-01 04:00:01','agent');
    INSERT INTO medical_sponsor_masters(id,sponsor_id,master_code,created_at)
      VALUES ('boundary','s','MEDM-ABC-DEF','2026-12-01T04:00:00Z');
  `)
  const hash = token => createHash('sha256').update(token).digest('hex')
  for (const id of ['root','support','agent','unverified','revoked']) {
    db.prepare(`INSERT INTO auth_sessions(id,user_id,session_hash,expires_at,revoked_at)
      VALUES (?,?,?,'2099-01-01',?)`).run(id, id, hash(id), id === 'revoked' ? '2026-12-01' : null)
  }
  db.exec(sql)
  const states = name => Object.fromEntries(db.prepare(`SELECT id,commercial_state FROM ${name}`).all()
    .map(row => [row.id, row.commercial_state]))
  assert.deepEqual(states('kawlink_commercial_inventory'), {
    before: 'legacy', boundary: 'pending', after: 'pending', linked: 'linked', revoked: 'unavailable',
    invalid: 'review', derived: 'derived', master: 'linked', sponsored: 'pending', team: 'linked', race: 'pending',
    'invalid-calendar': 'review',
  })
  assert.deepEqual(states('kawmed_code_commercial_inventory'), {
    boundary: 'pending', 'before-med': 'legacy', 'inactive-med': 'unavailable', 'linked-med': 'linked',
  })
  assert.equal(states('kawmed_master_commercial_inventory').boundary, 'pending')
  const insertInventory = db.prepare('INSERT INTO intap_artifacts(id,public_code,created_at,status,owner_user_id) VALUES (?,?,?,?,?)')
  db.exec('SAVEPOINT cohort')
  for (let i = 0; i < 42; i++) {
    insertInventory.run('candidate-' + i, 'CANDIDATE' + i, '2026-12-01 04:00:00', 'available', null)
  }
  const preserved = [
    [401, 'LEGACY', '2026-12-01 03:59:59', 'available', null],
    [46, 'LINKED', '2026-12-01 03:59:59', 'activated', 'agent'],
    [1, 'REVOKED', '2026-12-01 03:59:59', 'revoked', 'agent'],
    [3, 'LATE', '2026-12-01 04:00:00', 'activated', 'agent'],
  ]
  for (const [count, prefix, date, status, owner] of preserved) {
    for (let i = 0; i < count; i++) {
      const code = prefix + i
      insertInventory.run('preserved-' + code, code, date, status, owner)
    }
  }
  assert.equal(db.prepare("SELECT count(*) n FROM kawlink_commercial_inventory WHERE id LIKE 'candidate-%' AND commercial_state='pending'").get().n, 42)
  assert.equal(db.prepare("SELECT count(*) n FROM kawlink_commercial_inventory WHERE id LIKE 'preserved-%' AND commercial_state IN ('legacy','linked','unavailable')").get().n, 451)
  db.exec('ROLLBACK TO cohort; RELEASE cohort')
  assert.equal(db.prepare('SELECT count(*) n FROM commercial_enablement_events').get().n, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])

  let beforeBatch
  const adapter = {
    prepare(query) {
      let args = []
      return {
        bind(...params) { args = params; return this },
        async all() { return { results: db.prepare(query).all(...args) } },
        async first() { return db.prepare(query).get(...args) ?? null },
        execute() {
          const stmt = db.prepare(query)
          if (stmt.columns().length) return { results: stmt.all(...args), meta: { changes: 0 } }
          return { results: [], meta: { changes: Number(stmt.run(...args).changes) } }
        },
      }
    },
    async batch(statements) {
      const hook = beforeBatch
      beforeBatch = undefined
      hook?.()
      db.exec('BEGIN')
      try {
        const results = statements.map(statement => statement.execute())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
  const req = (path, user, body, contentType = 'application/json') => worker.fetch(
    new Request('https://app.preview.intaprd.com/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: user ? `intap_preview_session_id=${user}` : '', 'Content-Type': contentType },
      body: body ? JSON.stringify(body) : undefined,
    }),
    { DB: adapter, ENVIRONMENT: 'preview', ADMIN_EMAILS: 'root@example.com' },
  )
  const agents = 'superadmin/commercial-enablement/agents'
  const action = (user, product, code) => req('me/commercial-enablement/enable', user, {product, code})
  const grant = (user, email, action = 'grant') => req(agents, user, { email, action })
  assert.equal((await action('', 'kawlink', 'QWERTY23')).status, 401)
  assert.equal((await action('revoked', 'kawlink', 'QWERTY23')).status, 401)
  assert.equal((await action('support', 'kawlink', 'QWERTY23')).status, 403)
  assert.equal((await grant('support', 'agent@example.com')).status, 403)
  assert.equal((await grant('root', 'unverified@example.com')).status, 409)
  assert.equal((await grant('root', 'agent@example.com')).status, 409)
  db.exec("DELETE FROM users WHERE id='ambiguous'")
  for (const changed of [true, false]) {
    const res = await grant('root',' Agent@example.com ')
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), {ok: true, data: {changed}})
  }
  assert.equal((await req(agents, 'agent')).status, 403)
  assert.equal((await req(agents, 'root')).status, 200)
  assert.equal((await req(agents, 'root', {email: 'agent@example.com', action: 'revoke'}, 'text/plain')).status, 415)

  for (const code of ['QWERTY22','QWERTY25','QWERTY26','QWERTY27','QWERTY28','QWERTY29','QWERTY33']) {
    assert.equal((await action('agent', 'kawlink', code)).status, 409, code)
  }
  assert.equal((await action('agent','kawlink','MED-ABC-DEF')).status, 422)
  assert.equal((await action('agent','kawmed','QWERTY23')).status, 422)
  const repeats = await Promise.all([action('agent','kawlink','QWERTY23'), action('agent','kawlink','QWERTY23')])
  assert.ok(repeats.every(res => res.status === 200))
  const changes = await Promise.all(repeats.map(async res => (await res.json()).data.changed))
  assert.equal(changes.filter(Boolean).length, 1)
  assert.equal(states('kawmed_code_commercial_inventory').boundary, 'pending')
  assert.equal((await action('agent','kawmed','MED-ABC-DEF')).status, 200)
  assert.equal(states('kawmed_master_commercial_inventory').boundary, 'pending')
  assert.equal((await action('root','kawmed_master','MEDM-ABC-DEF')).status, 200)
  db.exec(`UPDATE users SET email='new@example.com' WHERE id='agent'`)
  assert.equal((await action('agent','kawlink','QWERTY24')).status, 403)
  db.exec(`UPDATE users SET email='agent@example.com' WHERE id='agent'`)

  beforeBatch = () => db.exec(`UPDATE intap_artifacts SET status='suspended' WHERE id='race'`)
  assert.equal((await action('agent','kawlink','QWERTY34')).status, 409)
  beforeBatch = () => db.exec(`UPDATE commercial_activation_agents SET active=0,changed_by='root' WHERE user_id='agent'`)
  assert.equal((await action('agent','kawlink','QWERTY24')).status, 403)
  assert.equal((await grant('root','agent@example.com','revoke')).status, 200)
  assert.equal(states('kawlink_commercial_inventory').boundary, 'enabled')
  assert.equal(db.prepare("SELECT status FROM intap_artifacts WHERE id='boundary'").get().status, 'available')
  assert.equal(db.prepare("SELECT status FROM medical_access_codes WHERE id='boundary'").get().status, 'available')
  assert.deepEqual(db.prepare('SELECT action FROM commercial_agent_events ORDER BY id').all().map(row => row.action), ['grant','revoke'])
  assert.deepEqual(db.prepare('SELECT product FROM commercial_enablement_events ORDER BY id').all().map(row => row.product),
    ['kawlink','kawmed','kawmed_master'])
  db.exec(`CREATE TRIGGER reject_audit BEFORE INSERT ON commercial_enablement_events
    WHEN NEW.device_id='after' BEGIN SELECT RAISE(ABORT,'fixture_audit_failure'); END;`)
  const logError = console.error
  try {
    console.error = () => {}
    assert.equal((await action('root','kawlink','QWERTY24')).status, 500)
  } finally {
    console.error = logError
  }
  assert.equal(states('kawlink_commercial_inventory').after, 'pending')
  db.exec("DELETE FROM intap_artifacts WHERE id='boundary'")
  assert.equal(db.prepare('SELECT count(*) n FROM commercial_enablement_events').get().n, 3)
  console.log('PASS GATE-01: Worker HTTP, corte UTC, SQL local, autoridad, idempotencia y auditoría')
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
