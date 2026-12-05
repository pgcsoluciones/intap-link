#!/usr/bin/env python3
"""R4 read-only production export; local recovery and migration rehearsal only."""
import hashlib
import os
import sqlite3
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

CANDIDATE = "5ca195412f57f8754cdad42a5b21a046b131ed6b"
BASE = "e28b934a61c669ed270a656ae42cf68c1b518a82"
DB_ID = "3a2d724d-5938-4777-a63e-423bb41862c0"
MIGRATIONS = (
    ("docs/releases/kawvo-r4-proposed-migrations/review-settings.sql", "8ad869b8848784ca57e04eaea2f87d061cd3f2ac"),
    ("docs/releases/kawvo-r4-proposed-migrations/google-search-usage.sql", "a1a769871a78af2676a71b791410cc1b0ea33067"),
    ("docs/releases/kawvo-r4-proposed-migrations/sponsored-reviews.sql", "aea4a34597eb8b496d7bad6b3f98fc7c8aee83ce"),
    ("docs/releases/kawvo-sponsor-contact-proposed-migrations/contact-message.sql", "3b68086412d042d18965b03fa0d96220eb2e88b2"),
)
TABLES = {"profile_review_settings", "review_google_search_usage", "sponsored_review_settings", "sponsored_review_events", "sponsor_commercial_contact_settings"}
INDEXES = {"idx_review_google_search_user", "idx_review_google_search_profile", "idx_review_google_search_ip", "idx_review_google_search_created", "idx_sponsored_review_events_period"}

