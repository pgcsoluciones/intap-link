import sqlite3
from pathlib import Path
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.execute('CREATE TABLE intap_artifacts(id TEXT PRIMARY KEY)')
sql=Path('docs/releases/kawvo-kit-proposed-migrations/0155_artifact_kit_metadata.sql').read_text()
db.executescript(sql)
db.executescript(sql)
db.execute("INSERT INTO intap_artifacts VALUES ('a')")
db.execute("INSERT INTO artifact_kit_metadata(artifact_id,destination) VALUES ('a','banks')")
assert db.execute("SELECT destination FROM artifact_kit_metadata").fetchone()==('banks',)
def rejects(sql):
    try:
        db.execute(sql)
    except sqlite3.IntegrityError:
        return
    raise AssertionError(sql)
rejects("UPDATE artifact_kit_metadata SET destination='invalid'")
rejects("INSERT INTO artifact_kit_metadata(artifact_id) VALUES ('missing')")
rejects("INSERT INTO artifact_kit_metadata(artifact_id) VALUES ('a')")
rejects("UPDATE artifact_kit_metadata SET name=printf('%0121d',0)")
rejects("UPDATE artifact_kit_metadata SET location=printf('%0161d',0)")
db.execute("INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES ('r','f','[]')")
rejects("INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES ('r','other','[]')")
db.execute("INSERT INTO intap_artifacts VALUES ('legacy')")
db.execute("INSERT INTO artifact_private_metadata(artifact_id,name,location) VALUES ('legacy','Recepción','Local')")
assert db.execute("SELECT count(*) FROM artifact_kit_metadata WHERE artifact_id='legacy'").fetchone()==(0,)
rejects("UPDATE artifact_private_metadata SET name=printf('%0121d',0)")
rejects("UPDATE artifact_private_metadata SET location=printf('%0161d',0)")
rejects("INSERT INTO artifact_private_metadata(artifact_id) VALUES ('missing')")
db.execute("DELETE FROM intap_artifacts WHERE id='legacy'")
assert db.execute("SELECT count(*) FROM artifact_private_metadata").fetchone()==(0,)
db.execute("DELETE FROM intap_artifacts WHERE id='a'")
assert db.execute("SELECT count(*) FROM artifact_kit_metadata").fetchone()==(0,)
print('KIT schema assertions PASS')

# Model the atomic inventory batch: a duplicate sequence must roll back
# the receipt and every product in that request.
db.execute("CREATE TABLE display_test(artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id), sequence_number INTEGER UNIQUE)")
db.execute("INSERT INTO intap_artifacts VALUES ('existing')")
db.execute("INSERT INTO display_test VALUES ('existing',1)")
db.commit()
try:
    with db:
        db.execute("INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES ('collision','f','[]')")
        db.execute("INSERT INTO intap_artifacts VALUES ('new')")
        db.execute("INSERT INTO display_test VALUES ('new',1)")
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('Expected inventory conflict')
assert db.execute("SELECT count(*) FROM intap_artifacts WHERE id='new'").fetchone()==(0,)
assert db.execute("SELECT count(*) FROM artifact_kit_requests WHERE id='collision'").fetchone()==(0,)
with db:
    db.execute("INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES ('collision','f','[]')")
    db.execute("INSERT INTO intap_artifacts VALUES ('new')")
    db.execute("INSERT INTO display_test VALUES ('new',2)")
assert db.execute("SELECT sequence_number FROM display_test WHERE artifact_id='new'").fetchone()==(2,)
print('KIT atomic conflict model PASS')

