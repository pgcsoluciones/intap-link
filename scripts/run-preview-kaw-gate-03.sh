#!/usr/bin/env bash
# Only Preview. The authenticated owner runs this with the reviewed commit SHA.
set -euo pipefail
umask 077

fail() { printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
sha="${1:-}"
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || fail 'Indica el SHA exacto de la rama de revisión.'
root="$(git rev-parse --show-toplevel)"
cd "$root"
[[ "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain)" ]] || fail 'Revisa el SHA y el estado del checkout.'
branch='feature/kaw-gate-003-commercial-controls'
migration=0163_commercial_block_audit.sql
if [[ "${2:-}" == --activator-email ]]; then
  branch='fix/kaw-gate-activator-email-authorization'
  migration=0164_commercial_activator_email_grants.sql
elif [[ "${2:-}" == --activator-access ]]; then
  branch='feat/kaw-gate-activator-access'
  migration=0164_commercial_activator_email_grants.sql
fi
remote="$(git ls-remote https://github.com/pgcsoluciones/intap-link.git "refs/heads/$branch" | cut -f1)"
[[ "$remote" == "$sha" ]] || fail 'GitHub y el checkout ya no apuntan al mismo commit.'
cfg="$root/api/wrangler.preview.toml"
worker=intap-api-preview
db=intap_db_preview
db_id=e9f46214-623f-48da-af13-74198e12b222
grep -Fxq 'name = "intap-api-preview"' "$cfg" || fail 'El Worker no es Preview.'
grep -Fxq "database_id = \"$db_id\"" "$cfg" || fail 'La D1 no es Preview.'
grep -Fxq 'ENVIRONMENT = "preview"' "$cfg" || fail 'El archivo Wrangler no es de Preview.'
grep -Fxq 'COMMERCIAL_GATE_ENFORCED = "1"' "$cfg" || fail 'El control comercial no está habilitado.'

if [[ ! -x node_modules/.bin/tsc ]]; then npm ci; fi
node scripts/test-kaw-gate-01.mjs
node_modules/.bin/tsc --noEmit -p api/tsconfig.json
npm run build:preview -w app
npm run build:preview -w web
wrangler="$(command -v wrangler || true)"
wrangler="${wrangler:-$root/node_modules/.bin/wrangler}"
[[ -x "$wrangler" ]] || fail 'Wrangler no está disponible.'
export WRANGLER_SEND_METRICS=false

mkdir -p "$HOME/intap-release-logs"
log="$(mktemp -d "$HOME/intap-release-logs/gate-03-preview-XXXXXXXX")"
printf 'Recibos: %s\n' "$log"
"$wrangler" deployments list --name "$worker" --config "$cfg" --json > "$log/worker-before.json"
"$wrangler" deploy --dry-run --config "$cfg" --outdir "$log/dry-run"

mkdir "$log/migrations"
cp "api/migrations-preview/$migration" "$log/migrations/"
cat > "$log/wrangler.d1.toml" <<EOF
name = "intap-api-preview"
compatibility_date = "2024-02-08"
[[d1_databases]]
binding = "DB"
database_name = "$db"
database_id = "$db_id"
migrations_dir = "migrations"
EOF

check_d1() {
  "$wrangler" d1 execute "$db" --remote --config "$log/wrangler.d1.toml" --json --command "$1" |
    node -e 'const r=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(r[0]?.success!==true||r[0]?.results?.[0]?.n!==Number(process.argv[1]))process.exit(1)' "$2"
}

check_d1 "SELECT COUNT(*) n FROM d1_migrations WHERE name IN ('0161_commercial_enablement_foundation.sql','0162_commercial_master_continuity.sql');" 2 ||
  fail 'Preview requiere GATE-01 y GATE-02 antes de GATE-03.'
if [[ "$migration" == 0164_* ]]; then
  check_d1 "SELECT COUNT(*) n FROM d1_migrations WHERE name='0163_commercial_block_audit.sql';" 1 ||
    fail 'El acceso por correo requiere GATE-03 aplicado en Preview.'
fi
"$wrangler" d1 export "$db" --remote --config "$log/wrangler.d1.toml" --output "$log/d1-before.sql"
[[ -s "$log/d1-before.sql" ]] || fail 'Falta el respaldo local de D1 Preview.'

pages_branch="gate-03-${sha:0:8}"
"$wrangler" pages deploy app/dist --project-name intap-web2 --branch "$pages_branch" --commit-hash "$sha" 2>&1 | tee "$log/app-pages.log"
"$wrangler" pages deploy web/dist --project-name intap-link --branch "$pages_branch" --commit-hash "$sha" 2>&1 | tee "$log/web-pages.log"

origin() {
  local target
  target="$(grep -Eo "https://[a-f0-9]{8}\.$2\.pages\.dev" "$1" | tail -1 || true)"
  [[ -n "$target" ]] || fail "Pages no devolvió un deployment inmutable de $2."
  printf '%s\n' "$target"
}
app_origin="$(origin "$log/app-pages.log" intap-web2)"
web_origin="$(origin "$log/web-pages.log" intap-link)"
[[ "$app_origin" != "$web_origin" ]] || fail 'Orígenes de App y Web inconsistentes.'

verify_entry() {
  local base="$1" tree="$2" name="$3" asset
  asset="$(node -e 'const text=require("node:fs").readFileSync(process.argv[1],"utf8");const src=text.match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];if(!src)process.exit(1);console.log(src)' "$tree/index.html")"
  curl -fsS --max-time 30 "$base$asset" > "$log/$name.js"
  cmp -s "$tree$asset" "$log/$name.js" || fail "El JS servido por $base no coincide con $tree."
}
verify_entry "$app_origin" app/dist app-pages
verify_entry "$web_origin" web/dist web-pages

"$wrangler" d1 migrations apply "$db" --remote --config "$log/wrangler.d1.toml"
check_d1 "SELECT COUNT(*) n FROM pragma_table_info('commercial_enablement_events') WHERE name='action';" 1 ||
  fail 'No quedó aplicada la auditoría de bloqueo.'
check_d1 "SELECT COUNT(*) n FROM d1_migrations WHERE name='$migration';" 1 ||
  fail "No quedó registrada la migración $migration."
if [[ "$migration" == 0164_* ]]; then
  check_d1 "SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('commercial_activation_email_grants','commercial_activation_email_events');" 2 ||
    fail 'No quedó aplicada la autorización de activadores por correo.'
fi

temp_config="$(mktemp "$root/api/.gate-03-preview-XXXXXXXX")"
mv "$temp_config" "$temp_config.toml"
temp_config="$temp_config.toml"
trap 'rm -f "$temp_config"' EXIT
node - "$cfg" "$temp_config" "$app_origin" "$web_origin" <<'NODE'
const fs = require('node:fs')
const [source,destination,app,web]=process.argv.slice(2)
let config=fs.readFileSync(source,'utf8')
for(const [key,value] of Object.entries({APP_PAGES_ORIGIN:app,WEB_PAGES_ORIGIN:web})) {
  const pattern=new RegExp('^'+key+' = ".*"$','gm')
  if(config.match(pattern)?.length!==1) throw Error('Configuración inesperada: '+key)
  config=config.replace(pattern,key+' = "'+value+'"')
}
fs.writeFileSync(destination,config)
NODE
"$wrangler" deployments list --name "$worker" --config "$cfg" --json > "$log/worker-predeploy.json"
cmp -s "$log/worker-before.json" "$log/worker-predeploy.json" || fail 'Otro despliegue cambió el Worker durante la preparación.'
"$wrangler" deploy --config "$temp_config" --keep-vars 2>&1 | tee "$log/deploy.log"
"$wrangler" deployments list --name "$worker" --config "$cfg" --json > "$log/worker-after.json"

for base in https://app.preview.intaprd.com https://preview.intaprd.com; do
  curl -fsS --retry 3 --max-time 20 "$base/api/health" |
    node -e 'let v=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(v.worker!=="intap-api-preview"||v.environment!=="preview")process.exit(1);'
done
verify_entry https://app.preview.intaprd.com app/dist app-public
verify_entry https://preview.intaprd.com web/dist web-public

printf 'PASS GATE-03 PREVIEW %s\nApp: https://app.preview.intaprd.com/superadmin/products\nWeb: https://preview.intaprd.com\nRecibos: %s\n' "$sha" "$log"
