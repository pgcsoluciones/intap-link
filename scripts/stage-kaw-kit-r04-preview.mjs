import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

// KIT-R04. Stage uploads are separate from official Preview activation.
// Run the exact OPS revision via node --input-type=module - MODE REPO.
const candidate = 'd90396e6234ad6f55a13486bf9d60a2c7a5cd41a'
const tree = '804c1c150ad4e7661eee3b164e31c47bcd2a2fbd'
const baseline = 'a490149c-3035-45d5-acb7-7f22c303045e'
const baselineApp = 'https://bac95c3d.intap-web2.pages.dev'
const baselineWeb = 'https://46839bfa.intap-link.pages.dev'
const account = 'adf4d5ebb625fed2c32e38cef57a6319'
const worker = 'intap-api-preview'
const database = 'e9f46214-623f-48da-af13-74198e12b222'
const branch = 'kaw-kit-r04-d90396e6'
let recoveredApp
const remote = 'https://github.com/pgcsoluciones/intap-link.git'
const ref = 'refs/heads/feature/kaw-kit-001'
const appPreview = 'https://app.preview.intaprd.com'
const webPreview = 'https://preview.intaprd.com'
const moduleName = 'preview-frontdoor-entry.js'
const apiPayloadName = 'api-stage-payload.private.json'
const isVersionId = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value || '')
const check = (value, message) => { if (!value) throw new Error(message) }
const sha256 = value => createHash('sha256').update(value).digest('hex')

const settings = ['compatibility_date', 'compatibility_flags', 'limits', 'placement',
  'cache_options', 'usage_model', 'exports']
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value
const same = (first, second) => JSON.stringify(canonical(first ?? null)) === JSON.stringify(canonical(second ?? null))

