import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { stripTypeScriptTypes } from 'node:module'

const source = readFileSync('api/src/team-email-guard.ts', 'utf8')
const { teamEmailConflict, teamSessionEmailConflict, prepareTeamSeatInsert } = await import(
  'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64')
)
const sqlite = new DatabaseSync(':memory:')
sqlite.exec(`
  CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL);
  CREATE TABLE profiles(id TEXT PRIMARY KEY,user_id TEXT NOT NULL);
  CREATE TABLE sponsored_profiles(id TEXT PRIMARY KEY,user_id TEXT);
  CREATE TABLE medical_profiles(id TEXT PRIMARY KEY,user_id TEXT);
  CREATE TABLE team_members(id TEXT PRIMARY KEY,user_id TEXT,profile_id TEXT,permissions_json TEXT);
  CREATE TABLE profile_contact(profile_id TEXT PRIMARY KEY,email TEXT);
  CREATE TABLE codes(id TEXT PRIMARY KEY,status TEXT);
  INSERT INTO users VALUES ('free',' Owner@Example.com '),('sponsor','sp@example.com'),
    ('med','med@example.com'),('qa','intapcard@gmail.com'),('empty','new@example.com'),
    ('seat','seat-a@team.internal.kawvo'),('shared','seat-b@team.internal.kawvo');
  INSERT INTO profiles VALUES ('f','free'),('q','qa'),('team-a','seat'),('team-b','shared');
  INSERT INTO sponsored_profiles VALUES ('sp','sponsor'),('qsp','qa');
  INSERT INTO medical_profiles VALUES ('med','med');
  INSERT INTO team_members VALUES ('a','seat','team-a','["name","email"]'),('b','shared','team-b','["name"]');
  INSERT INTO profile_contact VALUES ('team-a','member@example.com'),('team-b','common@example.com');
  INSERT INTO codes VALUES ('c','active');
`)
const db = { prepare(sql) { const statement = sqlite.prepare(sql); return { bind(...values) { return {
  first: async () => statement.get(...values) ?? null,
  run: () => statement.run(...values)
} } } } }
for (const email of ['owner@example.com',' OWNER@EXAMPLE.COM ','sp@example.com','med@example.com','member@example.com']) {
  assert.equal(await teamEmailConflict(db,email),true,email)
}
for (const email of ['','new@example.com','fresh@example.com','common@example.com',' INTAPCARD@GMAIL.COM ']) {
  assert.equal(await teamEmailConflict(db,email),false,email)
}
assert.equal(await teamSessionEmailConflict(db,'free'),true)
assert.equal(await teamSessionEmailConflict(db,'qa'),false)
assert.equal(await teamSessionEmailConflict(db,'empty'),false)
assert.equal(await teamSessionEmailConflict(db,'missing'),false)
assert.equal(await teamSessionEmailConflict(db,'seat'),true)

