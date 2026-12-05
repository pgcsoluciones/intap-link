#!/usr/bin/env python3
"""R4 production post-release read-only audit; no deploy, migration or data writes."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import quote

MAIN = "588800b037baf3f86111bedf224bbc71da561f21"
API = "b76cdb94-c26f-40ba-8e71-6f239dadf728"
WEB = "d03097b3-5cc7-4aa7-8670-01d07dcfa17c"
APP = "1fb7c82f-65b5-488e-9401-3023bc30e7c7"
ROOT = Path.home() / "Desktop/intap-link-universal-bilingual-audit"
LOGS = Path.home() / "intap-release-logs"
RELEASE = LOGS / "r4-production-release-588800b037ba"
BASELINE = LOGS / "r4-production-seo-2ranc7/contracts/protected-profiles.production.json"
BASE = "https://intaprd.com"
os.umask(0o077)
os.environ["PATH"] = str(Path.home() / ".nvm/versions/node/v22.12.0/bin") + ":" + os.environ["PATH"]
os.environ["WRANGLER_SEND_METRICS"] = "false"

def need(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

def write(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")

def command(args):
    return subprocess.check_output(args, cwd=ROOT, stderr=subprocess.PIPE, timeout=180, text=True)

def query(sql):
    need(sql.strip().upper().startswith("SELECT "), "consulta no SELECT")
    output = command([str(ROOT / "node_modules/.bin/wrangler"), "d1", "execute", "intap_db", "--remote", "--config", str(RELEASE / "source/api/wrangler.toml"), "--command", sql, "--json"])
    results = json.loads(output)
    need(len(results) == 1 and results[0]["success"], "D1 SELECT falló")
    meta = results[0]["meta"]
    need(meta["changed_db"] is False and meta.get("rows_written", 0) == 0 and meta.get("changes", 0) == 0, "D1 SELECT reportó escritura")
    return results[0]["results"]

def clean(v):
    return re.sub(r"\s+", " ", str(v or "")).strip()

def quoted(name):
    return '"' + name.replace('"', '""') + '"'

def get_inventory():
    info = {t: {r["name"] for r in query("SELECT name FROM pragma_table_info('" + t + "')")} for t in ["profiles", "profile_contact"]}
    fields = ["p.id AS profile_id", "p.slug", "p.name", "p.plan_id", "p.template_id"]
    for key in ("contact_name", "contact_title", "email", "phone", "whatsapp", "address", "city", "country", "latitude", "longitude", "hours", "map_url", "area_served"):
        # Contact-related fields use profile_contact when present.
        candidates = [("c", "profile_contact"), ("p", "profiles")]
        col = next((alias + "." + quoted(key) for alias, table in candidates if key in info[table]), "NULL")
        fields.append(col + " AS " + quoted(key))
    return query("SELECT " + ",".join(fields) + " FROM profiles p LEFT JOIN profile_contact c ON c.profile_id=p.id WHERE p.is_active=1 AND p.is_published=1 ORDER BY p.slug"), info

# Same read transport as pre-release audit: curl IPv4, TLS verification enabled.
def request(url, follow=True, agent=None):
    import subprocess
    import tempfile
    from pathlib import Path
    with tempfile.TemporaryDirectory() as tmp:
        headers = Path(tmp) / "headers"
        body = Path(tmp) / "body"
        cmd = [
            "curl", "-4", "-sS", "--connect-timeout", "10", "--max-time", "40",
            "-D", str(headers), "-o", str(body), "-w", "%{http_code}",
            "-A", agent or "curl/production-audit", "-H", "Cache-Control: no-cache",
        ]
        if follow:
            cmd.append("-L")
        cmd.extend(["--", url])
        result = subprocess.run(cmd, capture_output=True)
        parsed = {}
        if headers.exists():
            for line in headers.read_text(errors="replace").splitlines():
                if line.startswith("HTTP/"):
                    parsed = {}
                elif ":" in line:
                    key, value = line.split(":", 1)
                    parsed[key.lower()] = value.strip()
        return {
            "status": int(result.stdout or b"0") if result.returncode == 0 else 0,
            "url": url, "headers": parsed,
            "body": body.read_bytes() if body.exists() else result.stderr,
        }

def find_baseline():
    paths = [BASELINE] if BASELINE.is_file() else list(LOGS.glob("r4-production-seo-*/contracts/protected-profiles.production.json"))
    matched = []
    for p in paths:
        d = read(p)
        if d.get("protected_profile_count") == 46 and d.get("audit", {}).get("error_count") == 84:
            matched.append((p, d))
    need(len(matched) == 1, "baseline SEO 46 perfiles/84 incidencias no inequívoca")
    return matched[0]

def compare(before, after):
    old = {p["slug"]: p for p in before["profiles"]}
    new = {p["slug"]: p for p in after["profiles"]}
    new_errors = sorted(set(after["audit"]["errors"]) - set(before["audit"]["errors"]))
    resolved = sorted(set(before["audit"]["errors"]) - set(after["audit"]["errors"]))
    changed = []
    for slug in sorted(old.keys() & new.keys()):
        for field in ("profile_id", "name", "plan_id", "template_id", "seo", "open_graph", "twitter", "jsonld", "ai_discovery", "health"):
            if old[slug][field] != new[slug][field]:
                changed.append({"slug": slug, "field": field})
        for field in ("jsonld_address", "jsonld_geo"):
            if old[slug]["geo"][field] != new[slug]["geo"][field]:
                changed.append({"slug": slug, "field": "geo." + field})
    return dict(missing=sorted(old.keys()-new.keys()), added=sorted(new.keys()-old.keys()), new_errors=new_errors, resolved=resolved, changed=changed, legacy_equal=before["legacy_redirects"]==after["legacy_redirects"], globals_equal=before["globals"]==after["globals"])

def run_audit(folder, inventory):
    import contextlib
    source = command(["git", "show", MAIN + ":scripts/audit_production_profiles.py"])
    start = source.index("def request(")
    end = source.index("\ndef text(", start)
    source = source[:start] + "request = _curl_request\n" + source[end:]
    source, n = re.subn(r'INVENTORY = Path\(\s*"[^"]+"\s*\)', lambda _: "INVENTORY = Path(" + repr(str(folder / "inventory.private.json")) + ")", source)
    need(n == 1, "inventario auditor no reconocido")
    source, n = re.subn(r'OUTPUT = Path\(\s*"[^"]+"\s*\)', lambda _: "OUTPUT = Path(" + repr(str(folder / "profiles.post.private.json")) + ")", source)
    need(n == 1, "salida auditor no reconocida")
    write(folder / "inventory.private.json", [{"results": inventory}])
    with (folder / "audit.private.log").open("x") as log, contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
        rc = 0
        try:
            exec(compile(source, "pinned-audit-production-profiles.py", "exec"), {"__name__": "__main__", "_curl_request": request})
        except SystemExit as e:
            rc = e.code
    need(rc in (0, 2) and (folder / "profiles.post.private.json").is_file(), "auditor incompleto; revisar log privado")
    return read(folder / "profiles.post.private.json")

def public_other(kind, slug):
    slug = quote(slug, safe="")
    if kind == "sponsor":
        route, endpoint = "/p/" + slug, "/sponsored/" + slug
    else:
        route, endpoint = "/m/" + slug, "/medical-profiles/" + slug
    page = request(BASE + route, agent="Twitterbot/1.0")
    api = request("https://api.intaprd.com/api/v1/public" + endpoint)
    valid = False
    try:
        body = json.loads(api["body"])
        valid = isinstance(body, dict) and body.get("ok") is not False and body.get("success") is not False
    except (TypeError, ValueError):
        pass
    return {"kind": kind, "slug": slug, "page_status": page["status"], "api_status": api["status"], "json_valid": valid, "pass": page["status"] == 200 and api["status"] == 200 and valid}

def main():
    need(command(["git", "ls-remote", "github", "refs/heads/main"]).split()[0] == MAIN, "main remoto cambió")
    receipt = read(RELEASE / "deploy-pass.json")
    need(receipt["main"] == MAIN and receipt["api"] == API and receipt["web"]["id"] == WEB and receipt["app"]["id"] == APP, "recibo deploy no coincide")
    baseline_path, baseline = find_baseline()
    folder = Path(tempfile.mkdtemp(prefix="r4-production-qa-", dir=LOGS))
    print("EVIDENCIA PRIVADA:", folder, flush=True)
    inventory, columns = get_inventory()
    need(inventory and len({r["slug"] for r in inventory}) == len(inventory), "inventario D1 inválido")
    old = {p["slug"]: p for p in baseline["profiles"]}
    # Preserve baseline-only expectations for fields not represented by direct columns
    # (do not treat these as current D1 data). Current public metadata is checked independently.
    unsupported = []
    for row in inventory:
        p = old.get(row["slug"], {})
        for key in ("address", "city", "country", "latitude", "longitude", "hours", "map_url", "area_served"):
            if not any(key in names for names in columns.values()):
                row[key] = p.get("geo", {}).get(key, "")
                if key not in unsupported:
                    unsupported.append(key)
    print("AUDITORÍA LINK:", len(inventory), "perfiles; puede tardar varios minutos", flush=True)
    after = run_audit(folder, inventory)
    delta = compare(baseline, after)
    direct_fields = set().union(*columns.values())
    for p in after["profiles"]:
        prev = old.get(p["slug"])
        if not prev:
            continue
        for group, mapping in (("contact", {"name":"contact_name","title":"contact_title","email":"email","phone":"phone","whatsapp":"whatsapp"}), ("geo", {k:k for k in ("address","city","country","latitude","longitude","hours","map_url","area_served")})):
            for key, col in mapping.items():
                if col in direct_fields and prev[group][key] != p[group][key]:
                    delta["changed"].append({"slug":p["slug"],"field":group+"."+key})
    others = []
    sponsors = query("SELECT username FROM sponsored_profiles WHERE status='published' ORDER BY username")
    doctors = query("SELECT slug FROM medical_profiles WHERE status IN ('active','published') ORDER BY slug")
    for row in sponsors:
        others.append(public_other("sponsor", row["username"]))
    for row in doctors:
        others.append(public_other("medical", row["slug"]))
    module = query("SELECT code,is_active FROM modules WHERE code='reviews_google'")
    need(module == [{"code":"reviews_google","is_active":1}], "catálogo R4 no acreditado")
    problems = bool(delta["missing"] or delta["new_errors"] or delta["changed"] or not delta["legacy_equal"] or not delta["globals_equal"] or not all(x["pass"] for x in others) or len(sponsors) < 7 or len(doctors) < 2)
    report = {"main": MAIN, "deploy": receipt, "baseline_sha256": hashlib.sha256(baseline_path.read_bytes()).hexdigest(), "baseline_count": len(baseline["profiles"]), "post_count": len(inventory), "baseline_issues": baseline["audit"]["error_count"], "post_issues": after["audit"]["error_count"], "delta": delta, "sponsors_published": len(sponsors), "medical_active": len(doctors), "public_other": others, "geo_fields_baseline_only": unsupported, "result": "REVIEW" if problems else "PASS_NO_DETECTED_REGRESSION", "authenticated_qa": "PENDING", "remote_writes": False}
    write(folder / "qa-postrelease.private.json", report)
    print("LINK:", len(inventory), "| PATROCINADOS:", len(sponsors), "| MEDICOS:", len(doctors))
    print("INCIDENCIAS HISTÓRICAS:", report["baseline_issues"], "| ACTUALES:", report["post_issues"])
    print("NUEVAS:", len(delta["new_errors"]), "| RESUELTAS:", len(delta["resolved"]), "| PERFILES AUSENTES:", len(delta["missing"]))
    print("CAMBIOS EN METADATOS/IDENTIDAD:", len(delta["changed"]), "| ALIASES:", "PASS" if delta["legacy_equal"] else "REVIEW")
    print("PATROCINADOS/MEDICOS RESPUESTAS:", sum(x["pass"] for x in others), "/", len(others))
    for e in delta["new_errors"]:
        print("NUEVA INCIDENCIA:", e)
    for e in delta["changed"]:
        print("REVISAR:", e["slug"], e["field"])
    for e in others:
        if not e["pass"]:
            print("REVISAR:", e["kind"], e["slug"], e["page_status"], e["api_status"])
    print("RESULTADO:", report["result"], "| QA AUTENTICADO PENDIENTE")
    print("NO ESCRITURAS REMOTAS")
    return 2 if problems else 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print("BLOCKED:", str(e) if isinstance(e, RuntimeError) else type(e).__name__, "| conservar evidencia; no repetir deploy", file=sys.stderr)
        sys.exit(1)
