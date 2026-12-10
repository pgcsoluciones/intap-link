#!/usr/bin/env bash
# KAW-KIT-R06: build, migrate and deploy isolated Preview only.
# This runner never deploys main/production and never merges the candidate.
set -euo pipefail
umask 077

fail(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
run(){ printf '▶'; printf ' %q' "$@"; printf '\n'; "$@"; }

R06_BRANCH='feature/kaw-kit-r06-universal-inventory'
PAGES_BRANCH='r06-kaw-kit'
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || fail 'Ejecuta el runner dentro del checkout intap-link.'
cd "$ROOT"
[[ "$(git branch --show-current)" == "$R06_BRANCH" ]] || fail "Rama actual distinta de $R06_BRANCH."
[[ -z "$(git status --porcelain)" ]] || fail 'El checkout debe estar limpio antes del despliegue.'

if git remote get-url github >/dev/null 2>&1; then REMOTE=github
elif git remote get-url origin >/dev/null 2>&1; then REMOTE=origin
else fail 'No existe el remoto github ni origin.'; fi
run git fetch "$REMOTE" "+refs/heads/$R06_BRANCH:refs/remotes/$REMOTE/$R06_BRANCH" "+refs/heads/main:refs/remotes/$REMOTE/main"
[[ "$(git rev-parse HEAD)" == "$(git rev-parse "refs/remotes/$REMOTE/$R06_BRANCH")" ]] || fail 'El checkout no coincide con el HEAD remoto; sincroniza la rama y vuelve a ejecutar.'
git merge-base --is-ancestor "refs/remotes/$REMOTE/main" HEAD || fail 'La rama no contiene el main actual; revisar el PR antes del Preview.'
run git diff --check "refs/remotes/$REMOTE/main...HEAD"

CONFIG="$ROOT/api/wrangler.preview.toml"
grep -Fxq 'name = "intap-api-preview"' "$CONFIG" || fail 'El Worker no es intap-api-preview.'
grep -Fxq 'database_name = "intap_db_preview"' "$CONFIG" || fail 'La D1 no es intap_db_preview.'
grep -Fxq 'database_id = "e9f46214-623f-48da-af13-74198e12b222"' "$CONFIG" || fail 'El ID de D1 Preview cambió.'
grep -Fxq 'migrations_dir = "migrations-preview"' "$CONFIG" || fail 'La ruta de migraciones Preview no coincide.'
grep -Fxq 'APP_URL = "https://app.preview.intaprd.com"' "$CONFIG" || fail 'El dominio de App Preview no coincide.'
grep -Fxq 'WEB_URL = "https://preview.intaprd.com"' "$CONFIG" || fail 'El dominio Web Preview no coincide.'

[[ -f api/migrations-preview/0155_artifact_kit_metadata.sql ]] || fail 'Falta migración 0155.'
[[ -f api/migrations-preview/0156_artifact_base_kits.sql ]] || fail 'Falta migración 0156.'
[[ -f api/migrations-preview/0157_artifact_folders.sql ]] || fail 'Falta migración 0157.'
[[ -f api/migrations-preview/0158_artifact_inventory_trace.sql ]] || fail 'Falta migración 0158.'
[[ -f api/migrations-preview/0159_medical_code_folders.sql ]] || fail 'Falta migración 0159.'
[[ ! -e api/migrations-preview/0160_medical_kit_identity.sql ]] || fail 'La integración KIT de KawMed sigue diferida; 0160 no puede aplicarse.'

RELEASE_ROOT="${HOME}/intap-release-logs"
mkdir -p "$RELEASE_ROOT"
chmod 700 "$RELEASE_ROOT"
LOG="$(mktemp -d "$RELEASE_ROOT/kaw-kit-r06-preview-XXXXXXXX")"
chmod 700 "$LOG"
printf 'Evidencias de Preview: %s\n' "$LOG"

run npm ci
run node scripts/test-kaw-kit-destinations.mjs
run node scripts/test-kaw-kit-qr-lot.mjs
run python3 scripts/test-kaw-kit-schema.py
run node scripts/test-kaw-kit-sponsor-inventory.mjs
run node scripts/test-kaw-kit-r06-onboarding-contract.mjs
run npx esbuild api/src/preview-free-entry.ts --bundle --platform=node --format=esm --target=node20 --external:cloudflare:* --outfile=/tmp/kawvo-ai-api.mjs
run npx --yes --package=node@22.16.0 node scripts/test-kaw-kit-base-http.mjs
run npx --yes --package=node@22.16.0 node scripts/test-kaw-kit-generation-http.mjs
run npx tsc --noEmit -p api/tsconfig.json
run npm run build:preview -w web
run npm run build:preview -w app
grep -R -Fq '/admin/free/onboarding/quick' app/dist/assets || fail 'El bundle App no incluye el onboarding R06.'

WRANGLER="$ROOT/node_modules/.bin/wrangler"
[[ -x "$WRANGLER" ]] || fail 'Wrangler no está instalado.'
export WRANGLER_SEND_METRICS=false

# Captura una copia local restringida de la D1 Preview antes de modificar su esquema.
cd "$ROOT/api"
run "$WRANGLER" d1 export intap_db_preview --remote --config wrangler.preview.toml --output "$LOG/intap_db_preview.before.sql"
[[ -s "$LOG/intap_db_preview.before.sql" ]] || fail 'No se pudo verificar el respaldo de D1 Preview.'
chmod 600 "$LOG/intap_db_preview.before.sql"
shasum -a 256 "$LOG/intap_db_preview.before.sql" > "$LOG/d1-backup.sha256"

# Wrangler aplica únicamente las migraciones pendientes declaradas en migrations-preview.
run "$WRANGLER" d1 migrations list intap_db_preview --remote --config wrangler.preview.toml
# Wrangler 3.114.17 does not support --yes; preserve its interactive Preview confirmation.
run "$WRANGLER" d1 migrations apply intap_db_preview --remote --config wrangler.preview.toml

cd "$ROOT"
run "$WRANGLER" pages deploy app/dist --project-name intap-web2 --branch "$PAGES_BRANCH" 2>&1 | tee "$LOG/app-pages.log"
APP_ORIGIN="$(grep -Eo 'https://[a-zA-Z0-9-]+\.intap-web2\.pages\.dev' "$LOG/app-pages.log" | tail -1 || true)"
[[ -n "$APP_ORIGIN" ]] || fail 'Pages no informó el origen de App en intap-web2.'
run curl --fail --silent --show-error --max-time 30 "$APP_ORIGIN/" --output /dev/null

run "$WRANGLER" pages deploy web/dist --project-name intap-link --branch "$PAGES_BRANCH" 2>&1 | tee "$LOG/web-pages.log"
WEB_ORIGIN="$(grep -Eo 'https://[a-zA-Z0-9-]+\.intap-link\.pages\.dev' "$LOG/web-pages.log" | tail -1 || true)"
[[ -n "$WEB_ORIGIN" ]] || fail 'Pages no informó el origen Web en intap-link.'
run curl --fail --silent --show-error --max-time 30 "$WEB_ORIGIN/" --output /dev/null

cd "$ROOT"
CONFIG_BACKUP="$(mktemp "$LOG/wrangler-preview-XXXXXXXX.toml")"
cp "$CONFIG" "$CONFIG_BACKUP"
restore_config(){
  if [[ -n "${CONFIG_BACKUP:-}" && -f "$CONFIG_BACKUP" ]]; then
    cp "$CONFIG_BACKUP" "$CONFIG"
    rm -f "$CONFIG_BACKUP"
  fi
}
trap restore_config EXIT

node - "$CONFIG" "$APP_ORIGIN" "$WEB_ORIGIN" <<'NODE'
const fs = require('node:fs')
const [path, appOrigin, webOrigin] = process.argv.slice(2)
let text = fs.readFileSync(path, 'utf8')
for (const [key, value] of [['APP_PAGES_ORIGIN', appOrigin], ['WEB_PAGES_ORIGIN', webOrigin]]) {
  const expression = new RegExp('^' + key + ' = ".*"$', 'm')
  const matches = text.match(new RegExp('^' + key + ' = ".*"$', 'gm')) || []
  if (matches.length !== 1) throw new Error('Se esperaba una única configuración de ' + key)
  text = text.replace(expression, key + ' = "' + value + '"')
}
fs.writeFileSync(path, text)
NODE

cd "$ROOT/api"
run npm run deploy:preview
restore_config
trap - EXIT

cd "$ROOT"
run curl --fail --silent --show-error --max-time 30 https://app.preview.intaprd.com/ --output /dev/null
run curl --fail --silent --show-error --max-time 30 https://preview.intaprd.com/ --output /dev/null
[[ -z "$(git status --porcelain)" ]] || fail 'Quedaron cambios locales; revisar el archivo Wrangler restaurado.'

printf '\nPASS: KAW-KIT-R06 quedó desplegado únicamente en Preview.\n'
printf 'App Preview: https://app.preview.intaprd.com\n'
printf 'Web Preview: https://preview.intaprd.com\n'
printf 'Origen App de Pages: %s\n' "$APP_ORIGIN"
printf 'Origen Web de Pages: %s\n' "$WEB_ORIGIN"
printf 'Respaldo y recibos locales de D1: %s\n' "$LOG"
printf 'Siguiente: QA autenticado de activación, onboarding, carpetas, inventario, patrocinio y KawMed nativo.\n'