// A stale preflight cannot consume the code or create a seat if a competing
// presentation has appeared by the time the batch starts.
assert.equal(await teamEmailConflict(db,'new@example.com'),false)
sqlite.exec("INSERT INTO profiles VALUES ('late','empty')")
assert.throws(() => {
  sqlite.exec('BEGIN')
  try {
    prepareTeamSeatInsert(db,'rejected','seat-rejected@team.internal.kawvo','new@example.com').run()
    sqlite.exec("UPDATE codes SET status='used' WHERE id='c'")
    sqlite.exec('COMMIT')
  } catch (error) { sqlite.exec('ROLLBACK'); throw error }
}, /NOT NULL constraint failed: users.email/)
assert.equal(sqlite.prepare("SELECT status FROM codes WHERE id='c'").get().status,'active')
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM users WHERE id='rejected'").get().n,0)
assert.throws(() => prepareTeamSeatInsert(db,'dup','seat-dup@team.internal.kawvo','member@example.com').run(), /NOT NULL/)
prepareTeamSeatInsert(db,'special','seat-special@team.internal.kawvo','INTAPCARD@gmail.com').run()
prepareTeamSeatInsert(db,'fresh','seat-fresh@team.internal.kawvo','fresh@example.com').run()
prepareTeamSeatInsert(db,'inherited','seat-inherited@team.internal.kawvo','').run()
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM users WHERE id IN ('special','fresh','inherited')").get().n,3)
const corporate=readFileSync('api/src/team-corporate.ts','utf8')
const assign=corporate.slice(corporate.indexOf("app.post('/api/v1/me/team/corporate/assign'"))
assert.ok(!assign.includes('await teamEmailConflict(c.env.DB, requestedEmail)'))
assert.ok(!assign.includes('prepareTeamSeatInsert('))
assert.ok(assign.includes("allowed.has('email') ? (requestedEmail || null)"))
assert.ok(!readFileSync('api/src/team-v2.ts','utf8').includes("app.post('/api/v1/me/team/join'"))
assert.ok(readFileSync('api/src/team-join-authority.ts','utf8').includes('TEAM_MASTER_PREPARATION_REQUIRED'))
console.log('PASS: normalized account conflicts, Team delegated emails, inherited contact, Intapcard exception, atomic seat rejection, retired route')