# Exercise the actual metadata UPSERT statement extracted from the Worker,
# not a separately maintained approximation of its authorization predicate.
import re
worker=Path('api/src/index.ts').read_text()
match=re.search(r'`(INSERT INTO artifact_private_metadata\(artifact_id,name,location\).*?ON CONFLICT\(artifact_id\) DO UPDATE SET name=excluded.name,location=excluded.location,updated_at=datetime\(\x27now\x27\))`',worker,re.S)
assert match, 'Worker metadata statement not found'
db.execute('ALTER TABLE intap_artifacts ADD COLUMN owner_user_id TEXT')
db.execute('ALTER TABLE intap_artifacts ADD COLUMN profile_id TEXT')
db.execute('ALTER TABLE intap_artifacts ADD COLUMN status TEXT')
db.execute("INSERT INTO intap_artifacts(id,owner_user_id,profile_id,status) VALUES ('owned','u1','p1','activated'),('suspended','u1','p1','suspended')")
statement=match.group(1)
assert db.execute(statement,('Desk','Office','owned','u1','p1','p1')).rowcount==1
for artifact,user,scope in [('owned','u2',None),('owned','u1','p2'),('suspended','u1','p1'),('missing','u1',None)]:
    assert db.execute(statement,('Forbidden','Forbidden',artifact,user,scope,scope)).rowcount==0
assert db.execute("SELECT name,location FROM artifact_private_metadata WHERE artifact_id='owned'").fetchone()==('Desk','Office')
assert db.execute(statement,('New desk','New office','owned','u1',None,None)).rowcount==1
assert db.execute("SELECT name,location FROM artifact_private_metadata WHERE artifact_id='owned'").fetchone()==('New desk','New office')
print('KIT actual metadata SQL authority assertions PASS')

# Execute the production expansion SQL against a constrained inventory fixture.
# This tests SQL atomicity, not Cloudflare transport or HTTP middleware.
route=worker.split("app.post('/api/v1/superadmin/artifacts/kit-expand'",1)[1].split("app.patch('/api/v1/superadmin/artifacts/:id/profile'",1)[0]
def actual(prefix):
    found=re.search(r'prepare\("('+re.escape(prefix)+r'[^"]+)"\)',route)
    assert found, prefix
    return found.group(1)
receipt=actual('INSERT INTO artifact_kit_requests')
product=actual('INSERT INTO intap_artifacts')
display=actual('INSERT INTO artifact_display_identifiers')
metadata=actual('INSERT INTO artifact_kit_metadata')
inventory=sqlite3.connect(':memory:')
inventory.execute('PRAGMA foreign_keys=ON')
inventory.executescript("""
CREATE TABLE profiles(id TEXT PRIMARY KEY,user_id TEXT,is_active INTEGER);
CREATE TABLE intap_artifacts(id TEXT PRIMARY KEY,public_code TEXT UNIQUE,product_type TEXT,status TEXT,owner_user_id TEXT,profile_id TEXT,activated_at TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE artifact_display_identifiers(artifact_id TEXT PRIMARY KEY REFERENCES intap_artifacts(id),display_code TEXT UNIQUE,product_line TEXT,sequence_number INTEGER,UNIQUE(product_line,sequence_number));
INSERT INTO profiles VALUES ('p1','u1',1),('p2','u2',0);
""")
inventory.executescript(sql)
base_kit_sql=Path('docs/releases/kawvo-kit-proposed-migrations/0156_artifact_base_kits.sql').read_text()
inventory.executescript(base_kit_sql)

def expand(request, rows, profile='p1', owner='u1'):
    with inventory:
        inventory.execute(receipt,(request,'fingerprint','[]'))
        for id,code,seq in rows:
            inventory.execute(product,(id,code,'keychain',profile,owner))
            inventory.execute(display,(id,'L'+str(seq),seq))
            inventory.execute(metadata,(id,'banks'))
def fails(request,rows,profile='p1',owner='u1'):
    try:
        expand(request,rows,profile,owner)
    except sqlite3.IntegrityError:
        return
    raise AssertionError('Expected atomic rejection: '+request)