def require(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def git(*args):
    return subprocess.check_output(["git", *args])

def digest(data):
    return hashlib.sha256(data).hexdigest()

def blob_sha(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def quote(name):
    return '"' + name.replace('"', '""') + '"'

def schema(db):
    return set(db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"))

def tables(db):
    return {row[1] for row in schema(db) if row[0] == "table"}

def fingerprints(db, names):
    result = {}
    for name in sorted(names):
        sql = "SELECT * FROM " + quote(name)
        if name == "modules":
            sql += " WHERE code IS NOT 'reviews_google'"
        rows = sorted(repr(row) for row in db.execute(sql))
        h = hashlib.sha256()
        for row in rows:
            h.update(row.encode() + b"\n")
        result[name] = (len(rows), h.hexdigest())
    return result

def integrity(db):
    return db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]

def rehearsal(folder, migrations):
    require(not (folder / "restored.sqlite").exists(), "restore file already exists")
    with sqlite3.connect(folder / "restored.sqlite") as original:
        original.execute("PRAGMA foreign_keys=OFF")
        original.executescript((folder / "intap_db.sql").read_text(encoding="utf-8"))
        original.commit()
        require(integrity(original), "backup integrity")
        before_schema = schema(original)
        names = tables(original)
        require({"profiles", "modules", "plans", "plan_limits", "sponsor_tenants", "sponsored_profiles"} <= names, "required tables absent")
        require(not (names & TABLES), "new table collision")
        require(not ({row[1] for row in before_schema} & INDEXES), "new index collision")
        require(original.execute("SELECT COUNT(*) FROM modules WHERE code='reviews_google'").fetchone()[0] == 0, "catalog collision")
        for table, field in (("plans","id"),("plan_limits","plan_id")):
            require(set(original.execute(f"SELECT {field} FROM {table} WHERE {field} IN ('free','basic')")) == {("free",),("basic",)}, "free/basic missing in " + table)
        before_data = fingerprints(original, names)
        before_fk = set(original.execute("PRAGMA foreign_key_check"))
        print("RESPALDO_RESTAURADO: PASS", flush=True)
        print("TABLAS RECUPERADAS:", len(names), "FK PREEXISTENTES:", len(before_fk), flush=True)
        with sqlite3.connect(folder / "migration-test.sqlite") as trial:
            original.backup(trial)
            trial.execute("PRAGMA foreign_keys=ON")
            for sql in migrations:
                trial.executescript(sql.read_text(encoding="utf-8"))
                print("ENSAYO LOCAL:", sql.name, "PASS", flush=True)
            require(tables(trial) - names == TABLES, "new table mismatch")
            after_schema = schema(trial)
            require(before_schema <= after_schema, "existing schema changed")
            require({row[1] for row in after_schema - before_schema if row[0] == "index"} == INDEXES, "new index mismatch")
            require(fingerprints(trial, names) == before_data, "existing rows changed")
            for name in TABLES:
                require(trial.execute("SELECT COUNT(*) FROM " + quote(name)).fetchone()[0] == 0, "new table nonempty")
            require(trial.execute("SELECT code,name,effects_json,is_active FROM modules WHERE code='reviews_google'").fetchall() == [("reviews_google","Reseñas Google",'{"includedPlans":["free","basic"]}',1)], "catalog mismatch")
            require(integrity(trial), "post migration integrity")
            require(set(trial.execute("PRAGMA foreign_key_check")) == before_fk, "foreign key checks changed")
    print("TABLAS NUEVAS: 5; INDICES NUEVOS: 5; CATALOGO FREE/BASIC: PASS")
    print("DATOS Y ESQUEMA PREEXISTENTES: INTACTOS")
    print("MIGRACIONES_ENSAYADAS_LOCALMENTE: PASS")

def run():
    os.umask(0o077)
    root = Path.home() / "Desktop/intap-link-universal-bilingual-audit"
    os.chdir(root)
    os.environ["WRANGLER_SEND_METRICS"] = "false"
    os.environ["PATH"] = str(Path.home() / ".nvm/versions/node/v22.12.0/bin") + ":" + os.environ["PATH"]
    require(git("remote", "get-url", "github").decode().strip().rstrip("/") == "https://github.com/pgcsoluciones/intap-link.git", "unexpected github remote")
    remote = git("ls-remote", "github", "refs/heads/main").decode().split()
    require(remote == [BASE, "refs/heads/main"], "main drift")
    git("cat-file", "-e", CANDIDATE + "^{commit}")
    config = tomllib.loads(Path("api/wrangler.toml").read_text())
    target = [x for x in config.get("d1_databases", []) if x.get("database_name") == "intap_db"]
    require(config.get("name") == "intap-api" and config.get("vars", {}).get("ENVIRONMENT") == "production", "unexpected worker environment")
    require(len(target) == 1 and target[0].get("database_id") == DB_ID and target[0].get("binding") == "DB", "D1 target mismatch")
    wrangler = root / "node_modules/.bin/wrangler"
    require(os.access(wrangler, os.X_OK), "local Wrangler absent")
    logs = Path.home() / "intap-release-logs"
    require(logs.is_dir(), "release logs directory absent")
    folder = Path(tempfile.mkdtemp(prefix="r4-production-backup-", dir=logs))
    print("DIRECTORIO PRIVADO:", folder, flush=True)
    migrations = []
    for i, (path, expected) in enumerate(MIGRATIONS, 1):
        data = git("show", CANDIDATE + ":" + path)
        require(blob_sha(data) == expected, "migration blob mismatch")
        target_file = folder / f"{i:02d}-{Path(path).name}"
        target_file.write_bytes(data)
        migrations.append(target_file)
    output = folder / "intap_db.sql"
    print("EXPORT D1 intap_db (read-only; may temporarily block requests)", flush=True)
    subprocess.run([str(wrangler), "d1", "export", "intap_db", "--remote", "--config", "api/wrangler.toml", "--output", str(output)], check=True)
    require(output.is_file() and output.stat().st_size > 0, "empty export")
    hashes = {p.name: digest(p.read_bytes()) for p in [output, *migrations]}
    (folder / "SHA256SUMS").write_text("".join(f"{v}  {k}\n" for k,v in hashes.items()))
    rehearsal(folder, migrations)
    require(all(digest((folder / p).read_bytes()) == h for p,h in hashes.items()), "backup or migration hash mismatch")
    print("EXPORT SHA256:", hashes[output.name])
    (folder / "BACKUP_VERIFIED").write_text(CANDIDATE + "\n")
    print("BACKUP_VERIFIED\nREMOTE_MIGRATIONS_NOT_EXECUTED\nEVIDENCIA:", folder)

if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        # No raw SQLite error/row content is emitted; private export remains on disk.
        if isinstance(e, RuntimeError):
            print("BLOCKED:", str(e), file=sys.stderr)
        else:
            print("BLOCKED:", type(e).__name__, "inspect local private evidence; do not repeat export blindly", file=sys.stderr)
        sys.exit(1)