// Run the actual bundled Worker against a read-only D1 fixture. Rejected
// requests must not execute any application mutation or activation batch.
const { build } = await import('esbuild')
const { mkdtempSync, rmSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')
const { pathToFileURL } = await import('node:url')
const temp = mkdtempSync(join(tmpdir(), 'kawlink-lote15-'))
try {
  const file = join(temp,'worker.mjs')
  await build({entryPoints:['api/src/preview-free-entry.ts'],bundle:true,platform:'node',format:'esm',target:'node20',external:['cloudflare:*'],outfile:file})
  const {default:worker}=await import(pathToFileURL(file))
  function fixture(actor) {
    const mutations=[]
    const adapter={
      prepare(sql) { let args=[]; return { bind(...a){args=a;return this},
        async first(){
          if (sql.includes('FROM auth_sessions')) return {user_id:actor,id:'session',email:sqlite.prepare('SELECT email FROM users WHERE id=?').get(actor)?.email}
          if (sql.includes('SELECT tw.*,p.name master_name')) return actor==='shared'?{id:'master-team',master_profile_id:'team-b'}:null
          if (sql.includes('SELECT tc.id,tc.status,tc.expires_at')) return {id:'code',status:'active',expires_at:'2099-01-01 00:00:00',permissions_json:'["email"]',artifact_id:'device',artifact_status:'available',activation_code_id:'secret'}
          if (sql.includes('FROM artifact_activation_intents i')) return {intent_id:'intent',artifact_id:'device',activation_code_id:'secret',public_code:'ABCDEFGH'}
          if (sql.includes('SELECT id, slug FROM profiles')) return null
          return sqlite.prepare(sql).get(...args) ?? null
        },
        async run(){if(sql.trim().startsWith('UPDATE auth_sessions SET last_seen_at'))return {success:true};mutations.push(sql);throw Error('unexpected write')},
      }},
      async batch(){mutations.push('batch');throw Error('unexpected batch')}
    }
    return {adapter,mutations}
  }
  async function request(path,actor,body={},cookie=true){
    const {adapter,mutations}=fixture(actor)
    const headers={'Content-Type':'application/json'}
    if(cookie)headers.Cookie='intap_preview_session_id=test; intap_preview_scan_activation_v2=intent'
    const response=await worker.fetch(new Request('https://app.preview.intaprd.com'+path,{method:'POST',headers,body:JSON.stringify(body)}),{ENVIRONMENT:'preview',DB:adapter,INTAPCARD_MULTI_PROFILE_ENABLED:'1'})
    const data=await response.json()
    assert.deepEqual(mutations,[],path)
    return {status:response.status,data}
  }
  // Exercise the actual Master assignment with an already-used contact email.
  // Stop at batch intentionally: this verifies the contact no longer blocks
  // preparation, but does not claim a full successful assignment.
  {
    let reachedBatch=false
    const adapter={prepare(sql){return {bind(){return this},async first(){
      if(sql.includes('FROM auth_sessions'))return {user_id:'shared',id:'session'}
      if(sql.includes('SELECT tw.*,p.name master_name'))return {id:'master-team',master_profile_id:'team-b',master_slug:'empresa'}
      if(sql.includes('SELECT tc.id,tc.status,tc.expires_at'))return {id:'code',status:'active',expires_at:'2099-01-01 00:00:00',permissions_json:'["email"]',artifact_id:'device',artifact_status:'available',activation_code_id:'secret'}
      if(sql.includes('SELECT whatsapp,email,phone FROM profile_contact'))return null
      if(sql.includes('SELECT id FROM profiles WHERE lower(slug)'))return null
      return null
    },async all(){return {results:[]}},async run(){return {success:true}}}},
    async batch(){reachedBatch=true;throw new Error('fixture intentional stop')}}
    const prevError=console.error;console.error=()=>{}
    try { await worker.fetch(new Request('https://app.preview.intaprd.com/api/v1/me/team/corporate/assign',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'intap_preview_session_id=test'},body:JSON.stringify({team_code:'TEAM-ABCD-EFGH',public_code:'ABCDEFGH',name:'Colaborador',role_title:'Ventas',email:'OWNER@EXAMPLE.COM'})}),{ENVIRONMENT:'preview',DB:adapter,INTAPCARD_MULTI_PROFILE_ENABLED:'1'}) } finally {console.error=prevError}
    assert.equal(reachedBatch,true,'A contact email must not block Team Master assignment')
    console.log('PASS: actual Team handler reaches assignment batch with existing contact email (mock stop)')
  }
  const payload={team_code:'TEAM-ABCD-EFGH',public_code:'ABCDEFGH',name:'Colaborador',role_title:'Ventas',email:' OWNER@EXAMPLE.COM '}
  let result=await request('/api/v1/me/team/corporate/assign','free',payload)
  assert.equal(result.status,403)
  result=await request('/api/v1/me/team/join','free')
  assert.equal(result.status,409);assert.equal(result.data.code,'TEAM_MASTER_PREPARATION_REQUIRED')
  result=await request('/api/v1/me/team/join','qa')
  assert.equal(result.status,409);assert.equal(result.data.code,'TEAM_MASTER_PREPARATION_REQUIRED')
  result=await request('/api/v1/me/team/join','free',{},false)
  assert.equal(result.status,401);assert.equal(result.data.code,undefined)
  for(const [actor,email] of [['seat','seat-a@team.internal.kawvo'],['sponsor','sp@example.com'],['med','med@example.com']]){
    result=await request('/api/v1/me/artifacts/scan/confirm',actor,{public_code:'ABCDEFGH',confirm_account:true,confirm_email:email})
    assert.equal(result.status,409,JSON.stringify(result));assert.equal(result.data.code,'link_email_already_associated')
  }
  console.log('PASS: 7 actual Worker HTTP rejections, no activation/device/profile writes')
  // Full batch execution for independent activation, including an account
  // that obtains a sponsored presentation after the read-only preflight.
  async function scanCase(email, { existing=false, race=false, special=false }={}) {
    const db2=new DatabaseSync(':memory:')
    db2.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL);
      CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,user_id TEXT,session_hash TEXT,expires_at TEXT,revoked_at TEXT,last_seen_at TEXT);
      CREATE TABLE profiles(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,slug TEXT UNIQUE,plan_id TEXT,theme_id TEXT,layout_id TEXT,is_published INTEGER,template_data TEXT,is_active INTEGER DEFAULT 1);
      CREATE TABLE team_members(user_id TEXT,artifact_id TEXT);
      CREATE TABLE sponsored_profiles(user_id TEXT);
      CREATE TABLE medical_profiles(user_id TEXT);
      CREATE TABLE sponsor_artifacts(artifact_id TEXT);
      CREATE TABLE intap_artifacts(id TEXT PRIMARY KEY,public_code TEXT,product_type TEXT,status TEXT,owner_user_id TEXT,profile_id TEXT,activated_at TEXT,updated_at TEXT);
      CREATE TABLE artifact_activation_codes(id TEXT PRIMARY KEY,artifact_id TEXT,status TEXT,expires_at TEXT,used_at TEXT);
      CREATE TABLE artifact_activation_intents(id TEXT PRIMARY KEY,intent_hash TEXT,artifact_id TEXT,activation_code_id TEXT,status TEXT,revoked_at TEXT,expires_at TEXT,consumed_at TEXT);
      CREATE TABLE artifact_activation_claims(intent_hash TEXT PRIMARY KEY,artifact_id TEXT UNIQUE,activation_code_id TEXT UNIQUE,user_id TEXT,profile_id TEXT,claim_at TEXT,ok INTEGER CHECK(ok=1));
      INSERT INTO intap_artifacts(id,public_code,product_type,status) VALUES('device','ABCDEFGH','keychain','available');
      INSERT INTO artifact_activation_codes(id,artifact_id,status) VALUES('code','device','active');
    `)
    const hash=async token=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex')
    db2.prepare('INSERT INTO users VALUES (?,?)').run('u',email)
    db2.prepare("INSERT INTO auth_sessions(id,user_id,session_hash,expires_at) VALUES('s','u',?,'2099-01-01')").run(await hash('test'))
    db2.prepare("INSERT INTO artifact_activation_intents(id,intent_hash,artifact_id,activation_code_id,status,expires_at) VALUES('i',?,'device','code','active','2099-01-01')").run(await hash('intent'))
    if(existing)db2.exec("INSERT INTO profiles(id,user_id,slug,plan_id,is_published) VALUES('original','u','original','free',1)")
    const adapter={
      prepare(sql){let args=[];return {bind(...a){args=a;return this},async first(){return db2.prepare(sql).get(...args)??null},async run(){return db2.prepare(sql).run(...args)}}},
      async batch(statements){
        if(race)db2.exec("INSERT INTO "+(race==='medical'?'medical_profiles':'sponsored_profiles')+" VALUES('u')")
        db2.exec('BEGIN')
        try{for(const stmt of statements)await stmt.run();db2.exec('COMMIT')}
        catch(error){db2.exec('ROLLBACK');throw error}
      }
    }
    const response=await worker.fetch(new Request('https://app.preview.intaprd.com/api/v1/me/artifacts/scan/confirm',{
      method:'POST',headers:{'Content-Type':'application/json',Cookie:'intap_preview_session_id=test; intap_preview_scan_activation_v2=intent'},
      body:JSON.stringify({public_code:'ABCDEFGH',confirm_account:true,confirm_email:email})
    }),{ENVIRONMENT:'preview',DB:adapter,INTAPCARD_MULTI_PROFILE_ENABLED:'1'})
    const data=await response.json()
    assert.equal(response.status,race?409:201,JSON.stringify(data))
    assert.equal(db2.prepare("SELECT status FROM artifact_activation_codes").get().status,race?'active':'used')
    assert.equal(db2.prepare("SELECT status FROM intap_artifacts").get().status,race?'available':'activated')
    assert.equal(db2.prepare("SELECT count(*) n FROM profiles").get().n,race?(existing?1:0):(existing&&!special?1:existing?2:1))
    if(existing&&!special&&!race)assert.equal(data.data.profile_id,'original')
    if(existing&&special)assert.notEqual(data.data.profile_id,'original')
    db2.close()
  }
  await scanCase('fresh@example.com')
  await scanCase('ordinary@example.com',{existing:true})
  await scanCase('intapcard@gmail.com',{existing:true,special:true})
  await scanCase('fresh@example.com',{race:true})
  await scanCase('fresh@example.com',{race:'medical'})
  console.log('PASS: actual independent claim SQL, existing-profile link, Intapcard new profile, concurrent Sponsored rollback')

} finally { rmSync(temp,{recursive:true,force:true}) }
