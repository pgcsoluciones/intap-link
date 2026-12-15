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
  db.exec(`INSERT INTO commercial_activation_agents(user_id,email,changed_by,active) VALUES
    ('revoked','revoked@example.com','root',1),
    ('support','previous@example.com','root',1)`)
  const emailMigration = '0164_commercial_activator_email_grants.sql'
  const emailSql = readFileSync(`api/migrations/${emailMigration}`, 'utf8')
  assert.equal(emailSql, readFileSync(`api/migrations-preview/${emailMigration}`, 'utf8'))
  db.exec(emailSql)
  assert.deepEqual(db.prepare('SELECT email FROM commercial_activation_email_grants').all().map(row => row.email),
    ['revoked@example.com'])
  assert.equal(db.prepare('SELECT count(*) n FROM commercial_agent_events').get().n, 2)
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
        async run() { return this.execute() },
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
  const req = (path, user, body, contentType = 'application/json', gate = '') => worker.fetch(
    new Request('https://app.preview.intaprd.com/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: user ? `intap_preview_session_id=${user}; intap_preview_scan_activation_v2=existing-intent` : '', 'Content-Type': contentType },
      body: body ? JSON.stringify(body) : undefined,
    }),
    { DB: adapter, ENVIRONMENT: 'preview', COMMERCIAL_GATE_ENFORCED: gate, GOOGLE_CLIENT_ID: 'test-client', ADMIN_EMAILS: 'root@example.com' },
  )
  const agents = 'superadmin/commercial-enablement/agents'
  const action = (user, product, code) => req('me/commercial-enablement/enable', user, {product, code})
  const grant = (user, email, action = 'grant') => req(agents, user, { email, action })
  assert.equal((await action('', 'kawlink', 'QWERTY23')).status, 401)
  assert.equal((await action('revoked', 'kawlink', 'QWERTY23')).status, 401)
  assert.equal((await action('support', 'kawlink', 'QWERTY23')).status, 403)
  assert.equal((await grant('support', 'agent@example.com')).status, 403)
  for (const changed of [true, false]) {
    const res = await grant('root',' Agent@example.com ')
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), {ok: true, data: {changed}})
  }
  db.exec("DELETE FROM users WHERE id='ambiguous'")

  assert.equal(db.prepare("SELECT count(*) n FROM users WHERE email='new-activator@example.com'").get().n,0)
  assert.equal((await grant('root',' NEW-ACTIVATOR@example.com ')).status,200)
  const listed = await (await req(agents,'root')).json()
  assert.ok(listed.data.some(row => row.email==='new-activator@example.com' && row.active===1))
  assert.equal((await action('', 'kawlink','QWERTY34')).status,401)
  db.exec("INSERT INTO users(id,email) VALUES ('new-activator','new-activator@example.com')")
  db.prepare(`INSERT INTO auth_sessions(id,user_id,session_hash,expires_at)
    VALUES ('new-session','new-activator',?,'2099-01-01')`).run(hash('new-activator'))
  assert.equal((await (await req('me/commercial-enablement/status?product=kawlink&code=QWERTY34','new-activator')).json()).data.can_enable,true)
  assert.equal((await action('new-activator','kawlink','QWERTY34')).status,200)
  assert.equal((await grant('root','new-activator@example.com','revoke')).status,200)
  assert.equal((await action('new-activator','kawlink','QWERTY24')).status,403)
  assert.equal((await grant('root','never-registered@example.com')).status,200)
  assert.equal((await grant('root','never-registered@example.com','revoke')).status,200)
  db.exec("DELETE FROM kawlink_commercial_enablements WHERE artifact_id='race'")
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
  beforeBatch = () => db.exec(`UPDATE commercial_activation_email_grants SET active=0,changed_by='root' WHERE email='agent@example.com'`)
  assert.equal((await action('agent','kawlink','QWERTY24')).status, 403)
  assert.equal((await grant('root','agent@example.com','revoke')).status, 200)
  assert.equal(states('kawlink_commercial_inventory').boundary, 'enabled')
  assert.equal(db.prepare("SELECT status FROM intap_artifacts WHERE id='boundary'").get().status, 'available')
  assert.equal(db.prepare("SELECT status FROM medical_access_codes WHERE id='boundary'").get().status, 'available')
  assert.deepEqual(db.prepare("SELECT action FROM commercial_activation_email_events WHERE email='agent@example.com' ORDER BY id").all().map(row => row.action), ['grant','revoke'])
  assert.deepEqual(db.prepare('SELECT product FROM commercial_enablement_events ORDER BY id').all().map(row => row.product),
    ['kawlink','kawlink','kawmed','kawmed_master'])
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
  assert.equal(db.prepare('SELECT count(*) n FROM commercial_enablement_events').get().n, 4)
  console.log('PASS GATE-01: Worker HTTP, corte UTC, SQL local, autoridad, idempotencia y auditoría')
  db.exec('DROP TRIGGER reject_audit')
  const continuity = '0162_commercial_master_continuity.sql'
  const continuitySql = readFileSync(`api/migrations/${continuity}`, 'utf8')
  assert.equal(continuitySql, readFileSync(`api/migrations-preview/${continuity}`, 'utf8'))
  db.exec(continuitySql)
  assert.equal(states('kawlink_commercial_inventory').master, 'linked')
  db.exec(`
    ALTER TABLE profiles ADD COLUMN user_id TEXT;
    ALTER TABLE profiles ADD COLUMN slug TEXT;
    ALTER TABLE profiles ADD COLUMN name TEXT;
    ALTER TABLE profiles ADD COLUMN template_data TEXT;
    ALTER TABLE profiles ADD COLUMN is_active INTEGER DEFAULT 1;
    ALTER TABLE profiles ADD COLUMN is_published INTEGER DEFAULT 1;
    ALTER TABLE profiles ADD COLUMN bio TEXT;
    ALTER TABLE profiles ADD COLUMN category TEXT;
    ALTER TABLE profiles ADD COLUMN subcategory TEXT;
    ALTER TABLE profiles ADD COLUMN theme_id TEXT;
    ALTER TABLE profiles ADD COLUMN layout_id TEXT;
    ALTER TABLE profiles ADD COLUMN free_palette_id TEXT;
    ALTER TABLE profiles ADD COLUMN avatar_url TEXT;
    ALTER TABLE profiles ADD COLUMN hero_url TEXT;
    ALTER TABLE team_members ADD COLUMN user_id TEXT;
    ALTER TABLE team_members ADD COLUMN team_id TEXT;
    ALTER TABLE team_members ADD COLUMN status TEXT;
    ALTER TABLE team_members ADD COLUMN admin_role TEXT;
    ALTER TABLE team_members ADD COLUMN joined_at TEXT;
    ALTER TABLE medical_profiles ADD COLUMN user_id TEXT;
    ALTER TABLE medical_profiles ADD COLUMN slug TEXT;
  `)
  db.exec(`
    ALTER TABLE medical_profiles ADD COLUMN name TEXT;
    ALTER TABLE medical_profiles ADD COLUMN specialty TEXT;
    ALTER TABLE medical_profiles ADD COLUMN email TEXT;
    ALTER TABLE medical_profiles ADD COLUMN status TEXT;
    ALTER TABLE medical_profiles ADD COLUMN created_at TEXT;
    ALTER TABLE medical_profiles ADD COLUMN updated_at TEXT;
    CREATE TABLE artifact_display_identifiers(artifact_id TEXT PRIMARY KEY, display_code TEXT);
    CREATE TABLE medical_display_identifiers(medical_code_id TEXT PRIMARY KEY, display_code TEXT);
  `)
  for (const file of ['0028_artifact_activation_intents.sql','0047_team_workspaces.sql','0156_artifact_base_kits.sql','0158_artifact_inventory_trace.sql']) {
    db.exec(readFileSync(`api/migrations/${file}`, 'utf8'))
  }
  db.exec(`
    INSERT INTO profiles(id,user_id,slug,name) VALUES ('master-p','root','team-qa','Team QA'),('live-p','agent','live-profile','Live');
    UPDATE intap_artifacts SET profile_id='live-p' WHERE id='linked';
    INSERT INTO artifact_base_kits(artifact_id) VALUES('linked'),('after'),('master');
    INSERT INTO team_workspaces(id,master_profile_id,owner_user_id) VALUES('team-w','master-p','root');
    INSERT INTO team_link_codes(id,team_id,code,expires_at) VALUES('team-code','team-w','ABC123','2099-01-01');
    INSERT INTO artifact_activation_codes(id,artifact_id,activation_code_hash)
      VALUES ('after-ac','after','only-fixture'),('before-ac','before','legacy-fixture'),('sp-ac','sponsored','sponsor-fixture');
    INSERT INTO sponsor_tenants(id,name,slug,contact_email) VALUES ('medical-qa','QA','medical-qa','support@example.com');
    INSERT INTO medical_sponsor_masters(id,sponsor_id,master_code,created_at)
      VALUES ('med-master-qa','medical-qa','MEDM-ABC-222','2026-12-01T04:00:00Z');
    INSERT INTO medical_access_codes(id,code,created_at) VALUES ('med-code-qa','MED-ABC-225','2026-12-01T04:00:00Z');
    UPDATE sponsored_profiles SET username='published-master',status='published' WHERE id='sp';
  `)
  db.prepare(`INSERT INTO artifact_activation_intents(id,intent_hash,artifact_id,activation_code_id,expires_at)
    VALUES('old-intent',?,'after','after-ac','2099-01-01')`).run(hash('existing-intent'))

  const gateReq = (path, user, body) => req(path, user, body, 'application/json', '1')
  async function assertBlocked(path, user, body) {
    const response = await gateReq(path, user, body)
    assert.equal(response.status, 409, path)
    assert.equal((await response.json()).code, 'commercial_enablement_required', path)
  }

  const pending = { public_code: 'QWERTY24' }
  for (const path of ['public/artifacts/scan/status','public/artifacts/scan/start','public/artifacts/identify']) {
    await assertBlocked(path, null, pending)
  }
  await assertBlocked('public/artifacts/bk-QWERTY24/resolve')
  await assertBlocked('me/artifacts/activation/intent', 'agent')
  await assertBlocked('me/artifacts/scan/pending', 'agent')
  await assertBlocked('me/artifacts/scan/confirm', 'agent', {...pending,confirm_account:true,confirm_email:'agent@example.com'})
  await assertBlocked('public/team/code/inspect', null, { ...pending,code:'ABC123' })
  await assertBlocked('public/team/code/inspect-v2', null, { ...pending,code:'ABC123' })
  await assertBlocked('me/team/codes/team-code/reserve', 'root', pending)
  await assertBlocked('me/team/corporate/prepare?team_code=ABC123&public_code=QWERTY24', 'root')
  await assertBlocked('me/team/corporate/assign', 'root', { ...pending,team_code:'ABC123',name:'QA',role_title:'QA' })
  await assertBlocked('public/artifacts/scan/status', null, {public_code:'QWERTY32'})
  await assertBlocked('me/sponsored-profile/claim','unverified',{
    public_code:'QWERTY32',confirm_account:true,confirm_email:'unverified@example.com',consent_accepted:true,consent_version:'sponsored-v1.1-2026-09-17',
  })
  const oldMaster = await gateReq('public/artifacts/scan/status', null, {public_code:'QWERTY29'})
  assert.equal((await oldMaster.json()).state, 'sponsored_master_public')
  db.exec(`
    INSERT INTO intap_artifacts(id,public_code,created_at) VALUES('replacement','QWERTY36','2026-12-02 04:00:00');
    INSERT INTO sponsor_artifacts(sponsor_id,artifact_id,artifact_role) VALUES('s','replacement','master');
    UPDATE sponsor_tenants SET master_artifact_id='replacement' WHERE id='s';
  `)
  assert.equal(states('kawlink_commercial_inventory').replacement, 'pending')
  const displacedMaster = await gateReq('public/artifacts/scan/status', null, {public_code:'QWERTY29'})
  assert.equal((await displacedMaster.json()).state, 'blocked')
  await assertBlocked('public/artifacts/scan/status', null, {public_code:'QWERTY36'})
  await assertBlocked('me/sponsored/master-claim','agent',{
    public_code:'QWERTY36',confirm_account:true,confirm_email:'agent@example.com',
  })

  const medical = {code:'MED-ABC-225',confirm_account:true,confirm_email:'unverified@example.com'}
  await assertBlocked('public/kawmed/claim/MED-ABC-225')
  await assertBlocked('me/kawmed/claim-check/MED-ABC-225','unverified')
  await assertBlocked('me/kawmed/claim','unverified',medical)
  const medicalMaster = {code:'MEDM-ABC-222',confirm_account:true,confirm_email:'support@example.com'}
  await assertBlocked('public/kawmed-master/MEDM-ABC-222')
  await assertBlocked('me/kawmed-master/access/MEDM-ABC-222','support')
  await assertBlocked('me/kawmed-master/claim','support',medicalMaster)

  assert.equal((await gateReq('public/artifacts/bk-QWERTY25/resolve')).status, 200)
  assert.equal((await gateReq('public/artifacts/identify', null, {public_code:'QWERTY22'})).status, 200)
  assert.equal((await gateReq('public/kawmed/claim/MED-ABC-222')).status, 200)
  assert.equal((await action('root','kawlink','QWERTY24')).status, 200)
  assert.equal((await gateReq('public/artifacts/identify', null, pending)).status, 200)
  assert.equal((await gateReq('me/team/codes/team-code/reserve','root',pending)).status, 200)
  db.exec("UPDATE team_link_codes SET artifact_id=NULL WHERE id='team-code'")
  beforeBatch = () => db.exec("DELETE FROM kawlink_commercial_enablements WHERE artifact_id='after'")
  await assertBlocked('public/artifacts/scan/start', 'agent', pending)
  assert.equal(db.prepare("SELECT status FROM artifact_activation_intents WHERE id='old-intent'").get().status,'active')
  assert.equal((await action('root','kawlink','QWERTY24')).status, 200)
  const scan = await gateReq('public/artifacts/scan/start', 'agent', pending)
  assert.equal(scan.status, 200)
  assert.match(scan.headers.get('set-cookie'), /intap_preview_scan_activation_v2=/)

  // Simulate a decision changing after preflight but before the transaction.
  assert.equal((await action('root','kawmed','MED-ABC-225')).status, 200)
  beforeBatch = () => db.exec("DELETE FROM kawmed_code_commercial_enablements WHERE code_id='med-code-qa'")
  try {
    console.error = () => {}
    assert.equal((await gateReq('me/kawmed/claim','unverified',medical)).status, 409)
  } finally {
    console.error = logError
  }
  assert.equal(db.prepare("SELECT count(*) n FROM medical_profiles WHERE user_id='unverified'").get().n,0)
  assert.equal((await action('root','kawmed','MED-ABC-225')).status, 200)
  assert.equal((await gateReq('me/kawmed/claim','unverified',medical)).status, 201)
  assert.equal((await action('root','kawmed_master','MEDM-ABC-222')).status, 200)
  assert.equal((await gateReq('me/kawmed-master/claim','support',medicalMaster)).status, 201)
  assert.equal((await gateReq('me/kawmed-master/claim','support',medicalMaster)).status, 201)
  console.log('PASS GATE-02: rutas HTTP, continuidad Master, QR/BK, Team y reclamos KawMed')
  const blockMigration = '0163_commercial_block_audit.sql'
  const blockSql = readFileSync(`api/migrations/${blockMigration}`, 'utf8')
  assert.equal(blockSql, readFileSync(`api/migrations-preview/${blockMigration}`, 'utf8'))
  db.exec(blockSql)
  const block = (user,product,code) => gateReq('superadmin/commercial-enablement/block',user,{product,code})
  const commercialStatus = (user,product,code) => gateReq('me/commercial-enablement/status?' + new URLSearchParams({product,code}),user)
  assert.equal((await commercialStatus('', 'kawlink','QWERTY24')).status,401)
  assert.equal((await commercialStatus('support','kawlink','QWERTY24')).status,403)
  assert.equal((await grant('root','agent@example.com')).status,200)
  assert.deepEqual((await (await commercialStatus('agent','kawlink','QWERTY24')).json()).data,{
    state:'enabled',can_enable:false,can_block:false,
  })
  assert.equal((await block('agent','kawlink','QWERTY24')).status,403)
  assert.equal((await block('support','kawmed_master','MEDM-ABC-222')).status,403)
  const blocked = await block('root','kawlink','QWERTY24')
  assert.equal(blocked.status,200)
  assert.equal((await blocked.json()).data.changed,true)
  assert.equal((await (await block('root','kawlink','QWERTY24')).json()).data.changed,false)
  await assertBlocked('public/artifacts/scan/start','agent',pending)
  assert.equal(db.prepare("SELECT count(*) n FROM commercial_enablement_events WHERE action='block' AND device_id='after'").get().n,1)
  assert.equal((await action('agent','kawlink','QWERTY24')).status,200)
  assert.equal((await action('root','kawlink','QWERTY36')).status,200)
  assert.equal((await block('root','kawlink','QWERTY36')).status,409)
  assert.equal((await block('root','kawmed','MED-ABC-225')).status,409)
  assert.equal((await block('root','kawmed_master','MEDM-ABC-222')).status,409)
  assert.equal((await action('root','kawmed','MED-ABC-DEF')).status,200)
  assert.equal((await block('root','kawmed','MED-ABC-DEF')).status,200)
  await assertBlocked('public/kawmed/claim/MED-ABC-DEF')
  assert.equal((await grant('root','agent@example.com','revoke')).status,200)
  assert.equal((await commercialStatus('agent','kawlink','QWERTY24')).status,403)
  const oauth = await req('auth/google/start?activator_product=kawlink&activator_code=QWERTY24')
  assert.equal(oauth.status,302)
  assert.ok(oauth.headers.getSetCookie().some(cookie => cookie.startsWith('kawvo_activator_oauth=kawlink%3AQWERTY24;') && cookie.includes('HttpOnly')))
  const badTarget = await req('auth/google/start?activator_product=kawmed&activator_code=QWERTY24')
  assert.ok(badTarget.headers.getSetCookie().some(cookie => cookie.startsWith('kawvo_activator_oauth=;')))
  let link = ''
  const logLink = console.log
  try {
    console.log = (...parts) => { link += parts.join(' ') }
    assert.equal((await req('auth/magic-link/start',null,{
      email:'new-activator@example.com',mode:'login',activator_product:'kawlink',activator_code:'QWERTY24',
    })).status,200)
  } finally {
    console.log = logLink
  }
  assert.match(link, /activator_product=kawlink&activator_code=QWERTY24/)
  console.log('PASS GATE-03: capacidad por sesión, bloqueo auditado, idempotencia y continuidad de dispositivos vinculados')
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