expand('first',[('one','code1',1)])
fails('collision',[('two','code2',2),('three','code3',1)])
assert inventory.execute("SELECT id FROM intap_artifacts").fetchall()==[('one',)]
assert inventory.execute("SELECT id FROM artifact_kit_requests").fetchall()==[('first',)]
fails('first',[('four','code4',4)])
fails('wrong-owner',[('five','code5',5)],owner='u2')
fails('inactive',[('six','code6',6)],profile='p2',owner='u2')
expand('second',[('two','code2',2),('three','code3',3)])
assert inventory.execute("SELECT count(*) FROM artifact_kit_metadata").fetchone()==(3,)
assert inventory.execute("SELECT count(*) FROM profiles").fetchone()==(2,)
print('KIT actual expansion SQL atomicity assertions PASS')

# Regression: the legacy link-current route must use the selected account.
controls=Path('api/src/artifact-controls.ts').read_text()
link=controls.split("app.post('/api/v1/me/artifacts/:id/link-current'",1)[1]
select=re.search(r'`(SELECT id, slug FROM profiles[^\x60]+)`',link).group(1)
update=re.search(r'`(UPDATE intap_artifacts SET profile_id=\?[^\x60]+)`',link).group(1)
inventory.execute('ALTER TABLE profiles ADD COLUMN slug TEXT')
inventory.execute("INSERT INTO profiles(id,user_id,is_active,slug) VALUES ('p3','u1',1,'selected')")
inventory.execute("INSERT INTO intap_artifacts(id,public_code,owner_user_id,profile_id,status) VALUES ('legacy-link','legacy-code','u1','p3','suspended')")
assert inventory.execute(select,('u1','p3','p3')).fetchone()==('p3','selected')
assert inventory.execute(select,('u1','p2','p2')).fetchone() is None
assert inventory.execute(update,('p3','legacy-link','u1','p1','p1','p3','u1')).rowcount==0
assert inventory.execute(update,('p3','legacy-link','u1','p3','p3','p3','u1')).rowcount==1
assert inventory.execute(update,('p3','one','u1',None,None,'p3','u1')).rowcount==0
print('KIT selected-account link-current regression PASS')

# Scoped accounts cannot orphan an artifact by unlinking.
unlink_route = controls.split(
    "app.post('/api/v1/me/artifacts/:id/unlink'", 1
)[1].split(
    "app.post('/api/v1/me/artifacts/:id/link-current'", 1
)[0]
assert 'if (scope !== null)' in unlink_route
assert unlink_route.index('if (scope !== null)') < unlink_route.index('UPDATE intap_artifacts')
assert 'artifact_kit_metadata' in unlink_route
assert 'teamMembership' in unlink_route
print('KIT scoped unlink protection PASS')

# UI must consume the server's unlink capability.
owner_list = worker.split("me.get('/artifacts',",1)[1].split(
    "me.get('/artifacts/activation/intent'",1
)[0]
assert 'can_unlink: scope === null' in owner_list
assert 'Number(row.kit_bound) !== 1' in owner_list
panel = Path('app/src/components/admin/ArtifactActivation.tsx').read_text()
assert 'item.can_unlink === true && linked && !revoked' in panel
assert '{!item.kit_bound && linked && !revoked && (' not in panel
print('KIT API/UI authority contract PASS')


# Exercise the actual Worker guards for the new base kit.
inventory.execute(
    "INSERT INTO intap_artifacts(id,public_code,owner_user_id,profile_id,status) VALUES ('base-kit','base-code','u1','p1','activated')"
)
inventory.execute(
    "INSERT INTO artifact_base_kits(artifact_id) VALUES ('base-kit')"
)

assert inventory.execute(
    update,('p3','base-kit','u1',None,None,'p3','u1')
).rowcount==0

unlink_statement=re.search(
    r'`(UPDATE intap_artifacts SET profile_id=NULL[^`]+)`',
    unlink_route
).group(1)

assert inventory.execute(
    unlink_statement,('base-kit','u1')
).rowcount==0

assert inventory.execute(
    unlink_statement,('one','u1')
).rowcount==0

assert inventory.execute(
    unlink_statement,('legacy-link','u1')
).rowcount==1

assert inventory.execute(
    "SELECT profile_id,status FROM intap_artifacts WHERE id='base-kit'"
).fetchone()==('p1','activated')

