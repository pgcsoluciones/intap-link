import sqlite3
from pathlib import Path
c=sqlite3.connect(':memory:')
c.executescript("CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT); CREATE TABLE profiles(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id)); CREATE UNIQUE INDEX idx_profiles_user_unique ON profiles(user_id); INSERT INTO users VALUES ('qa','intapcard@gmail.com'),('normal','normal@example.com'); INSERT INTO profiles VALUES ('a','qa'),('b','normal');")
c.executescript(Path('api/migrations/0160_intapcard_profile_scope.sql').read_text())
c.execute("INSERT INTO profiles VALUES ('c','qa')")
def rejects(sql):
    try: c.execute(sql)
    except sqlite3.IntegrityError: return
    raise AssertionError(sql)
rejects("INSERT INTO profiles VALUES ('d','normal')")
rejects("UPDATE profiles SET user_id='normal' WHERE id='c'")
rejects("UPDATE users SET email='other@example.com' WHERE id='qa'")
assert c.execute('SELECT count(*) FROM profiles').fetchone()[0]==3
print('R06 cardinality: 4 checks PASS (SQLite fixture)')