function request(url, { token, upload } = {}) {
  const target = new URL(url)
  const method = upload ? 'POST' : 'GET'
  const operation = method + ' ' + target.host + target.pathname
  const args = ['--disable', '--silent', '--show-error', '--proto', '=https',
    '--connect-timeout', '10', '--max-time', upload ? '120' : '30',
    '--write-out', '\n%{http_code}']
  if (!upload) args.push('--retry', '1', '--retry-delay', '1', '--retry-max-time', '45')
  if (token) args.push('--config', '-')
  if (upload) args.push('--header', 'Content-Type: application/json', '--data-binary', '@' + apiPayloadName)
  args.push('--url', target.href)
  // Pass the credential through stdin, outside the command line and receipts.
  const result = spawnSync('curl', args, {
    cwd: upload, input: token ? 'header = "Authorization: Bearer ' + token + '"\n' : undefined,
    maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) {
    const reason = ({ 6: 'DNS', 7: 'conexión', 28: 'tiempo de espera', 35: 'TLS', 60: 'certificado' })[result.status]
    throw new Error(operation + ' falló (curl ' + (result.error?.code || result.status) + (reason ? ', ' + reason : '') + ').')
  }
  const status = Number(result.stdout.subarray(-3).toString())
  check(result.stdout.subarray(-4, -3).toString() === '\n' && status >= 100, 'Respuesta HTTP incompleta: ' + operation)
  return { status, body: result.stdout.subarray(0, -4) }
}

function findBuild(log) {
  check(existsSync(log), 'Falta el directorio de recibos del build local.')
  const completed = readdirSync(log, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('build-'))
    .map(entry => join(log, entry.name))
    .filter(path => existsSync(join(path, 'build.json')))
    .sort((a, b) => statSync(join(b, 'build.json')).mtimeMs - statSync(join(a, 'build.json')).mtimeMs)
  check(completed.length > 0, 'No se encontró un build local terminado para reanudar.')
  const path = completed[0]
  const fd = openSync(join(path, 'candidate.tar'), 'r')
  try {
    const archived = execFileSync('git', ['get-tar-commit-id'], { encoding: 'utf8', stdio: [fd, 'pipe', 'pipe'] }).trim()
    check(archived === candidate, 'El tar del build local corresponde a otro commit.')
  } finally {
    closeSync(fd)
  }
  return path
}

async function main() {
  const mode = process.argv[2]
  const activate = mode === '--activate-preview'
  const reconcile = mode === '--reconcile-worker' || activate
  const requestedVersion = reconcile ? process.argv[4] : undefined
  check((reconcile && process.argv.length === 5 && isVersionId(requestedVersion)) ||
    (process.argv.length === 4 && ['--check', '--stage', '--resume-stage', '--resume-worker'].includes(mode)),
  'Uso: node --input-type=module - MODO RUTA_REPO [VERSION para reconciliar o activar]')
  const workerOnly = mode === '--resume-worker' || reconcile
  const resume = mode === '--resume-stage' || workerOnly
  check(Number(process.versions.node.split('.')[0]) >= 20, 'Se requiere Node.js 20 o superior.')
  process.umask(0o077)
  process.env.WRANGLER_SEND_METRICS = 'false'
  process.env.CLOUDFLARE_ACCOUNT_ID = account
  const repo = resolve(process.argv[3])
  const log = join(homedir(), 'intap-release-logs', 'kawlink-kit-r04-' + candidate)
  const git = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
  const readReceipt = name => JSON.parse(readFileSync(join(log, name), 'utf8'))
  const save = (name, value) => writeFileSync(join(log, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  if (activate) {
    check(process.env.KAWLINK_R04_PREVIEW_AUTH === 'AUTORIZO KIT R04 PREVIEW OFICIAL', 'Falta autorización para activar Preview oficial.')
    check(!existsSync(join(log, 'activation-attempt.json')), 'Ya existe un intento de activación. Revisa tus recibos y el tráfico actual.')
    check(existsSync(join(log, 'stage-pass.json')), 'Falta el recibo Stage verificado.')
  }
  const verifyHead = () => check(git(['ls-remote', remote, ref]).split(/\s+/)[0] === candidate, 'Cambió la rama del PR.')
  const attempts = ['pages-attempt.json', 'api-attempt.json'].filter(name => existsSync(join(log, name)))
  verifyHead()
  const extractAssets = body => [...new Set(body.match(/\/assets\/index-[A-Za-z0-9_-]+\.(?:js|css)\b/g) || [])].sort()
  if (workerOnly) {
    const apiReceipts = ['api-attempt.json', 'api-upload.json', 'stage-pass.json']
    if (reconcile) {
      check(attempts.includes('api-attempt.json') && existsSync(join(log, 'api-upload.json')),
        'Faltan los recibos del intento y respuesta del Worker.')
      check(same(readReceipt('api-upload.json'), { candidate, staged: requestedVersion, baseline }),
        'El recibo de subida no corresponde a la versión solicitada.')
    } else {
      check(!apiReceipts.some(name => existsSync(join(log, name))),
        'Ya existe un intento o recibo del Worker. Revisa ' + log + ' antes de continuar.')
    }
    check(existsSync(join(log, 'pages-stage.json')) && attempts.includes('pages-attempt.json'),
      'Faltan los recibos de la App ya subida.')
  } else if (mode !== '--check') {
    check(attempts.length === 0, 'Ya existe un intento en Cloudflare. Revisa ' + log + ' antes de volver a ejecutar.')
  }

  const token = process.env.CLOUDFLARE_API_TOKEN || (() => {
    const installedWrangler = join(repo, 'node_modules', '.bin', 'wrangler')
    check(existsSync(installedWrangler), 'Falta Wrangler en el checkout autenticado de KIT.')
    execFileSync(installedWrangler, ['whoami'], { cwd: repo, stdio: 'pipe' })
    const paths = ['Library/Preferences/.wrangler/config/default.toml', '.wrangler/config/default.toml',
      '.config/.wrangler/config/default.toml'].map(path => join(homedir(), path)).filter(existsSync)
    check(paths.length === 1, 'No se encontró una única sesión local de Wrangler.')
    return readFileSync(paths[0], 'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1]
  })()
  check(/^[A-Za-z0-9._~+/=-]+$/.test(token || ''), 'Sesión de Cloudflare no disponible o inválida.')
  const apiResponse = (path, upload) => {
    check(!reconcile || !upload, 'La conciliación del Worker solo admite consultas GET.')
    const { status, body } = request('https://api.cloudflare.com/client/v4/accounts/' + account + path, { token, upload })
    let payload
    try { payload = JSON.parse(body) } catch {}
    if (status < 200 || status >= 300 || payload?.success !== true) {
      const codes = Array.isArray(payload?.errors) ? payload.errors.map(error => Number(error.code)).filter(Number.isInteger) : []
      throw Object.assign(new Error('Cloudflare HTTP ' + status + ' ' + path + ' códigos ' + JSON.stringify(codes)), {
        httpStatus: status, codes,
      })
    }
    return payload
  }
  const api = (path, upload) => apiResponse(path, upload).result
  const versionsPath = '/workers/workers/' + worker + '/versions'
  const version = id => api(versionsPath + '/' + id + '?include=modules')
  const missingVersion = error => error.httpStatus === 404 && error.codes.includes(10071)
  async function reconcileVersion(id) {
    for (const delay of [0, 1500, 3000]) {
      if (delay) await wait(delay)
      try { return version(id) } catch (error) {
        if (!missingVersion(error)) throw error
      }
    }
    try {
      const latest = version('latest')
      if (latest?.id === id) return latest
    } catch (error) {
      if (!missingVersion(error)) throw error
    }
    let found
    try {
      found = api('/workers/scripts/' + worker + '/versions/' + id)
    } catch (error) {
      if (error.httpStatus !== 404) throw error
    }
    check(found?.id === id, 'Cloudflare aún no devuelve la versión ' + id + ' en ninguna consulta por ID.')
    throw new Error('Cloudflare reconoce la versión ' + id + ' y aún no devuelve sus módulos. Falta verificar el SHA-256 remoto.')
  }
  function activeVersion() {
    const { deployments } = api('/workers/scripts/' + worker + '/deployments')
    const versions = deployments?.[0]?.versions
    check(versions?.length === 1 && Number(versions[0].percentage) === 100, 'Preview no tiene una sola versión activa al 100 %.')
    return versions[0].version_id
  }
  const fetchBytes = (origin, path) => {
    const { status, body } = request(new URL(path, origin))
    check(status >= 200 && status < 300, 'HTTP ' + status + ' al verificar ' + origin + path)
    return body
  }
  check(activeVersion() === baseline, 'Cambió la versión activa de Preview. Reconciliar antes de subir.')
  const previous = version(baseline)
  const bindings = new Map(previous.bindings?.map(binding => [binding.name, binding]))
  check(previous.id === baseline && previous.modules?.length === 1 && bindings.size === 39 &&
    bindings.get('ENVIRONMENT')?.text === 'preview' &&
    bindings.get('DB')?.id === database && bindings.get('BUCKET')?.bucket_name === 'intap-r2-preview' &&
    bindings.get('APP_PAGES_ORIGIN')?.text === baselineApp && bindings.get('WEB_PAGES_ORIGIN')?.text === baselineWeb,
  'La configuración de la versión activa difiere del Preview KIT-R01.')
  const officialAssets = extractAssets(fetchBytes(appPreview, '/admin/login').toString('utf8'))
  check(officialAssets.length > 0 && same(officialAssets, extractAssets(fetchBytes(baselineApp, '/admin/login').toString('utf8'))), 'El dominio oficial no sirve el bundle de la versión base.')
  if (!reconcile) {
    const pages = api('/pages/projects/intap-web2')
    check(pages.name === 'intap-web2' && pages.production_branch && pages.production_branch !== branch, 'Destino App Pages no confirmado como Preview.')
  }
  if (mode === '--check') {
    console.log(JSON.stringify({
      result: 'KAWLINK_KIT_R04_PREFLIGHT_PASS', candidate, active: baseline,
      appOrigin: baselineApp, webOrigin: baselineWeb, attempts, stageReady: attempts.length === 0,
    }, null, 2))
    return
  }

  if (!resume) git(['fetch', '--no-tags', remote, candidate])
  check(git(['rev-parse', candidate + '^{tree}']) === tree, 'El árbol del commit no corresponde al código validado.')
  if (!resume) mkdirSync(log, { recursive: true })
  const build = resume ? findBuild(log) : mkdtempSync(join(log, 'build-'))
  const source = join(build, 'source')
  const wrangler = join(source, 'node_modules', '.bin', 'wrangler')
  const modulePath = join(build, moduleName)
  const buildReceipt = join(build, 'build.json')
  console.log('CANDIDATE=' + candidate)
  console.log('RECIBOS=' + log)
  if (!resume) {
    mkdirSync(source)
    const run = (command, args) => execFileSync(command, args, { cwd: source, stdio: 'inherit' })
    console.log('Compilando App y Worker desde el commit publicado.')
    const archive = join(build, 'candidate.tar')
    git(['archive', '--format=tar', '-o', archive, candidate])
    run('tar', ['-xf', archive])
    run('npm', ['ci', '--no-audit', '--no-fund'])
    run('npm', ['run', 'build:preview', '-w', 'app'])
    run(join(source, 'node_modules', '.bin', 'esbuild'), ['api/src/preview-frontdoor-entry.ts',
      '--bundle', '--platform=browser', '--format=esm', '--target=es2022', '--external:cloudflare:*',
      '--outfile=' + modulePath])
  }
  const moduleBytes = readFileSync(modulePath)
  check(sha256(moduleBytes) === sha256(Buffer.from(previous.modules[0].content_base64, 'base64')), 'R04 debe conservar exactamente el módulo API de R03.')
  const moduleSha256 = sha256(moduleBytes)
  const html = readFileSync(join(source, 'app', 'dist', 'index.html'), 'utf8')
  const assets = Object.fromEntries(extractAssets(html).map(path => [
    path, sha256(readFileSync(join(source, 'app', 'dist', path.slice(1)))),
  ]))
  check(Object.keys(assets).some(path => path.endsWith('.js')), 'Falta el bundle de App.')
  const local = { candidate, moduleSha256, assets }
  if (resume) {
    check(same(JSON.parse(readFileSync(buildReceipt, 'utf8')), local), 'El build local no coincide con su recibo.')
    console.log('Build local recuperado y verificado.')
  } else {
    writeFileSync(buildReceipt, JSON.stringify(local, null, 2) + '\n', { flag: 'wx' })
  }
  let appOrigin
  if (workerOnly) {
    recoveredApp = readReceipt('pages-stage.json').appOrigin
    check(/^https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev$/.test(recoveredApp), 'Origen Pages inválido.')
    check(same(readReceipt('pages-attempt.json'), { candidate, branch }),
      'El intento de Pages corresponde a otra rama o candidato.')
    check(same(readReceipt('pages-stage.json'), { candidate, appOrigin: recoveredApp, assets }),
      'El recibo de Pages no coincide con el origen y los hashes esperados.')
    if (!reconcile) {
      const endpoint = '/pages/projects/intap-web2/deployments'
      let recorded
      // This is the pagination pattern used by the existing release runners.
      for (let page = 1; page <= 25; page++) {
        const { result: deployments, result_info: info } = apiResponse(page === 1 ? endpoint : endpoint + '?page=' + page)
        check(Array.isArray(deployments), 'Lista de deployments de Pages inválida.')
        recorded = deployments.find(deployment => deployment.url?.replace(/\/$/, '') === recoveredApp)
        if (recorded || !deployments.length || (Number.isInteger(info?.total_pages) && page >= info.total_pages)) break
      }
      const trigger = recorded?.deployment_trigger?.metadata
      check(recorded?.environment === 'preview' && recorded.latest_stage?.status === 'success' &&
        trigger?.branch === branch && trigger.commit_hash === candidate,
      'Cloudflare no confirma el deployment Pages de Preview para este candidato.')
    }
    appOrigin = recoveredApp
  } else {
    check(existsSync(wrangler), 'Falta Wrangler en el build local.')
    verifyHead()
    check(activeVersion() === baseline, 'Cambió Preview antes de subir Pages.')
    console.log('Subiendo App al proyecto Pages de Preview.')
    save('pages-attempt.json', { candidate, branch })
    const pagesUpload = spawnSync(wrangler, ['pages', 'deploy', 'app/dist', '--project-name', 'intap-web2',
      '--branch', branch, '--commit-hash', candidate, '--commit-dirty=true'],
    { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 })
    const pagesLog = (pagesUpload.stdout || '') + '\n' + (pagesUpload.stderr || '')
    writeFileSync(join(log, 'pages-upload.private.log'), pagesLog, { flag: 'wx' })
    check(!pagesUpload.error && pagesUpload.status === 0, 'Subida Pages sin confirmar. Revisa el intento en Cloudflare.')
    appOrigin = pagesLog.match(/https:\/\/[a-f0-9]{8}\.intap-web2\.pages\.dev\b/)?.[0]
    check(appOrigin, 'Falta la URL inmutable de Pages. Revisa el intento en Cloudflare.')
    save('pages-stage.json', { candidate, appOrigin, assets })
  }
  const verifyApp = () => {
    const routes = workerOnly ? ['/admin/login', '/superadmin/products'] : ['/admin/login']
    for (const path of routes) {
      check(same(extractAssets(fetchBytes(appOrigin, path).toString('utf8')), Object.keys(assets)),
        'Las referencias del App Preview no corresponden al build en ' + path + '.')
    }
    for (const [asset, expected] of Object.entries(assets)) {
      check(sha256(fetchBytes(appOrigin, asset)) === expected, 'Bytes inesperados de App Pages: ' + asset)
    }
    console.log('APP_ORIGIN=' + appOrigin)
  }
  if (!reconcile) verifyApp()

  verifyHead()
  check(activeVersion() === baseline, 'Cambió Preview antes de subir la versión del Worker.')
  let uploadedId
  if (reconcile) {
    const requestBody = readFileSync(join(build, apiPayloadName))
    check(same(readReceipt('api-attempt.json'), {
      candidate, baseline, appOrigin, moduleSha256, payloadSha256: sha256(requestBody),
    }), 'El intento guardado no coincide con el candidato, la App y los bytes locales.')
    uploadedId = requestedVersion
    console.log('Verificando versión de Worker ya registrada: ' + uploadedId)
  } else {
    const payload = {
      main_module: moduleName,
      modules: [{
        name: moduleName,
        content_type: 'application/javascript+module',
        content_base64: moduleBytes.toString('base64'),
      }],
      bindings: previous.bindings.map(binding => binding.name === 'APP_PAGES_ORIGIN'
        ? { name: binding.name, type: 'plain_text', text: appOrigin }
        : { name: binding.name, type: 'inherit', version_id: baseline }),
      annotations: { 'workers/tag': candidate, 'workers/message': 'KAWLINK KIT-R04 Preview stage' },
      compatibility_flags: previous.compatibility_flags || [],
    }
    for (const key of settings) {
      if (key !== 'compatibility_flags' && previous[key] !== undefined) payload[key] = previous[key]
    }
    const requestBody = JSON.stringify(payload)
    writeFileSync(join(build, apiPayloadName), requestBody, { flag: 'wx', mode: 0o600 })
    console.log('Subiendo versión del Worker para preparar Preview.')
    save('api-attempt.json', { candidate, baseline, appOrigin, moduleSha256, payloadSha256: sha256(requestBody) })
    const uploaded = api(versionsPath + '?deploy=false', build)
    check(isVersionId(uploaded?.id) && uploaded.id !== baseline, 'Subida API sin identificador nuevo.')
    uploadedId = uploaded.id
    save('api-upload.json', { candidate, staged: uploadedId, baseline })
  }
  const staged = reconcile ? await reconcileVersion(uploadedId) : version(uploadedId)
  check(staged.id === uploadedId && staged.annotations?.['workers/tag'] === candidate &&
    staged.main_module === moduleName && staged.modules?.length === 1 &&
    staged.modules[0].name === moduleName &&
    sha256(Buffer.from(staged.modules[0].content_base64, 'base64')) === moduleSha256,
  'Los bytes o la etiqueta del Worker preparado no coinciden.')
  for (const key of settings) {
    const defaultValue = key === 'compatibility_flags' ? [] : null
    check(same(previous[key] ?? defaultValue, staged[key] ?? defaultValue), 'Cambió la configuración del Worker: ' + key)
  }
  const actual = new Map(staged.bindings?.map(binding => [binding.name, binding]))
  check(staged.bindings?.length === bindings.size && actual.size === bindings.size, 'Cambió la cantidad de bindings.')
  for (const [name, binding] of bindings) {
    const expected = name === 'APP_PAGES_ORIGIN' ? { ...binding, text: appOrigin } : binding
    check(same(expected, actual.get(name)), 'Binding inesperado: ' + name)
  }
  if (reconcile) {
    console.log('Versión remota verificada: ' + uploadedId)
    verifyApp()
  }
  check(activeVersion() === baseline, 'El tráfico cambió durante la preparación.')
  check(same(extractAssets(fetchBytes(appPreview, '/admin/login').toString('utf8')), officialAssets),
    'Cambió el App oficial durante la preparación.')
  const receipt = {
    result: 'KAWLINK_KIT_R04_STAGE_PASS', candidate, staged: uploadedId, rollback: baseline,
    appOrigin, webOrigin: baselineWeb, moduleSha256, assets, bindings: actual.size,
  }
  if (reconcile && existsSync(join(log, 'stage-pass.json'))) {
    check(same(readReceipt('stage-pass.json'), receipt), 'El recibo Stage existente difiere de la verificación actual.')
  } else {
    save('stage-pass.json', receipt)
  }
  if (activate) {
    const config = 'api/wrangler.preview.toml'
    check(git(['show', candidate + ':' + config]) === readFileSync(join(source, config), 'utf8').trim(),
      'La configuración Preview del candidato difiere del archivo archivado.')
    check(existsSync(wrangler), 'Falta Wrangler en el build verificado.')
    const webAssets = extractAssets(fetchBytes(webPreview, '/').toString('utf8'))
    check(webAssets.length > 0, 'Faltan referencias de Web Preview oficial.')
    const webHashes = Object.fromEntries(webAssets.map(path => [path, sha256(fetchBytes(webPreview, path))]))
    verifyHead()
    check(activeVersion() === baseline, 'Cambió Preview antes de activar R04.')
    save('activation-attempt.json', { candidate, staged: uploadedId, rollback: baseline, appOrigin, webOrigin: baselineWeb })
    console.log('Activando exclusivamente intap-api-preview al 100 %.')
    const deploy = spawnSync(wrangler, ['versions', 'deploy', uploadedId + '@100%', '--name', worker,
      '--config', config, '--yes'], { cwd: source, stdio: 'inherit', timeout: 120000 })
    check(!deploy.error && deploy.status === 0, 'Activación sin confirmar. Revisa el tráfico antes de repetir cualquier operación.')
    let active
    for (const delay of [0, 1500, 3000, 5000]) {
      if (delay) await wait(delay)
      active = activeVersion()
      if (active !== baseline) break
    }
    check(active === uploadedId, 'Cloudflare no confirma R04 activo al 100 %. Revisa el intento registrado.')
    for (const path of ['/admin/login', '/superadmin/products']) {
      let matched = false
      for (const delay of [0, 2000, 4000, 8000, 15000, 30000]) {
        if (delay) await wait(delay)
        if (same(extractAssets(fetchBytes(appPreview, path).toString('utf8')), Object.keys(assets))) { matched = true; break }
      }
      check(matched,
        'La App oficial no devuelve los bundles de R04 en ' + path + '.')
    }
    for (const [path, hash] of Object.entries(assets)) {
      check(sha256(fetchBytes(appPreview, path)) === hash, 'Hash distinto en App oficial: ' + path)
    }
    check(same(extractAssets(fetchBytes(webPreview, '/').toString('utf8')), webAssets),
      'Cambiaron las referencias de Web Preview oficial.')
    for (const [path, hash] of Object.entries(webHashes)) {
      check(sha256(fetchBytes(webPreview, path)) === hash, 'Hash distinto en Web Preview oficial: ' + path)
    }
    const activated = { ...receipt, result: 'KAWLINK_KIT_R04_PREVIEW_PASS', active, webAssets: webHashes }
    save('activation-pass.json', activated)
    console.log(JSON.stringify(activated, null, 2))
    return
  }
  console.log(JSON.stringify(receipt, null, 2))
}

main().catch(error => {
  // No imprimir respuestas privadas, credenciales ni stderr de autenticación.
  console.error('BLOCKED: ' + (error.status !== undefined ? 'Falló un comando local (' + error.status + ').' : error.message))
  process.exitCode = 1
})