print('KIT actual base-kit authority SQL PASS')

# R06 runtime migrations: deployed files match the reviewed proposals in both environments.
from pathlib import Path
migration_names = [
    '0155_artifact_kit_metadata.sql',
    '0156_artifact_base_kits.sql',
    '0157_artifact_folders.sql',
    '0158_artifact_inventory_trace.sql',
    '0159_medical_code_folders.sql',
]
for name in migration_names:
    proposal = Path('docs/releases/kawvo-kit-proposed-migrations') / name
    production = Path('api/migrations') / name
    preview = Path('api/migrations-preview') / name
    assert proposal.is_file() and production.is_file() and preview.is_file(), name
    assert proposal.read_text() == production.read_text() == preview.read_text(), f'migration copies diverged: {name}'
assert not Path('api/migrations/0160_medical_kit_identity.sql').exists()
assert not Path('api/migrations-preview/0160_medical_kit_identity.sql').exists()

r06 = sqlite3.connect(':memory:')
r06.execute('PRAGMA foreign_keys=ON')
r06.execute('CREATE TABLE intap_artifacts(id TEXT PRIMARY KEY)')
r06.execute('CREATE TABLE medical_access_codes(id TEXT PRIMARY KEY)')
for name in migration_names:
    r06.executescript((Path('api/migrations') / name).read_text())
# Reapplying the additive schema is safe and does not create duplicate objects.
for name in migration_names:
    r06.executescript((Path('api/migrations') / name).read_text())
r06.execute("INSERT INTO intap_artifacts VALUES ('kit-r06')")
r06.execute("INSERT INTO medical_access_codes VALUES ('med-r06')")
r06.execute("INSERT INTO artifact_base_kits(artifact_id) VALUES ('kit-r06')")
r06.execute("INSERT INTO artifact_inventory_classification(artifact_id,modality,created_by) VALUES ('kit-r06','team','admin-r06')")
r06.execute("INSERT INTO artifact_inventory_events(artifact_id,action,actor,next_value) VALUES ('kit-r06','classified','admin-r06','team')")
r06.execute("INSERT INTO artifact_folders(id,name) VALUES ('folder-r06','Entrega diciembre')")
r06.execute("INSERT INTO artifact_folder_members(artifact_id,folder_id) VALUES ('kit-r06','folder-r06')")
r06.execute("INSERT INTO medical_code_folder_members(medical_code_id,folder_id) VALUES ('med-r06','folder-r06')")
r06.execute("INSERT INTO medical_code_folder_events(medical_code_id,actor,next_folder) VALUES ('med-r06','admin-r06','Entrega diciembre')")
try:
    r06.execute("INSERT INTO artifact_inventory_classification(artifact_id,modality,created_by) VALUES ('kit-r06','medical','admin-r06')")
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('Unknown inventory modality must be rejected')
try:
    r06.execute("INSERT INTO artifact_folder_members(artifact_id,folder_id) VALUES ('missing','folder-r06')")
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('A missing artifact must not enter a folder')
r06.execute("DELETE FROM artifact_folders WHERE id='folder-r06'")
assert r06.execute("SELECT count(*) FROM intap_artifacts WHERE id='kit-r06'").fetchone() == (1,)
assert r06.execute("SELECT count(*) FROM medical_access_codes WHERE id='med-r06'").fetchone() == (1,)
assert r06.execute("SELECT count(*) FROM artifact_folder_members").fetchone() == (0,)
assert r06.execute("SELECT count(*) FROM medical_code_folder_members").fetchone() == (0,)
assert r06.execute("SELECT count(*) FROM artifact_inventory_events WHERE artifact_id='kit-r06'").fetchone() == (1,)
assert r06.execute("SELECT count(*) FROM medical_code_folder_events WHERE medical_code_id='med-r06'").fetchone() == (1,)
print('KAW-KIT-R06 migrations, folder preservation, and cross-environment copies PASS')
