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
db.execute("DELETE FROM intap_artifacts WHERE id='a'")
assert db.execute("SELECT count(*) FROM artifact_kit_metadata").fetchone()==(0,)
print('KIT schema assertions PASS')
