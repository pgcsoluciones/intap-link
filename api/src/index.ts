import { activatorAccessPath, activatorTarget } from '../../shared/commercial-activator-access'
import { commercialBlock, commerciallyBlocked } from './commercial-activation-guard'
import { independentModalityConflict, INDEPENDENT_MODALITY_CONFLICT_SQL, LINK_MODALITY_CONFLICT } from './link-activation-modality'
import { resolveOwnedSponsoredProfile } from './sponsored-profile-scope'
import { sponsoredMultiProfileAccess } from './sponsored-multiprofile-access'
import { baseKitRecords } from './base-kit-records'
import { registerArtifactFolderRoutes } from './artifact-folders'
import { registerCommercialEnablementRoutes } from './commercial-enablement'
import { kitRedirectPath, isKitDestination, parseKitPublicCode, kitBaseLinks } from './kit-destinations'
import { readIntapSelection, matchesActiveIntapTab, resolveClassicEditorProfile } from './intap-active-account'
import { registerLinkReviewRoutes } from './reviews/link-adapter'
import { registerSponsoredReviewRoutes } from './reviews/sponsored-adapter'
import { registerMedicalProfileRoutes } from './routes/medical-profile'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { getCookie } from 'hono/cookie'
import { getEntitlements, getRetentionStatus, logPlanEvent } from './engine/entitlements'
import { checkPlanLimit } from './lib/plan-enforcement'
import { sendMagicLinkEmail } from './lib/email'
import { requireSuperAdmin, logAdminAction } from './lib/admin-auth'
import type { AdminRole } from './lib/admin-auth'
import { buildScopedCookie, cookieNames, isPreviewEnvironment } from './lib/cookies'
import { finalizeFreeDemoClaimToVerifiedUser, freeDemoClaimCookie, getActiveFreeDemoClaim } from './free-demo-claim-core'
import { applyFreeDemoDelegation, freeDemoDelegationError } from './lib/free-demo-delegation'
import { registerDemoViralRoutes } from './routes/demo-viral'
import { registerDemoAiRoutes } from './routes/demo-ai'
import {
  ARTIFACT_PRODUCT_TYPES,
  generateHumanCode,
  hashActivationCode,
  isActivationCodeShape,
  isPublicCodeShape,
  normalizeActivationCode,
  publicArtifactUrl,
  physicalArtifactCode,
} from './artifacts'

type Bindings = {
  DB: D1Database
  AGENTS_DB: D1Database
  BUCKET: R2Bucket
  RESEND_API_KEY: string
  RESEND_FROM: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  TURNSTILE_SECRET: string
  API_URL: string
  WEB_URL?: string
  APP_URL: string
  ENVIRONMENT: string
  COMMERCIAL_GATE_ENFORCED?: string
  ADMIN_EMAILS: string
  ADMIN_API_KEY: string
}

type Variables = {
  userId: string
  adminUserId: string
  adminRole: AdminRole
  freeDemoId: string
  freeDemoProfileId: string
  freeDemoActorUserId: string
  freeDemoDelegated: boolean
}

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

// ─── CORS — credentials-aware ─────────────────────────────────────────────

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false
  const exact = [
    'https://intaprd.com',
    'https://www.intaprd.com',
    'https://fix-special-profiles-templat.intap-link.pages.dev',
    'http://localhost:5173',
    'http://localhost:4173',
  ]
  if (exact.includes(origin)) return true
  try {
    const u = new URL(origin)
    return (
      u.protocol === 'https:' &&
      (
        u.hostname === 'intaprd.com' ||
        u.hostname.endsWith('.intaprd.com') ||
        u.hostname === 'kawvoia.com' ||
        u.hostname.endsWith('.kawvoia.com') ||
        u.hostname === 'argenisgrullon.com' ||
        u.hostname.endsWith('.argenisgrullon.com') ||
        u.hostname === 'alestilodeargenis.com' ||
        u.hostname.endsWith('.alestilodeargenis.com') ||
        u.hostname === 'intap-link.pages.dev' ||
        u.hostname.endsWith('.intap-link.pages.dev') ||
        u.hostname === 'intap-web2.pages.dev' ||
        u.hostname.endsWith('.intap-web2.pages.dev')
      )
    )
  } catch { return false }
}

app.use('*', cors({
  origin: (origin) => isAllowedOrigin(origin) ? origin : '',
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Kawvo-Free-Demo-Id', 'X-Intap-Account-Tab', 'X-KawMed-Delegate'],
  credentials: true,
  maxAge: 86400,
}))
app.options('*', (c) => c.body(null, 204))

app.use('/api/v1/me/*', async (c:any,next:any) => {
  const delegated=String(c.req.header('X-Kawvo-Free-Demo-Id')||'').trim()
  if(!delegated)return next()
  const path=String(c.req.path||'')
  const blocked=[
    '/api/v1/me/account',
    '/api/v1/me/artifacts',
    '/api/v1/me/commercial-enablement',
    '/api/v1/me/team',
    '/api/v1/me/sponsored',
    '/api/v1/me/support',
    '/api/v1/me/ai-profile-assistant',
    '/api/v1/me/products',
    '/api/v1/me/push',
    '/api/v1/me/profile/exit',
    '/api/v1/me/profile/claim',
  ]
  if(blocked.some(prefix=>path===prefix||path.startsWith(prefix+'/'))){
    return c.json({ok:false,error:'Esta función pertenece a la cuenta del propietario y no está disponible durante la administración Demo.',code:'free_demo_owner_only'},403)
  }
  await next()
})

/**
 * One active account per authenticated INTAP operator session.
 * This is an extra permission boundary in addition to the per-profile DB
 * checks inside each route. Other users keep their existing behavior.
 */
const enforceIntapMedicalSelection=async(c:any,next:any)=>{
  // Public owner-context resolves the exact slug and verifies ownership itself.
  // The public URL has no ?scope; do not reject sponsor Master before lookup.
  if(String(c.req.path||'').endsWith('/appointments/public-context'))return next()
  const sessionRaw=parseCookie(String(c.req.header('Cookie')||''),cookieNames(c.env).session)
  if(!sessionRaw)return next() // endpoint's own auth returns 401
  const hash=await sha256Hex(sessionRaw)
  const row=await c.env.DB.prepare(`SELECT u.email FROM auth_sessions a JOIN users u ON u.id=a.user_id
    WHERE a.session_hash=? AND a.expires_at>datetime('now') AND a.revoked_at IS NULL LIMIT 1`).bind(hash).first()
  if(String((row as any)?.email||'').trim().toLowerCase()!=='intapcard@gmail.com')return next()
  const active=await readIntapSelection(c)
  const required=String(c.req.query('scope')||'')==='sponsor_master'?'medical_master':'medical'
  if(!active||active.kind!==required)return c.json({ok:false,error:'Esta no es la cuenta activa. Selecciónala desde Multicuenta.',code:'intap_account_not_selected'},403)
  if(!matchesActiveIntapTab(c,active))return c.json({ok:false,error:'Esta pestaña ya no administra la cuenta activa. Vuelve a elegirla desde Multicuenta.',code:'intap_account_tab_stale'},409)
  await next()
}
app.use('/api/v1/me/medical-profile',enforceIntapMedicalSelection)
app.use('/api/v1/me/medical-profile/*',enforceIntapMedicalSelection)
const enforceIntapSponsoredSelection=async(c:any,next:any)=>{
  // New claims authenticate and verify identity in the canonical handler. They do not edit an existing account.
  if(c.req.method==='POST'&&String(c.req.path||'')==='/api/v1/me/sponsored-profile/claim')return next()
  // Public owner controls authenticate then verify the exact public username in D1.
  if(String(c.req.path||'').endsWith('/appointments/public-context'))return next()
  const raw=parseCookie(String(c.req.header('Cookie')||''),cookieNames(c.env).session)
  if(!raw)return next()
  const row=await c.env.DB.prepare(`SELECT u.email FROM auth_sessions a JOIN users u ON u.id=a.user_id
    WHERE a.session_hash=? AND a.expires_at>datetime('now') AND a.revoked_at IS NULL LIMIT 1`).bind(await sha256Hex(raw)).first()
  if(String((row as any)?.email||'').trim().toLowerCase()!=='intapcard@gmail.com')return next()
  const active=await readIntapSelection(c)
  const required=String(c.req.query('scope')||'')==='master'?'sponsor':'sponsored'
  if(!active||active.kind!==required)return c.json({ok:false,error:'Selecciona la cuenta correspondiente desde Multicuenta.',code:'intap_account_not_selected'},403)
  if(!matchesActiveIntapTab(c,active))return c.json({ok:false,error:'Esta pestaña ya no administra esta cuenta.',code:'intap_account_tab_stale'},409)
  if(required==='sponsored'){
    const id=String(c.req.query('profile_id')||'')
    if(id&&id!==active.id)return c.json({ok:false,error:'El perfil solicitado no es la cuenta activa.'},403)
  }
  await next()
}
app.use('/api/v1/me/sponsored-profile',enforceIntapSponsoredSelection)
app.use('/api/v1/me/sponsored-profile/*',enforceIntapSponsoredSelection)
app.use('/api/v1/sponsor/*',async(c:any,next:any)=>{
  const path=String(c.req.path||'')
  if(path==='/api/v1/sponsor/context'||path==='/api/v1/sponsor/accounts')return next()
  const raw=parseCookie(String(c.req.header('Cookie')||''),cookieNames(c.env).session)
  if(!raw)return next()
  const row=await c.env.DB.prepare(`SELECT u.email FROM auth_sessions a JOIN users u ON u.id=a.user_id
    WHERE a.session_hash=? AND a.expires_at>datetime('now') AND a.revoked_at IS NULL LIMIT 1`).bind(await sha256Hex(raw)).first()
  if(String((row as any)?.email||'').trim().toLowerCase()!=='intapcard@gmail.com')return next()
  const active=await readIntapSelection(c)
  const required=path.startsWith('/api/v1/sponsor/kawmed')?'medical_master':'sponsor'
  const shared=path.startsWith('/api/v1/sponsor/settings')||path.startsWith('/api/v1/sponsor/media')
  if(!active||(!shared&&active.kind!==required)||(shared&&!['sponsor','medical_master'].includes(active.kind)))
    return c.json({ok:false,error:'Este patrocinador no es la cuenta activa.',code:'intap_account_not_selected'},403)
  if(!matchesActiveIntapTab(c,active))return c.json({ok:false,error:'Cambia de cuenta desde Multicuenta antes de continuar.',code:'intap_account_tab_stale'},409)
  await next()
})

// Classic Free/Link editor requests from another tab must not mutate the
// operator's profile while a sponsor or medical identity is selected.
app.use('/api/v1/me/*',async(c:any,next:any)=>{
  const path=String(c.req.path||'')
  const classicPrefixes=['/api/v1/me/profile','/api/v1/me/contact','/api/v1/me/links',
    '/api/v1/me/faqs','/api/v1/me/products','/api/v1/me/videos',
    '/api/v1/me/gallery','/api/v1/me/free']
  if(!classicPrefixes.some(prefix=>path===prefix||path.startsWith(prefix+'/')))return next()
  // In Production, App fetches account selection from api.intaprd.com and
  // that selection cookie is intentionally host-only. Browser document/iframe
  // previews still link to app.intaprd.com/api/... and carry no tab header.
  // Redirect ONLY the GET HTML navigation to the existing canonical API host;
  // the destination still checks login, selected profile ID, slug and owner.
  // Avoid widening the cookie scope or bypassing multicuenta authorization.
  if(c.req.method==='GET'&&path.startsWith('/api/v1/me/free/profile-preview/')
    &&String(c.env.ENVIRONMENT||'').toLowerCase()==='production'
    &&String(c.req.header('Accept')||'').includes('text/html')){
    const requested=new URL(c.req.url)
    if(requested.hostname==='app.intaprd.com'){
      return c.redirect('https://api.intaprd.com'+requested.pathname+requested.search,302)
    }
  }
  // Like sponsored and KawMed, public owner-context is a read-only GET from
  // the public Web origin, which has no App tab token. Its endpoint authenticates
  // the session and checks the exact selected Free profile in D1.
  // Never exempt edits, appointment mutations, or other Free API routes.
  if(c.req.method==='GET'&&path==='/api/v1/me/free/appointments/public-context')return next()
  const raw=parseCookie(String(c.req.header('Cookie')||''),cookieNames(c.env).session)
  if(!raw)return next()
  const row=await c.env.DB.prepare(`SELECT u.email FROM auth_sessions a JOIN users u ON u.id=a.user_id
    WHERE a.session_hash=? AND a.expires_at>datetime('now') AND a.revoked_at IS NULL LIMIT 1`).bind(await sha256Hex(raw)).first()
  if(String((row as any)?.email||'').trim().toLowerCase()!=='intapcard@gmail.com')return next()
  const active=await readIntapSelection(c)
  if(!active||!['free','paid'].includes(active.kind)){
    // A browser preview navigation cannot fix an inactive account by itself.
    // Send the user to the explicit selector, never disclose another profile.
    const previewNavigation=c.req.method==='GET'&&path.startsWith('/api/v1/me/free/profile-preview/')
      &&String(c.req.header('Accept')||'').includes('text/html')
    if(previewNavigation)return c.redirect('/admin/accounts',302)
    return c.json({ok:false,error:'La cuenta Free o Link no está activa. Selecciónala desde Multicuenta.',code:'intap_account_not_selected'},403)
  }
  // Navigating an <a> or <iframe> to the draft Free preview is a browser
  // document request, not a fetch: browsers cannot add X-Intap-Account-Tab.
  // Permit ONLY this read-only GET after verifying the selected profile ID
  // against the requested slug. All edits still require the matching tab token.
  const freePreviewPrefix='/api/v1/me/free/profile-preview/'
  if(c.req.method==='GET'&&path.startsWith(freePreviewPrefix)){
    const slug=path.slice(freePreviewPrefix.length)
    if(!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug))return c.json({ok:false,error:'Identificador de perfil no válido.'},400)
    const owned=await c.env.DB.prepare('SELECT id FROM profiles WHERE id=? AND lower(slug)=lower(?) LIMIT 1')
      .bind(active.id,slug).first()
    if(!owned)return c.json({ok:false,error:'La vista previa no corresponde a la cuenta Free/Link activa.',code:'intap_account_not_selected'},403)
    const presented=String(c.req.header('X-Intap-Account-Tab')||'').trim()
    if(presented&&!matchesActiveIntapTab(c,active))
      return c.json({ok:false,error:'Esta pestaña ya no administra esta cuenta.',code:'intap_account_tab_stale'},409)
    return next()
  }
  if(!matchesActiveIntapTab(c,active))return c.json({ok:false,error:'Esta pestaña ya no administra la cuenta Free/Link seleccionada.',code:'intap_account_tab_stale'},409)
  await next()
})

registerDemoViralRoutes(app)
registerDemoAiRoutes(app)


app.use('/api/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate, private, max-age=0')
  c.header('Pragma', 'no-cache')
  c.header('Vary', 'Cookie, Origin')
})

// Global error handler
app.onError((err, c) => {
  console.error('[onError]', err)
  return c.json({ ok: false, error: 'Internal server error' }, 500)
})

// ─── Auth Helpers ─────────────────────────────────────────────────────────

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

function generateToken(bytes = 32): string {
  const array = new Uint8Array(bytes)
  crypto.getRandomValues(array)
  return Array.from(array).map(b => b.toString(16).padStart(2, '0')).join('')
}

function parseCookie(header: string, name: string): string | null {
  const match = header.match(new RegExp(`(?:^|;\\s*)${encodeURIComponent(name)}=([^;]*)`))
  if (match) return decodeURIComponent(match[1])
  // Also try unencoded name
  const match2 = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return match2 ? decodeURIComponent(match2[1]) : null
}

function buildSessionCookie(value: string, c: any, maxAge: number): string {
  return buildScopedCookie(c.env, configuredAppUrl(c), cookieNames(c.env).session, value, maxAge)
}

function configuredAppUrl(c: any): string {
  const fallback = isPreviewEnvironment(c.env)
    ? 'https://app.preview.intaprd.com'
    : 'https://app.intaprd.com'
  return String(c.env.APP_URL || fallback).replace(/\/$/, '')
}

// ─── Middlewares ──────────────────────────────────────────────────────────

const requireAdmin = async (c: any, next: any) => {
  // 1) Validar que hay sesión activa
  const cookieHeader = c.req.header('Cookie') || ''
  const rawSession = parseCookie(cookieHeader, cookieNames(c.env).session)
  if (!rawSession) return c.json({ ok: false, error: 'Unauthorized' }, 401)

  const sessionHash = await sha256Hex(rawSession)
  const session = await c.env.DB.prepare(
    `SELECT user_id FROM auth_sessions
     WHERE session_hash = ? AND expires_at > datetime('now') AND revoked_at IS NULL
     LIMIT 1`
  ).bind(sessionHash).first()
  if (!session) return c.json({ ok: false, error: 'Unauthorized' }, 401)

  // 2) Obtener email del usuario
  const userRow = await c.env.DB.prepare(
    `SELECT email FROM users WHERE id = ? LIMIT 1`
  ).bind((session as any).user_id).first()
  if (!userRow) return c.json({ ok: false, error: 'Unauthorized' }, 401)

  // 3) Validar contra ADMIN_EMAILS (coma-separado, case-insensitive)
  const adminEmailsRaw: string = c.env.ADMIN_EMAILS || ''
  const adminList = adminEmailsRaw
    .split(',')
    .map((e: string) => e.trim().toLowerCase())
    .filter(Boolean)
  if (adminList.length === 0) return c.json({ ok: false, error: 'Forbidden' }, 403)

  const userEmail = String((userRow as any).email || '').trim().toLowerCase()
  if (!adminList.includes(userEmail)) return c.json({ ok: false, error: 'Forbidden' }, 403)

  c.set('adminUserId', String((session as any).user_id))
  await next()
}

const requireAuth = async (c: any, next: any) => {
  const cookieHeader = c.req.header('Cookie') || ''
  const rawSession = parseCookie(cookieHeader, cookieNames(c.env).session)
  if (!rawSession) return c.json({ ok: false, error: 'Unauthorized' }, 401)

  const sessionHash = await sha256Hex(rawSession)
  const session = await c.env.DB.prepare(
    `SELECT id, user_id FROM auth_sessions
     WHERE session_hash = ? AND expires_at > datetime('now') AND revoked_at IS NULL
     LIMIT 1`
  ).bind(sessionHash).first()

  if (!session) return c.json({ ok: false, error: 'Unauthorized' }, 401)

  const actorUserId=String((session as any).user_id||'')
  let effectiveUserId=actorUserId
  try{
    effectiveUserId=await applyFreeDemoDelegation(c,actorUserId)
  }catch(error){
    return freeDemoDelegationError(c,error)
  }
  c.set('userId', effectiveUserId)
  await next()

  // Update last_seen_at non-blocking after response
  c.env.DB.prepare(`UPDATE auth_sessions SET last_seen_at = datetime('now') WHERE id = ?`)
    .bind((session as any).id)
    .run()
    .catch(() => { })
}

const ACTIVATION_INTENT_MAX_AGE = 15 * 60

function buildActivationIntentCookie(value: string, c: any, maxAge: number): string {
  return buildScopedCookie(c.env, configuredAppUrl(c), cookieNames(c.env).activationIntent, value, maxAge)
}

function clearActivationIntentCookie(c: any): string {
  return buildActivationIntentCookie('', c, 0)
}

async function hasPendingActivationIntent(c: any): Promise<boolean> {
  const rawIntent = parseCookie(c.req.header('Cookie') || '', cookieNames(c.env).activationIntent)
  if (!rawIntent) return false
  const intentHash = await sha256Hex(rawIntent)
  const row = await c.env.DB.prepare(
    `SELECT i.id
       FROM artifact_activation_intents i
       JOIN artifact_activation_codes ac ON ac.id = i.activation_code_id
       JOIN intap_artifacts a ON a.id = i.artifact_id
      WHERE i.intent_hash = ?
        AND i.status = 'active'
        AND i.revoked_at IS NULL
        AND i.expires_at > datetime('now')
        AND ac.status = 'active'
        AND (ac.expires_at IS NULL OR ac.expires_at > datetime('now'))
        AND a.owner_user_id IS NULL
        AND a.status IN ('available', 'unassigned')
      LIMIT 1`
  ).bind(intentHash).first()
  return !!row
}

// ─── Routes ───────────────────────────────────────────────────────────────

app.get('/api/health', (c) => c.json({
  ok: true,
  status: 'healthy',
  environment: (c.env as any).ENVIRONMENT || 'unknown',
  worker: (c.env as any).WORKER_NAME || 'intap-api',
  apiUrl: (c.env as any).API_URL || null,
}))

// ─── Magic Link ───────────────────────────────────────────────────────────

app.post('/api/v1/auth/magic-link/start', async (c) => {
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const email = String(body.email || '').trim().toLowerCase()
  const authFlow = body?.flow === 'trial' ? 'trial' : body?.flow === 'free_demo_claim' ? 'free_demo_claim' : ''
  const leadToken = authFlow === 'trial' && /^[a-f0-9]{64}$/i.test(String(body?.lead_token||'')) ? String(body.lead_token) : ''
  const demoInvite = /^(?:[a-f0-9]{64}|i-[a-f0-9-]{36})$/i.test(String(body?.demo_invite||'')) ? String(body.demo_invite).toLowerCase() : ''
  const sponsoredCode = !authFlow&&!demoInvite&&/^[A-Z2-9]{8,24}$/.test(String(body?.sponsored_code||''))?String(body.sponsored_code):''
  const activator = !authFlow && !demoInvite && !sponsoredCode
    ? activatorTarget(body.activator_product, body.activator_code) : null
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return c.json({ ok: false, error: 'Email inválido' }, 400)

  if (demoInvite) {
    const invitation = demoInvite.startsWith('i-')
      ? await c.env.DB.prepare("SELECT i.invited_email FROM kawmed_demo_invitations i JOIN kawmed_demo_live_access g ON g.invitation_id=i.id WHERE i.id=? AND i.status IN ('pending','active') AND datetime(i.expires_at)>datetime('now') AND i.rowid=(SELECT MAX(r.rowid) FROM kawmed_demo_invitations r JOIN kawmed_demo_live_access l ON l.invitation_id=r.id WHERE lower(r.invited_email)=lower(i.invited_email)) LIMIT 1").bind(demoInvite.slice(2)).first()
      : await c.env.DB.prepare("SELECT invited_email FROM kawmed_demo_invitations WHERE token_hash=? AND status IN ('pending','active') AND expires_at>datetime('now') LIMIT 1").bind(await sha256Hex(demoInvite)).first()
    if (!invitation || String((invitation as any).invited_email||'').trim().toLowerCase() !== email)
      return c.json({ok:false,error:'Esta invitación no está disponible para ese correo. Utiliza el correo invitado o solicita otra invitación.'},403)
  }
  if (authFlow === 'free_demo_claim' && !(await getActiveFreeDemoClaim(c)))
    return c.json({ok:false,error:'El acceso de reclamo expiró.',code:'claim_expired'},401)

  if (leadToken) {
    const lead = await c.env.DB.prepare(
      `SELECT email FROM trial_leads WHERE token_hash=? AND status IN ('received','linked') AND expires_at>datetime('now') LIMIT 1`
    ).bind(await sha256Hex(leadToken)).first().catch(() => null)
    if (!lead) return c.json({ ok: false, error: 'El enlace de activación ya no es válido. Vuelve a iniciar desde la solicitud de prueba.', code: 'trial_lead_invalid' }, 410)
    if (String((lead as any).email || '').trim().toLowerCase() !== email)
      return c.json({ ok: false, error: 'Usa el mismo correo que colocaste en el formulario para activar tu presentación.', code: 'trial_email_mismatch' }, 409)
  }

  // Rate limit: max 5 solicitudes por email por 10 minutos
  const rlRow = await c.env.DB.prepare(
    `SELECT COUNT(*) as cnt FROM auth_magic_links
     WHERE email = ? AND created_at > datetime('now', '-10 minutes')`
  ).bind(email).first()
  if (((rlRow as any)?.cnt || 0) >= 5)
    return c.json({ ok: false, error: 'Demasiados intentos. Espera 10 minutos.' }, 429)

  const rawToken = generateToken(32)
  const tokenHash = await sha256Hex(rawToken)
  const ip = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || ''
  const ua = c.req.header('User-Agent') || ''

  await c.env.DB.prepare(
    `INSERT INTO auth_magic_links (id, email, token_hash, expires_at, requested_ip, user_agent, created_at)
     VALUES (?, ?, ?, datetime('now', '+10 minutes'), ?, ?, datetime('now'))`
  ).bind(generateToken(16), email, tokenHash, ip, ua).run()

  // El callback se construye desde APP_URL server-side: producción usa
  // app.intaprd.com y Preview usa app.preview.intaprd.com.
  const appUrl = configuredAppUrl(c)
  const magicLink = `${appUrl}/auth/callback?token=${rawToken}${authFlow ? `&flow=${encodeURIComponent(authFlow)}` : ''}${leadToken ? `&lead_token=${encodeURIComponent(leadToken)}` : ''}${demoInvite ? `&demo_invite=${encodeURIComponent(demoInvite)}` : ''}${sponsoredCode?`&sponsored_code=${encodeURIComponent(sponsoredCode)}`:''}${activator ? '&' + new URLSearchParams({ activator_product: activator.product, activator_code: activator.code }) : ''}`
  const resendKey = (c.env as any).RESEND_API_KEY
  const resendFrom = (c.env as any).RESEND_FROM

  if (resendKey) {
    await sendMagicLinkEmail({ RESEND_API_KEY: resendKey, RESEND_FROM: resendFrom }, email, magicLink)
  } else {
    console.log(`[MAGIC LINK] ${email} → ${magicLink}`)
  }

  return c.json({ ok: true, message: 'Enlace enviado a tu correo' })
})

app.get('/api/v1/auth/magic-link/verify', async (c) => {
  const rawToken = c.req.query('token') || ''
  if (!rawToken) return c.json({ ok: false, error: 'Token requerido' }, 400)

  const tokenHash = await sha256Hex(rawToken)
  const record = await c.env.DB.prepare(
    `SELECT id, email FROM auth_magic_links
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')
     LIMIT 1`
  ).bind(tokenHash).first()

  if (!record) return c.json({ ok: false, error: 'Enlace inválido o expirado' }, 401)

  // Marcar como usado (one-time use)
  await c.env.DB.prepare(
    `UPDATE auth_magic_links SET used_at = datetime('now') WHERE id = ?`
  ).bind((record as any).id).run()

  const email = (record as any).email

  // Upsert usuario
  await c.env.DB.prepare(
    `INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT(email) DO NOTHING`
  ).bind(crypto.randomUUID(), email).run()

  const user = await c.env.DB.prepare(
    `SELECT id FROM users WHERE email = ? LIMIT 1`
  ).bind(email).first()
  if (!user) return c.json({ ok: false, error: 'Error al crear usuario' }, 500)

  const authFlow = c.req.query('flow') === 'free_demo_claim' ? 'free_demo_claim' : ''
  let claimTransfer:any = null
  if (authFlow === 'free_demo_claim') {
    claimTransfer = await finalizeFreeDemoClaimToVerifiedUser(c,String((user as any).id),String(email))
    if (!claimTransfer?.ok) return c.json({ok:false,error:claimTransfer?.error||'No pudimos transferir la presentación.',code:claimTransfer?.error||'claim_transfer_failed'},Number(claimTransfer?.status||409) as any)
  }

  // Crear sesión (30 días)
  const sessionRaw = generateToken(32)
  const sessionHash = await sha256Hex(sessionRaw)
  const reqIp = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || ''
  const reqUa = c.req.header('User-Agent') || ''

  await c.env.DB.prepare(
    `INSERT INTO auth_sessions (id, user_id, session_hash, expires_at, ip, user_agent, created_at)
     VALUES (?, ?, ?, datetime('now', '+30 days'), ?, ?, datetime('now'))`
  ).bind(generateToken(16), (user as any).id, sessionHash, reqIp, reqUa).run()

  const cookie = buildSessionCookie(sessionRaw, c, 30 * 24 * 60 * 60)

  return c.json({ ok: true, data: authFlow === 'free_demo_claim' ? { next_url: '/admin/free/credentials?claimed=1', slug: claimTransfer?.slug || '' } : undefined }, 200, { 'Set-Cookie': cookie })
})

// ─── Google OAuth ─────────────────────────────────────────────────────────

app.get('/api/v1/auth/google/start', async (c) => {
  const clientId = (c.env as any).GOOGLE_CLIENT_ID
  if (!clientId) return c.json({ ok: false, error: 'Google OAuth no configurado' }, 503)

  const state = generateToken(16)
  const authFlow = c.req.query('flow') === 'trial' ? 'trial' : c.req.query('flow') === 'free_demo_claim' ? 'free_demo_claim' : ''
  const leadToken = authFlow === 'trial' && /^[a-f0-9]{64}$/i.test(String(c.req.query('lead_token')||'')) ? String(c.req.query('lead_token')) : ''
  const sponsoredCode = !authFlow&&/^[A-Z2-9]{8,24}$/.test(String(c.req.query('sponsored_code')||''))?String(c.req.query('sponsored_code')):''
  if (authFlow === 'free_demo_claim' && !(await getActiveFreeDemoClaim(c)))
    return c.redirect(`${configuredAppUrl(c)}/claim/free-demo?error=claim_expired`)
  const apiUrl = new URL(c.req.url).origin
  const redirectUri = `${apiUrl}/api/v1/auth/google/callback`

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'online',
    prompt: 'select_account',
  })

  const activator = !authFlow && !sponsoredCode
    ? activatorTarget(c.req.query('activator_product'), c.req.query('activator_code')) : null
  const headers = new Headers()
  headers.set('Location', `https://accounts.google.com/o/oauth2/v2/auth?${params}`)
  headers.set(
    'Set-Cookie',
    buildScopedCookie(c.env, configuredAppUrl(c), cookieNames(c.env).oauthState, state, 600, '/api/v1/auth/google'),
  )
  headers.append('Set-Cookie',buildScopedCookie(c.env,configuredAppUrl(c),'kawvo_sponsored_oauth_code',sponsoredCode,sponsoredCode?600:0,'/api/v1/auth/google'))
  const activatorCookie = activator ? activator.product + ':' + activator.code : ''
  headers.append('Set-Cookie', buildScopedCookie(c.env, configuredAppUrl(c), 'kawvo_activator_oauth', activatorCookie, activatorCookie ? 600 : 0, '/api/v1/auth/google'))
  if (activator) {
    for (const cookie of ['kawvo_trial_oauth_flow', 'kawvo_trial_lead_token', 'kawvo_free_demo_claim_oauth_flow']) {
      headers.append('Set-Cookie', buildScopedCookie(c.env, configuredAppUrl(c), cookie, '', 0, '/api/v1/auth/google'))
    }
  } else if (authFlow === 'trial') {
    headers.append('Set-Cookie', buildScopedCookie(c.env, configuredAppUrl(c), 'kawvo_trial_oauth_flow', 'trial', 600, '/api/v1/auth/google'))
    if (leadToken) headers.append('Set-Cookie', buildScopedCookie(c.env, configuredAppUrl(c), 'kawvo_trial_lead_token', leadToken, 600, '/api/v1/auth/google'))
  } else if (authFlow === 'free_demo_claim') {
    headers.append('Set-Cookie', buildScopedCookie(c.env, configuredAppUrl(c), 'kawvo_free_demo_claim_oauth_flow', 'free_demo_claim', 600, '/api/v1/auth/google'))
  }
  return new Response(null, { status: 302, headers })
})

app.get('/api/v1/auth/google/callback', async (c) => {
  const code = c.req.query('code') || ''
  const state = c.req.query('state') || ''
  const oauthError = c.req.query('error') || ''

  const appUrl = configuredAppUrl(c)
  const cookieHeader = c.req.header('Cookie') || ''
  const trialFlow = parseCookie(cookieHeader, 'kawvo_trial_oauth_flow') === 'trial'
  const claimFlow = parseCookie(cookieHeader, 'kawvo_free_demo_claim_oauth_flow') === 'free_demo_claim'
  const authFlow = trialFlow ? 'trial' : claimFlow ? 'free_demo_claim' : ''
  const trialLeadToken = authFlow === 'trial' ? String(parseCookie(cookieHeader, 'kawvo_trial_lead_token')||'') : ''
  const sponsoredCode=String(parseCookie(cookieHeader,'kawvo_sponsored_oauth_code')||'')
  const sponsoredPath=!authFlow&&/^[A-Z2-9]{8,24}$/.test(sponsoredCode)?'/admin/sponsored/activate?public_code='+encodeURIComponent(sponsoredCode):''
  const [activatorProduct, activatorCode] = String(parseCookie(cookieHeader, 'kawvo_activator_oauth') || '').split(':')
  const activatorPath = !authFlow && !sponsoredPath ? activatorAccessPath(activatorProduct, activatorCode) : ''
  const loginPath = authFlow === 'trial' ? '/trial/login' : authFlow === 'free_demo_claim' ? '/claim/free-demo' : (activatorPath || '/admin/login')
  const errorSeparator = activatorPath ? '&' : '?'

  if (oauthError || !code)
    return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=oauth_denied`)

  // Validar state anti-CSRF
  const savedState = parseCookie(cookieHeader, cookieNames(c.env).oauthState)
  if (!savedState || savedState !== state)
    return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=oauth_state`)

  const clientId = (c.env as any).GOOGLE_CLIENT_ID
  const clientSecret = (c.env as any).GOOGLE_CLIENT_SECRET
  const apiUrl = new URL(c.req.url).origin
  const redirectUri = `${apiUrl}/api/v1/auth/google/callback`

  // Intercambiar code por access_token
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  if (!tokenRes.ok) return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=oauth_token`)

  const tokenData: any = await tokenRes.json()

  // Obtener info del usuario
  const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { 'Authorization': `Bearer ${tokenData.access_token}` },
  })
  if (!userInfoRes.ok) return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=oauth_userinfo`)

  const googleUser: any = await userInfoRes.json()
  const email = (googleUser.email || '').toLowerCase().trim()
  if (!email) return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=oauth_no_email`)

  if (authFlow === 'trial' && /^[a-f0-9]{64}$/i.test(trialLeadToken)) {
    const lead = await c.env.DB.prepare(
      `SELECT email FROM trial_leads WHERE token_hash=? AND status IN ('received','linked') AND expires_at>datetime('now') LIMIT 1`
    ).bind(await sha256Hex(trialLeadToken)).first().catch(() => null)
    if (!lead) return c.redirect(`${appUrl}/trial/login?error=trial_lead_invalid&lead_token=${encodeURIComponent(trialLeadToken)}`)
    if (String((lead as any).email || '').trim().toLowerCase() !== email)
      return c.redirect(`${appUrl}/trial/login?error=trial_email_mismatch&lead_token=${encodeURIComponent(trialLeadToken)}`)
  }

  // Resolver identidad Google estable. El correo principal puede cambiar sin romper Google.
  const googleSubject = String(googleUser.id || '').trim()
  let user: any = null
  if (googleSubject) {
    const identity = await c.env.DB.prepare(
      `SELECT user_id FROM user_auth_identities WHERE provider='google' AND provider_subject=? LIMIT 1`
    ).bind(googleSubject).first().catch(() => null)
    if (identity) user = await c.env.DB.prepare(`SELECT id FROM users WHERE id=? LIMIT 1`).bind((identity as any).user_id).first()
  }

  if (!user) {
    await c.env.DB.prepare(
      `INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT(email) DO NOTHING`
    ).bind(crypto.randomUUID(), email).run()
    user = await c.env.DB.prepare(`SELECT id FROM users WHERE email = ? LIMIT 1`).bind(email).first()
  }
  if (!user) return c.redirect(`${appUrl}${loginPath}${errorSeparator}error=user_error`)

  const userId = (user as any).id
  if (googleSubject) {
    await c.env.DB.prepare(
      `INSERT INTO user_auth_identities(id,user_id,provider,provider_subject,provider_email,linked_at,last_used_at)
       VALUES(?,?,'google',?,?,datetime('now'),datetime('now'))
       ON CONFLICT(provider,provider_subject) DO UPDATE SET user_id=excluded.user_id,provider_email=excluded.provider_email,last_used_at=datetime('now')`
    ).bind(crypto.randomUUID(),userId,googleSubject,email).run().catch(() => undefined)
  }

  // Upsert identidad OAuth
  await c.env.DB.prepare(
    `INSERT INTO auth_identities (id, user_id, provider, provider_user_id, created_at)
     VALUES (?, ?, 'google', ?, datetime('now'))
     ON CONFLICT(provider, provider_user_id) DO NOTHING`
  ).bind(generateToken(16), userId, String(googleUser.id || '')).run()

  if (authFlow === 'free_demo_claim') {
    const claimTransfer:any = await finalizeFreeDemoClaimToVerifiedUser(c,String(userId),email)
    if (!claimTransfer?.ok) return c.redirect(`${appUrl}/claim/free-demo?error=${encodeURIComponent(String(claimTransfer?.error||'claim_transfer_failed'))}`)
  }

  // Crear sesión (30 días)
  const sessionRaw = generateToken(32)
  const sessionHash = await sha256Hex(sessionRaw)
  const reqIp = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || ''
  const reqUa = c.req.header('User-Agent') || ''

  await c.env.DB.prepare(
    `INSERT INTO auth_sessions (id, user_id, session_hash, expires_at, ip, user_agent, created_at)
     VALUES (?, ?, ?, datetime('now', '+30 days'), ?, ?, datetime('now'))`
  ).bind(generateToken(16), userId, sessionHash, reqIp, reqUa).run()

  const sessionCookie = buildSessionCookie(sessionRaw, c, 30 * 24 * 60 * 60)
  const clearState = buildScopedCookie(c.env, appUrl, cookieNames(c.env).oauthState, '', 0, '/api/v1/auth/google')
  const clearTrialFlow = buildScopedCookie(c.env, appUrl, 'kawvo_trial_oauth_flow', '', 0, '/api/v1/auth/google')
  const clearTrialLead = buildScopedCookie(c.env, appUrl, 'kawvo_trial_lead_token', '', 0, '/api/v1/auth/google')
  const clearClaimFlow = buildScopedCookie(c.env, appUrl, 'kawvo_free_demo_claim_oauth_flow', '', 0, '/api/v1/auth/google')
  const clearClaimCookie = freeDemoClaimCookie(c.env, appUrl, '', 0)

  const headers = new Headers()
  const resumeActivation = await hasPendingActivationIntent(c)
  headers.set('Location', `${appUrl}${authFlow === 'trial' ? `/trial/activate${/^[a-f0-9]{64}$/i.test(trialLeadToken)?`?lead_token=${encodeURIComponent(trialLeadToken)}`:''}` : authFlow === 'free_demo_claim' ? '/admin/free/credentials?claimed=1' : activatorPath || sponsoredPath || (resumeActivation ? '/admin/artifacts/activate' : '/admin')}`)
  headers.append('Set-Cookie', sessionCookie)
  headers.append('Set-Cookie', clearState)
  headers.append('Set-Cookie', buildScopedCookie(c.env, appUrl, 'kawvo_activator_oauth', '', 0, '/api/v1/auth/google'))
  headers.append('Set-Cookie', clearTrialFlow)
  headers.append('Set-Cookie', clearTrialLead)
  headers.append('Set-Cookie',buildScopedCookie(c.env,appUrl,'kawvo_sponsored_oauth_code','',0,'/api/v1/auth/google'))
  headers.append('Set-Cookie', clearClaimFlow)
  if (authFlow === 'free_demo_claim') headers.append('Set-Cookie', clearClaimCookie)
  return new Response(null, { status: 302, headers })
})

// ─── Logout ───────────────────────────────────────────────────────────────

app.post('/api/v1/auth/logout', async (c) => {
  const cookieHeader = c.req.header('Cookie') || ''
  const rawSession = parseCookie(cookieHeader, cookieNames(c.env).session)

  if (rawSession) {
    const sessionHash = await sha256Hex(rawSession)
    await c.env.DB.prepare(
      `UPDATE auth_sessions SET revoked_at = datetime('now') WHERE session_hash = ?`
    ).bind(sessionHash).run()
  }

  const appUrlLogout = configuredAppUrl(c)
  const clearCookie = buildScopedCookie(c.env, appUrlLogout, cookieNames(c.env).session, '', 0)

  return c.json({ ok: true }, 200, { 'Set-Cookie': clearCookie })
})

// ─── INTAP physical artifacts (B2) ───────────────────────────────────────

function artifactWebOrigin(c: any): string {
  const configured = String(c.env.WEB_URL || c.env.API_URL || '').trim()
  try {
    return new URL(configured || new URL(c.req.url).origin).origin
  } catch {
    return new URL(c.req.url).origin
  }
}

function artifactPublicResponse(c: any, row: any) {
  return {
    id: row.id,
    public_code: row.public_code,
    product_type: row.product_type,
    status: row.status,
    profile_id: row.profile_id ?? null,
    profile_slug: row.profile_slug ?? null,
    profile_name: row.profile_name ?? null,
    public_url: publicArtifactUrl(artifactWebOrigin(c), row.public_code),
    activated_at: row.activated_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function activationErrorMessage(status: string | null | undefined): string {
  if (status === 'used') return 'Este código ya fue utilizado.'
  if (status === 'revoked') return 'Este código ya no está disponible.'
  return 'Código de activación inválido.'
}

// Public product identification by the non-secret code printed/programmed on the product.
// This step never consumes the activation secret and never creates ownership.
app.post('/api/v1/public/artifacts/identify', async (c) => {
  let body: any
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const publicCode = String(body?.public_code || '').trim().toUpperCase()
  if (!isPublicCodeShape(publicCode)) {
    return c.json({ ok: false, error: 'Código de compra inválido.' }, 400)
  }

  const row = await c.env.DB.prepare(
    `SELECT a.public_code, a.product_type, a.status, a.owner_user_id, ic.modality,
            CASE
              WHEN ac.id IS NULL THEN 'none'
              WHEN ac.status = 'active' AND ac.expires_at IS NOT NULL AND ac.expires_at <= datetime('now') THEN 'expired'
              ELSE ac.status
            END AS activation_code_status
       FROM intap_artifacts a
       LEFT JOIN artifact_inventory_classification ic ON ic.artifact_id=a.id
       LEFT JOIN artifact_activation_codes ac
         ON ac.id = (
           SELECT ac2.id FROM artifact_activation_codes ac2
            WHERE ac2.artifact_id = a.id
            ORDER BY ac2.created_at DESC, ac2.id DESC LIMIT 1
         )
      WHERE a.public_code = ? LIMIT 1`
  ).bind(publicCode).first()

  if (!row) return c.json({ ok: false, error: 'Producto Kawvo (antes INTAP) no encontrado.' }, 404)
  const artifact = row as any
  if (artifact.owner_user_id || !['available', 'unassigned'].includes(String(artifact.status))) {
    return c.json({ ok: false, error: 'Este producto ya fue reclamado.' }, 409)
  }

  if (await commerciallyBlocked(c.env, 'kawlink', publicCode, 'code')) return c.json(commercialBlock, 409)
  if (artifact.activation_code_status !== 'active') {
    return c.json({ ok: false, error: 'Este producto no tiene un código de activación disponible.' }, 409)
  }

  return c.json({
    ok: true,
    data: {
      public_code: artifact.public_code,
      product_type: artifact.product_type,
      activation_mode: artifact.modality === 'team' ? 'team' : artifact.modality === 'sponsor_master' ? 'sponsor_master' : 'independent',
      status: 'available',
    },
  })
})

// Public preflight. It reveals only product type and a stable public code;
// it never returns ownership, profile, hashes, or the activation secret.
app.post('/api/v1/public/artifacts/activation/inspect', (c) => c.json({
  ok:false,code:'legacy_activation_retired',error:'Abre el enlace del producto o escanea su QR/NFC para activar.'
},410))

// Provisioning is deliberately admin-only. Activation credentials remain
// internal. Each new principal artifact includes permanent BK and RS links.
app.post('/api/v1/admin/artifacts', requireAdmin, async (c) => {
  let body: any
  try { body = await c.req.json() }
  catch { return c.json({ok:false,error:'JSON inválido.'},400) }

  const productType = String(body?.product_type || 'other').trim().toLowerCase()
  const modality = body?.modality ?? 'standard'
  if (!['standard','free','plus','team','sponsored'].includes(modality)) {
    return c.json({ ok: false, error: 'Modalidad inválida.' }, 400)
  }
  const line = modality === 'sponsored' ? 'P' : 'L'
  const quantity = body?.quantity ?? 1
  const folderId = body?.folder_id ?? null
  if (folderId !== null && (typeof folderId !== 'string' || !folderId.trim() || folderId.length > 128)) {
    return c.json({ ok: false, error: 'Carpeta inválida.' }, 400)
  }
  const expiresAt = body?.expires_at || null
  const requestId = typeof body?.request_id === 'string'
    ? body.request_id.trim() : crypto.randomUUID()

  if (!(ARTIFACT_PRODUCT_TYPES as readonly string[]).includes(productType)
      || !Number.isInteger(quantity) || quantity < 1 || quantity > 100
      || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) {
    return c.json({ok:false,error:'Solicitud inválida.'},400)
  }

  if (expiresAt !== null &&
      (typeof expiresAt !== 'string' ||
       !Number.isFinite(Date.parse(expiresAt)))) {
    return c.json({ok:false,error:'Vencimiento inválido.'},400)
  }

  const fingerprint = JSON.stringify([
    'base-kit-v1',productType,quantity,expiresAt,...(folderId ? [folderId] : []),...(modality !== 'standard' ? [{ modality }] : [])
  ])

  const response = (products:any[],status:200|201) =>
    c.json({ok:true,data:quantity===1?products[0]:products},status)

  const previous = await c.env.DB.prepare(
    'SELECT fingerprint,response_json FROM artifact_kit_requests WHERE id=?'
  ).bind(requestId).first()

  if (previous) {
    if (previous.fingerprint !== fingerprint)
      return c.json({ok:false,error:'Solicitud ya utilizada.'},409)
    return response(JSON.parse(String(previous.response_json)),200)
  }

  if (folderId) {
    const folder = await c.env.DB.prepare('SELECT id FROM artifact_folders WHERE id=?').bind(folderId).first()
    if (!folder) return c.json({ ok: false, error: 'Carpeta no encontrada.' }, 404)
  }

  for(let attempt=0;attempt<3;attempt++){
    const last = await c.env.DB.prepare(
      "SELECT COALESCE(MAX(sequence_number),0) AS last FROM artifact_display_identifiers WHERE product_line=?"
    ).bind(line).first()

    const first = Number(last?.last || 0)+1

    if(first+quantity-1>32767)
      return c.json({ok:false,error:'Serie física agotada.'},409)

    const statements:D1PreparedStatement[]=[]
    const products=[]

    for(let i=0;i<quantity;i++){
      const id=crypto.randomUUID()
      const publicCode=generateHumanCode(10)
      const activationHash=await hashActivationCode(generateHumanCode(20))
      const seq=first+i
      const displayCode=physicalArtifactCode(line,seq)
      const publicUrl=publicArtifactUrl(artifactWebOrigin(c),publicCode)

      statements.push(
        c.env.DB.prepare(
          "INSERT INTO intap_artifacts(id,public_code,product_type,status,created_at,updated_at) VALUES (?,?,?,'available',datetime('now'),datetime('now'))"
        ).bind(id,publicCode,productType),

        c.env.DB.prepare(
          "INSERT INTO artifact_display_identifiers(artifact_id,display_code,product_line,sequence_number) VALUES (?,?,?,?)"
        ).bind(id,displayCode,line,seq),

        c.env.DB.prepare(
          "INSERT INTO artifact_activation_codes(id,artifact_id,activation_code_hash,status,expires_at,created_at) VALUES (?,?,?,?,?,datetime('now'))"
        ).bind(crypto.randomUUID(),id,activationHash,line === 'P' ? 'revoked' : 'active',expiresAt),

        ...baseKitRecords(c.env.DB,id,modality,c.get('adminUserId'))
      )
      if (folderId) {
        statements.push(c.env.DB.prepare(
          "INSERT INTO artifact_inventory_events(artifact_id,action,actor,next_value) SELECT ?,'folder_changed',?,name FROM artifact_folders WHERE id=?"
        ).bind(id,c.get('adminUserId'),folderId))
        statements.push(c.env.DB.prepare(
          'INSERT INTO artifact_folder_members(artifact_id,folder_id) VALUES (?,?)'
        ).bind(id,folderId))
      }

      products.push({
        id,
        public_code:publicCode,
        display_code:displayCode,
        product_type:productType,
        ...(modality !== 'standard' ? {modality} : {}),
        status:'available',
        public_url:publicUrl,
        kit_links:kitBaseLinks(publicUrl)
      })
    }

    statements.unshift(c.env.DB.prepare(
      'INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES (?,?,?)'
    ).bind(requestId,fingerprint,JSON.stringify(products)))

    try {
      await c.env.DB.batch(statements)
    } catch(error) {
      const replay=await c.env.DB.prepare(
        'SELECT fingerprint,response_json FROM artifact_kit_requests WHERE id=?'
      ).bind(requestId).first()

      if(replay){
        if(replay.fingerprint!==fingerprint)
          return c.json({ok:false,error:'Solicitud ya utilizada.'},409)
        return response(JSON.parse(String(replay.response_json)),200)
      }

      if(attempt<2 && /UNIQUE constraint failed: (artifact_display_identifiers\.|intap_artifacts\.public_code)/i.test(String(error)))
        continue

      console.error('[base-kit]',error)
      return c.json({ok:false,error:'No se pudo completar el lote. Conserva el identificador de solicitud.'},409)
    }

    return response(products,201)
  }

  return c.json({ok:false,error:'Conflicto de inventario.'},409)
})


// Public resolver consumed by Pages Functions. It returns no profile content,
// only a validated slug target; inactive/revoked artifacts never redirect.
app.get('/api/v1/public/artifacts/:publicCode/resolve', async (c) => {
  const parsed = parseKitPublicCode(
    String(c.req.param('publicCode') || '')
  )
  if (!parsed) return c.json({ ok: false, error: 'Artefacto no encontrado.' }, 404)
  const publicCode = parsed.publicCode

  const row = await c.env.DB.prepare(
    `SELECT a.public_code, a.status, a.profile_id,
            p.slug, p.is_active, p.is_published, km.destination AS kit_destination, bk.artifact_id AS base_kit_id
       FROM intap_artifacts a
       LEFT JOIN profiles p ON p.id = a.profile_id
       LEFT JOIN artifact_kit_metadata km ON km.artifact_id = a.id
       LEFT JOIN artifact_base_kits bk ON bk.artifact_id = a.id
      WHERE a.public_code = ? LIMIT 1`
  ).bind(publicCode).first()

  if (!row) return c.json({ ok: false, error: 'Artefacto no encontrado.' }, 404)
  const artifact = row as any
  if (parsed.destination && !artifact.base_kit_id) {
    return c.json({ ok: false, error: 'Enlace no encontrado.' }, 404)
  }
  if (
    ['available', 'unassigned'].includes(String(artifact.status)) &&
    await commerciallyBlocked(c.env, 'kawlink', publicCode, 'code', true)
  ) return c.json(commercialBlock, 409)
  // Master ownership is accredited by sponsor membership, not a normal artifact claim.
  // Resolve complementary links only for the current, exact, published Master association.
  if (parsed.destination && artifact.base_kit_id && !artifact.profile_id && !['suspended','revoked'].includes(String(artifact.status)) && (await c.env.DB.prepare("SELECT 1 FROM artifact_inventory_classification ic JOIN intap_artifacts a ON a.id=ic.artifact_id WHERE a.public_code=? AND ic.modality='sponsor_master'").bind(publicCode).first())) {
    const master = await c.env.DB.prepare(`
      SELECT sp.id,sp.username FROM intap_artifacts a
      JOIN artifact_inventory_classification ic ON ic.artifact_id=a.id AND ic.modality='sponsor_master'
      JOIN sponsor_artifacts sa ON sa.artifact_id=a.id AND sa.artifact_role='master' AND sa.status<>'inactive'
      JOIN sponsor_tenants st ON st.id=sa.sponsor_id AND st.master_artifact_id=a.id
      JOIN sponsored_profiles sp ON sp.sponsor_id=st.id AND sp.profile_role='sponsor_owner'
      JOIN sponsor_members sm ON sm.sponsor_id=st.id AND sm.user_id=sp.user_id AND sm.role='owner' AND sm.status='active'
      WHERE a.public_code=? AND a.status NOT IN ('suspended','revoked')
        AND sp.status='published' AND sp.username IS NOT NULL AND sp.username<>''
      LIMIT 1
    `).bind(publicCode).first<{id:string;username:string}>()
    if (master) return c.json({ok:true,data:{public_code:publicCode,profile_id:master.id,redirect_path:'/p'+kitRedirectPath(master.username,parsed.destination)}},200,{'Cache-Control':'no-store, no-cache, must-revalidate, max-age=0'})
  }
  if (!['activated'].includes(String(artifact.status))) {
    return c.json({ ok: false, error: 'Artefacto no disponible.' }, 410)
  }
  if (parsed.destination && !artifact.profile_id) {
    const sponsored = await c.env.DB.prepare(`
      SELECT sp.id, sp.username FROM intap_artifacts a
      JOIN sponsor_artifacts sa ON sa.artifact_id=a.id
      JOIN sponsored_profiles sp ON sp.id=sa.sponsored_profile_id
        AND sp.artifact_id=a.id AND sp.sponsor_id=sa.sponsor_id AND sp.user_id=a.owner_user_id
      WHERE a.public_code=? AND a.status='activated'
        AND sa.status='activated' AND sa.artifact_role='beneficiary'
        AND sp.status='published' AND sp.username IS NOT NULL AND sp.username<>''
      LIMIT 1
    `).bind(publicCode).first<{id:string;username:string}>()
    if (sponsored) {
      return c.json({
        ok: true,
        data: {
          public_code: publicCode,
          profile_id: sponsored.id,
          redirect_path: '/p' + kitRedirectPath(sponsored.username, parsed.destination),
        },
      }, 200, { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' })
    }
  }
  if (!artifact.profile_id || !artifact.slug) {
    return c.json({ ok: false, error: 'Este producto todavía no tiene un perfil vinculado.', reason: 'PROFILE_NOT_LINKED' }, 409)
  }
  if (Number(artifact.is_active) !== 1) {
    return c.json({ ok: false, error: 'El perfil vinculado no está activo.', reason: 'PROFILE_INACTIVE' }, 409)
  }
  if (Number(artifact.is_published) !== 1) {
    return c.json({ ok: false, error: 'El perfil vinculado todavía no está publicado.', reason: 'PROFILE_UNPUBLISHED' }, 409)
  }

  return c.json({
    ok: true,
    data: {
      public_code: publicCode,
      profile_id: artifact.profile_id,
      redirect_path: kitRedirectPath(String(artifact.slug), parsed.destination || (isKitDestination(artifact.kit_destination) ? artifact.kit_destination : 'profile')),
    },
  }, 200, {
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  })
})


// ─── Super Admin — physical artifacts management ─────────────────────────
// Read and operational management for the physical product inventory.
// Plaintext activation secrets are NEVER stored; rotation revokes any still-active
// code and returns the replacement secret exactly once.

function normalizeSuperAdminArtifact(c: any, row: any) {
  const codeStatus = row.activation_code_status || 'none'
  const publicUrl = publicArtifactUrl(artifactWebOrigin(c), row.public_code)
  return {
    id: row.id,
    public_code: row.public_code,
    display_code: row.display_code ?? null,
    product_type: row.product_type,
    destination: row.destination || 'profile',
    modality: row.modality ?? null,
    kit_bound: Number(row.kit_bound) === 1,
    status: row.status,
    owner_user_id: row.owner_user_id ?? null,
    owner_email: row.owner_email ?? null,
    profile_id: row.profile_id ?? null,
    profile_slug: row.profile_slug ?? null,
    profile_name: row.profile_name ?? null,
    profile_is_active: row.profile_is_active ?? null,
    profile_is_published: row.profile_is_published ?? null,
    activation_code_status: codeStatus,
    activation_code_expires_at: row.activation_code_expires_at ?? null,
    activation_code_used_at: row.activation_code_used_at ?? null,
    activation_code_created_at: row.activation_code_created_at ?? null,
    claim_at: row.claim_at ?? null,
    activated_at: row.activated_at ?? null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
    public_url: publicUrl,
    kit_links: row.base_kit_id ? kitBaseLinks(publicUrl) : null,
  }
}

const SUPERADMIN_ARTIFACT_SELECT = `
  SELECT
    a.id, a.public_code, di.display_code, a.product_type, a.status,
    (SELECT modality FROM artifact_inventory_classification WHERE artifact_id=a.id) AS modality,
    COALESCE(km.destination,'profile') AS destination,
    bk.artifact_id AS base_kit_id,
    CASE WHEN km.artifact_id IS NOT NULL OR bk.artifact_id IS NOT NULL THEN 1 ELSE 0 END AS kit_bound,
    a.owner_user_id, a.profile_id, a.activated_at, a.created_at, a.updated_at,
    u.email AS owner_email,
    p.slug AS profile_slug, p.name AS profile_name,
    p.is_active AS profile_is_active, p.is_published AS profile_is_published,
    CASE
      WHEN ac.id IS NULL THEN 'none'
      WHEN ac.status = 'active' AND ac.expires_at IS NOT NULL AND ac.expires_at <= datetime('now') THEN 'expired'
      ELSE ac.status
    END AS activation_code_status,
    ac.expires_at AS activation_code_expires_at,
    ac.used_at AS activation_code_used_at,
    ac.created_at AS activation_code_created_at,
    cl.claim_at AS claim_at
  FROM intap_artifacts a
  LEFT JOIN artifact_display_identifiers di ON di.artifact_id = a.id
  LEFT JOIN artifact_kit_metadata km ON km.artifact_id=a.id
  LEFT JOIN artifact_base_kits bk ON bk.artifact_id=a.id
  LEFT JOIN users u ON u.id = a.owner_user_id
  LEFT JOIN profiles p ON p.id = a.profile_id
  LEFT JOIN artifact_activation_codes ac
    ON ac.id = (
      SELECT ac2.id
      FROM artifact_activation_codes ac2
      WHERE ac2.artifact_id = a.id
      ORDER BY ac2.created_at DESC, ac2.id DESC
      LIMIT 1
    )
  LEFT JOIN artifact_activation_claims cl ON cl.artifact_id = a.id
`

registerArtifactFolderRoutes(app)
registerCommercialEnablementRoutes(app, async c => {
  try {
    const rawSession = parseCookie(c.req.header('Cookie') || '', cookieNames(c.env).session)
    return rawSession ? await sha256Hex(rawSession) : null
  } catch {
    return null
  }
})

function artifactBatchReceipt(db: D1Database, id: string, manufacturingOnly = false) {
  return db.prepare(`
    SELECT r.response_json
    FROM artifact_kit_requests r
    WHERE (? = 0 OR json_extract(r.fingerprint, '$[0]') = 'base-kit-v1')
      AND instr(r.response_json, json_quote(?)) > 0
      AND EXISTS (
        SELECT 1 FROM json_each(r.response_json) member
        WHERE json_extract(member.value, '$.id') = ?
      )
    LIMIT 1
  `).bind(manufacturingOnly ? 1 : 0, id, id).first<{ response_json: string }>()
}

app.get('/api/v1/superadmin/artifacts', requireSuperAdmin('viewer'), async (c) => {
  const rawLimit = Number(c.req.query('limit') || '100')
  const rawOffset = Number(c.req.query('offset') || '0')
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
    return c.json({ ok: false, error: 'Paginación inválida.' }, 400)
  }
  const limit = Math.min(200, rawLimit)
  const offset = rawOffset
  const productType = String(c.req.query('product_type') || '').trim()
  const status = String(c.req.query('status') || '').trim().toLowerCase()
  const destination = String(c.req.query('destination') || '').trim()
  if (destination && !isKitDestination(destination)) {
    return c.json({ ok: false, error: 'Destino inválido.' }, 400)
  }
  const q = String(c.req.query('q') || '').trim()
  if (productType && !(ARTIFACT_PRODUCT_TYPES as readonly string[]).includes(productType)) {
    return c.json({ ok: false, error: 'Tipo de producto inválido.' }, 400)
  }
  const validStatuses = ['unassigned', 'available', 'activated', 'suspended', 'revoked']
  if (status && !validStatuses.includes(status)) {
    return c.json({ ok: false, error: 'Estado de producto inválido.' }, 400)
  }

  const conditions: string[] = []
  const bindings: unknown[] = []
  if (status) { conditions.push('a.status = ?'); bindings.push(status) }
  if (productType) { conditions.push('a.product_type = ?'); bindings.push(productType) }
  if (destination) {
    conditions.push("(COALESCE(km.destination, 'profile') = ? OR bk.artifact_id IS NOT NULL)")
    bindings.push(destination)
  }
  if (c.req.query('sponsored_stock') === '1') {
    conditions.push(`di.product_line='P' AND bk.artifact_id IS NOT NULL
      AND a.status IN ('available','unassigned') AND a.owner_user_id IS NULL AND a.profile_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM sponsor_artifacts WHERE artifact_id=a.id)`)
  }
  const modality = c.req.query('modality')
  if (modality) {
    if (!['standard','free','plus','team','sponsored','sponsor_master','unclassified'].includes(modality)) {
      return c.json({ok:false,error:'Modalidad inválida.'},400)
    }
    if (modality === 'unclassified') conditions.push('NOT EXISTS (SELECT 1 FROM artifact_inventory_classification WHERE artifact_id=a.id)')
    else {
      conditions.push('EXISTS (SELECT 1 FROM artifact_inventory_classification WHERE artifact_id=a.id AND modality=?)')
      bindings.push(modality)
    }
  }
  const folder = c.req.query('folder')
  if (folder === 'unfiled') {
    conditions.push('NOT EXISTS (SELECT 1 FROM artifact_folder_members WHERE artifact_id=a.id)')
  } else if (folder) {
    if (folder.length > 128) return c.json({ ok: false, error: 'Carpeta inválida.' }, 400)
    conditions.push('EXISTS (SELECT 1 FROM artifact_folder_members WHERE artifact_id=a.id AND folder_id=?)')
    bindings.push(folder)
  }
  const batchCode = String(c.req.query('manufacturing_code') || '').trim().toUpperCase()
  if (batchCode) {
    if (!isPublicCodeShape(batchCode) && !/^[A-Z0-9]{4}$/.test(batchCode)) {
      return c.json({ ok: false, error: 'Ingresa un código físico o público del lote.' }, 400)
    }
    const member = await c.env.DB.prepare(`
      SELECT a.id FROM intap_artifacts a
      LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id
      WHERE a.public_code=? OR di.display_code=? LIMIT 1
    `).bind(batchCode,batchCode).first<{id:string}>()
    const receipt = member && await artifactBatchReceipt(c.env.DB, member.id, true)
    conditions.push("a.id IN (SELECT json_extract(value, '$.id') FROM json_each(?))")
    bindings.push(receipt?.response_json ?? '[]')
  }
  const parsed = parseKitPublicCode(q)
  if (parsed?.destination) {
    conditions.push('a.public_code = ? AND bk.artifact_id IS NOT NULL')
    bindings.push(parsed.publicCode)
  } else if (q) {
    const like = `%${q}%`
    conditions.push('(a.public_code LIKE ? OR di.display_code LIKE ? OR u.email LIKE ? OR p.slug LIKE ? OR p.name LIKE ?)')
    bindings.push(like, like, like, like, like)
  }
  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''

  const [rows, matched, stats] = await Promise.all([
    c.env.DB.prepare(
      SUPERADMIN_ARTIFACT_SELECT + where + ' ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?'
    ).bind(...bindings, limit, offset).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM intap_artifacts a
      LEFT JOIN artifact_display_identifiers di ON di.artifact_id = a.id
      LEFT JOIN artifact_kit_metadata km ON km.artifact_id = a.id
      LEFT JOIN artifact_base_kits bk ON bk.artifact_id = a.id
      LEFT JOIN users u ON u.id = a.owner_user_id
      LEFT JOIN profiles p ON p.id = a.profile_id` + where).bind(...bindings).first<{total:number}>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS total,
      COUNT(CASE WHEN status IN ('available','unassigned') THEN 1 END) AS available,
      COUNT(CASE WHEN status = 'activated' THEN 1 END) AS activated,
      COUNT(CASE WHEN status = 'suspended' THEN 1 END) AS suspended
      FROM intap_artifacts`).first<{total:number;available:number;activated:number;suspended:number}>(),
  ])

  return c.json({
    ok: true,
    data: { items: (rows.results || []).map(row => normalizeSuperAdminArtifact(c, row)), total: matched?.total ?? 0, stats, limit, offset },
  }, 200, { 'Cache-Control': 'no-store' })
})

app.get('/api/v1/superadmin/artifacts/:id', requireSuperAdmin('viewer'), async (c) => {
  const id = String(c.req.param('id') || '').trim()
  const row = await c.env.DB.prepare(
    SUPERADMIN_ARTIFACT_SELECT + ' WHERE a.id = ? LIMIT 1'
  ).bind(id).first()
  if (!row) return c.json({ ok: false, error: 'Producto no encontrado.' }, 404)
  return c.json({ ok: true, data: normalizeSuperAdminArtifact(c, row) })
})

app.get('/api/v1/superadmin/artifacts/:id/history', requireSuperAdmin('viewer'), async (c) => {
  const id = c.req.param('id')
  const artifact = await c.env.DB.prepare(`
    SELECT public_code, created_at, activated_at
    FROM intap_artifacts WHERE id=?
  `).bind(id).first<{ public_code: string; created_at: string | null; activated_at: string | null }>()
  if (!artifact) return c.json({ok:false,error:'Producto no encontrado.'},404)
  const assignments = await c.env.DB.prepare(`
    SELECT l.id, l.created_at, l.admin_user_id, l.target_id AS sponsor_batch_id,
           b.name AS sponsor_batch_name
    FROM admin_audit_log l
    LEFT JOIN sponsor_batches b ON b.id=l.target_id
    WHERE l.action='sponsor_artifacts_assigned' AND l.target_type='sponsor_batch'
      AND instr(l.after_json,json_quote(?))>0
      AND EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(l.after_json) THEN l.after_json ELSE '{}' END,'$.public_codes') code WHERE code.value=?
      )
    ORDER BY l.created_at DESC,l.id DESC
  `).bind(artifact.public_code,artifact.public_code).all<{
    id: string; created_at: string; admin_user_id: string; sponsor_batch_id: string; sponsor_batch_name: string | null
  }>()
  const events: Array<{ id: string; action: string; at: string; actor?: string; batch?: string; previous?: string|null; next?: string|null }> =
    assignments.results.map(row => ({
      id: row.id, action: 'sponsor_assigned', at: row.created_at, actor: row.admin_user_id,
      batch: row.sponsor_batch_name ?? row.sponsor_batch_id,
    }))
  if (artifact.created_at) events.push({id:'created',action:'created',at:artifact.created_at})
  if (artifact.activated_at) events.push({id:'activated',action:'activated',at:artifact.activated_at})
  const recorded = await c.env.DB.prepare(
    'SELECT id,action,actor,previous_value,next_value,created_at FROM artifact_inventory_events WHERE artifact_id=? ORDER BY id DESC'
  ).bind(id).all<{ id:number;action:string;actor:string;previous_value:string|null;next_value:string|null;created_at:string }>()
  events.push(...recorded.results.map(row => ({
    id: 'inventory-'+String(row.id).padStart(16,'0'), action: row.action, at:row.created_at, actor:row.actor,
    previous:row.previous_value,next:row.next_value,
  })))
  const eventOrder: Record<string, number> = { created: 0, classified: 1, folder_changed: 2, sponsor_assigned: 3, delivered: 4, activated: 5, status_changed: 6 }
  events.sort((left,right) => right.at.localeCompare(left.at) || eventOrder[right.action] - eventOrder[left.action] || right.id.localeCompare(left.id))
  return c.json({ok:true,data:events},200,{'Cache-Control':'no-store'})
})

app.post('/api/v1/superadmin/artifacts/:id/delivery', requireSuperAdmin('support'), async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json().catch(() => null)
  const recipient = typeof body?.recipient === 'string' ? body.recipient.trim() : ''
  if (body?.confirmed !== true || !recipient || recipient.length > 160) {
    return c.json({ok:false,error:'Confirma la entrega e identifica al destinatario.'},400)
  }
  const row = await c.env.DB.prepare(`
    INSERT INTO artifact_inventory_events(artifact_id,action,actor,next_value)
    SELECT id,'delivered',?,? FROM intap_artifacts WHERE id=? AND status<>'revoked'
    ON CONFLICT DO NOTHING RETURNING id
  `).bind(c.get('adminUserId'),recipient,id).first()
  if (row) return c.json({ok:true},201)
  const previous = await c.env.DB.prepare("SELECT next_value FROM artifact_inventory_events WHERE artifact_id=? AND action='delivered'").bind(id).first()
  if (previous?.next_value === recipient) return c.json({ok:true},200)
  return c.json({ok:false,error:'Producto inexistente, revocado o con otra entrega registrada.'},409)
})

app.get('/api/v1/superadmin/artifacts/:id/batch', requireSuperAdmin('viewer'), async (c) => {
  const id = c.req.param('id')
  // Recover membership from the same receipt committed atomically with the artifacts.
  const receipt = await artifactBatchReceipt(c.env.DB, id)
  if (!receipt) return c.json({ ok: false, error: 'Este producto no tiene un lote registrado.' }, 404)

  const rows = await c.env.DB.prepare(SUPERADMIN_ARTIFACT_SELECT + `
    JOIN json_each(?) member ON a.id = json_extract(member.value, '$.id')
    ORDER BY member.key
  `).bind(receipt.response_json).all()
  if (rows.results.length !== JSON.parse(receipt.response_json).length) {
    return c.json({ ok: false, error: 'El inventario de este lote está incompleto.' }, 409)
  }
  return c.json({
    ok: true,
    data: { items: rows.results.map(row => normalizeSuperAdminArtifact(c, row)) },
  }, 200, { 'Cache-Control': 'no-store' })
})

// Additional products use the existing inventory and never create a new account.
app.post('/api/v1/superadmin/artifacts/kit-expand', requireSuperAdmin('support'), async (c) => {
  let body: any
  try { body = await c.req.json() } catch { return c.json({ok:false,error:'JSON inválido.'},400) }
  const profileId = typeof body?.profile_id === 'string' ? body.profile_id.trim() : ''
  const requestId = typeof body?.request_id === 'string' ? body.request_id.trim() : ''
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) return c.json({ok:false,error:'Identificador de solicitud inválido.'},400)
  const productType = body?.product_type
  const mixed = body?.banks_quantity !== undefined ||
                body?.reviews_quantity !== undefined

  let destinations: Array<'profile'|'banks'|'reviews'> = []
  let fingerprint: string

  if (!profileId ||
      !(ARTIFACT_PRODUCT_TYPES as readonly string[]).includes(productType))
    return c.json({ok:false,error:'Solicitud inválida.'},400)

  if(mixed){
    const bk=body?.banks_quantity ?? 0
    const rs=body?.reviews_quantity ?? 0

    if(body?.quantity !== undefined || body?.destination !== undefined ||
       !Number.isInteger(bk) || !Number.isInteger(rs) ||
       bk<0 || rs<0 || bk+rs<1 || bk+rs>25)
      return c.json({ok:false,error:'Cantidades inválidas.'},400)

    destinations=[
      ...Array<'banks'>(bk).fill('banks'),
      ...Array<'reviews'>(rs).fill('reviews')
    ]

    fingerprint=JSON.stringify([
      'mixed-kit-v1',profileId,bk,rs,productType
    ])
  }else{
    const quantity=body?.quantity
    const destination=body?.destination

    if(!Number.isInteger(quantity) || quantity<1 || quantity>25 ||
       !isKitDestination(destination))
      return c.json({ok:false,error:'Solicitud inválida.'},400)

    destinations=Array(quantity).fill(destination)
    fingerprint=JSON.stringify([profileId,quantity,destination,productType])
  }

  const quantity=destinations.length
  const previous = await c.env.DB.prepare("SELECT fingerprint,response_json FROM artifact_kit_requests WHERE id=?").bind(requestId).first()
  if (previous) {
    if (previous.fingerprint !== fingerprint) return c.json({ok:false,error:'Solicitud ya utilizada.'},409)
    return c.json({ok:true,data:JSON.parse(String(previous.response_json))},200)
  }
  const profile = await c.env.DB.prepare("SELECT id,user_id FROM profiles WHERE id=? AND is_active=1 AND user_id IS NOT NULL").bind(profileId).first()
  if (!profile) return c.json({ok:false,error:'Perfil no disponible.'},404)
  const owner = String(profile.user_id)
  for (let attempt=0; attempt<3; attempt++) {
  const last = await c.env.DB.prepare("SELECT COALESCE(MAX(sequence_number),0) AS last FROM artifact_display_identifiers WHERE product_line='L'").first()
  const start = Number(last?.last || 0)+1
  if (start+quantity-1>32767) return c.json({ok:false,error:'Serie física agotada.'},409)
  const statements: D1PreparedStatement[] = []
  const products = []
  for(let i=0;i<quantity;i++){
    const destination=destinations[i]
    const id=crypto.randomUUID(), publicCode=generateHumanCode(10), seq=start+i
    const displayCode=physicalArtifactCode('L',seq)
    statements.push(c.env.DB.prepare("INSERT INTO intap_artifacts(id,public_code,product_type,status,owner_user_id,profile_id,activated_at,created_at,updated_at) SELECT ?,?,?,'activated',user_id,id,datetime('now'),datetime('now'),datetime('now') FROM profiles WHERE id=? AND user_id=? AND is_active=1").bind(id,publicCode,productType,profileId,owner))
    statements.push(c.env.DB.prepare("INSERT INTO artifact_display_identifiers(artifact_id,display_code,product_line,sequence_number) VALUES (?,?,'L',?)").bind(id,displayCode,seq))
    statements.push(c.env.DB.prepare("INSERT INTO artifact_kit_metadata(artifact_id,destination) VALUES (?,?)").bind(id,destination))
    products.push({id,public_code:publicCode,display_code:displayCode,destination,public_url:publicArtifactUrl(artifactWebOrigin(c),publicCode)})
  }
  statements.unshift(c.env.DB.prepare("INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES (?,?,?)").bind(requestId,fingerprint,JSON.stringify(products)))
  try { await c.env.DB.batch(statements) } catch(error) {
    const replay = await c.env.DB.prepare("SELECT fingerprint,response_json FROM artifact_kit_requests WHERE id=?").bind(requestId).first()
    if (replay) {
      if (replay.fingerprint !== fingerprint) return c.json({ok:false,error:'Solicitud ya utilizada.'},409)
      return c.json({ok:true,data:JSON.parse(String(replay.response_json))},200)
    }
    // Retry only a confirmed rolled-back uniqueness conflict; never retry ambiguous failures.
    if (attempt<2 && /UNIQUE constraint failed: (artifact_display_identifiers\.|intap_artifacts\.public_code)/i.test(String(error))) continue
    console.error('[kit-expand]',error)
    return c.json({ok:false,error:'No se pudo completar el lote. Verifique el inventario antes de reintentar.'},409)
  }
  return c.json({ok:true,data:products},201)
  }
  return c.json({ok:false,error:'Conflicto de inventario.'},409)
})

app.patch('/api/v1/superadmin/artifacts/:id/profile', requireSuperAdmin('support'), async (c) => {
  const id = String(c.req.param('id') || '').trim()
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const profileId = body?.profile_id == null || body.profile_id === '' ? null : String(body.profile_id).trim()

  const artifact = await c.env.DB.prepare(
    'SELECT a.id, a.status, COALESCE(km.artifact_id,( SELECT bk.artifact_id FROM artifact_base_kits bk WHERE bk.artifact_id=a.id )) AS kit_id FROM intap_artifacts a LEFT JOIN artifact_kit_metadata km ON km.artifact_id=a.id WHERE a.id = ? LIMIT 1'
  ).bind(id).first()
  if (!artifact) return c.json({ ok: false, error: 'Producto no encontrado.' }, 404)
  if (!['activated', 'suspended'].includes(String((artifact as any).status))) {
    return c.json({ ok: false, error: 'El destino solo puede administrarse después de activar el producto.' }, 409)
  }

  if ((artifact as any).kit_id) return c.json({ok:false,error:'El destino de un producto de kit requiere el flujo específico de administración.'},409)

  if (profileId) {
    const profile = await c.env.DB.prepare(
      'SELECT id FROM profiles WHERE id = ? AND is_active = 1 LIMIT 1'
    ).bind(profileId).first()
    if (!profile) return c.json({ ok: false, error: 'Perfil destino no encontrado o inactivo.' }, 404)
  }

  const changed = await c.env.DB.prepare(
    "UPDATE intap_artifacts SET profile_id = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('activated','suspended') AND NOT EXISTS (SELECT 1 FROM artifact_kit_metadata km WHERE km.artifact_id=intap_artifacts.id) AND NOT EXISTS (SELECT 1 FROM artifact_base_kits bk WHERE bk.artifact_id=intap_artifacts.id)"
  ).bind(profileId, id).run()
  if (Number(changed.meta.changes || 0) !== 1) return c.json({ok:false,error:'El producto cambió durante la operación.'},409)

  const row = await c.env.DB.prepare(
    SUPERADMIN_ARTIFACT_SELECT + ' WHERE a.id = ? LIMIT 1'
  ).bind(id).first()
  return c.json({ ok: true, data: row ? normalizeSuperAdminArtifact(c, row) : null })
})

app.patch('/api/v1/superadmin/artifacts/:id/status', requireSuperAdmin('support'), async (c) => {
  const id = String(c.req.param('id') || '').trim()
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const nextStatus = String(body?.status || '').trim().toLowerCase()
  if (!['activated', 'suspended', 'revoked'].includes(nextStatus)) {
    return c.json({ ok: false, error: 'Estado operativo inválido.' }, 400)
  }

  const current = await c.env.DB.prepare(
    'SELECT id, status, owner_user_id FROM intap_artifacts WHERE id = ? LIMIT 1'
  ).bind(id).first()
  if (!current) return c.json({ ok: false, error: 'Producto no encontrado.' }, 404)

  const currentStatus = String((current as any).status)
  const allowed =
    (nextStatus === 'revoked' && currentStatus !== 'revoked') ||
    (currentStatus === 'activated' && nextStatus === 'suspended') ||
    (currentStatus === 'suspended' && nextStatus === 'activated')

  if (!allowed) {
    return c.json({ ok: false, error: 'Transición de estado no permitida.', current_status: currentStatus }, 409)
  }
  if (nextStatus === 'activated' && !(current as any).owner_user_id) {
    return c.json({ ok: false, error: 'No se puede activar operativamente un producto sin propietario.' }, 409)
  }

  const [event, update] = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO artifact_inventory_events(artifact_id,action,actor,previous_value,next_value)
      SELECT id,'status_changed',?,status,? FROM intap_artifacts WHERE id=? AND status=?
      AND (?<>'activated' OR owner_user_id IS NOT NULL)`).bind(c.get('adminUserId'),nextStatus,id,currentStatus,nextStatus),
    c.env.DB.prepare(`UPDATE intap_artifacts SET status=?,updated_at=datetime('now')
      WHERE id=? AND status=? AND (?<>'activated' OR owner_user_id IS NOT NULL)`).bind(nextStatus,id,currentStatus,nextStatus),
  ])
  if (event.meta.changes !== 1 || update.meta.changes !== 1) return c.json({ok:false,error:'El estado cambió. Actualiza la ficha.'},409)

  const row = await c.env.DB.prepare(
    SUPERADMIN_ARTIFACT_SELECT + ' WHERE a.id = ? LIMIT 1'
  ).bind(id).first()
  return c.json({ ok: true, data: row ? normalizeSuperAdminArtifact(c, row) : null })
})

app.post('/api/v1/superadmin/artifacts/:id/activation-code/rotate', requireSuperAdmin('support'), async (c) => {
  const id = String(c.req.param('id') || '').trim()
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const artifact = await c.env.DB.prepare(
    'SELECT id, public_code, status, owner_user_id FROM intap_artifacts WHERE id = ? LIMIT 1'
  ).bind(id).first()
  if (!artifact) return c.json({ ok: false, error: 'Producto no encontrado.' }, 404)
  if ((artifact as any).owner_user_id || !['available', 'unassigned'].includes(String((artifact as any).status))) {
    return c.json({ ok: false, error: 'No se puede emitir otro código después de que el producto fue reclamado.' }, 409)
  }

  const reserved = await c.env.DB.prepare(`
    SELECT 1 FROM artifact_display_identifiers di
    JOIN artifact_base_kits bk ON bk.artifact_id=di.artifact_id
    WHERE di.artifact_id=? AND di.product_line='P'
  `).bind(id).first()
  if (reserved && !await c.env.DB.prepare(
    'SELECT 1 FROM sponsor_artifacts WHERE artifact_id=?'
  ).bind(id).first()) {
    return c.json({ ok: false, error: 'Asigna el KIT a un patrocinador antes de rotar su activación.' }, 409)
  }

  const expiresAt = body?.expires_at == null || body.expires_at === '' ? null : String(body.expires_at).trim()
  if (expiresAt && Number.isNaN(new Date(expiresAt).getTime())) {
    return c.json({ ok: false, error: 'Fecha de vencimiento inválida.' }, 400)
  }

  const activationCode = generateHumanCode(20)
  const activationHash = await hashActivationCode(activationCode)
  const activationId = crypto.randomUUID()
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '')

  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE artifact_activation_codes SET status = 'revoked' WHERE artifact_id = ? AND status = 'active'"
    ).bind(id),
    c.env.DB.prepare(
      "UPDATE artifact_activation_intents SET status = 'revoked', revoked_at = ? WHERE artifact_id = ? AND status = 'active'"
    ).bind(now, id),
    c.env.DB.prepare(
      `INSERT INTO artifact_activation_codes
        (id, artifact_id, activation_code_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, 'active', ?, datetime('now'))`
    ).bind(activationId, id, activationHash, expiresAt),
  ])

  return c.json({
    ok: true,
    data: {
      artifact_id: id,
      public_code: (artifact as any).public_code,
      expires_at: expiresAt,
      credential_rotated: true,
    },
  }, 201)
})


// ─── /me endpoints — sub-app aislado, requireAuth se aplica una sola vez ──

const me = new Hono<{ Bindings: Bindings; Variables: Variables }>()
me.use('*', requireAuth)

type FreePublicationReadiness = {
  ready: boolean
  missing: string[]
  steps: {
    identifier: boolean
    identity: boolean
    photo: boolean
    hero: boolean
    contact: boolean
    quick_actions: boolean
    portfolio: boolean
    services: boolean
  }
  counts: { quick_actions: number; portfolio: number; services: number }
  recommendations?: {id:string; label:string}[]
}

async function getFreePublicationReadiness(c: any, profileId: string): Promise<FreePublicationReadiness> {
  const [profileRow, contactRow, quickRow, galleryRow, servicesRow] = await Promise.all([
    c.env.DB.prepare(`SELECT slug,name,bio,avatar_url,hero_url,template_data FROM profiles WHERE id=? LIMIT 1`).bind(profileId).first(),
    c.env.DB.prepare(`SELECT whatsapp,phone,email FROM profile_contact WHERE profile_id=? LIMIT 1`).bind(profileId).first(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM profile_social_links WHERE profile_id=? AND enabled=1 AND type IN ('call','instagram','location','email','tiktok')`).bind(profileId).first(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM profile_gallery WHERE profile_id=?`).bind(profileId).first(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM profile_products WHERE profile_id=? AND trim(COALESCE(title,''))<>''`).bind(profileId).first(),
  ])
  const profile=(profileRow||{}) as any
  const contact=(contactRow||{}) as any
  let templateData:Record<string,any>={}
  try { templateData=JSON.parse(String(profile.template_data||'{}')) } catch { templateData={} }
  const slug=String(profile.slug||'').trim()
  const role=String(templateData.role||templateData.title||'').trim()
  const quickActions=Number((quickRow as any)?.n||0)
  const portfolio=Number((galleryRow as any)?.n||0)
  const services=Number((servicesRow as any)?.n||0)
  const isStarter=(value:unknown)=>String(value||'').includes('/assets/free-starter/')
  const steps={
    identifier:Boolean(slug && !slug.startsWith('kawvo-')),
    identity:Boolean(String(profile.name||'').trim() && role && templateData.free_identity_confirmed===true),
    photo:Boolean(String(profile.avatar_url||'').trim() && !isStarter(profile.avatar_url)),
    hero:Boolean(String(profile.hero_url||'').trim() && !isStarter(profile.hero_url)),
    contact:Boolean(String(contact.whatsapp||'').trim() || String(contact.phone||'').trim() || String(contact.email||'').trim()),
    quick_actions:quickActions>=2,
    portfolio:portfolio>=1,
    services:services>=1,
  }
  const required:[keyof typeof steps,string][]=[
    ['identifier','Elige tu usuario público'],
    ['identity','Completa tu nombre o negocio y cargo'],
    ['photo','Agrega tu foto de perfil'],
    ['hero','Agrega tu portada'],
  ]
  const physicalComplete=templateData.physical_activation_onboarding?.status==='complete'
  const missing=required.filter(([key])=>!steps[key] && !(physicalComplete && ((key==='photo' && profile.avatar_url)||(key==='hero' && profile.hero_url)))).map(([,label])=>label)
  const [realGallery,review,bank]=await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM profile_gallery WHERE profile_id=? AND image_key NOT LIKE '%/assets/free-starter/%'").bind(profileId).first(),
    c.env.DB.prepare("SELECT enabled,google_review_url FROM profile_review_settings WHERE profile_id=?").bind(profileId).first().catch(()=>null),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM profile_bank_accounts WHERE profile_id=? AND is_active=1").bind(profileId).first().catch(()=>null),
  ])
  const checks=[
    {id:'identity',label:'Foto o logo propio',done:steps.photo},
    {id:'identity',label:'Portada propia',done:steps.hero},
    {id:'identity',label:'Cuenta un poco sobre ti o tu trabajo',done:!!String(profile.bio||'').trim() && profile.bio!==templateData.free_starter_temporary_bio},
    {id:'portfolio',label:'Tu portafolio: '+Number(realGallery?.n||0)+'/5 fotos propias',done:Number(realGallery?.n||0)>=5},
    {id:'reviews',label:'Reseñas de Google',done:Number(review?.enabled)===1 && !!review?.google_review_url},
    {id:'bank',label:'Cuentas bancarias',done:Number(bank?.n||0)>0},
  ]
  return { ready:missing.length===0, missing, steps, counts:{quick_actions:quickActions,portfolio,services}, recommendations:checks.filter(item=>!item.done).map(({id,label})=>({id,label})) }
}

me.get('/', async (c) => {
  const userId = c.get('userId') as string
  const user = await c.env.DB.prepare(
    'SELECT email FROM users WHERE id=?'
  ).bind(userId).first()
  const isMulti = String((user as any)?.email || '')
    .trim().toLowerCase() === 'intapcard@gmail.com'
  const selectedProfile = isMulti
    ? await resolveClassicEditorProfile(c,userId)
    : null
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, p.id as profile_id, p.slug, p.name, p.bio,
            p.avatar_url, p.category, p.subcategory, p.is_published, p.theme_id,
            p.accent_color, p.button_style, p.layout_id,
            p.free_palette_id, p.free_brand_color,
            p.hero_url, p.hero_position_x, p.hero_position_y, p.hero_zoom,
            p.template_id, p.template_data, p.plan_id
     FROM users u
     LEFT JOIN profiles p ON p.user_id = u.id
       AND (? = 0 OR p.id = ?)
     WHERE u.id = ? LIMIT 1`
  ).bind(isMulti ? 1 : 0, selectedProfile?.id || null, userId).first()
  if (!row) return c.json({ ok: false, error: 'User not found' }, 404)

  const r = row as any
  let hasContact = false
  let hasLinks = false
  // Plan / trial / retention summary (nullable if no profile yet)
  let planSummary: {
    plan_code: string
    trial_status: 'active' | 'expired' | 'none'
    trial_expires_at: string | null
    paused_features_count: number
    recoverable_items_count: number
  } | null = null

  if (r.profile_id) {
    const [contactRow, linksRow, overrideRow] = await Promise.all([
      c.env.DB.prepare(`SELECT profile_id FROM profile_contact WHERE profile_id = ? LIMIT 1`).bind(r.profile_id).first(),
      c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_links WHERE profile_id = ?`).bind(r.profile_id).first(),
      // Trial info — silenced if table doesn't exist (pre-migration 0023)
      c.env.DB.prepare(`SELECT trial_ends_at FROM profile_plan_overrides WHERE profile_id = ? LIMIT 1`)
        .bind(r.profile_id).first().catch(() => null),
    ])
    hasContact = !!contactRow
    hasLinks   = ((linksRow as any)?.n || 0) > 0

    const trialEndsAt  = (overrideRow as any)?.trial_ends_at ?? null
    const trialActive  = trialEndsAt ? new Date(trialEndsAt + 'Z') > new Date() : false
    const trialExpired = trialEndsAt ? !trialActive : false
    const trialStatus: 'active' | 'expired' | 'none' =
      trialActive ? 'active' : (trialExpired ? 'expired' : 'none')

    // Light retention counts (no full ID arrays) to keep /me fast
    const [exceededLinks, exceededPhotos, exceededFaqs, exceededProducts, exceededVideos, expiredModCount] =
      await Promise.all([
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_links WHERE profile_id = ?`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_gallery WHERE profile_id = ?`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_faqs WHERE profile_id = ?`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_products WHERE profile_id = ?`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_videos WHERE profile_id = ?`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
        c.env.DB.prepare(`SELECT COUNT(*) as n FROM profile_modules pm WHERE pm.profile_id = ? AND pm.expires_at IS NOT NULL AND pm.expires_at <= datetime('now')`).bind(r.profile_id).first().then(row => (row as any)?.n ?? 0).catch(() => 0),
      ])

    // Use current entitlements to compute exceeded counts for the summary
    const ents = await getEntitlements(c, r.profile_id).catch(() => null)
    let recoverable = 0
    let pausedFeatures = expiredModCount > 0 ? 1 : 0
    if (ents) {
      const exceeded = {
        links:    Math.max(0, exceededLinks    - ents.maxLinks),
        photos:   Math.max(0, exceededPhotos   - ents.maxPhotos),
        faqs:     Math.max(0, exceededFaqs     - ents.maxFaqs),
        products: Math.max(0, exceededProducts - ents.maxProducts),
        videos:   Math.max(0, exceededVideos   - ents.maxVideos),
      }
      recoverable      = exceeded.links + exceeded.photos + exceeded.faqs + exceeded.products + exceeded.videos
      pausedFeatures  += (exceeded.links    > 0 ? 1 : 0) +
                         (exceeded.photos   > 0 ? 1 : 0) +
                         (exceeded.faqs     > 0 ? 1 : 0) +
                         (exceeded.products > 0 ? 1 : 0) +
                         (exceeded.videos   > 0 ? 1 : 0)
    }

    planSummary = {
      plan_code:               r.plan_id ?? 'free',
      trial_status:            trialStatus,
      trial_expires_at:        trialEndsAt,
      paused_features_count:   pausedFeatures,
      recoverable_items_count: recoverable,
    }
  }

  const onboardingStatus = {
    hasProfile: !!r.profile_id,
    hasSlug: !!r.slug,
    hasCategory: !!r.category,
    hasContact,
    hasLinks,
  }

  const templateData = (() => { try { return JSON.parse(r.template_data || '{}') } catch { return {} } })()
  const freeReadiness = r.profile_id && String(r.plan_id || 'free') === 'free'
    ? await getFreePublicationReadiness(c, String(r.profile_id)).catch(() => null)
    : null
  return c.json({
    ok: true,
    data: {
      ...r,
      profileId: r.profile_id,
      onboardingStatus,
      templateData,
      freeReadiness,
      // Plan / retention summary — null if user has no profile yet
      ...(planSummary ?? {}),
    },
  })
})

// ── Physical artifacts owned by the authenticated user ───────────────────

export async function kitOwnerScope(c: any, userId: string): Promise<string | null | false> {
  const user = await c.env.DB.prepare('SELECT email FROM users WHERE id=?').bind(userId).first()
  if (String(user?.email || '').trim().toLowerCase() !== 'intapcard@gmail.com') return null
  const active = await readIntapSelection(c)
  if (!active || !['free','paid'].includes(active.kind) || !matchesActiveIntapTab(c, active)) return false
  return active.id
}

me.patch('/artifacts/:id/kit-metadata', async (c) => {
  const userId = c.get('userId') as string
  const id = c.req.param('id')
  const scope = await kitOwnerScope(c,userId)
  if (scope === false) return c.json({ok:false,error:'Selecciona la cuenta activa.'},403)
  let body: any
  try { body = await c.req.json() } catch { return c.json({ok:false,error:'JSON inválido.'},400) }
  if (!body || typeof body.name !== 'string' || typeof body.location !== 'string' || body.name.trim().length > 120 || body.location.trim().length > 160) return c.json({ok:false,error:'Metadatos inválidos.'},400)
  const result = await c.env.DB.prepare(
    `INSERT INTO artifact_private_metadata(artifact_id,name,location)
      SELECT a.id,?,? FROM intap_artifacts a WHERE a.id=? AND a.owner_user_id=? AND a.status='activated' AND (? IS NULL OR a.profile_id=?)
      ON CONFLICT(artifact_id) DO UPDATE SET name=excluded.name,location=excluded.location,updated_at=datetime('now')`
  ).bind(body.name.trim(),body.location.trim(),id,userId,scope,scope).run()
  if (!result.meta.changes) return c.json({ok:false,error:'Producto no disponible.'},404)
  return c.json({ok:true})
})

me.get('/artifacts/kit-links', async (c) => {
  const userId = c.get('userId')
  const scope = await kitOwnerScope(c,userId)

  if(scope===false)
    return c.json({ok:false,error:'Perfil no disponible.'},404)

  const requestedProfileId=String(c.req.query('profile_id') || '').trim()
  const profileId=scope === null ? requestedProfileId : scope

  const rows=await c.env.DB.prepare(
    `SELECT a.public_code,a.profile_id
       FROM intap_artifacts a
       JOIN artifact_base_kits bk ON bk.artifact_id=a.id
       JOIN profiles p ON p.id=a.profile_id
      WHERE a.owner_user_id=?
        AND p.user_id=?
        AND a.status='activated'
        AND p.is_active=1
        AND (? IS NULL OR a.profile_id=?)
        AND (?='' OR a.profile_id=?)
      ORDER BY a.created_at ASC,a.id ASC
      LIMIT 2`
  ).bind(userId,userId,scope,scope,profileId,profileId).all()

  const items=rows.results || []

  if(!items.length)
    return c.json({ok:true,data:null},200,{'Cache-Control':'no-store'})

  if(items.some(row=>row.profile_id!==items[0].profile_id))
    return c.json({ok:true,data:null},200,{'Cache-Control':'no-store'})

  const links=kitBaseLinks(
    publicArtifactUrl(artifactWebOrigin(c),String(items[0].public_code))
  )

  return c.json({
    ok:true,
    data:{profile_id:items[0].profile_id,...links}
  },200,{'Cache-Control':'no-store'})
})

me.get('/artifacts', async (c) => {
  const userId = c.get('userId') as string
  const scope = await kitOwnerScope(c,userId)
  if (scope === false) return c.json({ok:false,error:'Selecciona la cuenta activa.'},403)
  const rows = await c.env.DB.prepare(
    `SELECT a.id, a.public_code, a.product_type, a.status, a.profile_id,
            a.activated_at, a.created_at, a.updated_at,
            p.slug as profile_slug, p.name as profile_name, di.display_code,
            COALESCE(km.destination,'profile') AS destination, CASE WHEN km.artifact_id IS NOT NULL OR EXISTS (
              SELECT 1 FROM artifact_base_kits bk
              WHERE bk.artifact_id=a.id
            ) THEN 1 ELSE 0 END AS kit_bound,
            COALESCE(pm.name,'') AS name, COALESCE(pm.location,'') AS location
       FROM intap_artifacts a
       LEFT JOIN profiles p ON p.id = a.profile_id
       LEFT JOIN artifact_kit_metadata km ON km.artifact_id = a.id
       LEFT JOIN artifact_private_metadata pm ON pm.artifact_id = a.id
       LEFT JOIN artifact_display_identifiers di ON di.artifact_id = a.id
      WHERE a.owner_user_id = ? AND (? IS NULL OR a.profile_id=?)
      ORDER BY a.created_at DESC`
  ).bind(userId,scope,scope).all()

  return c.json({
    ok: true,
    data: (rows.results as any[]).map(row => ({ ...artifactPublicResponse(c, row), display_code: row.display_code ?? null, destination: row.destination, kit_bound: Number(row.kit_bound) === 1, can_unlink: scope === null && Number(row.kit_bound) !== 1 && Boolean(row.profile_id) && row.status !== 'revoked', name: row.name, location: row.location })),
  })
})

me.get('/artifacts/activation/intent', async (c) => {
  const rawIntent = parseCookie(c.req.header('Cookie') || '', cookieNames(c.env).activationIntent)
  if (!rawIntent) return c.json({ ok: false, error: 'No hay una activación pendiente.' }, 404)

  const intentHash = await sha256Hex(rawIntent)
  const row = await c.env.DB.prepare(
    `SELECT a.public_code, a.product_type
       FROM artifact_activation_intents i
       JOIN artifact_activation_codes ac ON ac.id = i.activation_code_id
       JOIN intap_artifacts a ON a.id = i.artifact_id
      WHERE i.intent_hash = ?
        AND i.status = 'active'
        AND i.revoked_at IS NULL
        AND i.expires_at > datetime('now')
        AND ac.status = 'active'
        AND (ac.expires_at IS NULL OR ac.expires_at > datetime('now'))
        AND a.owner_user_id IS NULL
        AND a.status IN ('available', 'unassigned')
      LIMIT 1`
  ).bind(intentHash).first()

  if (!row) {
    return c.json({ ok: false, error: 'La activación ya no está disponible.' }, 409, {
      'Set-Cookie': clearActivationIntentCookie(c),
    })
  }

  if (await commerciallyBlocked(c.env, 'kawlink', String((row as any).public_code), 'code')) return c.json(commercialBlock, 409)
  return c.json({ ok: true, data: row })
})

// The former typed-secret activation paths must not bypass the canonical
// scan/confirm identity and exact-product checks.
me.post('/artifacts/activate', (c) => c.json({ok:false,code:'legacy_activation_retired',error:'Escanea el QR/NFC del producto y confirma tu cuenta.'},410))
me.post('/artifacts/activate-direct', (c) => c.json({ok:false,code:'legacy_activation_retired',error:'Escanea el QR/NFC del producto y confirma tu cuenta.'},410))

me.patch('/artifacts/:id/profile', async (c) => {
  const userId = c.get('userId') as string
  const artifactId = c.req.param('id')
  const scope = await kitOwnerScope(c,userId)
  if (scope === false || scope !== null) return c.json({ok:false,error:'Usa la administración de la cuenta activa.'},403)
  let body: any
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profileId = body?.profile_id == null || body.profile_id === ''
    ? null
    : String(body.profile_id).trim()
  if (profileId) {
    const profile = await c.env.DB.prepare(
      `SELECT id FROM profiles WHERE id = ? AND user_id = ? AND is_active = 1 LIMIT 1`
    ).bind(profileId, userId).first()
    if (!profile) return c.json({ ok: false, error: 'Perfil no autorizado.' }, 403)
  }

  const result = await c.env.DB.prepare(
    `UPDATE intap_artifacts
        SET profile_id = ?, updated_at = datetime('now')
      WHERE id = ? AND owner_user_id = ? AND status = 'activated'
        AND NOT EXISTS (SELECT 1 FROM artifact_kit_metadata km WHERE km.artifact_id=intap_artifacts.id) AND NOT EXISTS (SELECT 1 FROM artifact_base_kits bk WHERE bk.artifact_id=intap_artifacts.id)`
  ).bind(profileId, artifactId, userId).run()
  if (Number((result as any)?.meta?.changes || 0) !== 1) {
    return c.json({ ok: false, error: 'Artefacto no encontrado o no pertenece a tu cuenta.' }, 404)
  }

  const row = await c.env.DB.prepare(
    `SELECT a.id, a.public_code, a.product_type, a.status, a.profile_id,
            a.activated_at, a.created_at, a.updated_at,
            p.slug as profile_slug, p.name as profile_name
       FROM intap_artifacts a
       LEFT JOIN profiles p ON p.id = a.profile_id
      WHERE a.id = ? AND a.owner_user_id = ? LIMIT 1`
  ).bind(artifactId, userId).first()
  return c.json({ ok: true, data: row ? artifactPublicResponse(c, row) : null })
})

me.post('/profile/claim', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const slug = String(body.slug || '').trim().toLowerCase()
  const RESERVED_SLUGS = new Set([
    // rutas del Worker / API
    'api', 'auth', 'me', 'assets', 'health', 'public',
    // rutas del panel admin (app.intaprd.com)
    'admin', 'login', 'logout', 'check-email', 'onboarding',
    'dashboard', 'settings', 'account', 'profile', 'superadmin', 'activate', 'l', 'artifacts',
    // rutas de la landing (intaprd.com)
    'about', 'pricing', 'blog', 'help', 'terms', 'privacy', 'contact',
    // técnicos
    'www', 'favicon', 'static', 'images', 'app', 'link',
  ])
  if (!slug || !/^[a-z0-9_-]{2,32}$/.test(slug))
    return c.json({ ok: false, error: 'Slug inválido (2–32 chars, a-z 0-9 _ -)' }, 400)
  if (RESERVED_SLUGS.has(slug))
    return c.json({ ok: false, error: 'Slug reservado' }, 400)

  const multi = await sponsoredMultiProfileAccess(c, userId)
  if (!multi && await independentModalityConflict(c.env.DB, userId)) return c.json(LINK_MODALITY_CONFLICT, 409)

  const existing = await c.env.DB.prepare(
    `SELECT id FROM profiles WHERE user_id = ? LIMIT 1`
  ).bind(userId).first()
  if (existing) return c.json({ ok: false, error: 'Ya tienes un perfil' }, 409)

  const taken = await c.env.DB.prepare(
    `SELECT id FROM profiles WHERE slug = ? LIMIT 1`
  ).bind(slug).first()
  if (taken) return c.json({ ok: false, error: 'Slug no disponible' }, 409)

  const profileId = crypto.randomUUID()
  try {
    await c.env.DB.prepare(
      `INSERT INTO profiles (
         id, user_id, slug, plan_id, theme_id, layout_id, is_published
       )
       VALUES (?, CASE WHEN (? = 1 OR NOT EXISTS (${INDEPENDENT_MODALITY_CONFLICT_SQL})) THEN ? ELSE NULL END,
         ?, 'free', 'default', 'esencial', 0)`
    ).bind(profileId, multi ? 1 : 0, userId, userId, userId, userId, slug).run()
  } catch (e: any) {
    if (!multi && await independentModalityConflict(c.env.DB, userId)) return c.json(LINK_MODALITY_CONFLICT, 409)
    console.error('[POST /me/profile/claim] D1 error:', e)
    return c.json({ ok: false, error: e?.message || 'Error al crear perfil' }, 500)
  }
  return c.json({ ok: true, profile_id: profileId, slug }, 201)
})

me.put('/profile', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const name = body.name !== undefined ? String(body.name || '').trim() : undefined
  const bio = body.bio !== undefined ? String(body.bio || '').trim() : undefined
  const avatar_url = body.avatar_url !== undefined ? String(body.avatar_url || '').trim() : undefined
  const category = body.category !== undefined ? String(body.category || '').trim() : undefined
  const subcategory = body.subcategory !== undefined ? String(body.subcategory || '').trim() : undefined
  const VALID_THEMES = ['default', 'light', 'modern', 'bento', 'classic', 'ocean', 'sunset', 'midnight']
  const theme_id = body.theme_id !== undefined && VALID_THEMES.includes(String(body.theme_id))
    ? String(body.theme_id) : undefined
  const is_published = body.is_published !== undefined ? (body.is_published ? 1 : 0) : undefined

  const VALID_FREE_LAYOUTS = ['impacto', 'personal', 'esencial']
  const layout_id = body.layout_id !== undefined
    ? (VALID_FREE_LAYOUTS.includes(String(body.layout_id))
        ? String(body.layout_id)
        : null)
    : undefined

  if (body.layout_id !== undefined && layout_id === null) {
    return c.json({
      ok: false,
      error: 'Estilo de perfil no válido',
    }, 400)
  }

  if (
    body.layout_id !== undefined &&
    String((profile as any).plan_id || 'free') !== 'free'
  ) {
    return c.json({
      ok: false,
      error: 'El estilo solicitado pertenece al perfil Gratis',
    }, 403)
  }
  const VALID_TEMPLATES = [
    'restaurante',
    'servicios',
    'eventos',
    'real_estate_novi_v4',
    'automotive_jason_v3',
    'events_1a_v1',
    'car_rental_rentao_v1',
  ]
  const template_id = body.template_id !== undefined
    ? (VALID_TEMPLATES.includes(String(body.template_id)) ? String(body.template_id) : null)
    : undefined
  const template_data = body.template_data !== undefined
    ? JSON.stringify(typeof body.template_data === 'object' ? body.template_data : {})
    : undefined

  if (is_published === 1 && String((profile as any).plan_id || 'free') === 'free') {
    const readiness = await getFreePublicationReadiness(c, String((profile as any).id))
    if (!readiness.ready) {
      return c.json({
        ok: false,
        error: 'profile_incomplete',
        message: 'Completa los pasos mínimos antes de publicar tu perfil.',
        readiness,
      }, 422)
    }
  }

  try {
    await c.env.DB.prepare(
      `UPDATE profiles
       SET name          = COALESCE(?1, name),
           bio           = COALESCE(?2, bio),
           avatar_url    = COALESCE(?3, avatar_url),
           category      = COALESCE(?4, category),
           subcategory   = COALESCE(?5, subcategory),
           theme_id      = COALESCE(?6, theme_id),
           is_published  = COALESCE(?7, is_published),
           layout_id     = COALESCE(?9, layout_id),
           template_id   = COALESCE(?10, template_id),
           template_data = COALESCE(?11, template_data),
           updated_at    = datetime('now')
       WHERE id = ?8`
    ).bind(
      name ?? null, bio ?? null, avatar_url ?? null, category ?? null, subcategory ?? null,
      theme_id ?? null, is_published ?? null, (profile as any).id,
      layout_id ?? null, template_id ?? null, template_data ?? null,
    ).run()
  } catch (e: any) {
    console.error('[PUT /me/profile] D1 error:', e)
    return c.json({ ok: false, error: e?.message || 'Error al guardar perfil' }, 500)
  }
  if(c.get('freeDemoDelegated')&&is_published!==undefined){
    const demoId=String(c.get('freeDemoId')||'')
    if(is_published===1){
      await c.env.DB.prepare("UPDATE free_demo_v2_profiles SET status='published',published_at=COALESCE(published_at,datetime('now')),updated_at=datetime('now') WHERE id=? AND status!='claimed'").bind(demoId).run()
    }else{
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE free_demo_v2_profiles SET status='draft',updated_at=datetime('now') WHERE id=? AND status!='claimed'").bind(demoId),
        c.env.DB.prepare("UPDATE free_demo_v2_claims SET status='revoked',revoked_at=datetime('now') WHERE demo_id=? AND status='active'").bind(demoId),
      ])
    }
  }
  return c.json({ ok: true })
})

me.post('/profile/avatar', async (c) => {
  const userId = c.get('userId') as string

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const fd = await c.req.formData()
  const fileVal = fd.get('file')

  if (!(fileVal && typeof fileVal === 'object' && 'name' in (fileVal as any) && 'stream' in (fileVal as any))) {
    return c.json({ ok: false, error: 'Archivo requerido' }, 400)
  }

  const file = fileVal as any as File
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif']
  if (!ALLOWED_EXTS.includes(ext)) return c.json({ ok: false, error: 'Formato no permitido' }, 400)

  const profileId = (profile as any).id
  const key = `avatars/${profileId}/${crypto.randomUUID()}.${ext}`

  await c.env.BUCKET.put(key, file.stream(), {
    httpMetadata: { contentType: file.type || 'image/jpeg' },
  })

  const origin = new URL(c.req.url).origin
  const encodedKey = key.split('/').map(encodeURIComponent).join('/')
  const avatarUrl = `${origin}/api/v1/public/assets/${encodedKey}`

  await c.env.DB.prepare(
    `UPDATE profiles SET avatar_url = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(avatarUrl, profileId).run()

  return c.json({ ok: true, avatar_url: avatarUrl })
})

me.post('/profile/hero', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ok:false,error:'Perfil no encontrado'},404)
  const fd=await c.req.formData(); const fileVal=fd.get('file')
  if (!(fileVal && typeof fileVal==='object' && 'name' in (fileVal as any) && 'stream' in (fileVal as any))) return c.json({ok:false,error:'Archivo requerido'},400)
  const file=fileVal as any as File
  const ext=file.name.split('.').pop()?.toLowerCase()||'jpg'
  if (!['jpg','jpeg','png','webp'].includes(ext)) return c.json({ok:false,error:'Formato no permitido'},400)
  const profileId=(profile as any).id
  const key=`heroes/${profileId}/${crypto.randomUUID()}.${ext}`
  await c.env.BUCKET.put(key,file.stream(),{httpMetadata:{contentType:file.type||'image/jpeg'}})
  const origin=new URL(c.req.url).origin
  const encodedKey=key.split('/').map(encodeURIComponent).join('/')
  const heroUrl=`${origin}/api/v1/public/assets/${encodedKey}`
  await c.env.DB.prepare(`UPDATE profiles SET hero_url=?,hero_position_x=50,hero_position_y=50,hero_zoom=1,updated_at=datetime('now') WHERE id=?`).bind(heroUrl,profileId).run()
  return c.json({ok:true,hero_url:heroUrl})
})

me.put('/profile/slug', async (c) => {
  const userId = c.get('userId') as string
  if(c.get('freeDemoDelegated'))return c.json({ok:false,error:'El usuario / slug de una Demo publicada se administra desde SuperAdmin y permanece bloqueado.',code:'slug_locked'},409)
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const newSlug = String(body.slug || '').trim().toLowerCase()
  const RESERVED_SLUGS = new Set([
    'api', 'auth', 'me', 'assets', 'health', 'public',
    'admin', 'login', 'logout', 'check-email', 'onboarding',
    'dashboard', 'settings', 'account', 'profile', 'superadmin',
    'about', 'pricing', 'blog', 'help', 'terms', 'privacy', 'contact',
    'www', 'favicon', 'static', 'images', 'app', 'link',
  ])

  if (!newSlug || !/^[a-z0-9_-]{2,32}$/.test(newSlug))
    return c.json({ ok: false, error: 'Slug inválido (2–32 chars, a-z 0-9 _ -)' }, 400)
  if (RESERVED_SLUGS.has(newSlug))
    return c.json({ ok: false, error: 'Slug reservado' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  if ((profile as any).slug === newSlug) return c.json({ ok: true, slug: newSlug })

  const taken = await c.env.DB.prepare(
    `SELECT id FROM profiles WHERE slug = ? AND id != ? LIMIT 1`
  ).bind(newSlug, (profile as any).id).first()
  if (taken) return c.json({ ok: false, error: 'Slug no disponible' }, 409)

  await c.env.DB.prepare(
    `UPDATE profiles SET slug = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(newSlug, (profile as any).id).run()

  return c.json({ ok: true, slug: newSlug })
})

me.get('/contact', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const contact = await c.env.DB.prepare(
    `SELECT whatsapp, email, phone, hours, address, map_url FROM profile_contact WHERE profile_id = ? LIMIT 1`
  ).bind((profile as any).id).first()
  return c.json({ ok: true, data: contact || null })
})

me.put('/contact', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const waRaw = body.whatsapp_number !== undefined ? body.whatsapp_number : body.whatsapp
  const whatsapp = waRaw !== undefined ? normalizeWhatsApp(String(waRaw || '')) : undefined
  const email = body.email !== undefined ? String(body.email || '').trim() : undefined
  const phone = body.phone !== undefined ? String(body.phone || '').trim() : undefined
  const hours = body.hours !== undefined ? String(body.hours || '').trim() : undefined
  const address = body.address !== undefined ? String(body.address || '').trim() : undefined
  const map_url = body.map_url !== undefined ? String(body.map_url || '').trim() : undefined

  try {
    await c.env.DB.prepare(
      `INSERT INTO profile_contact (profile_id, whatsapp, email, phone, hours, address, map_url, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, datetime('now'))
       ON CONFLICT(profile_id) DO UPDATE SET
         whatsapp   = COALESCE(?2, whatsapp),
         email      = COALESCE(?3, email),
         phone      = COALESCE(?4, phone),
         hours      = COALESCE(?5, hours),
         address    = COALESCE(?6, address),
         map_url    = COALESCE(?7, map_url),
         updated_at = datetime('now')`
    ).bind(
      (profile as any).id,
      whatsapp ?? null, email ?? null, phone ?? null,
      hours ?? null, address ?? null, map_url ?? null,
    ).run()
  } catch (e: any) {
    console.error('[PUT /me/contact] D1 error:', e)
    return c.json({ ok: false, error: e?.message || 'Error al guardar contacto' }, 500)
  }
  return c.json({ ok: true })
})

me.get('/links', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const links = await c.env.DB.prepare(
    `SELECT id, label, url, sort_order, is_active, is_cta FROM profile_links
     WHERE profile_id = ? ORDER BY sort_order ASC`
  ).bind((profile as any).id).all()
  return c.json({ ok: true, data: links.results })
})

me.post('/links', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const label = String(body.label || '').trim()
  const url = String(body.url || '').trim()
  if (!label) return c.json({ ok: false, error: 'label required' }, 400)
  if (!url || !url.startsWith('http')) return c.json({ ok: false, error: 'valid url required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  const limitError = await checkPlanLimit(c as any, profileId, 'links')
  if (limitError) return limitError

  const maxRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) as mx FROM profile_links WHERE profile_id = ?`
  ).bind(profileId).first()
  const sortOrder = ((maxRow as any)?.mx ?? -1) + 1

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO profile_links (id, profile_id, label, url, sort_order) VALUES (?, ?, ?, ?, ?)`
  ).bind(id, profileId, label, url, sortOrder).run()

  console.log(JSON.stringify({
    level: 'info', event: 'link_created',
    route: '/api/v1/me/links', userId, profileId, linkId: id,
    requestId: c.req.header('cf-ray') || '',
  }))

  return c.json({ ok: true, id, sort_order: sortOrder }, 201)
})

// Register /reorder BEFORE /:id to avoid route collision
me.put('/links/reorder', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const orderedIds: string[] | undefined = Array.isArray(body.orderedIds) ? body.orderedIds : undefined
  const items: { id: string; sort_order: number }[] | undefined = Array.isArray(body.items) ? body.items : undefined
  if (!orderedIds && !items)
    return c.json({ ok: false, error: 'orderedIds array required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  if (orderedIds) {
    await Promise.all(orderedIds.map((id: string, index: number) =>
      c.env.DB.prepare(
        `UPDATE profile_links SET sort_order = ?, updated_at = datetime('now')
         WHERE id = ? AND profile_id = ?`
      ).bind(index, id, (profile as any).id).run()
    ))
  } else {
    await Promise.all(items!.map((item) =>
      c.env.DB.prepare(
        `UPDATE profile_links SET sort_order = ?, updated_at = datetime('now')
         WHERE id = ? AND profile_id = ?`
      ).bind(item.sort_order, item.id, (profile as any).id).run()
    ))
  }
  return c.json({ ok: true })
})

me.put('/links/:id', async (c) => {
  const userId = c.get('userId') as string
  const linkId = c.req.param('id')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const label = body.label !== undefined ? String(body.label || '').trim() : undefined
  const url = body.url !== undefined ? String(body.url || '').trim() : undefined
  const is_active = body.is_active !== undefined ? (body.is_active ? 1 : 0) : undefined

  await c.env.DB.prepare(
    `UPDATE profile_links
     SET label      = COALESCE(?1, label),
         url        = COALESCE(?2, url),
         is_active  = COALESCE(?3, is_active),
         updated_at = datetime('now')
     WHERE id = ?4 AND profile_id = ?5`
  ).bind(label ?? null, url ?? null, is_active ?? null, linkId, (profile as any).id).run()
  return c.json({ ok: true })
})

me.delete('/links/:id', async (c) => {
  const userId = c.get('userId') as string
  const linkId = c.req.param('id')

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `DELETE FROM profile_links WHERE id = ? AND profile_id = ?`
  ).bind(linkId, (profile as any).id).run()
  return c.json({ ok: true })
})

// ─── CTA de link ──────────────────────────────────────────────────────────

me.patch('/links/:id/cta', async (c) => {
  const userId = c.get('userId') as string
  const linkId = c.req.param('id')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id
  const is_cta = body.is_cta ? 1 : 0

  // Only one CTA allowed — clear all others if setting to true
  if (is_cta) {
    await c.env.DB.prepare(
      `UPDATE profile_links SET is_cta = 0, updated_at = datetime('now') WHERE profile_id = ?`
    ).bind(profileId).run()
  }
  await c.env.DB.prepare(
    `UPDATE profile_links SET is_cta = ?, updated_at = datetime('now') WHERE id = ? AND profile_id = ?`
  ).bind(is_cta, linkId, profileId).run()
  return c.json({ ok: true })
})

// ─── FAQs ─────────────────────────────────────────────────────────────────

me.get('/faqs', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const faqs = await c.env.DB.prepare(
    `SELECT id, question, answer, sort_order FROM profile_faqs
     WHERE profile_id = ? ORDER BY sort_order ASC`
  ).bind((profile as any).id).all()
  return c.json({ ok: true, data: faqs.results })
})

me.post('/faqs', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const question = String(body.question || '').trim()
  const answer = String(body.answer || '').trim()
  if (!question) return c.json({ ok: false, error: 'question required' }, 400)
  if (!answer) return c.json({ ok: false, error: 'answer required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  const limitError = await checkPlanLimit(c as any, profileId, 'faqs')
  if (limitError) return limitError

  const maxRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) as mx FROM profile_faqs WHERE profile_id = ?`
  ).bind(profileId).first()
  const sortOrder = ((maxRow as any)?.mx ?? -1) + 1

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO profile_faqs (id, profile_id, question, answer, sort_order) VALUES (?, ?, ?, ?, ?)`
  ).bind(id, profileId, question, answer, sortOrder).run()

  console.log(JSON.stringify({
    level: 'info', event: 'faq_created',
    route: '/api/v1/me/faqs', userId, profileId, faqId: id,
    requestId: c.req.header('cf-ray') || '',
  }))

  return c.json({ ok: true, id, sort_order: sortOrder }, 201)
})

me.put('/faqs/reorder', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const orderedIds: string[] = Array.isArray(body.orderedIds) ? body.orderedIds : []
  if (!orderedIds.length) return c.json({ ok: false, error: 'orderedIds array required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await Promise.all(orderedIds.map((id, index) =>
    c.env.DB.prepare(
      `UPDATE profile_faqs SET sort_order = ? WHERE id = ? AND profile_id = ?`
    ).bind(index, id, (profile as any).id).run()
  ))
  return c.json({ ok: true })
})

me.put('/faqs/:id', async (c) => {
  const userId = c.get('userId') as string
  const faqId = c.req.param('id')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const question = body.question !== undefined ? String(body.question || '').trim() : undefined
  const answer = body.answer !== undefined ? String(body.answer || '').trim() : undefined

  await c.env.DB.prepare(
    `UPDATE profile_faqs SET
       question = COALESCE(?1, question),
       answer   = COALESCE(?2, answer)
     WHERE id = ?3 AND profile_id = ?4`
  ).bind(question ?? null, answer ?? null, faqId, (profile as any).id).run()
  return c.json({ ok: true })
})

me.delete('/faqs/:id', async (c) => {
  const userId = c.get('userId') as string
  const faqId = c.req.param('id')

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `DELETE FROM profile_faqs WHERE id = ? AND profile_id = ?`
  ).bind(faqId, (profile as any).id).run()
  return c.json({ ok: true })
})

// ─── Productos / Servicios ─────────────────────────────────────────────────

me.get('/products', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const products = await c.env.DB.prepare(
    `SELECT id, title, description, price, image_url, whatsapp_text, is_featured, sort_order
     FROM profile_products WHERE profile_id = ? ORDER BY sort_order ASC`
  ).bind((profile as any).id).all()
  return c.json({ ok: true, data: products.results })
})

me.post('/products', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const title = String(body.title || '').trim()
  const description = String(body.description || '').trim()
  const price = String(body.price || '').trim()
  const whatsapp_text = String(body.whatsapp_text || '').trim()
  const image_url = String(body.image_url || '').trim()
  const is_featured = body.is_featured ? 1 : 0

  if (!title) return c.json({ ok: false, error: 'title required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  const limitError = await checkPlanLimit(c as any, profileId, 'products')
  if (limitError) return limitError

  const maxRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) as mx FROM profile_products WHERE profile_id = ?`
  ).bind(profileId).first()
  const sortOrder = ((maxRow as any)?.mx ?? -1) + 1

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO profile_products (id, profile_id, title, description, price, image_url, whatsapp_text, is_featured, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, profileId, title, description || null, price || null, image_url || null, whatsapp_text || null, is_featured, sortOrder).run()

  console.log(JSON.stringify({
    level: 'info', event: 'product_created',
    route: '/api/v1/me/products', userId, profileId, productId: id,
    requestId: c.req.header('cf-ray') || '',
  }))

  return c.json({ ok: true, id, sort_order: sortOrder }, 201)
})

me.put('/products/reorder', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }
  const orderedIds: string[] = Array.isArray(body.orderedIds) ? body.orderedIds : []
  if (!orderedIds.length) return c.json({ ok: false, error: 'orderedIds array required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await Promise.all(orderedIds.map((id, index) =>
    c.env.DB.prepare(
      `UPDATE profile_products SET sort_order = ? WHERE id = ? AND profile_id = ?`
    ).bind(index, id, (profile as any).id).run()
  ))
  return c.json({ ok: true })
})

me.put('/products/:id', async (c) => {
  const userId = c.get('userId') as string
  const productId = c.req.param('id')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const title = body.title !== undefined ? String(body.title || '').trim() : undefined
  const description = body.description !== undefined ? String(body.description || '').trim() : undefined
  const price = body.price !== undefined ? String(body.price || '').trim() : undefined
  const image_url = body.image_url !== undefined ? String(body.image_url || '').trim() : undefined
  const whatsapp_text = body.whatsapp_text !== undefined ? String(body.whatsapp_text || '').trim() : undefined
  const is_featured = body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : undefined

  await c.env.DB.prepare(
    `UPDATE profile_products SET
       title         = COALESCE(?1, title),
       description   = COALESCE(?2, description),
       price         = COALESCE(?3, price),
       image_url     = COALESCE(?4, image_url),
       whatsapp_text = COALESCE(?5, whatsapp_text),
       is_featured   = COALESCE(?6, is_featured)
     WHERE id = ?7 AND profile_id = ?8`
  ).bind(
    title ?? null, description ?? null, price ?? null,
    image_url ?? null, whatsapp_text ?? null, is_featured ?? null,
    productId, (profile as any).id,
  ).run()
  return c.json({ ok: true })
})

me.delete('/products/:id', async (c) => {
  const userId = c.get('userId') as string
  const productId = c.req.param('id')

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `DELETE FROM profile_products WHERE id = ? AND profile_id = ?`
  ).bind(productId, (profile as any).id).run()
  return c.json({ ok: true })
})

// ─── Videos ────────────────────────────────────────────────────────────────

me.get('/videos', async (c) => {
  const userId = c.get('userId') as string
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const videos = await c.env.DB.prepare(
    `SELECT id, title, url, sort_order, is_active FROM profile_videos
     WHERE profile_id = ? ORDER BY sort_order ASC`
  ).bind((profile as any).id).all()
  return c.json({ ok: true, data: videos.results })
})

me.post('/videos', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const title = String(body.title || '').trim()
  const url = String(body.url || '').trim()
  if (!url || !url.startsWith('http')) return c.json({ ok: false, error: 'valid url required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  const limitError = await checkPlanLimit(c as any, profileId, 'videos')
  if (limitError) return limitError

  const maxRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) as mx FROM profile_videos WHERE profile_id = ?`
  ).bind(profileId).first()
  const sortOrder = ((maxRow as any)?.mx ?? -1) + 1

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO profile_videos (id, profile_id, title, url, sort_order) VALUES (?, ?, ?, ?, ?)`
  ).bind(id, profileId, title || url, url, sortOrder).run()

  console.log(JSON.stringify({
    level: 'info', event: 'video_created',
    route: '/api/v1/me/videos', userId, profileId, videoId: id,
    requestId: c.req.header('cf-ray') || '',
  }))

  return c.json({ ok: true, id, sort_order: sortOrder }, 201)
})

me.put('/videos/:id', async (c) => {
  const userId = c.get('userId') as string
  const videoId = c.req.param('id')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const title = body.title !== undefined ? String(body.title || '').trim() : undefined
  const url = body.url !== undefined ? String(body.url || '').trim() : undefined
  const is_active = body.is_active !== undefined ? (body.is_active ? 1 : 0) : undefined

  await c.env.DB.prepare(
    `UPDATE profile_videos SET
       title     = COALESCE(?1, title),
       url       = COALESCE(?2, url),
       is_active = COALESCE(?3, is_active)
     WHERE id = ?4 AND profile_id = ?5`
  ).bind(title ?? null, url ?? null, is_active ?? null, videoId, (profile as any).id).run()
  return c.json({ ok: true })
})

me.delete('/videos/:id', async (c) => {
  const userId = c.get('userId') as string
  const videoId = c.req.param('id')

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `DELETE FROM profile_videos WHERE id = ? AND profile_id = ?`
  ).bind(videoId, (profile as any).id).run()
  return c.json({ ok: true })
})

// ─── Orden de bloques y configuración visual ───────────────────────────────

me.patch('/profile/blocks-order', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const VALID_BLOCKS = ['links', 'faqs', 'products', 'video', 'gallery']
  const blocks: string[] = Array.isArray(body.blocks_order)
    ? body.blocks_order.filter((b: any) => VALID_BLOCKS.includes(String(b)))
    : []
  if (!blocks.length) return c.json({ ok: false, error: 'blocks_order array required' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `UPDATE profiles SET blocks_order = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(JSON.stringify(blocks), (profile as any).id).run()
  return c.json({ ok: true, blocks_order: blocks })
})

me.patch('/profile/visual', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const VALID_BUTTON_STYLES = ['rounded', 'pill', 'square', 'outline']
  const VALID_VISUAL_THEMES = ['default', 'light', 'modern', 'bento', 'classic', 'ocean', 'sunset', 'midnight']
  const accent_color = body.accent_color !== undefined ? String(body.accent_color || '').trim() : undefined
  const button_style = body.button_style !== undefined &&
    VALID_BUTTON_STYLES.includes(String(body.button_style))
    ? String(body.button_style) : undefined
  const theme_id = body.theme_id !== undefined && VALID_VISUAL_THEMES.includes(String(body.theme_id))
    ? String(body.theme_id) : undefined

  if (accent_color !== undefined && !/^#[0-9A-Fa-f]{3}([0-9A-Fa-f]{3})?$/.test(accent_color))
    return c.json({ ok: false, error: 'accent_color debe ser un hex válido (#RGB o #RRGGBB)' }, 400)

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  await c.env.DB.prepare(
    `UPDATE profiles SET
       accent_color = COALESCE(?1, accent_color),
       button_style = COALESCE(?2, button_style),
       theme_id     = COALESCE(?3, theme_id),
       updated_at   = datetime('now')
     WHERE id = ?4`
  ).bind(accent_color ?? null, button_style ?? null, theme_id ?? null, (profile as any).id).run()
  return c.json({ ok: true })
})


// ─── PATCH /api/v1/me/profile/free-appearance ────────────────────────────────
// Apariencia exclusiva del plan Gratis.
// No modifica template_id ni templates especializados.
me.patch('/profile/free-appearance', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}

  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON' }, 400)
  }

  const profile = await resolveClassicEditorProfile(c,userId)

  if (!profile) {
    return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
  }

  if (String((profile as any).plan_id) !== 'free') {
    return c.json({
      ok: false,
      error: 'Esta apariencia pertenece al perfil Gratis',
    }, 403)
  }

  const VALID_PALETTES = [
    'intap',
    'oceano',
    'esmeralda',
    'violeta',
    'coral',
    'grafito',
    'arena',
    'personalizada',
  ]

  const paletteId =
    body.palette_id !== undefined
      ? String(body.palette_id || '').trim()
      : undefined

  if (
    paletteId !== undefined &&
    !VALID_PALETTES.includes(paletteId)
  ) {
    return c.json({ ok: false, error: 'Paleta no válida' }, 400)
  }

  const brandColor =
    body.brand_color !== undefined
      ? String(body.brand_color || '').trim()
      : undefined

  if (
    brandColor !== undefined &&
    brandColor !== '' &&
    !/^#[0-9A-Fa-f]{6}$/.test(brandColor)
  ) {
    return c.json({
      ok: false,
      error: 'El color principal debe usar formato #RRGGBB',
    }, 400)
  }

  const heroUrl =
    body.hero_url !== undefined
      ? String(body.hero_url || '').trim()
      : undefined

  const numberOrUndefined = (value: any) => {
    if (value === undefined) return undefined
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }

  const x = numberOrUndefined(body.hero_position_x)
  const y = numberOrUndefined(body.hero_position_y)
  const zoom = numberOrUndefined(body.hero_zoom)

  if (x === null || x! < 0 || x! > 100) {
    return c.json({ ok: false, error: 'Posición horizontal no válida' }, 400)
  }

  if (y === null || y! < 0 || y! > 100) {
    return c.json({ ok: false, error: 'Posición vertical no válida' }, 400)
  }

  if (zoom === null || zoom! < 1 || zoom! > 3) {
    return c.json({ ok: false, error: 'Zoom no válido' }, 400)
  }

  await c.env.DB.prepare(
    `UPDATE profiles SET
       free_palette_id = COALESCE(?1, free_palette_id),
       free_brand_color = CASE
         WHEN ?2 IS NULL THEN free_brand_color
         ELSE ?2
       END,
       hero_url = CASE
         WHEN ?3 IS NULL THEN hero_url
         ELSE ?3
       END,
       hero_position_x = COALESCE(?4, hero_position_x),
       hero_position_y = COALESCE(?5, hero_position_y),
       hero_zoom = COALESCE(?6, hero_zoom),
       updated_at = datetime('now')
     WHERE id = ?7`
  ).bind(
    paletteId ?? null,
    brandColor === undefined ? null : brandColor,
    heroUrl === undefined ? null : heroUrl,
    x ?? null,
    y ?? null,
    zoom ?? null,
    (profile as any).id,
  ).run()

  return c.json({ ok: true })
})

// ─── GET /api/v1/me/plan-impact-preview?target=<plan_id> ─────────────────────
// Simula el impacto de un downgrade al plan `target` sin aplicar ningún cambio.
// Responde: qué recursos quedan activos, cuáles se pausan, si hace falta selección.

me.get('/plan-impact-preview', async (c) => {
  const userId = c.get('userId') as string
  const targetPlanId = (c.req.query('target') || 'free').trim().toLowerCase()

  const VALID_PLANS = ['free', 'starter', 'pro', 'agency']
  if (!VALID_PLANS.includes(targetPlanId)) {
    return c.json({ ok: false, error: `target must be one of: ${VALID_PLANS.join(', ')}` }, 400)
  }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId    = (profile as any).id
  const currentPlanId = (profile as any).plan_id

  // Límites del plan objetivo (sin módulos — simulación base)
  const targetLimits = await c.env.DB.prepare(
    `SELECT max_links, max_photos, max_faqs, max_products, max_videos, can_use_vcard
     FROM plan_limits WHERE plan_id = ?`
  ).bind(targetPlanId).first()

  if (!targetLimits) return c.json({ ok: false, error: 'Plan no encontrado' }, 404)

  const tl = targetLimits as any
  const simEnts = {
    maxLinks:    Number(tl.max_links),
    maxPhotos:   Number(tl.max_photos),
    maxFaqs:     Number(tl.max_faqs),
    maxProducts: Number(tl.max_products ?? 3),
    maxVideos:   Number(tl.max_videos   ?? 1),
    canUseVCard: Boolean(tl.can_use_vcard),
  }

  // Recursos actuales ordenados por sort_order (determina cuáles quedan activos)
  const [linksRes, photosRes, faqsRes, productsRes, videosRes, currentEnts] = await Promise.all([
    c.env.DB.prepare(`SELECT id, label FROM profile_links   WHERE profile_id = ? ORDER BY sort_order ASC`).bind(profileId).all(),
    c.env.DB.prepare(`SELECT id FROM profile_gallery         WHERE profile_id = ? ORDER BY sort_order ASC`).bind(profileId).all(),
    c.env.DB.prepare(`SELECT id, question FROM profile_faqs  WHERE profile_id = ? ORDER BY sort_order ASC`).bind(profileId).all(),
    c.env.DB.prepare(`SELECT id, title FROM profile_products WHERE profile_id = ? ORDER BY sort_order ASC`).bind(profileId).all(),
    c.env.DB.prepare(`SELECT id, title FROM profile_videos   WHERE profile_id = ? ORDER BY sort_order ASC`).bind(profileId).all(),
    getEntitlements(c, profileId).catch(() => null),
  ])

  const buildImpact = (items: any[], allowed: number, labelField = 'id') => ({
    total:              items.length,
    active:             items.slice(0, allowed).map(i => ({ id: i.id, label: (i[labelField] ?? i.id) || i.id })),
    paused:             items.slice(allowed).map(i => ({ id: i.id, label: (i[labelField] ?? i.id) || i.id })),
    exceeds_plan:       items.length > allowed,
    requires_selection: items.length > allowed,
  })

  const links    = buildImpact(linksRes.results    as any[], simEnts.maxLinks,    'label')
  const photos   = buildImpact(photosRes.results   as any[], simEnts.maxPhotos)
  const faqs     = buildImpact(faqsRes.results     as any[], simEnts.maxFaqs,    'question')
  const products = buildImpact(productsRes.results as any[], simEnts.maxProducts, 'title')
  const videos   = buildImpact(videosRes.results   as any[], simEnts.maxVideos,   'title')

  const totalToPause =
    links.paused.length + photos.paused.length + faqs.paused.length +
    products.paused.length + videos.paused.length

  return c.json({
    ok: true,
    data: {
      current_plan: currentPlanId,
      target_plan:  targetPlanId,
      is_downgrade: currentPlanId !== targetPlanId,
      target_limits: simEnts,
      resources: { links, photos, faqs, products, videos },
      modules: {
        // Módulos pagos se conservan independientemente del plan base
        loses_vcard: !!(currentEnts?.canUseVCard && !simEnts.canUseVCard),
      },
      summary: {
        items_to_pause:     totalToPause,
        requires_selection: totalToPause > 0,
      },
    },
  })
})

// ─── POST /api/v1/me/retention/selection ─────────────────────────────────────
// El usuario selecciona qué recursos mantener activos dentro del límite del plan.
// Regla: los `keep_ids` se reordenan a sort_order 0,1,2,... (quedan "activos").
// Los demás se empujan más allá del límite (quedan "bloqueados pero conservados").
// Nunca borra datos. Solo reordena.
//
// Body: { resource: 'links'|'faqs'|'products'|'videos'|'photos', keep_ids: string[] }

me.post('/retention/selection', async (c) => {
  const userId = c.get('userId') as string
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const VALID_RESOURCES = ['links', 'faqs', 'products', 'videos', 'photos'] as const
  type ResourceType = typeof VALID_RESOURCES[number]

  const resource = String(body.resource || '').trim() as ResourceType
  const keepIds  = Array.isArray(body.keep_ids) ? (body.keep_ids as string[]).filter(Boolean) : null

  if (!VALID_RESOURCES.includes(resource)) {
    return c.json({ ok: false, error: `resource must be one of: ${VALID_RESOURCES.join(', ')}` }, 400)
  }
  if (!keepIds || keepIds.length === 0) {
    return c.json({ ok: false, error: 'keep_ids array required (must have at least one item)' }, 400)
  }

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
  const profileId = (profile as any).id

  // Validar contra el plan vigente
  let ents: Awaited<ReturnType<typeof getEntitlements>>
  try {
    ents = await getEntitlements(c, profileId)
  } catch (e) {
    return c.json({ ok: false, error: 'Error loading plan entitlements' }, 500)
  }

  const LIMIT_MAP: Record<ResourceType, number> = {
    links:    ents.maxLinks,
    faqs:     ents.maxFaqs,
    products: ents.maxProducts,
    videos:   ents.maxVideos,
    photos:   ents.maxPhotos,
  }
  const TABLE_MAP: Record<ResourceType, string> = {
    links:    'profile_links',
    faqs:     'profile_faqs',
    products: 'profile_products',
    videos:   'profile_videos',
    photos:   'profile_gallery',
  }

  const allowed = LIMIT_MAP[resource]
  if (keepIds.length > allowed) {
    return c.json({
      ok: false,
      error: `keep_ids count (${keepIds.length}) exceeds plan limit (${allowed}) for ${resource}`,
      limit: allowed,
    }, 422)
  }

  const table = TABLE_MAP[resource]

  // Obtener todos los IDs actuales del recurso (order by sort_order)
  const allItems = await c.env.DB.prepare(
    `SELECT id FROM ${table} WHERE profile_id = ? ORDER BY sort_order ASC`
  ).bind(profileId).all()
  const allIds = (allItems.results as any[]).map(r => r.id)

  // Verificar ownership de todos los keep_ids
  const allIdsSet = new Set(allIds)
  const invalidId = keepIds.find(id => !allIdsSet.has(id))
  if (invalidId) {
    return c.json({ ok: false, error: `ID ${invalidId} not found or not owned by this profile` }, 400)
  }

  // Nueva ordenación: keep_ids primero (0,1,2,...), el resto en su orden original
  const keepIdsSet  = new Set(keepIds)
  const remainingIds = allIds.filter(id => !keepIdsSet.has(id))
  const newOrdering  = [...keepIds, ...remainingIds]

  // Actualizar sort_order de todos los ítems
  await Promise.all(newOrdering.map((id, index) =>
    c.env.DB.prepare(
      `UPDATE ${table} SET sort_order = ? WHERE id = ? AND profile_id = ?`
    ).bind(index, id, profileId).run()
  ))

  // Auditoría (fire-and-forget)
  logPlanEvent(c.env.DB, {
    profileId,
    eventType: 'retention_selection',
    triggeredBy: userId,
    eventData: {
      resource,
      keep_ids:        keepIds,
      beyond_plan_ids: newOrdering.slice(allowed),
      allowed,
      total:           allIds.length,
    },
  }).catch(() => { })

  return c.json({
    ok: true,
    data: {
      resource,
      active_ids:    keepIds,
      paused_ids:    newOrdering.slice(allowed),
      allowed,
      total:         allIds.length,
    },
  })
})

// Mount the authenticated sub-app

// Galería autenticada del perfil propio.
// No acepta profileId desde frontend: resuelve el perfil por sesión.
me.get('/gallery', async (c) => {
  const userId = c.get('userId') as string

  const profile = await resolveClassicEditorProfile(c,userId)

  if (!profile) {
    return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
  }

  const profileId = (profile as any).id

  const photos = await c.env.DB.prepare(
    `SELECT * FROM profile_gallery WHERE profile_id = ? ORDER BY sort_order ASC`
  )
    .bind(profileId)
    .all()

  return c.json({ ok: true, photos: photos.results })
})



// Editar metadatos de una imagen de portafolio.
// La imagen permanece en R2; solo cambia su presentación.
me.put('/gallery/:id', async (c) => {
  const userId = c.get('userId') as string
  const galleryId = c.req.param('id')

  let body: any = {}
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON' }, 400)
  }

  const title = String(body.title || '').trim().slice(0, 80)
  const description = String(body.description || '').trim().slice(0, 220)

  const profile = await resolveClassicEditorProfile(c,userId)

  if (!profile) {
    return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
  }

  const result = await c.env.DB.prepare(
    `UPDATE profile_gallery
        SET title = ?, description = ?
      WHERE id = ? AND profile_id = ?`
  ).bind(
    title || null,
    description || null,
    galleryId,
    (profile as any).id,
  ).run()

  if (Number((result as any)?.meta?.changes || 0) !== 1) {
    return c.json({ ok: false, error: 'Imagen no encontrada' }, 404)
  }

  return c.json({ ok: true })
})

registerLinkReviewRoutes(app,me)

// Beneficiaries manage only the existing KIT bound to the exact active profile.
// Master inventory has separate authority; no products are generated here.
async function sponsoredKitOwner(c:any) {
  const userId=String(c.get('userId')||'')
  if(!userId||c.get('freeDemoDelegated')||c.req.header('X-Kawvo-Free-Demo-Id')||c.req.header('X-KawMed-Delegate')||c.req.query('scope'))return null
  if(await sponsoredMultiProfileAccess(c,userId)){
    const active=await readIntapSelection(c)
    if(active?.kind!=='sponsored'||!matchesActiveIntapTab(c,active))return null
  }
  const profile:any=await resolveOwnedSponsoredProfile(c,userId,'beneficiary')
  return profile&&profile.id===c.req.param('profileId')&&profile.user_id===userId&&['draft','published'].includes(profile.status)?profile:null
}
const sponsoredKitAssociation=`
  FROM intap_artifacts a JOIN artifact_base_kits bk ON bk.artifact_id=a.id
  JOIN sponsor_artifacts sa ON sa.artifact_id=a.id
  JOIN sponsored_profiles sp ON sp.id=sa.sponsored_profile_id AND sp.artifact_id=a.id
  WHERE a.owner_user_id=? AND sp.user_id=? AND sp.id=? AND sa.sponsor_id=sp.sponsor_id
    AND sa.artifact_role='beneficiary' AND sa.status='activated' AND a.status='activated'
    AND sp.status IN ('draft','published') AND COALESCE(sp.profile_role,'beneficiary')='beneficiary'
`
me.get('/sponsored-profile/kit/:profileId',async(c)=>{
  const profile=await sponsoredKitOwner(c)
  if(!profile)return c.json({ok:false,error:'Perfil no disponible.'},404)
  const row=await c.env.DB.prepare(`SELECT a.id,a.public_code,a.product_type,
    (SELECT display_code FROM artifact_display_identifiers WHERE artifact_id=a.id) AS display_code,
    (SELECT name FROM artifact_private_metadata WHERE artifact_id=a.id) AS name,
    (SELECT location FROM artifact_private_metadata WHERE artifact_id=a.id) AS location
    ${sponsoredKitAssociation} LIMIT 1`).bind(profile.user_id,profile.user_id,profile.id).first()
  return c.json({ok:true,data:row?{...row,kit_links:kitBaseLinks(publicArtifactUrl(artifactWebOrigin(c),String(row.public_code)))}:null},200,{'Cache-Control':'no-store'})
})
me.patch('/sponsored-profile/kit/:profileId',async(c)=>{
  const profile=await sponsoredKitOwner(c)
  if(!profile)return c.json({ok:false,error:'Perfil no disponible.'},404)
  const body=await c.req.json().catch(()=>null)
  if(typeof body?.name!=='string'||typeof body?.location!=='string'||body.name.trim().length>120||body.location.trim().length>160)
    return c.json({ok:false,error:'Metadatos inválidos.'},400)
  const result=await c.env.DB.prepare(`INSERT INTO artifact_private_metadata(artifact_id,name,location)
    SELECT a.id,?,? ${sponsoredKitAssociation}
    ON CONFLICT(artifact_id) DO UPDATE SET name=excluded.name,location=excluded.location,updated_at=datetime('now')`)
    .bind(body.name.trim(),body.location.trim(),profile.user_id,profile.user_id,profile.id).run()
  if(!result.meta.changes)return c.json({ok:false,error:'Producto no disponible.'},404)
  return c.json({ok:true})
})

registerSponsoredReviewRoutes(app,me)
app.route('/api/v1/me', me)

// ─── GET /api/v1/entitlements ─────────────────────────────────────────────────
// Endpoint dedicado de entitlements con estado completo de retención.
// Requiere sesión autenticada. Devuelve límites vigentes + estado funcional
// de todos los recursos (activos, excedidos, módulos pausados, etc.).

app.get('/api/v1/entitlements', requireAuth, async (c) => {
  const userId = c.get('userId') as string

  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  let ents: Awaited<ReturnType<typeof getEntitlements>>
  try {
    ents = await getEntitlements(c, profileId)
  } catch (e) {
    console.error('[GET /api/v1/entitlements] error:', String(e))
    return c.json({ ok: false, error: 'Error loading entitlements' }, 500)
  }

  const retention = await getRetentionStatus(c, profileId, ents).catch(e => {
    console.warn('[GET /api/v1/entitlements] retention status failed:', String(e))
    return null
  })

  return c.json({
    ok: true,
    data: {
      // Límites vigentes (plan + módulos + overrides)
      limits: {
        max_links:     ents.maxLinks,
        max_photos:    ents.maxPhotos,
        max_faqs:      ents.maxFaqs,
        max_products:  ents.maxProducts,
        max_videos:    ents.maxVideos,
        can_use_vcard: ents.canUseVCard,
      },
      // Uso actual + estado de retención por recurso
      resources: retention?.resources ?? null,
      // Módulos pagos vencidos (conservados pero no activos)
      paused_modules: retention?.paused_modules ?? [],
      // Flags de alerta
      requires_selection:      retention?.requires_selection      ?? false,
      paused_features_count:   retention?.paused_features_count   ?? 0,
      recoverable_items_count: retention?.recoverable_items_count ?? 0,
      // Trial / plan info
      plan_code:               retention?.plan_code               ?? (profile as any).plan_id,
      trial_status:            retention?.trial_status            ?? 'none',
      trial_expires_at:        retention?.trial_expires_at        ?? null,
      downgrade_effective_at:  retention?.downgrade_effective_at  ?? null,
    },
  })
})

// ─── Profile/me — authenticated profile data ──────────────────────────────

app.get('/api/v1/profile/me/:profileId', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')

  const profile = await c.env.DB.prepare(
    `SELECT id, slug, name, bio, theme_id, accent_color, button_style,
            avatar_url, is_published, category, subcategory, blocks_order
     FROM profiles WHERE id = ?1 AND user_id = ?2 LIMIT 1`
  ).bind(profileId, userId).first()
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const p = profile as any
  const [linksRes, galleryRes, faqsRes, ents] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, label, url, sort_order, is_active, is_cta FROM profile_links
       WHERE profile_id = ?1 ORDER BY sort_order ASC`
    ).bind(p.id).all(),
    c.env.DB.prepare(
      `SELECT id, image_key, sort_order FROM profile_gallery
       WHERE profile_id = ?1 ORDER BY sort_order ASC`
    ).bind(p.id).all(),
    c.env.DB.prepare(
      `SELECT id, question, answer, sort_order FROM profile_faqs
       WHERE profile_id = ?1 ORDER BY sort_order ASC`
    ).bind(p.id).all(),
    getEntitlements(c, p.id).catch(() => ({
      maxLinks: 5, maxPhotos: 3, maxFaqs: 3, maxProducts: 3, maxVideos: 1, canUseVCard: false
    })),
  ])

  return c.json({
    ok: true,
    data: {
      ...p,
      links: linksRes.results,
      gallery: galleryRes.results,
      faqs: faqsRes.results,
      entitlements: ents,
    },
  })
})

// ─── Leads (authenticated owner) ─────────────────────────────────────────

app.get('/api/v1/profile/me/:profileId/leads', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')

  const profile = await c.env.DB.prepare(
    `SELECT slug FROM profiles WHERE id = ?1 AND user_id = ?2 LIMIT 1`
  ).bind(profileId, userId).first()
  if (!profile) return c.json({ ok: false, error: 'Forbidden' }, 403)

  const { status, origin, from, to } = c.req.query()

  const { tag } = c.req.query()

  const allLeads = await c.env.DB.prepare(
    `SELECT id, name, email, phone, message,
            COALESCE(origin, source_url) as origin,
            COALESCE(status, 'new') as status,
            COALESCE(tags, '[]') as tags,
            created_at
     FROM leads WHERE profile_slug = ?1
     ORDER BY created_at DESC LIMIT 500`
  ).bind((profile as any).slug).all()

  let data = (allLeads.results as any[]).map(l => ({
    ...l,
    tags: (() => { try { return JSON.parse(l.tags) } catch { return [] } })(),
  }))

  if (status) data = data.filter(l => l.status === status)
  if (origin) data = data.filter(l => (l.origin || '').toLowerCase().includes(origin.toLowerCase()))
  if (from) data = data.filter(l => l.created_at >= from)
  if (to) data = data.filter(l => l.created_at <= to + 'T23:59:59')
  if (tag) data = data.filter(l => l.tags.includes(tag))

  return c.json({ ok: true, data })
})

app.patch('/api/v1/profile/me/:profileId/leads/:leadId', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')
  const leadId = c.req.param('leadId')

  const profile = await c.env.DB.prepare(
    `SELECT slug FROM profiles WHERE id = ?1 AND user_id = ?2 LIMIT 1`
  ).bind(profileId, userId).first()
  if (!profile) return c.json({ ok: false, error: 'Forbidden' }, 403)

  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const VALID_STATUSES = ['new', 'contacted', 'closed', 'discarded']
  const updates: string[] = []
  const params: any[] = []

  if (body.status !== undefined) {
    const newStatus = String(body.status || '').trim()
    if (!VALID_STATUSES.includes(newStatus))
      return c.json({ ok: false, error: `status must be one of: ${VALID_STATUSES.join(', ')}` }, 400)
    updates.push(`status = ?${params.push(newStatus)}`)
  }

  if (body.tags !== undefined) {
    const tags = Array.isArray(body.tags)
      ? body.tags.map((t: any) => String(t).trim().slice(0, 32)).filter(Boolean)
      : []
    updates.push(`tags = ?${params.push(JSON.stringify(tags))}`)
  }

  if (updates.length === 0) return c.json({ ok: false, error: 'Nothing to update' }, 400)

  params.push(leadId, (profile as any).slug)
  await c.env.DB.prepare(
    `UPDATE leads SET ${updates.join(', ')} WHERE id = ?${params.length - 1} AND profile_slug = ?${params.length}`
  ).bind(...params).run()

  return c.json({ ok: true })
})

app.get('/api/v1/profile/me/:profileId/leads/export', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')

  const profile = await c.env.DB.prepare(
    `SELECT slug, name FROM profiles WHERE id = ?1 AND user_id = ?2 LIMIT 1`
  ).bind(profileId, userId).first()
  if (!profile) return c.json({ ok: false, error: 'Forbidden' }, 403)

  const { status: fStatus, origin: fOrigin, from: fFrom, to: fTo, tag: fTag } = c.req.query()

  const allLeads = await c.env.DB.prepare(
    `SELECT name, email, phone, message,
            COALESCE(origin, source_url, '') as origin,
            COALESCE(status, 'new') as status,
            COALESCE(tags, '[]') as tags,
            created_at
     FROM leads WHERE profile_slug = ?1
     ORDER BY created_at DESC`
  ).bind((profile as any).slug).all()

  let filtered = (allLeads.results as any[]).map(l => ({
    ...l, tags: (() => { try { return JSON.parse(l.tags) } catch { return [] } })(),
  }))
  if (fStatus) filtered = filtered.filter(l => l.status === fStatus)
  if (fOrigin) filtered = filtered.filter(l => l.origin.toLowerCase().includes(fOrigin.toLowerCase()))
  if (fFrom) filtered = filtered.filter(l => l.created_at >= fFrom)
  if (fTo) filtered = filtered.filter(l => l.created_at <= fTo + 'T23:59:59')
  if (fTag) filtered = filtered.filter(l => l.tags.includes(fTag))

  const header = 'Nombre,Email,Teléfono,Mensaje,Origen,Estado,Etiquetas,Fecha\r\n'
  const rows = filtered.map(l => {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
    return [esc(l.name), esc(l.email), esc(l.phone), esc(l.message),
    esc(l.origin), esc(l.status), esc(l.tags.join('; ')), esc(l.created_at)].join(',')
  }).join('\r\n')

  const slug = (profile as any).slug
  return new Response(header + rows, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="leads-${slug}.csv"`,
    },
  })
})

// ─── Analíticas ───────────────────────────────────────────────────────────

app.post('/api/v1/public/track', async (c) => {
  try {
    const { profileId, eventType, targetId } = await c.req.json()

    const allowedEvents = new Set(['view', 'click'])
    if (!profileId || typeof profileId !== 'string') {
      return c.json({ ok: false, error: 'profileId requerido' }, 400)
    }
    if (!allowedEvents.has(eventType)) {
      return c.json({ ok: false, error: 'eventType no permitido' }, 400)
    }
    if (targetId != null && typeof targetId !== 'string') {
      return c.json({ ok: false, error: 'targetId inválido' }, 400)
    }

    const profile = await c.env.DB.prepare(
      `SELECT id FROM profiles WHERE id = ? AND is_active = 1 AND is_published = 1 LIMIT 1`
    ).bind(profileId).first()

    if (!profile) {
      return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
    }

    const id = crypto.randomUUID()
    await c.env.DB.prepare(
      `INSERT INTO analytics (id, profile_id, event_type, target_id) VALUES (?, ?, ?, ?)`
    )
      .bind(id, profileId, eventType, targetId || null)
      .run()

    return c.json({ ok: true })
  } catch (e) {
    return c.json({ ok: false }, 202)
  }
})

app.get('/api/v1/profile/stats/:profileId', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')

  const profile = await c.env.DB.prepare(
    `SELECT id FROM profiles WHERE id = ? AND user_id = ? LIMIT 1`
  ).bind(profileId, userId).first()

  if (!profile) {
    return c.json({ ok: false, error: 'Forbidden' }, 403)
  }

  const totalViews = await c.env.DB.prepare(
    `SELECT COUNT(*) as count FROM analytics WHERE profile_id = ? AND event_type = 'view'`
  )
    .bind(profileId)
    .first()

  const dailyViews = await c.env.DB.prepare(
    `SELECT date(created_at) as day, COUNT(*) as count
     FROM analytics
     WHERE profile_id = ? AND event_type = 'view' AND created_at > date('now', '-7 days')
     GROUP BY day ORDER BY day ASC`
  )
    .bind(profileId)
    .all()

  const topLinks = await c.env.DB.prepare(
    `SELECT l.label, COUNT(a.id) as clics
     FROM analytics a
     JOIN profile_links l ON a.target_id = l.id
     WHERE a.profile_id = ? AND a.event_type = 'click'
     GROUP BY l.id ORDER BY clics DESC LIMIT 5`
  )
    .bind(profileId)
    .all()

  return c.json({
    ok: true,
    stats: {
      totalViews: (totalViews as any)?.count || 0,
      dailyViews: dailyViews.results,
      topLinks: topLinks.results,
    },
  })
})

// ─── Galería (R2) ─────────────────────────────────────────────────────────

app.post('/api/v1/profile/gallery/upload', requireAuth, async (c) => {
  const userId = c.get('userId') as string

  // Resolve profile from session — NEVER trust profileId from frontend
  const profile = await resolveClassicEditorProfile(c,userId)
  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  const profileId = (profile as any).id

  // Check plan limit BEFORE uploading to R2 to avoid wasting storage
  const limitError = await checkPlanLimit(c as any, profileId, 'photos')
  if (limitError) return limitError

  const fd = await c.req.formData()
  const fileVal = fd.get('file')

  if (!(fileVal && typeof fileVal === 'object' && 'name' in (fileVal as any) && 'stream' in (fileVal as any))) {
    return c.json({ ok: false, error: 'No file' }, 400)
  }

  const file = fileVal as any as File
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif']
  if (!ALLOWED_EXTS.includes(ext)) return c.json({ ok: false, error: 'Formato no permitido' }, 400)

  const key = `profiles/${profileId}/${crypto.randomUUID()}-${file.name}`
  await c.env.BUCKET.put(key, file.stream(), {
    httpMetadata: { contentType: file.type || 'image/jpeg' },
  })

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO profile_gallery (id, profile_id, image_key, sort_order) VALUES (?, ?, ?, 0)`
  ).bind(id, profileId, key).run()

  console.log(JSON.stringify({
    level: 'info', event: 'gallery_upload_success',
    route: '/api/v1/profile/gallery/upload', userId, profileId, key,
    requestId: c.req.header('cf-ray') || '',
  }))

  return c.json({ ok: true, id, key })
})

app.get('/api/v1/profile/gallery/:profileId', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const profileId = c.req.param('profileId')

  const profile = await resolveClassicEditorProfile(c,userId)

  if (!profile || String(profile.id)!==profileId) {
    return c.json({ ok: false, error: 'Forbidden' }, 403)
  }

  const photos = await c.env.DB.prepare(
    `SELECT * FROM profile_gallery WHERE profile_id = ? ORDER BY sort_order ASC`
  )
    .bind(profileId)
    .all()

  return c.json({ ok: true, photos: photos.results })
})

app.get('/api/v1/public/profiles/:slug/assets/*', async (c) => {
  const slug = String(c.req.param('slug') || '').trim().toLowerCase()
  if (!slug || slug.includes('/')) return c.json({ error: 'Slug inválido' }, 400)

  const prefix = `/api/v1/public/profiles/${slug}/assets/`
  const encodedPath = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : ''
  const assetKey = decodeURIComponent(encodedPath).replace(/^\/+/, '')
  if (!assetKey || assetKey.includes('..')) return c.json({ error: 'Asset inválido' }, 400)

  const row = await c.env.DB.prepare(`
    SELECT pa.r2_key, pa.content_type
    FROM profile_assets pa
    JOIN profiles p ON p.id = pa.profile_id
    WHERE lower(p.slug) = ?1
      AND pa.asset_key = ?2
      AND pa.is_active = 1
    LIMIT 1
  `).bind(slug, assetKey).first<{ r2_key: string; content_type: string | null }>()

  if (!row?.r2_key) return c.json({ error: 'Asset no encontrado' }, 404)
  const object = await c.env.BUCKET.get(row.r2_key)
  if (!object) return c.json({ error: 'Archivo no encontrado' }, 404)

  const headers = new Headers()
  object.writeHttpMetadata(headers)
  if (row.content_type) headers.set('content-type', row.content_type)
  if (object.httpEtag) headers.set('etag', object.httpEtag)
  headers.set('cache-control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400')
  headers.set('x-kawvo-asset-registry', 'd1')
  headers.set('x-kawvo-asset-storage', 'r2')

  return new Response(object.body, { headers })
})

app.get('/api/v1/public/assets/*', async (c) => {
  const key = decodeURIComponent(c.req.path.slice('/api/v1/public/assets/'.length))
  if (!key) return c.json({ error: 'Key requerida' }, 400)

  const object = await c.env.BUCKET.get(key)
  if (!object) return c.json({ error: 'Archivo no encontrado' }, 404)

  const contentType = object.httpMetadata?.contentType || 'application/octet-stream'
  return new Response(object.body as ReadableStream, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
    },
  })
})


// ─── Discovery público de perfiles ───────────────────────────────────────
// Fuente central para sitemap, llms.txt y metadata dinámica.
// Solo expone perfiles activos y publicados.
app.get('/api/v1/public/discovery/profiles', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT
       slug,
       name,
       bio,
       avatar_url,
       template_data,
       updated_at
     FROM profiles
     WHERE is_active = 1
       AND is_published = 1
       AND slug IS NOT NULL
       AND trim(slug) <> ''
     ORDER BY lower(slug) ASC`
  ).all()

  const canonicalOrigin = (
    (c.env as any).API_URL ||
    'https://intaprd.com'
  ).replace(/\/+$/, '')

  const toAssetUrl = (
    value: unknown
  ): string | null => {
    if (
      typeof value !== 'string' ||
      !value.trim()
    ) {
      return null
    }

    const raw = value.trim()

    if (
      raw.startsWith('https://') ||
      raw.startsWith('http://')
    ) {
      return raw
    }

    const encodedKey = raw
      .replace(/^\/+/, '')
      .split('/')
      .map(encodeURIComponent)
      .join('/')

    return (
      `${canonicalOrigin}` +
      `/api/v1/public/assets/${encodedKey}`
    )
  }

  const parseTemplateData = (
    value: unknown
  ): Record<string, unknown> => {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      return value as Record<string, unknown>
    }

    if (typeof value !== 'string') {
      return {}
    }

    try {
      const parsed = JSON.parse(value)

      return (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed)
      )
        ? parsed as Record<string, unknown>
        : {}
    } catch {
      return {}
    }
  }

  const templateText = (
    data: Record<string, unknown>,
    ...keys: string[]
  ): string => {
    for (const key of keys) {
      const value = data[key]

      if (
        typeof value === 'string' &&
        value.trim()
      ) {
        return value
          .replace(/\s+/g, ' ')
          .trim()
      }
    }

    return ''
  }

  const data = (
    rows.results as Record<string, unknown>[]
  )
    .map((row) => {
      const slug =
        typeof row.slug === 'string'
          ? row.slug.trim().toLowerCase()
          : ''

      if (
        !slug ||
        slug.includes('/')
      ) {
        return null
      }

      const templateData =
        parseTemplateData(
          row.template_data
        )

      const name =
        typeof row.name === 'string' &&
        row.name.trim()
          ? row.name.trim()
          : slug

      const bio =
        (
          typeof row.bio === 'string'
            ? row.bio.trim()
            : ''
        ) ||
        templateText(
          templateData,
          'shortDescription',
          'companyHeadline',
          'companyAbout'
        ) ||
        `Perfil de ${name} en INTAP LINK`

      return {
        slug,
        name,
        bio,
        avatarUrl:
          toAssetUrl(row.avatar_url),
        category:
          templateText(
            templateData,
            'category',
            'businessCategory'
          ) || null,
        subcategory:
          templateText(
            templateData,
            'subcategory',
            'businessSubcategory'
          ) || null,
        updatedAt:
          typeof row.updated_at === 'string'
            ? row.updated_at
            : null,
      }
    })
    .filter(Boolean)

  return c.json({
    ok: true,
    data,
  })
})

// ─── Perfil Público ───────────────────────────────────────────────────────

app.get('/api/v1/public/profiles/:slug', async (c) => {
  const slug = c.req.param('slug')
  const isPreview = c.req.query('preview') === '1'

  const profile = await c.env.DB.prepare(
    'SELECT id, user_id, slug, plan_id, theme_id, layout_id, free_palette_id, free_brand_color, hero_url, hero_position_x, hero_position_y, hero_zoom, is_published, name, bio, avatar_url, category, subcategory, whatsapp_number, blocks_order, accent_color, button_style, template_id, template_data FROM profiles WHERE slug = ?'
  )
    .bind(slug)
    .first()

  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)

  // Allow owner to preview unpublished profiles
  if (!(profile as any).is_published) {
    let isOwner = isPreview && isPreviewEnvironment(c.env)
    if (isPreview && !isOwner) {
      try {
        const rawSession = parseCookie(c.req.header('Cookie') || '', cookieNames(c.env).session)
        if (rawSession) {
          const sessionHash = await sha256Hex(rawSession)
          const session = await c.env.DB.prepare(
            `SELECT user_id FROM auth_sessions WHERE session_hash = ? AND expires_at > datetime('now') AND revoked_at IS NULL LIMIT 1`
          ).bind(sessionHash).first()
          if (session) {
            const ownerCheck = await c.env.DB.prepare(
              `SELECT id FROM profiles WHERE id = ? AND user_id = ? LIMIT 1`
            ).bind((profile as any).id, (session as any).user_id).first()
            isOwner = !!ownerCheck
          }
        }
      } catch { /* ignore auth errors */ }
    }
    if (!isOwner) return c.json({ ok: false, error: 'Perfil no disponible' }, 404)
  }

  let publicTemplateData: Record<string, any> = {}
  try { publicTemplateData = JSON.parse(String((profile as any).template_data || '{}')) || {} } catch { publicTemplateData = {} }
  const isFreeProfile = String((profile as any).plan_id || 'free').trim().toLowerCase() === 'free'

  const [links, rawGallery, rawFaqs, rawProducts, rawVideos, entitlements, rawSocialLinks, rawContact, freeAppointmentSettings, ownerAccount] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, label, url, is_cta FROM profile_links WHERE profile_id = ? AND is_active = 1 ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, image_key, alt_text, title, description, sort_order FROM profile_gallery WHERE profile_id = ? ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, question, answer, sort_order FROM profile_faqs WHERE profile_id = ? ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, title, description, price, image_url, whatsapp_text, is_featured, sort_order FROM profile_products WHERE profile_id = ? ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, title, url, sort_order FROM profile_videos WHERE profile_id = ? AND is_active = 1 ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    getEntitlements(c, (profile as any).id as string),
    c.env.DB.prepare(
      'SELECT id, type, url, sort_order FROM profile_social_links WHERE profile_id = ? AND enabled = 1 ORDER BY sort_order ASC'
    )
      .bind((profile as any).id)
      .all(),
    c.env.DB.prepare(
      'SELECT whatsapp, email, phone, hours, address, map_url FROM profile_contact WHERE profile_id = ? LIMIT 1'
    )
      .bind((profile as any).id)
      .first(),
    isFreeProfile
      ? c.env.DB.prepare("SELECT enabled FROM appointment_settings WHERE subject_type='free' AND subject_id=? LIMIT 1").bind((profile as any).id).first()
      : Promise.resolve(null),
    isFreeProfile
      ? c.env.DB.prepare("SELECT email FROM users WHERE id=? LIMIT 1").bind(String((profile as any).user_id||'')).first()
      : Promise.resolve(null),
  ])

  const origin = new URL(c.req.url).origin
  const toAssetUrl = (key: string): string | null => {
    if (!key) return null
    if (key.startsWith('http')) return key
    const encodedKey = key.split('/').map(encodeURIComponent).join('/')
    return `${origin}/api/v1/public/assets/${encodedKey}`
  }

  const isDemoKey = (key: string) =>
    key.startsWith('demo/') || key === 'profile_debug' || key.startsWith('profile_debug')

  const gallery = (rawGallery.results as {
    id: string
    image_key: string
    alt_text?: string | null
    title?: string | null
    description?: string | null
    sort_order?: number
  }[])
    .filter((g) => g.image_key && !isDemoKey(g.image_key))
    .map((g) => ({
      id: g.id,
      image_key: g.image_key,
      image_url: toAssetUrl(g.image_key),
      alt_text: g.alt_text ?? null,
      title: g.title ?? null,
      description: g.description ?? null,
      sort_order: Number(g.sort_order ?? 0),
    }))

  const products = rawProducts.results as {
    id: string
    title: string
    description: string | null
    price: string | null
    image_url: string | null
    whatsapp_text: string | null
    is_featured: number
    sort_order: number
  }[]

  const featured_product = products.find((p) => p.is_featured === 1) ?? null

  const DEFAULT_FREE_SCHEDULE=[{day:'Lunes a Viernes',hours:'8:00 AM - 6:00 PM'},{day:'Sábados',hours:'9:00 AM - 1:00 PM'}]
  const cleanFreeSchedule=(value:any)=>Array.isArray(value)?value.slice(0,7).map((item:any)=>({day:String(item?.day||'').trim().slice(0,40),hours:String(item?.hours||'').trim().slice(0,60)})).filter((item:any)=>item.day&&item.hours):[]
  const freeSchedule = publicTemplateData.free_schedule_configured===true
    ? cleanFreeSchedule(publicTemplateData.free_schedule)
    : publicTemplateData.physical_activation_onboarding?.version===1 ? [] : DEFAULT_FREE_SCHEDULE
  const freeScheduleVisible = publicTemplateData.free_schedule_visible !== false
  const freeWhatsapp = String((rawContact as any)?.whatsapp || (rawContact as any)?.phone || (profile as any).whatsapp_number || '').replace(/\D/g,'')
  const freeExperience = isFreeProfile ? {
    schedule: freeScheduleVisible ? freeSchedule : [],
    schedule_visible: freeScheduleVisible,
    quote_button_visible: publicTemplateData.free_quote_button_visible !== false,
    appointment_enabled: Number((freeAppointmentSettings as any)?.enabled || 0) === 1 && Boolean(freeWhatsapp),
    quote_email: String((rawContact as any)?.email || (ownerAccount as any)?.email || '').trim(),
  } : null

  let blocksOrder: string[]
  try {
    blocksOrder = JSON.parse((profile as any).blocks_order || '["links","faqs","products","video","gallery"]')
  } catch {
    blocksOrder = ['links', 'faqs', 'products', 'video', 'gallery']
  }

  return c.json({
    ok: true,
    data: {
      profileId: (profile as any).id,
      slug: (profile as any).slug,
      planId: (profile as any).plan_id,
      themeId: (profile as any).theme_id,
      accentColor: (profile as any).accent_color ?? '#3B82F6',
      buttonStyle: (profile as any).button_style ?? 'rounded',
      blocksOrder,
      name: (profile as any).name,
      bio: (profile as any).bio,
      category: (profile as any).category ?? null,
      subcategory: (profile as any).subcategory ?? null,
      avatarUrl: toAssetUrl((profile as any).avatar_url || ''),
      whatsapp_number: (profile as any).whatsapp_number ?? null,
      layout_id: (profile as any).layout_id ?? 'esencial',
      layoutId: (profile as any).layout_id ?? 'esencial',
      freePaletteId: (profile as any).free_palette_id ?? 'intap',
      freeBrandColor: (profile as any).free_brand_color ?? null,
      heroUrl: toAssetUrl((profile as any).hero_url || ''),
      heroPositionX: Number((profile as any).hero_position_x ?? 50),
      heroPositionY: Number((profile as any).hero_position_y ?? 50),
      heroZoom: Number((profile as any).hero_zoom ?? 1),
      templateId: (profile as any).template_id ?? null,
      templateData: publicTemplateData,
      freeExperience,
      social_links: rawSocialLinks.results,
      links: links.results,
      gallery,
      faqs: rawFaqs.results,
      products,
      videos: rawVideos.results,
      featured_product,
      entitlements,
      contact: rawContact ? {
        whatsapp: (rawContact as any).whatsapp ?? null,
        email: (rawContact as any).email ?? null,
        phone: (rawContact as any).phone ?? null,
        hours: (rawContact as any).hours ?? null,
        address: (rawContact as any).address ?? null,
        map_url: (rawContact as any).map_url ?? null,
      } : null,
    },
  })
})

// ─── vCard ────────────────────────────────────────────────────────────────

app.get('/api/v1/public/vcard/:profileId', async (c) => {
  const profileId = c.req.param('profileId')

  const [profile, contactRow, entitlements] = await Promise.all([
    c.env.DB.prepare(
      'SELECT slug, name, bio, whatsapp_number FROM profiles WHERE id = ? AND is_active = 1 AND is_published = 1'
    ).bind(profileId).first() as Promise<{ slug: string; name: string | null; bio: string | null; whatsapp_number: string | null } | null>,
    c.env.DB.prepare(
      'SELECT whatsapp, phone, email, address FROM profile_contact WHERE profile_id = ? LIMIT 1'
    ).bind(profileId).first() as Promise<{ whatsapp: string | null; phone: string | null; email: string | null; address: string | null } | null>,
    getEntitlements(c, profileId),
  ])

  if (!profile) return c.json({ ok: false, error: 'Perfil no encontrado' }, 404)
  if (!(entitlements as any)?.canUseVCard) {
    return c.json({ ok: false, error: 'vCard no disponible para este plan' }, 403)
  }

  const telNumber = profile.whatsapp_number || contactRow?.whatsapp || contactRow?.phone || null
  const fn = profile.name || profile.slug
  const profileUrl = `${(c.env as any).API_URL || 'https://intaprd.com'}/${profile.slug}`

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${fn}`,
    `N:${fn};;;`,
  ]
  if (telNumber) lines.push(`TEL;TYPE=CELL:${telNumber}`)
  if (contactRow?.email) lines.push(`EMAIL:${contactRow.email}`)
  if (contactRow?.address) lines.push(`ADR;TYPE=WORK:;;${contactRow.address};;;;`)
  if (profile.bio) lines.push(`NOTE:${profile.bio.replace(/\n/g, '\\n')}`)
  lines.push(`URL:${profileUrl}`)
  lines.push('END:VCARD')

  const vcf = lines.join('\r\n') + '\r\n'
  const filename = `${profile.slug}.vcf`

  return new Response(vcf, {
    headers: {
      'Content-Type': 'text/vcard; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
})

// ─── Waitlist ─────────────────────────────────────────────────────────────

const WAITLIST_MODES = ['Virtual', 'Fisica', 'Mixta'] as const

app.post('/api/v1/public/waitlist', async (c) => {
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const email = String(body.email || '').trim().toLowerCase()
  const name = String(body.name || '').trim()
  const sector = String(body.sector || '').trim()
  const mode = String(body.mode || '').trim()

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return c.json({ ok: false, error: 'valid email required' }, 400)
  if (!name || name.length < 2) return c.json({ ok: false, error: 'name required (min 2 chars)' }, 400)
  if (!sector || sector.length < 2) return c.json({ ok: false, error: 'sector required' }, 400)
  if (!(WAITLIST_MODES as readonly string[]).includes(mode))
    return c.json({ ok: false, error: 'mode must be Virtual, Fisica or Mixta' }, 400)

  const wa = normalizeWhatsApp(String(body.whatsapp || ''))
  if (!wa) return c.json({ ok: false, error: 'WHATSAPP_INVALID' }, 400)

  const existing = await c.env.DB.prepare(
    `SELECT id, position FROM waitlist WHERE email = ?1 OR (whatsapp IS NOT NULL AND whatsapp != '' AND whatsapp = ?2)`
  ).bind(email, wa).first()

  if (existing) {
    await c.env.DB.prepare(
      `UPDATE waitlist SET name = ?1, sector = ?2, mode = ?3 WHERE id = ?4`
    ).bind(name, sector, mode, (existing as any).id).run()
    return c.json({ ok: true, position: (existing as any).position, whatsapp: wa, updated: true })
  }

  const posRow = await c.env.DB.prepare(`SELECT COUNT(*) as n FROM waitlist`).first()
  const position = ((posRow as any)?.n || 0) + 1

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO waitlist (id, email, whatsapp, name, sector, mode, position) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
  ).bind(id, email, wa, name, sector, mode, position).run()

  return c.json({ ok: true, position, whatsapp: wa }, 201)
})

// ─── Leads ────────────────────────────────────────────────────────────────

const TURNSTILE_SITEKEY = '0x4AAAAAACgDVjTSshSRPS5q'

app.post('/api/v1/public/leads', async (c) => {
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON' }, 400) }

  const profile_slug = String(body.profile_slug || '').trim()
  const name = String(body.name || '').trim()
  const email = String(body.email || '').trim()
  const phone = String(body.phone || '').trim()
  const message = String(body.message || '').trim()
  const honeypot = String(body.hp || '').trim()
  const source_url = String(body.source_url || '').trim()
  const turnstile_token = String(body.turnstile_token || '').trim()

  if (!profile_slug || profile_slug.length < 2) return c.json({ ok: false, error: 'profile_slug required' }, 400)
  if (!name || name.length < 2) return c.json({ ok: false, error: 'name required' }, 400)
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ ok: false, error: 'valid email required' }, 400)
  if (!message || message.length < 10) return c.json({ ok: false, error: 'message must be at least 10 chars' }, 400)

  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || ''
  const ua = c.req.header('user-agent') || ''
  const ip_hash = await sha256Base64Url(ip || 'unknown')

  if (honeypot) {
    if (!turnstile_token)
      return c.json({ ok: false, error: 'turnstile_required', sitekey: TURNSTILE_SITEKEY }, 403)
    const ok = await verifyTurnstile(c, turnstile_token, ip)
    if (!ok) return c.json({ ok: false, error: 'turnstile_failed' }, 403)
  }

  const rl = await c.env.DB.prepare(
    `SELECT COUNT(*) as n
     FROM lead_rate_limits
     WHERE profile_slug = ?1 AND ip_hash = ?2
       AND created_at >= datetime('now','-10 minutes')`
  ).bind(profile_slug, ip_hash).first()

  const count = ((rl as any)?.n || 0) as number

  if (count >= 5) {
    if (!turnstile_token)
      return c.json({ ok: false, error: 'turnstile_required', sitekey: TURNSTILE_SITEKEY }, 403)
    const ok = await verifyTurnstile(c, turnstile_token, ip)
    if (!ok) return c.json({ ok: false, error: 'turnstile_failed' }, 403)
  }

  const origin = String(body.origin || source_url || '').trim()

  await c.env.DB.prepare(
    `INSERT INTO leads (profile_slug, name, email, phone, message, source_url, origin, user_agent, ip_hash, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'new')`
  ).bind(profile_slug, name, email, phone, message, source_url, origin || null, ua, ip_hash).run()

  await c.env.DB.prepare(
    `INSERT INTO lead_rate_limits (profile_slug, ip_hash) VALUES (?1, ?2)`
  ).bind(profile_slug, ip_hash).run()

  // Notify profile owner (non-blocking)
  if ((c.env as any).RESEND_API_KEY) {
    c.env.DB.prepare(
      `SELECT u.email FROM users u JOIN profiles p ON p.user_id = u.id WHERE p.slug = ?1 LIMIT 1`
    ).bind(profile_slug).first().then(async (ownerRow: any) => {
      if (!ownerRow?.email) return
      const { sendLeadNotificationEmail } = await import('./lib/email')
      await sendLeadNotificationEmail(c.env as any, ownerRow.email, { name, email, phone, message, origin })
        .catch(() => { })
    }).catch(() => { })
  }

  return c.json({ ok: true }, 201)
})

// ─── Utility functions ────────────────────────────────────────────────────

async function verifyTurnstile(c: any, token: string, ip: string): Promise<boolean> {
  const secret = (c.env as any).TURNSTILE_SECRET
  if (!secret) return false

  const form = new FormData()
  form.append('secret', secret)
  form.append('response', token)
  if (ip) form.append('remoteip', ip)

  const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  })

  const data: any = await resp.json().catch(() => null)
  return !!(data && data.success)
}

function normalizeWhatsApp(input: string): string | null {
  if (!input) return null
  const digits = input.replace(/\D/g, '')
  if (digits.length === 10 && /^(809|829|849)/.test(digits))
    return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1') && /^(809|829|849)/.test(digits.slice(1)))
    return `+${digits}`
  if (digits.length >= 7 && digits.length <= 15)
    return `+${digits}`
  return null
}

// Kept for leads ip_hash (existing usage)
async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  const bytes = new Uint8Array(hash)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

// ─── Admin ────────────────────────────────────────────────────────────────

app.get('/api/v1/admin/db-check', async (c) => {
  const key = c.req.header('X-Admin-Key') || c.req.query('key') || ''
  const adminApiKey = String((c.env as any).ADMIN_API_KEY || '')
  if (!adminApiKey) return c.json({ ok: false, error: 'Admin API key not configured' }, 503)
  if (key !== adminApiKey) return c.json({ ok: false, error: 'Forbidden' }, 403)

  const issues: string[] = []
  const checks: Record<string, any> = {}

  // ── 1. Columnas requeridas en profiles ────────────────────────────────────
  const REQUIRED_PROFILE_COLS = [
    'id', 'user_id', 'slug', 'plan_id', 'theme_id',
    'name', 'bio', 'is_published', 'created_at',
    'avatar_url', 'category', 'subcategory', 'updated_at',
    'whatsapp_number', 'is_active',
  ]
  try {
    const info = await c.env.DB.prepare(`PRAGMA table_info(profiles)`).all()
    const existing = new Set((info.results as any[]).map((r) => r.name))
    const missing = REQUIRED_PROFILE_COLS.filter((col) => !existing.has(col))
    checks.profiles_columns = {
      ok: missing.length === 0,
      present: [...existing],
      missing,
    }
    if (missing.length > 0) issues.push(`profiles falta columnas: ${missing.join(', ')}`)
  } catch (err) {
    checks.profiles_columns = { ok: false, error: String(err) }
    issues.push(`No se pudo leer schema de profiles: ${err}`)
  }

  // ── 2. Tablas huérfanas (indicador de migración rota) ─────────────────────
  try {
    const orphans = await c.env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'profiles_%'`
    ).all()
    const found = (orphans.results as any[]).map((r) => r.name).filter((n) => n !== 'profile_links' &&
      n !== 'profile_contact' && n !== 'profile_gallery' &&
      n !== 'profile_faqs' && n !== 'profile_products' &&
      n !== 'profile_social_links' && n !== 'profile_modules')
    checks.orphan_tables = { ok: found.length === 0, found }
    if (found.length > 0) issues.push(`Tablas huérfanas: ${found.join(', ')}`)
  } catch (err) {
    checks.orphan_tables = { ok: false, error: String(err) }
  }

  // ── 3. Plan 'free' en plans + plan_limits ─────────────────────────────────
  try {
    const plan = await c.env.DB.prepare(`SELECT id FROM plans WHERE id='free'`).first()
    const limits = await c.env.DB.prepare(`SELECT plan_id FROM plan_limits WHERE plan_id='free'`).first()
    checks.free_plan = {
      ok: !!plan && !!limits,
      plan_row: !!plan,
      limits_row: !!limits,
    }
    if (!plan) issues.push(`Plan 'free' no existe en plans`)
    if (!limits) issues.push(`Plan 'free' no tiene row en plan_limits`)
  } catch (err) {
    checks.free_plan = { ok: false, error: String(err) }
    issues.push(`Error chequeando plan free: ${err}`)
  }

  // ── 4. Tablas de auth presentes ───────────────────────────────────────────
  const AUTH_TABLES = ['users', 'auth_magic_links', 'auth_sessions', 'auth_identities']
  const authStatus: Record<string, boolean> = {}
  for (const t of AUTH_TABLES) {
    try {
      await c.env.DB.prepare(`SELECT 1 FROM ${t} LIMIT 1`).first()
      authStatus[t] = true
    } catch {
      authStatus[t] = false
      issues.push(`Tabla auth faltante: ${t}`)
    }
  }
  checks.auth_tables = { ok: Object.values(authStatus).every(Boolean), tables: authStatus }

  // ── 5. Conteos rápidos ────────────────────────────────────────────────────
  try {
    const [users, profiles] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) as n FROM users`).first(),
      c.env.DB.prepare(`SELECT COUNT(*) as n FROM profiles`).first(),
    ])
    checks.counts = {
      users: (users as any)?.n ?? 0,
      profiles: (profiles as any)?.n ?? 0,
    }
  } catch (err) {
    checks.counts = { error: String(err) }
  }

  const allOk = issues.length === 0
  return c.json({
    ok: allOk,
    status: allOk ? 'healthy' : 'degraded',
    issues,
    checks,
  }, allOk ? 200 : 200) // siempre 200 para que CC pueda leer el body
})

app.get('/api/v1/admin/profiles', requireAdmin, async (c) => {
  const profiles = await c.env.DB.prepare(
    `SELECT p.id, p.slug, p.plan_id, p.is_published, u.email FROM profiles p JOIN users u ON p.user_id = u.id`
  ).all()
  return c.json({ ok: true, data: profiles.results })
})

app.post('/api/v1/admin/activate-module', async (c) => {
  return c.json({
    ok: false,
    error: 'Deprecated endpoint',
    message: 'Use Super Admin RBAC endpoints instead.',
  }, 410)
})

// ─── Super Admin — Fase 7.2A (solo lectura) ──────────────────────────────────
// Todos los endpoints requieren rol mínimo 'viewer' salvo que se indique otro.
// URL base: /api/v1/superadmin/

// ── GET /api/v1/superadmin/subscribers ────────────────────────────────────────
// Lista paginada de suscriptores (usuario + perfil + plan).
// Query params: page (default 1), limit (default 25, max 100),
//               plan (plan_id filter), status ('active'|'inactive'),
//               q (search by email or slug, case-insensitive).
app.get('/api/v1/superadmin/subscribers', requireSuperAdmin('viewer'), async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') || '1', 10))
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '25', 10)))
  const plan = (c.req.query('plan') || '').trim()
  const status = (c.req.query('status') || '').trim()  // 'active' | 'inactive'
  const q = (c.req.query('q') || '').trim()
  const offset = (page - 1) * limit

  const conditions: string[] = []
  const bindings: unknown[] = []

  if (plan) { conditions.push(`p.plan_id = ?`); bindings.push(plan) }
  if (status === 'active') conditions.push(`p.is_active = 1`)
  if (status === 'inactive') conditions.push(`p.is_active = 0`)
  if (q) {
    conditions.push(`(u.email LIKE ? OR p.slug LIKE ?)`)
    bindings.push(`%${q}%`, `%${q}%`)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

  const fromWhere = `FROM users u LEFT JOIN profiles p ON p.user_id = u.id ${where}`

  // Try full query (includes migration-0023 columns trial_ends_at, admin_notes).
  // Falls back to compat query returning NULL for those columns if 0023 not applied yet.
  let totalRow: { cnt: number } | null | undefined
  let rows: any

  try {
    ;[totalRow, rows] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS cnt ${fromWhere}`)
        .bind(...bindings).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT u.id AS user_id, u.email, p.created_at AS user_created_at,
                p.id AS profile_id, p.slug, p.name AS profile_name,
                p.plan_id, p.is_active, p.is_published,
                p.trial_ends_at, p.admin_notes,
                CASE
                  WHEN EXISTS (
                    SELECT 1 FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  )
                  THEN COALESCE((
                    SELECT pbl.max_accounts
                    FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    LEFT JOIN profile_bank_limits pbl ON pbl.profile_id=tw.master_profile_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                    LIMIT 1
                  ), 3)
                  ELSE COALESCE((SELECT pbl.max_accounts FROM profile_bank_limits pbl WHERE pbl.profile_id=p.id LIMIT 1), 3)
                END AS bank_account_limit,
                CASE WHEN EXISTS (
                  SELECT 1 FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                ) THEN 1 ELSE 0 END AS bank_account_limit_inherited,
                (
                  SELECT mp.slug
                  FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  JOIN profiles mp ON mp.id=tw.master_profile_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  LIMIT 1
                ) AS bank_account_limit_master_slug,
                (SELECT COUNT(*) FROM profile_links WHERE profile_id = p.id) AS links_count,
                (SELECT COUNT(*) FROM profile_modules pm
                 WHERE pm.profile_id = p.id
                   AND (pm.expires_at IS NULL OR pm.expires_at > datetime('now'))) AS active_modules
         ${fromWhere}
         ORDER BY p.created_at DESC, u.id DESC LIMIT ? OFFSET ?`
      ).bind(...bindings, limit, offset).all(),
    ])
  } catch {
    // Fallback: migration 0023 columns not yet present in DB — return NULL for them
    ;[totalRow, rows] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS cnt ${fromWhere}`)
        .bind(...bindings).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT u.id AS user_id, u.email, p.created_at AS user_created_at,
                p.id AS profile_id, p.slug, p.name AS profile_name,
                p.plan_id, p.is_active, p.is_published,
                NULL AS trial_ends_at, NULL AS admin_notes,
                CASE
                  WHEN EXISTS (
                    SELECT 1 FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  )
                  THEN COALESCE((
                    SELECT pbl.max_accounts
                    FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    LEFT JOIN profile_bank_limits pbl ON pbl.profile_id=tw.master_profile_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                    LIMIT 1
                  ), 3)
                  ELSE COALESCE((SELECT pbl.max_accounts FROM profile_bank_limits pbl WHERE pbl.profile_id=p.id LIMIT 1), 3)
                END AS bank_account_limit,
                CASE WHEN EXISTS (
                  SELECT 1 FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                ) THEN 1 ELSE 0 END AS bank_account_limit_inherited,
                (
                  SELECT mp.slug
                  FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  JOIN profiles mp ON mp.id=tw.master_profile_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  LIMIT 1
                ) AS bank_account_limit_master_slug,
                (SELECT COUNT(*) FROM profile_links WHERE profile_id = p.id) AS links_count,
                (SELECT COUNT(*) FROM profile_modules pm
                 WHERE pm.profile_id = p.id
                   AND (pm.expires_at IS NULL OR pm.expires_at > datetime('now'))) AS active_modules
         ${fromWhere}
         ORDER BY p.created_at DESC, u.id DESC LIMIT ? OFFSET ?`
      ).bind(...bindings, limit, offset).all(),
    ])
  }

  return c.json({
    ok: true,
    meta: { page, limit, total: totalRow?.cnt ?? 0, pages: Math.ceil((totalRow?.cnt ?? 0) / limit) },
    data: rows.results,
  })
})

// ── GET /api/v1/superadmin/subscribers/:userId ────────────────────────────────
// Detalle completo de un suscriptor: usuario + perfil + módulos + overrides + audit.
app.get('/api/v1/superadmin/subscribers/:userId', requireSuperAdmin('viewer'), async (c) => {
  const targetUserId = c.req.param('userId')

  const [userRow, profileRow] = await Promise.all([
    c.env.DB.prepare(`SELECT id, email, NULL AS created_at FROM users WHERE id = ? LIMIT 1`)
      .bind(targetUserId).first(),
    c.env.DB.prepare(
      `SELECT p.*, pl.max_links, pl.max_photos, pl.max_faqs, pl.max_products, pl.max_videos, pl.can_use_vcard,
              CASE
                  WHEN EXISTS (
                    SELECT 1 FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  )
                  THEN COALESCE((
                    SELECT pbl.max_accounts
                    FROM team_members tm
                    JOIN team_workspaces tw ON tw.id=tm.team_id
                    LEFT JOIN profile_bank_limits pbl ON pbl.profile_id=tw.master_profile_id
                    WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                    LIMIT 1
                  ), 3)
                  ELSE COALESCE((SELECT pbl.max_accounts FROM profile_bank_limits pbl WHERE pbl.profile_id=p.id LIMIT 1), 3)
                END AS bank_account_limit,
                CASE WHEN EXISTS (
                  SELECT 1 FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                ) THEN 1 ELSE 0 END AS bank_account_limit_inherited,
                (
                  SELECT mp.slug
                  FROM team_members tm
                  JOIN team_workspaces tw ON tw.id=tm.team_id
                  JOIN profiles mp ON mp.id=tw.master_profile_id
                  WHERE tm.profile_id=p.id AND tm.status='active' AND tw.status='active'
                  LIMIT 1
                ) AS bank_account_limit_master_slug
       FROM profiles p
       LEFT JOIN plan_limits pl ON p.plan_id = pl.plan_id
       WHERE p.user_id = ? LIMIT 1`
    ).bind(targetUserId).first(),
  ])

  if (!userRow) return c.json({ ok: false, error: 'User not found' }, 404)

  const profileId = (profileRow as any)?.id ?? null

  const [modules, overrides, recentAudit, linkCount, leadCount] = await Promise.all([
    profileId
      ? c.env.DB.prepare(
        `SELECT pm.module_code, pm.expires_at, pm.activated_at, pm.assigned_by, pm.assignment_reason,
                  m.name AS module_name
           FROM profile_modules pm
           JOIN modules m ON pm.module_code = m.code
           WHERE pm.profile_id = ?
           ORDER BY pm.activated_at DESC`
      ).bind(profileId).all().catch(() =>
        // Fallback: migration 0023 columns not yet present — return NULLs
        c.env.DB.prepare(
          `SELECT pm.module_code, pm.expires_at, pm.activated_at,
                    NULL AS assigned_by, NULL AS assignment_reason,
                    m.name AS module_name
             FROM profile_modules pm
             JOIN modules m ON pm.module_code = m.code
             WHERE pm.profile_id = ?
             ORDER BY pm.activated_at DESC`
        ).bind(profileId).all()
      )
      : Promise.resolve({ results: [] }),

    profileId
      ? c.env.DB.prepare(
        `SELECT * FROM profile_plan_overrides WHERE profile_id = ? LIMIT 1`
      ).bind(profileId).first().catch(() => null)
      : Promise.resolve(null),

    c.env.DB.prepare(
      `SELECT action, target_type, target_id, before_json, after_json, created_at
       FROM admin_audit_log
       WHERE target_id = ? OR target_id = ?
       ORDER BY created_at DESC LIMIT 20`
    ).bind(targetUserId, profileId ?? '').all().catch(() => ({ results: [] })),

    profileId
      ? c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM profile_links WHERE profile_id = ?`)
        .bind(profileId).first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),

    profileId
      ? c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM leads WHERE profile_slug = (SELECT slug FROM profiles WHERE id = ?)`)
        .bind(profileId).first<{ cnt: number }>().catch(() => ({ cnt: 0 }))
      : Promise.resolve({ cnt: 0 }),
  ])

  return c.json({
    ok: true,
    data: {
      user: userRow,
      profile: profileRow,
      plan_overrides: overrides,
      active_modules: (modules as any).results,
      stats: {
        links_count: linkCount?.cnt ?? 0,
        leads_count: leadCount?.cnt ?? 0,
      },
      recent_audit: (recentAudit as any).results,
    },
  })
})

// ── PATCH /api/v1/superadmin/subscribers/:userId/bank-limit ────────────────
// Configura el máximo de cuentas bancarias del perfil Free entre 2 y 5.
app.patch('/api/v1/superadmin/subscribers/:userId/bank-limit', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const targetUserId = c.req.param('userId')
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Invalid JSON body' }, 400) }

  const maxAccounts = Math.floor(Number(body.max_accounts))
  if (![2, 3, 4, 5].includes(maxAccounts)) {
    return c.json({ ok: false, error: 'El límite debe ser 2, 3, 4 o 5.' }, 400)
  }

  const profile = await c.env.DB.prepare(
    `SELECT id, plan_id FROM profiles WHERE user_id = ?1 AND (SELECT COUNT(*) FROM profiles WHERE user_id = ?1) = 1 LIMIT 1`
  ).bind(targetUserId).first()

  if (!profile) return c.json({ ok: false, error: 'Profile not found' }, 404)
  if (String((profile as any).plan_id || 'free') !== 'free') {
    return c.json({ ok: false, error: 'Este control corresponde a perfiles Free.' }, 409)
  }

  const profileId = String((profile as any).id)
  const teamMember = await c.env.DB.prepare(
    `SELECT tw.master_profile_id,mp.slug master_slug
       FROM team_members tm
       JOIN team_workspaces tw ON tw.id=tm.team_id
       JOIN profiles mp ON mp.id=tw.master_profile_id
      WHERE tm.profile_id=? AND tm.status='active' AND tw.status='active'
      LIMIT 1`
  ).bind(profileId).first().catch(() => null)
  if (teamMember) {
    return c.json({
      ok: false,
      error: `Este perfil Team hereda el límite de cuentas del Master${(teamMember as any).master_slug ? ` /${String((teamMember as any).master_slug)}` : ''}. Modifica el límite del Master Team.`,
      data: { inherited: true, master_profile_id: String((teamMember as any).master_profile_id || ''), master_slug: String((teamMember as any).master_slug || '') },
    }, 409)
  }

  const previous = await c.env.DB.prepare(
    `SELECT max_accounts FROM profile_bank_limits WHERE profile_id = ? LIMIT 1`
  ).bind(profileId).first().catch(() => null)
  const previousLimit = Number((previous as any)?.max_accounts || 3)
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO profile_bank_limits(profile_id,max_accounts,updated_at)
       VALUES(?,?,datetime('now'))
       ON CONFLICT(profile_id) DO UPDATE SET max_accounts=excluded.max_accounts,updated_at=datetime('now')`
    ).bind(profileId, maxAccounts),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'free_bank_limit_changed', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify({ max_accounts: previousLimit }),
      JSON.stringify({ max_accounts: maxAccounts }),
      ip,
    ),
  ])

  return c.json({ ok: true, data: { user_id: targetUserId, profile_id: profileId, max_accounts: maxAccounts } })
})

// ── PATCH /api/v1/superadmin/subscribers/:userId/plan ────────────────────────
// Cambia el plan base de un suscriptor desde Super Admin.
// Requiere rol mínimo 'support'.
// Body: { plan_id: string, reason?: string }
// Responde: { ok: true, data: { user_id, profile_id, old_plan_id, new_plan_id } }
app.patch('/api/v1/superadmin/subscribers/:userId/plan', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const targetUserId = c.req.param('userId')

  // Parse + validate body
  let body: { plan_id?: unknown; reason?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const newPlanId = typeof body.plan_id === 'string' ? body.plan_id.trim() : ''
  const reason = typeof body.reason === 'string' ? body.reason.trim() : null

  const VALID_PLANS = ['free', 'starter', 'pro', 'agency']
  if (!VALID_PLANS.includes(newPlanId)) {
    return c.json({
      ok: false,
      error: 'Invalid plan_id',
      valid_plans: VALID_PLANS,
    }, 400)
  }

  // Verify user exists
  const userRow = await c.env.DB.prepare(
    `SELECT id FROM users WHERE id = ? LIMIT 1`
  ).bind(targetUserId).first<{ id: string }>()
  if (!userRow) return c.json({ ok: false, error: 'User not found' }, 404)

  // Fetch current profile (need profile_id and old plan)
  const profileRow = await c.env.DB.prepare(
    `SELECT id, plan_id FROM profiles WHERE user_id = ?1 AND (SELECT COUNT(*) FROM profiles WHERE user_id = ?1) = 1 LIMIT 1`
  ).bind(targetUserId).first<{ id: string; plan_id: string }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  const profileId = profileRow.id
  const oldPlanId = profileRow.plan_id

  // No-op guard
  if (oldPlanId === newPlanId) {
    return c.json({
      ok: true,
      data: { user_id: targetUserId, profile_id: profileId, old_plan_id: oldPlanId, new_plan_id: newPlanId },
      message: 'Plan unchanged (same value)',
    })
  }

  // UPDATE + INSERT audit como un batch D1 (transacción implícita).
  // Si cualquiera de los dos falla, el batch entero hace rollback.
  // D1 no expone BEGIN/COMMIT explícito, pero db.batch([...]) garantiza
  // que ambas sentencias se ejecutan atómicamente en el backend SQLite.
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE profiles SET plan_id = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(newPlanId, profileId),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'plan_changed', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify({ plan_id: oldPlanId }),
      JSON.stringify({ plan_id: newPlanId, ...(reason ? { reason } : {}) }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    data: { user_id: targetUserId, profile_id: profileId, old_plan_id: oldPlanId, new_plan_id: newPlanId },
  })
})

// ── GET /api/v1/superadmin/metrics/overview ───────────────────────────────────
// Métricas agregadas del negocio: totales por plan, altas semanales, activos.
app.get('/api/v1/superadmin/metrics/overview', requireSuperAdmin('viewer'), async (c) => {
  const [
    totalUsers,
    totalProfiles,
    byPlan,
    newUsersWeek,
    newUsersMonth,
    activeProfiles,
    inactiveProfiles,
    totalLeads,
    leadsWeek,
  ] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM users`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM profiles`).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT plan_id, COUNT(*) AS cnt FROM profiles GROUP BY plan_id ORDER BY cnt DESC`
    ).all(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE created_at >= datetime('now', '-7 days')`
    ).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE created_at >= datetime('now', '-30 days')`
    ).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM profiles WHERE is_active = 1`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM profiles WHERE is_active = 0`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM leads`).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM leads WHERE created_at >= datetime('now', '-7 days')`
    ).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
  ])

  return c.json({
    ok: true,
    data: {
      users: {
        total: totalUsers?.cnt ?? 0,
        new_7d: newUsersWeek?.cnt ?? 0,
        new_30d: newUsersMonth?.cnt ?? 0,
      },
      profiles: {
        total: totalProfiles?.cnt ?? 0,
        active: activeProfiles?.cnt ?? 0,
        inactive: inactiveProfiles?.cnt ?? 0,
        by_plan: byPlan.results,
      },
      leads: {
        total: totalLeads?.cnt ?? 0,
        new_7d: leadsWeek?.cnt ?? 0,
      },
    },
  })
})


// ── GET /api/v1/superadmin/billing/overview ──────────────────────────────────
// Resumen read-only de billing SaaS: pagos, suscripciones y pasarelas.
app.get('/api/v1/superadmin/billing/overview', requireSuperAdmin('viewer'), async (c) => {
  const [
    paymentsTotal,
    paymentsPending,
    paymentsUnderReview,
    paymentsConfirmed,
    confirmedAmount,
    subscriptionsActive,
    subscriptionsPastDue,
    subscriptionsSuspended,
    gatewaysEnabled,
  ] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_payments`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_payments WHERE status = 'pending'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_payments WHERE status = 'under_review'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_payments WHERE status = 'confirmed'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS amount FROM billing_payments WHERE status = 'confirmed'`).first<{ amount: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_subscriptions WHERE status = 'active'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_subscriptions WHERE status = 'past_due'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_subscriptions WHERE status = 'suspended'`).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM billing_gateway_configs WHERE status IN ('ready', 'active')`).first<{ cnt: number }>(),
  ])

  return c.json({
    ok: true,
    data: {
      payments: {
        total: paymentsTotal?.cnt ?? 0,
        pending: paymentsPending?.cnt ?? 0,
        under_review: paymentsUnderReview?.cnt ?? 0,
        confirmed: paymentsConfirmed?.cnt ?? 0,
        confirmed_amount_cents: confirmedAmount?.amount ?? 0,
      },
      subscriptions: {
        active: subscriptionsActive?.cnt ?? 0,
        past_due: subscriptionsPastDue?.cnt ?? 0,
        suspended: subscriptionsSuspended?.cnt ?? 0,
      },
      gateways: {
        enabled: gatewaysEnabled?.cnt ?? 0,
      },
    },
  })
})

// ── GET /api/v1/superadmin/billing/payments ──────────────────────────────────
// Lista read-only de pagos SaaS.
app.get('/api/v1/superadmin/billing/payments', requireSuperAdmin('viewer'), async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') || '1', 10))
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '25', 10)))
  const status = (c.req.query('status') || '').trim()
  const profileId = (c.req.query('profile_id') || '').trim()
  const q = (c.req.query('q') || '').trim()
  const offset = (page - 1) * limit

  const conditions: string[] = []
  const bindings: unknown[] = []

  if (status) { conditions.push(`bp.status = ?`); bindings.push(status) }
  if (profileId) { conditions.push(`bp.profile_id = ?`); bindings.push(profileId) }
  if (q) {
    conditions.push(`(u.email LIKE ? OR p.slug LIKE ? OR bp.external_reference LIKE ? OR bp.admin_reference LIKE ?)`)
    bindings.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const fromWhere = `
    FROM billing_payments bp
    LEFT JOIN profiles p ON p.id = bp.profile_id
    LEFT JOIN users u ON u.id = bp.user_id
    ${where}
  `

  const [totalRow, rows] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt ${fromWhere}`).bind(...bindings).first<{ cnt: number }>(),
    c.env.DB.prepare(`
      SELECT
        bp.*,
        u.email AS user_email,
        p.slug AS profile_slug
      ${fromWhere}
      ORDER BY bp.created_at DESC
      LIMIT ? OFFSET ?
    `).bind(...bindings, limit, offset).all(),
  ])

  return c.json({
    ok: true,
    data: {
      page,
      limit,
      total: totalRow?.cnt ?? 0,
      payments: rows.results,
    },
  })
})

// ── GET /api/v1/superadmin/billing/subscriptions ─────────────────────────────
// Lista read-only de suscripciones SaaS.
app.get('/api/v1/superadmin/billing/subscriptions', requireSuperAdmin('viewer'), async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') || '1', 10))
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '25', 10)))
  const status = (c.req.query('status') || '').trim()
  const plan = (c.req.query('plan_id') || '').trim()
  const profileId = (c.req.query('profile_id') || '').trim()
  const q = (c.req.query('q') || '').trim()
  const offset = (page - 1) * limit

  const conditions: string[] = []
  const bindings: unknown[] = []

  if (status) { conditions.push(`bs.status = ?`); bindings.push(status) }
  if (plan) { conditions.push(`bs.plan_id = ?`); bindings.push(plan) }
  if (profileId) { conditions.push(`bs.profile_id = ?`); bindings.push(profileId) }
  if (q) {
    conditions.push(`(u.email LIKE ? OR p.slug LIKE ?)`)
    bindings.push(`%${q}%`, `%${q}%`)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const fromWhere = `
    FROM billing_subscriptions bs
    LEFT JOIN profiles p ON p.id = bs.profile_id
    LEFT JOIN users u ON u.id = bs.user_id
    ${where}
  `

  const [totalRow, rows] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt ${fromWhere}`).bind(...bindings).first<{ cnt: number }>(),
    c.env.DB.prepare(`
      SELECT
        bs.*,
        u.email AS user_email,
        p.slug AS profile_slug
      ${fromWhere}
      ORDER BY bs.created_at DESC
      LIMIT ? OFFSET ?
    `).bind(...bindings, limit, offset).all(),
  ])

  return c.json({
    ok: true,
    data: {
      page,
      limit,
      total: totalRow?.cnt ?? 0,
      subscriptions: rows.results,
    },
  })
})

// ── GET /api/v1/superadmin/billing/gateways ──────────────────────────────────
// Lista read-only de pasarelas configuradas.
app.get('/api/v1/superadmin/billing/gateways', requireSuperAdmin('viewer'), async (c) => {
  const rows = await c.env.DB.prepare(`
    SELECT
      id,
      provider,
      status,
      display_name,
      currency,
      public_config_json,
      secret_ref,
      webhook_url,
      notes,
      created_at,
      updated_at
    FROM billing_gateway_configs
    ORDER BY provider ASC
  `).all()

  return c.json({
    ok: true,
    data: {
      gateways: rows.results,
    },
  })
})


// ── POST /api/v1/superadmin/billing/payments/manual ───────────────────────────
// Registra un pago manual SaaS desde Super Admin.
// No cambia plan, no activa suscripción y no toca entitlements.
// Body mínimo: { profile_id: string, amount_cents: number }
// Body opcional: { currency, status, payment_method_code, admin_reference, external_reference,
//                 proof_url, proof_asset_id, source_bank_name, customer_reference_text,
//                 transferred_at, internal_notes, metadata_json }
app.post('/api/v1/superadmin/billing/payments/manual', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const profileId = typeof body.profile_id === 'string' ? body.profile_id.trim() : ''
  const amountCentsRaw = body.amount_cents
  const amountCents = typeof amountCentsRaw === 'number'
    ? Math.round(amountCentsRaw)
    : Number.parseInt(String(amountCentsRaw ?? ''), 10)

  const currency = typeof body.currency === 'string' && body.currency.trim()
    ? body.currency.trim().toUpperCase()
    : 'DOP'

  const status = typeof body.status === 'string' && body.status.trim()
    ? body.status.trim()
    : 'pending'

  const paymentMethodCode = typeof body.payment_method_code === 'string' ? body.payment_method_code.trim() || null : null
  const adminReference = typeof body.admin_reference === 'string' ? body.admin_reference.trim() || null : null
  const externalReference = typeof body.external_reference === 'string' ? body.external_reference.trim() || null : null
  const proofUrl = typeof body.proof_url === 'string' ? body.proof_url.trim() || null : null
  const proofAssetId = typeof body.proof_asset_id === 'string' ? body.proof_asset_id.trim() || null : null
  const sourceBankName = typeof body.source_bank_name === 'string' ? body.source_bank_name.trim() || null : null
  const customerReferenceText = typeof body.customer_reference_text === 'string' ? body.customer_reference_text.trim() || null : null
  const transferredAt = typeof body.transferred_at === 'string' ? body.transferred_at.trim() || null : null
  const internalNotes = typeof body.internal_notes === 'string' ? body.internal_notes.trim() || null : null

  let metadataJson: string | null = null
  if (body.metadata_json !== undefined && body.metadata_json !== null) {
    if (typeof body.metadata_json === 'string') {
      metadataJson = body.metadata_json
    } else {
      try {
        metadataJson = JSON.stringify(body.metadata_json)
      } catch {
        return c.json({ ok: false, error: 'metadata_json must be valid JSON' }, 400)
      }
    }
  }

  const VALID_STATUSES = [
    'pending',
    'proof_submitted',
    'under_review',
    'confirmed',
    'rejected',
    'refunded',
    'cancelled',
    'expired',
  ]

  if (!profileId) {
    return c.json({ ok: false, error: 'profile_id is required' }, 400)
  }

  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return c.json({ ok: false, error: 'amount_cents must be a positive integer' }, 400)
  }

  if (!/^[A-Z]{3}$/.test(currency)) {
    return c.json({ ok: false, error: 'currency must be a 3-letter currency code' }, 400)
  }

  if (!VALID_STATUSES.includes(status)) {
    return c.json({
      ok: false,
      error: 'Invalid payment status',
      valid_statuses: VALID_STATUSES,
    }, 400)
  }

  const profile = await c.env.DB.prepare(
    `SELECT id, user_id, plan_id, slug
       FROM profiles
       WHERE id = ?
       LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string | null; plan_id: string | null; slug: string | null }>()

  if (!profile) {
    return c.json({ ok: false, error: 'Profile not found' }, 404)
  }

  if (!profile.user_id) {
    return c.json({ ok: false, error: 'Profile has no user_id assigned' }, 422)
  }

  if (!profile.plan_id) {
    return c.json({ ok: false, error: 'Profile has no plan_id assigned' }, 422)
  }

  const plan = await c.env.DB.prepare(
    `SELECT id FROM plans WHERE id = ? LIMIT 1`
  ).bind(profile.plan_id).first<{ id: string }>().catch(() => null)

  if (!plan) {
    return c.json({ ok: false, error: 'Profile plan_id does not exist in plans' }, 422)
  }

  const paymentId = crypto.randomUUID()
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  const reviewedAtSql = status === 'under_review' || status === 'confirmed' || status === 'rejected'
    ? "datetime('now')"
    : "NULL"
  const confirmedAtSql = status === 'confirmed' ? "datetime('now')" : "NULL"
  const rejectedAtSql = status === 'rejected' ? "datetime('now')" : "NULL"
  const reviewedByAdminId = status === 'under_review' || status === 'confirmed' || status === 'rejected'
    ? adminUserId
    : null

  await c.env.DB.batch([
    c.env.DB.prepare(`
      INSERT INTO billing_payments (
        id,
        subscription_id,
        profile_id,
        user_id,
        plan_id,
        amount_cents,
        currency,
        status,
        source,
        provider,
        payment_method_code,
        external_reference,
        admin_reference,
        proof_url,
        proof_asset_id,
        source_bank_name,
        customer_reference_text,
        transferred_at,
        submitted_at,
        reviewed_at,
        confirmed_at,
        rejected_at,
        reviewed_by_admin_id,
        internal_notes,
        metadata_json,
        created_at,
        updated_at
      )
      VALUES (
        ?, NULL, ?, ?, ?, ?, ?, ?, 'manual', 'manual',
        ?, ?, ?, ?, ?, ?, ?, ?,
        datetime('now'),
        ${reviewedAtSql},
        ${confirmedAtSql},
        ${rejectedAtSql},
        ?, ?, ?,
        datetime('now'),
        datetime('now')
      )
    `).bind(
      paymentId,
      profile.id,
      profile.user_id,
      profile.plan_id,
      amountCents,
      currency,
      status,
      paymentMethodCode,
      externalReference,
      adminReference,
      proofUrl,
      proofAssetId,
      sourceBankName,
      customerReferenceText,
      transferredAt,
      reviewedByAdminId,
      internalNotes,
      metadataJson,
    ),
    c.env.DB.prepare(`
      INSERT INTO admin_audit_log
        (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
      VALUES
        (?, ?, 'billing_manual_payment_created', 'billing_payment', ?, NULL, ?, ?, datetime('now'))
    `).bind(
      auditId,
      adminUserId,
      paymentId,
      JSON.stringify({
        payment_id: paymentId,
        profile_id: profile.id,
        profile_slug: profile.slug,
        user_id: profile.user_id,
        plan_id: profile.plan_id,
        amount_cents: amountCents,
        currency,
        status,
        source: 'manual',
        provider: 'manual',
        admin_reference: adminReference,
        external_reference: externalReference,
      }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    data: {
      payment_id: paymentId,
      profile_id: profile.id,
      profile_slug: profile.slug,
      user_id: profile.user_id,
      plan_id: profile.plan_id,
      amount_cents: amountCents,
      currency,
      status,
      source: 'manual',
      provider: 'manual',
    },
  }, 201)
})


// ── PATCH /api/v1/superadmin/billing/payments/:paymentId/review ───────────────
// Revisa un pago desde Super Admin.
// Permite mover pagos manuales y enlaces de pago a: pending, under_review, confirmed, rejected o cancelled.
// No cambia plan, no activa suscripción y no toca entitlements.
app.patch('/api/v1/superadmin/billing/payments/:paymentId/review', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const paymentId = c.req.param('paymentId')

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const nextStatus = typeof body.status === 'string' ? body.status.trim() : ''
  const internalNotes = typeof body.internal_notes === 'string' ? body.internal_notes.trim() || null : null
  const rejectionReason = typeof body.rejection_reason === 'string' ? body.rejection_reason.trim() || null : null

  const VALID_REVIEW_STATUSES = ['pending', 'proof_submitted', 'under_review', 'confirmed', 'rejected', 'cancelled']

  if (!VALID_REVIEW_STATUSES.includes(nextStatus)) {
    return c.json({
      ok: false,
      error: 'Invalid review status',
      valid_statuses: VALID_REVIEW_STATUSES,
    }, 400)
  }

  if (nextStatus === 'rejected' && !rejectionReason) {
    return c.json({ ok: false, error: 'rejection_reason is required when status is rejected' }, 400)
  }

  const current = await c.env.DB.prepare(`
    SELECT
      bp.id,
      bp.profile_id,
      bp.user_id,
      bp.plan_id,
      bp.amount_cents,
      bp.currency,
      bp.status,
      bp.source,
      bp.provider,
      bp.admin_reference,
      bp.external_reference,
      bp.internal_notes,
      bp.rejection_reason,
      bp.metadata_json,
      p.slug AS profile_slug
    FROM billing_payments bp
    LEFT JOIN profiles p ON p.id = bp.profile_id
    WHERE bp.id = ?
    LIMIT 1
  `).bind(paymentId).first<{
    id: string
    profile_id: string | null
    user_id: string | null
    plan_id: string | null
    amount_cents: number
    currency: string
    status: string
    source: string
    provider: string | null
    admin_reference: string | null
    external_reference: string | null
    internal_notes: string | null
    rejection_reason: string | null
    metadata_json: string | null
    profile_slug: string | null
  }>()

  if (!current) {
    return c.json({ ok: false, error: 'Payment not found' }, 404)
  }

  const REVIEWABLE_SOURCES = ['manual', 'payment_link']

  if (!REVIEWABLE_SOURCES.includes(current.source)) {
    return c.json({
      ok: false,
      error: 'This payment source cannot be reviewed here',
      valid_sources: REVIEWABLE_SOURCES,
    }, 422)
  }

  if (current.status === nextStatus) {
    return c.json({
      ok: true,
      data: {
        payment_id: current.id,
        previous_status: current.status,
        status: nextStatus,
      },
      message: 'Payment already has this status',
    })
  }

  const currentMetadata = safePaymentLinkMetadata(current.metadata_json)
  const currentTrackingEvents = Array.isArray(currentMetadata.tracking_events)
    ? currentMetadata.tracking_events
    : []

  const previousFulfillmentStatus = typeof currentMetadata.fulfillment_status === 'string'
    ? currentMetadata.fulfillment_status
    : 'not_started'

  const nextFulfillmentStatus =
    nextStatus === 'cancelled' || nextStatus === 'rejected'
      ? 'cancelled'
      : nextStatus === 'pending'
        ? 'not_started'
        : previousFulfillmentStatus

  const paymentStatusLabels: Record<string, string> = {
    pending: 'Pendiente de pago',
    proof_submitted: 'Pago por confirmar',
    under_review: 'Pago en validación',
    confirmed: 'Pago confirmado',
    rejected: 'Pago rechazado',
    cancelled: 'Cobro cancelado',
    expired: 'Enlace vencido',
  }

  const nextCustomerStatusLabel = paymentStatusLabels[nextStatus] || 'Movimiento actualizado'

  const nextTrackingEvents = [
    {
      at: new Date().toISOString(),
      payment_status: nextStatus,
      fulfillment_status: nextFulfillmentStatus,
      customer_status_label: nextCustomerStatusLabel,
      actor_type: 'admin',
    },
    ...currentTrackingEvents,
  ].slice(0, 30)

  const nextMetadata = {
    ...currentMetadata,
    payment_status: nextStatus,
    fulfillment_status: nextFulfillmentStatus,
    customer_status_label: nextCustomerStatusLabel,
    tracking_events: nextTrackingEvents,
  }

  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  const reviewedAtSql = nextStatus === 'under_review' || nextStatus === 'confirmed' || nextStatus === 'rejected'
    ? "datetime('now')"
    : "reviewed_at"

  const confirmedAtSql = nextStatus === 'confirmed' ? "datetime('now')" : "NULL"
  const rejectedAtSql = nextStatus === 'rejected' ? "datetime('now')" : "NULL"

  await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE billing_payments
      SET
        status = ?,
        reviewed_at = ${reviewedAtSql},
        confirmed_at = ${confirmedAtSql},
        rejected_at = ${rejectedAtSql},
        reviewed_by_admin_id = ?,
        rejection_reason = ?,
        internal_notes = COALESCE(?, internal_notes),
        metadata_json = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).bind(
      nextStatus,
      adminUserId,
      nextStatus === 'rejected' ? rejectionReason : null,
      internalNotes,
      JSON.stringify(nextMetadata),
      paymentId,
    ),
    c.env.DB.prepare(`
      INSERT INTO admin_audit_log
        (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
      VALUES
        (?, ?, 'billing_payment_reviewed', 'billing_payment', ?, ?, ?, ?, datetime('now'))
    `).bind(
      auditId,
      adminUserId,
      paymentId,
      JSON.stringify({
        status: current.status,
        internal_notes: current.internal_notes,
        rejection_reason: current.rejection_reason,
      }),
      JSON.stringify({
        status: nextStatus,
        internal_notes: internalNotes,
        rejection_reason: nextStatus === 'rejected' ? rejectionReason : null,
        fulfillment_status: nextFulfillmentStatus,
        customer_status_label: nextCustomerStatusLabel,
        profile_id: current.profile_id,
        profile_slug: current.profile_slug,
        user_id: current.user_id,
        plan_id: current.plan_id,
        amount_cents: current.amount_cents,
        currency: current.currency,
        admin_reference: current.admin_reference,
        external_reference: current.external_reference,
      }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    data: {
      payment_id: current.id,
      profile_id: current.profile_id,
      profile_slug: current.profile_slug,
      user_id: current.user_id,
      plan_id: current.plan_id,
      amount_cents: current.amount_cents,
      currency: current.currency,
      previous_status: current.status,
      status: nextStatus,
      source: current.source,
      provider: current.provider,
    },
  })
})


// ── GET /api/v1/superadmin/payment-links ──────────────────────────────────────
// Lista V1 de enlaces de pago usando billing_payments como base.
// source='payment_link' identifica estos cobros.


// ============================================================
// Public Payment Link Routes — INTAP LINK V1
// Base mínima pública para consultar enlace y registrar comprobante.
// No requiere sesión. Usa metadata_json.public_token como token público.
// ============================================================

function safePaymentLinkMetadata(raw: unknown): Record<string, any> {
  if (!raw || typeof raw !== 'string') return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function normalizePublicPaymentLink(row: any) {
  const metadata = safePaymentLinkMetadata(row?.metadata_json)
  const amountCents = Number(row?.amount_cents || 0)

  return {
    id: row?.id,
    reference_code: row?.admin_reference || metadata.reference_code || '',
    public_token: metadata.public_token || '',
    public_url_path: metadata.public_path || (metadata.public_token ? `/pay/${metadata.public_token}` : ''),
    profile_id: row?.profile_id || null,
    user_id: row?.user_id || null,
    plan_id: row?.plan_id || null,
    amount_cents: amountCents,
    amount: amountCents / 100,
    currency: row?.currency || 'DOP',
    status: row?.status || 'pending',
    source: row?.source || 'payment_link',
    provider: row?.provider || 'manual',
    payment_method_code: row?.payment_method_code || null,
    concept: metadata.concept || row?.customer_reference_text || '',
    expires_at: metadata.expires_at || null,
    notes: metadata.notes || row?.internal_notes || '',
    proof_url: row?.proof_url || null,
    proof_asset_id: row?.proof_asset_id || null,
    source_bank_name: row?.source_bank_name || null,
    customer_reference_text: row?.customer_reference_text || null,
    transferred_at: row?.transferred_at || null,
    submitted_at: row?.submitted_at || null,
    reviewed_at: row?.reviewed_at || null,
    confirmed_at: row?.confirmed_at || null,
    rejected_at: row?.rejected_at || null,
    rejection_reason: row?.rejection_reason || null,
    customer: metadata.customer || {},
    timeline: Array.isArray(metadata.timeline) ? metadata.timeline : [],
    created_at: row?.created_at || null,
    updated_at: row?.updated_at || null,
  }
}

app.get('/api/v1/public/payment-link/:token', async (c) => {
  const token = (c.req.param('token') || '').trim()

  if (!token) {
    return c.json({ ok: false, error: 'Missing payment link token' }, 400)
  }

  const row = await c.env.DB.prepare(`
    SELECT
      bp.*
    FROM billing_payments bp
    WHERE json_extract(bp.metadata_json, '$.public_token') = ?
      AND bp.source = 'payment_link'
    LIMIT 1
  `).bind(token).first<any>()

  if (!row) {
    return c.json({ ok: false, error: 'Payment link not found' }, 404)
  }

  const item = normalizePublicPaymentLink(row)

  return c.json({
    ok: true,
    data: {
      item,
      timeline: item.timeline,
    },
  })
})

app.post('/api/v1/public/payment-link/:token/submit', async (c) => {
  const token = (c.req.param('token') || '').trim()

  if (!token) {
    return c.json({ ok: false, error: 'Missing payment link token' }, 400)
  }

  const row = await c.env.DB.prepare(`
    SELECT
      bp.*
    FROM billing_payments bp
    WHERE json_extract(bp.metadata_json, '$.public_token') = ?
      AND bp.source = 'payment_link'
    LIMIT 1
  `).bind(token).first<any>()

  if (!row) {
    return c.json({ ok: false, error: 'Payment link not found' }, 404)
  }

  const metadata = safePaymentLinkMetadata(row.metadata_json)

  let body: any = {}
  let uploadedProofAssetId = ''
  let uploadedProofContentType = ''
  let uploadedProofOriginalName = ''

  const contentType = c.req.header('content-type') || ''

  if (contentType.includes('multipart/form-data')) {
    const fd = await c.req.formData()
    const fileVal = fd.get('file') || fd.get('proof') || fd.get('voucher')

    body = {
      proof_url: String(fd.get('proof_url') || ''),
      proof_asset_id: String(fd.get('proof_asset_id') || ''),
      source_bank_name: String(fd.get('source_bank_name') || ''),
      customer_reference_text: String(fd.get('customer_reference_text') || ''),
      transferred_at: String(fd.get('transferred_at') || ''),
      customer_notes: String(fd.get('customer_notes') || ''),
      customer_name: String(fd.get('customer_name') || ''),
      customer_email: String(fd.get('customer_email') || ''),
      customer_phone: String(fd.get('customer_phone') || ''),
    }

    if (fileVal && typeof fileVal === 'object' && 'name' in (fileVal as any) && 'stream' in (fileVal as any)) {
      const file = fileVal as any as File
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
      const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf']

      if (!ALLOWED_EXTS.includes(ext)) {
        return c.json({ ok: false, error: 'Formato de comprobante no permitido' }, 400)
      }

      uploadedProofOriginalName = file.name
      uploadedProofContentType = file.type || (ext === 'pdf' ? 'application/pdf' : 'image/jpeg')
      uploadedProofAssetId = `payment-vouchers/${row.id}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`

      await c.env.BUCKET.put(uploadedProofAssetId, file.stream(), {
        httpMetadata: { contentType: uploadedProofContentType },
        customMetadata: {
          contentType: uploadedProofContentType,
          originalName: uploadedProofOriginalName,
          paymentId: String(row.id),
        },
      })
    }
  } else {
    try {
      body = await c.req.json()
    } catch {
      body = {}
    }
  }

  const proofUrl = typeof body.proof_url === 'string' ? body.proof_url.trim() : ''
  const bodyProofAssetId = typeof body.proof_asset_id === 'string' ? body.proof_asset_id.trim() : ''
  const proofAssetId = uploadedProofAssetId || bodyProofAssetId
  const sourceBankName = typeof body.source_bank_name === 'string' ? body.source_bank_name.trim() : ''
  const customerReferenceText = typeof body.customer_reference_text === 'string' ? body.customer_reference_text.trim() : ''
  const transferredAt = typeof body.transferred_at === 'string' ? body.transferred_at.trim() : ''
  const customerNotes = typeof body.customer_notes === 'string' ? body.customer_notes.trim() : ''

  const customer = {
    name: typeof body.customer_name === 'string' ? body.customer_name.trim() : '',
    email: typeof body.customer_email === 'string' ? body.customer_email.trim() : '',
    phone: typeof body.customer_phone === 'string' ? body.customer_phone.trim() : '',
    notes: customerNotes,
  }

  if (!proofUrl && !proofAssetId) {
    return c.json({ ok: false, error: 'proof file, proof_url or proof_asset_id is required' }, 400)
  }

  if (!customerReferenceText) {
    return c.json({ ok: false, error: 'customer_reference_text is required' }, 400)
  }

  const previousTimeline = Array.isArray(metadata.timeline) ? metadata.timeline : []
  const nextTimeline = [
    ...previousTimeline,
    {
      event_type: 'proof_submitted',
      public_message: 'Comprobante enviado. El pago queda pendiente de validación.',
      customer_reference_text: customerReferenceText,
      source_bank_name: sourceBankName,
      at: new Date().toISOString(),
    },
  ]

  const nextMetadata = {
    ...metadata,
    customer,
    proof: {
      proof_url: proofUrl || row.proof_url || null,
      proof_asset_id: proofAssetId || row.proof_asset_id || null,
      proof_content_type: uploadedProofContentType || null,
      proof_original_name: uploadedProofOriginalName || null,
      source_bank_name: sourceBankName || null,
      customer_reference_text: customerReferenceText,
      transferred_at: transferredAt || null,
      customer_notes: customerNotes || null,
    },
    timeline: nextTimeline,
    public_status_label: 'Comprobante enviado',
  }

  await c.env.DB.prepare(`
    UPDATE billing_payments
    SET
      status = 'proof_submitted',
      proof_url = COALESCE(NULLIF(?, ''), proof_url),
      proof_asset_id = COALESCE(NULLIF(?, ''), proof_asset_id),
      source_bank_name = COALESCE(NULLIF(?, ''), source_bank_name),
      customer_reference_text = ?,
      transferred_at = COALESCE(NULLIF(?, ''), transferred_at),
      submitted_at = datetime('now'),
      metadata_json = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `).bind(
    proofUrl,
    proofAssetId,
    sourceBankName,
    customerReferenceText,
    transferredAt,
    JSON.stringify(nextMetadata),
    row.id,
  ).run()

  const updated = await c.env.DB.prepare(`
    SELECT *
    FROM billing_payments
    WHERE id = ?
    LIMIT 1
  `).bind(row.id).first<any>()

  return c.json({
    ok: true,
    message: 'Comprobante recibido correctamente.',
    data: {
      item: normalizePublicPaymentLink(updated),
    },
  })
})


app.get('/api/v1/superadmin/payment-links', requireSuperAdmin('viewer'), async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') || '1', 10))
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '25', 10)))
  const status = (c.req.query('status') || '').trim()
  const q = (c.req.query('q') || '').trim()
  const offset = (page - 1) * limit

  const conditions: string[] = [`bp.source = 'payment_link'`]
  const bindings: unknown[] = []

  if (status) {
    conditions.push(`bp.status = ?`)
    bindings.push(status)
  }

  if (q) {
    conditions.push(`(
      p.slug LIKE ?
      OR u.email LIKE ?
      OR bp.admin_reference LIKE ?
      OR bp.customer_reference_text LIKE ?
      OR bp.metadata_json LIKE ?
    )`)
    const like = `%${q}%`
    bindings.push(like, like, like, like, like)
  }

  const where = `WHERE ${conditions.join(' AND ')}`

  const totalRow = await c.env.DB.prepare(`
    SELECT COUNT(*) AS cnt
    FROM billing_payments bp
    LEFT JOIN profiles p ON p.id = bp.profile_id
    LEFT JOIN users u ON u.id = bp.user_id
    ${where}
  `).bind(...bindings).first<{ cnt: number }>()

  const rows = await c.env.DB.prepare(`
    SELECT
      bp.id,
      bp.profile_id,
      bp.user_id,
      bp.plan_id,
      bp.amount_cents,
      bp.currency,
      bp.status,
      bp.source,
      bp.provider,
      bp.payment_method_code,
      bp.admin_reference,
      bp.customer_reference_text,
      bp.proof_url,
      bp.proof_asset_id,
      bp.transferred_at,
      bp.submitted_at,
      bp.reviewed_at,
      bp.confirmed_at,
      bp.rejected_at,
      bp.rejection_reason,
      bp.internal_notes,
      bp.metadata_json,
      bp.created_at,
      bp.updated_at,
      p.slug AS profile_slug,
      u.email AS user_email
    FROM billing_payments bp
    LEFT JOIN profiles p ON p.id = bp.profile_id
    LEFT JOIN users u ON u.id = bp.user_id
    ${where}
    ORDER BY bp.created_at DESC
    LIMIT ? OFFSET ?
  `).bind(...bindings, limit, offset).all()

  const items = (rows.results || []).map((row: any) => {
    let metadata: any = null
    try {
      metadata = row.metadata_json ? JSON.parse(row.metadata_json) : null
    } catch {
      metadata = null
    }

    const trackingEvents = Array.isArray(metadata?.tracking_events) ? metadata.tracking_events : []

    return {
      ...row,
      metadata_json: metadata,
      public_token: metadata?.public_token || null,
      concept: metadata?.concept || row.customer_reference_text || null,
      expires_at: metadata?.expires_at || null,
      public_url_path: metadata?.public_token ? `/pay/${metadata.public_token}` : null,
      payment_status: metadata?.payment_status || row.status || null,
      fulfillment_status: metadata?.fulfillment_status || 'not_started',
      customer_status_label: metadata?.customer_status_label || null,
      tracking_events: trackingEvents,
    }
  })

  return c.json({
    ok: true,
    data: {
      page,
      limit,
      total: totalRow?.cnt ?? 0,
      items,
    },
  })
})



// ── GET /api/v1/superadmin/payment-links/:id/detail ───────────────────────────
// Detalle V1 de un enlace de pago generado.
// Usa billing_payments como fuente real y metadata_json para datos públicos.
app.get('/api/v1/superadmin/payment-links/:id/detail', requireSuperAdmin('viewer'), async (c) => {
  const id = (c.req.param('id') || '').trim()

  if (!id) {
    return c.json({ ok: false, error: 'payment link id is required' }, 400)
  }

  const row = await c.env.DB.prepare(`
    SELECT
      bp.*,
      p.slug AS profile_slug
    FROM billing_payments bp
    LEFT JOIN profiles p ON p.id = bp.profile_id
    WHERE bp.id = ?
      AND bp.source = 'payment_link'
    LIMIT 1
  `).bind(id).first<any>()

  if (!row) {
    return c.json({ ok: false, error: 'Payment link not found' }, 404)
  }

  const metadata = safePaymentLinkMetadata(row.metadata_json)
  const item = normalizePublicPaymentLink(row)

  const legacyTimeline = Array.isArray(metadata.timeline) ? metadata.timeline : []
  const trackingEvents = Array.isArray(metadata.tracking_events) ? metadata.tracking_events : []

  const normalizedTrackingTimeline = trackingEvents.map((event: any) => ({
    event_type: 'tracking_update',
    actor_type: event?.actor_type || 'admin',
    public_message: event?.customer_status_label || 'Movimiento actualizado',
    at: event?.at || null,
    created_at: event?.at || null,
    payment_status: event?.payment_status || null,
    fulfillment_status: event?.fulfillment_status || null,
    customer_status_label: event?.customer_status_label || '',
  }))

  const timeline = normalizedTrackingTimeline.length > 0
    ? normalizedTrackingTimeline
    : legacyTimeline

  const detail = {
    profile: {
      id: row.profile_id || null,
      slug: row.profile_slug || null,
      display_name: null,
    },
    user: {
      id: row.user_id || null,
      email: null,
    },
    customer: metadata.customer || {},
    proof: metadata.proof || {
      proof_url: row.proof_url || null,
      proof_asset_id: row.proof_asset_id || null,
      source_bank_name: row.source_bank_name || null,
      customer_reference_text: row.customer_reference_text || null,
      transferred_at: row.transferred_at || null,
    },
    payment_status: metadata.payment_status || row.status || null,
    fulfillment_status: metadata.fulfillment_status || 'not_started',
    customer_status_label: metadata.customer_status_label || null,
    tracking_events: trackingEvents,
    timeline,
    voucher_admin_url: row.proof_asset_id || row.proof_url
      ? `/api/v1/superadmin/payment-links/${row.id}/voucher`
      : null,
    public_url_path: item.public_url_path,
    public_token: item.public_token,
    reference_code: item.reference_code,
    concept: item.concept,
    notes: item.notes,
    expires_at: item.expires_at,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  }

  return c.json({
    ok: true,
    data: {
      item,
      detail,
    },
    item,
    detail,
  })
})



// ── PATCH /api/v1/superadmin/payment-links/:id/fulfillment ────────────────────
// Actualiza el seguimiento operativo del enlace de pago.
// Solo permite avanzar proceso cuando el pago está confirmado.
app.patch('/api/v1/superadmin/payment-links/:id/fulfillment', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const id = (c.req.param('id') || '').trim()

  if (!id) {
    return c.json({ ok: false, error: 'payment link id is required' }, 400)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const nextFulfillmentStatus = typeof body.fulfillment_status === 'string'
    ? body.fulfillment_status.trim()
    : ''

  const fulfillmentLabels: Record<string, string> = {
    order_processing: 'Orden en proceso',
    preparing: 'En producción / preparación',
    sent: 'Enviada',
    ready_for_pickup: 'Lista para retirar',
    delivered: 'Entregada',
    received: 'Recibida',
  }

  const validFulfillmentStatuses = Object.keys(fulfillmentLabels)

  if (!validFulfillmentStatuses.includes(nextFulfillmentStatus)) {
    return c.json({
      ok: false,
      error: 'Invalid fulfillment_status',
      valid_statuses: validFulfillmentStatuses,
    }, 400)
  }

  const row = await c.env.DB.prepare(`
    SELECT
      id,
      status,
      metadata_json,
      profile_id,
      user_id,
      plan_id,
      amount_cents,
      currency,
      admin_reference
    FROM billing_payments
    WHERE id = ?
      AND source = 'payment_link'
    LIMIT 1
  `).bind(id).first<any>()

  if (!row) {
    return c.json({ ok: false, error: 'Payment link not found' }, 404)
  }

  if (row.status !== 'confirmed') {
    return c.json({
      ok: false,
      error: 'Payment must be confirmed before updating fulfillment status',
      current_status: row.status,
    }, 422)
  }

  const metadata = safePaymentLinkMetadata(row.metadata_json)
  const currentFulfillmentStatus = typeof metadata.fulfillment_status === 'string'
    ? metadata.fulfillment_status
    : 'not_started'

  const allowedTransitions: Record<string, string[]> = {
    not_started: ['order_processing'],
    order_processing: ['preparing'],
    preparing: ['sent', 'ready_for_pickup'],
    sent: ['delivered'],
    ready_for_pickup: ['delivered'],
    delivered: ['received'],
    received: [],
  }

  const allowedNext = allowedTransitions[currentFulfillmentStatus] || []

  if (!allowedNext.includes(nextFulfillmentStatus)) {
    return c.json({
      ok: false,
      error: 'Invalid fulfillment transition',
      current_fulfillment_status: currentFulfillmentStatus,
      allowed_next: allowedNext,
    }, 422)
  }

  const currentTrackingEvents = Array.isArray(metadata.tracking_events)
    ? metadata.tracking_events
    : []

  const customerStatusLabel = fulfillmentLabels[nextFulfillmentStatus]
  const nextTrackingEvents = [
    {
      at: new Date().toISOString(),
      payment_status: metadata.payment_status || row.status,
      fulfillment_status: nextFulfillmentStatus,
      customer_status_label: customerStatusLabel,
      actor_type: 'admin',
    },
    ...currentTrackingEvents,
  ].slice(0, 30)

  const nextMetadata = {
    ...metadata,
    payment_status: metadata.payment_status || row.status,
    fulfillment_status: nextFulfillmentStatus,
    customer_status_label: customerStatusLabel,
    tracking_events: nextTrackingEvents,
  }

  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE billing_payments
      SET
        metadata_json = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).bind(
      JSON.stringify(nextMetadata),
      row.id,
    ),
    c.env.DB.prepare(`
      INSERT INTO admin_audit_log
        (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
      VALUES
        (?, ?, 'payment_link_fulfillment_updated', 'billing_payment', ?, ?, ?, ?, datetime('now'))
    `).bind(
      auditId,
      adminUserId,
      row.id,
      JSON.stringify({
        fulfillment_status: currentFulfillmentStatus,
        customer_status_label: metadata.customer_status_label || null,
      }),
      JSON.stringify({
        fulfillment_status: nextFulfillmentStatus,
        customer_status_label: customerStatusLabel,
        profile_id: row.profile_id,
        user_id: row.user_id,
        plan_id: row.plan_id,
        amount_cents: row.amount_cents,
        currency: row.currency,
        admin_reference: row.admin_reference,
      }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: 'Seguimiento actualizado correctamente.',
    data: {
      payment_id: row.id,
      payment_status: metadata.payment_status || row.status,
      fulfillment_status: nextFulfillmentStatus,
      customer_status_label: customerStatusLabel,
      tracking_events: nextTrackingEvents,
    },
  })
})


// ── GET /api/v1/superadmin/payment-links/:id/voucher ──────────────────────────
// Devuelve el comprobante/voucher adjunto a un enlace de pago.
// Se usa desde Super Admin para Ver imagen / Imprimir / Descargar.
app.get('/api/v1/superadmin/payment-links/:id/voucher', requireSuperAdmin('viewer'), async (c) => {
  const id = (c.req.param('id') || '').trim()

  if (!id) {
    return c.json({ ok: false, error: 'payment link id is required' }, 400)
  }

  const row = await c.env.DB.prepare(`
    SELECT
      id,
      admin_reference,
      metadata_json,
      proof_url,
      proof_asset_id
    FROM billing_payments
    WHERE id = ?
      AND source = 'payment_link'
    LIMIT 1
  `).bind(id).first<any>()

  if (!row) {
    return c.json({ ok: false, error: 'Payment link not found' }, 404)
  }

  const proofAssetId = String(row.proof_asset_id || '').trim()
  const proofUrl = String(row.proof_url || '').trim()
  const voucherMetadata = safePaymentLinkMetadata(row.metadata_json)
  const voucherReference = String(
    voucherMetadata.reference_code ||
    row.admin_reference ||
    row.id
  ).replace(/[^a-zA-Z0-9_-]/g, '-')

  const buildVoucherResponse = (
    arrayBuffer: ArrayBuffer,
    contentType: string,
  ) => {
    const safeContentType = contentType || 'application/octet-stream'
    const extension =
      safeContentType.includes('pdf') ? 'pdf' :
      safeContentType.includes('png') ? 'png' :
      safeContentType.includes('jpeg') || safeContentType.includes('jpg') ? 'jpg' :
      'bin'

    return new Response(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': safeContentType,
        'Content-Disposition': `inline; filename="voucher-${voucherReference}.${extension}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, private, max-age=0',
        'Access-Control-Allow-Credentials': 'true',
      },
    })
  }

  if (proofAssetId) {
    try {
      const object = await c.env.BUCKET.get(proofAssetId)

      if (object) {
        const contentType =
          object.httpMetadata?.contentType ||
          object.customMetadata?.contentType ||
          'application/octet-stream'

        return buildVoucherResponse(await object.arrayBuffer(), contentType)
      }
    } catch {
      return c.json({ ok: false, error: 'Voucher file could not be loaded from storage' }, 502)
    }
  }

  if (proofUrl) {
    let parsedVoucherUrl: URL

    try {
      parsedVoucherUrl = new URL(proofUrl)
    } catch {
      return c.json({ ok: false, error: 'Voucher URL is invalid' }, 422)
    }

    if (!['http:', 'https:'].includes(parsedVoucherUrl.protocol)) {
      return c.json({ ok: false, error: 'Voucher URL protocol is not allowed' }, 422)
    }

    if (parsedVoucherUrl.hostname === 'example.com') {
      return c.json({ ok: false, error: 'Voucher file is not available' }, 404)
    }

    try {
      const voucherRes = await fetch(parsedVoucherUrl.toString())

      if (!voucherRes.ok) {
        return c.json({ ok: false, error: 'Voucher file could not be loaded' }, 502)
      }

      return buildVoucherResponse(
        await voucherRes.arrayBuffer(),
        voucherRes.headers.get('content-type') || 'application/octet-stream',
      )
    } catch {
      return c.json({ ok: false, error: 'Voucher fetch failed' }, 502)
    }
  }

  return c.json({ ok: false, error: 'Voucher file is not available' }, 404)
})


// ── POST /api/v1/superadmin/payment-links ─────────────────────────────────────
// Crea un enlace de pago V1 usando billing_payments.
// No confirma pago, no activa suscripción y no cambia plan.
app.post('/api/v1/superadmin/payment-links', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const profileId = typeof body.profile_id === 'string' ? body.profile_id.trim() : ''
  const planId = typeof body.plan_id === 'string' ? body.plan_id.trim() || null : null
  const concept = typeof body.concept === 'string' ? body.concept.trim() : ''
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : 'DOP'
  const expiresAt = typeof body.expires_at === 'string' ? body.expires_at.trim() || null : null
  const notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
  const paymentMethodCode = typeof body.payment_method_code === 'string' ? body.payment_method_code.trim() || 'bank_transfer' : 'bank_transfer'
  const amountRaw = body.amount_cents ?? body.amount

  let amountCents = 0
  if (typeof amountRaw === 'number' && Number.isFinite(amountRaw)) {
    amountCents = body.amount_cents != null ? Math.round(amountRaw) : Math.round(amountRaw * 100)
  } else if (typeof amountRaw === 'string' && amountRaw.trim()) {
    const parsed = Number(amountRaw)
    if (Number.isFinite(parsed)) {
      amountCents = body.amount_cents != null ? Math.round(parsed) : Math.round(parsed * 100)
    }
  }

  if (!concept) {
    return c.json({ ok: false, error: 'concept is required' }, 400)
  }

  if (!amountCents || amountCents <= 0) {
    return c.json({ ok: false, error: 'amount must be greater than zero' }, 400)
  }

  if (!['DOP', 'USD'].includes(currency)) {
    return c.json({ ok: false, error: 'currency must be DOP or USD' }, 400)
  }

  let profile: {
    id: string
    user_id: string | null
    plan_id: string | null
    slug: string | null
  } | null = null

  if (!profileId) {
    return c.json({ ok: false, error: 'profile_id is required' }, 400)
  }

  profile = await c.env.DB.prepare(`
    SELECT id, user_id, plan_id, slug
    FROM profiles
    WHERE id = ?
    LIMIT 1
  `).bind(profileId).first<any>()

  if (!profile) {
    return c.json({ ok: false, error: 'Profile not found' }, 404)
  }

  if (!profile.user_id) {
    return c.json({ ok: false, error: 'Profile has no user assigned' }, 400)
  }

  const paymentId = crypto.randomUUID()
  const publicToken = crypto.randomUUID().replace(/-/g, '')
  const referenceCode = `INTAP-${publicToken.slice(0, 8).toUpperCase()}`
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  const metadata = {
    public_token: publicToken,
    reference_code: referenceCode,
    concept,
    expires_at: expiresAt,
    notes,
    created_by: 'superadmin',
    public_path: `/pay/${publicToken}`,
  }

  await c.env.DB.batch([
    c.env.DB.prepare(`
      INSERT INTO billing_payments
        (
          id,
          subscription_id,
          profile_id,
          user_id,
          plan_id,
          amount_cents,
          currency,
          status,
          source,
          provider,
          payment_method_code,
          external_reference,
          admin_reference,
          proof_url,
          proof_asset_id,
          source_bank_name,
          customer_reference_text,
          transferred_at,
          submitted_at,
          reviewed_at,
          confirmed_at,
          rejected_at,
          reviewed_by_admin_id,
          rejection_reason,
          internal_notes,
          metadata_json,
          created_at,
          updated_at
        )
      VALUES
        (
          ?,
          NULL,
          ?,
          ?,
          ?,
          ?,
          ?,
          'pending',
          'payment_link',
          'manual',
          ?,
          NULL,
          ?,
          NULL,
          NULL,
          NULL,
          ?,
          NULL,
          NULL,
          NULL,
          NULL,
          NULL,
          NULL,
          NULL,
          ?,
          ?,
          datetime('now'),
          datetime('now')
        )
    `).bind(
      paymentId,
      profile?.id || null,
      profile?.user_id || null,
      planId || profile?.plan_id || null,
      amountCents,
      currency,
      paymentMethodCode,
      referenceCode,
      concept,
      notes,
      JSON.stringify(metadata),
    ),
    c.env.DB.prepare(`
      INSERT INTO admin_audit_log
        (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
      VALUES
        (?, ?, 'payment_link_created', 'billing_payment', ?, NULL, ?, ?, datetime('now'))
    `).bind(
      auditId,
      adminUserId,
      paymentId,
      JSON.stringify({
        payment_id: paymentId,
        profile_id: profile?.id || null,
        profile_slug: profile?.slug || null,
        user_id: profile?.user_id || null,
        plan_id: planId || profile?.plan_id || null,
        amount_cents: amountCents,
        currency,
        status: 'pending',
        source: 'payment_link',
        provider: 'manual',
        reference_code: referenceCode,
        public_token: publicToken,
        concept,
      }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    data: {
      id: paymentId,
      payment_id: paymentId,
      profile_id: profile?.id || null,
      profile_slug: profile?.slug || null,
      user_id: profile?.user_id || null,
      plan_id: planId || profile?.plan_id || null,
      amount_cents: amountCents,
      currency,
      status: 'pending',
      source: 'payment_link',
      provider: 'manual',
      reference_code: referenceCode,
      public_token: publicToken,
      public_url_path: `/pay/${publicToken}`,
      concept,
      expires_at: expiresAt,
    },
  }, 201)
})

// ── GET /api/v1/superadmin/audit ──────────────────────────────────────────────
// Audit log paginado con filtros.
// Query params: page, limit, admin_user_id, action, target_type, from (ISO date), to.
app.get('/api/v1/superadmin/audit', requireSuperAdmin('viewer'), async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') || '1', 10))
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '50', 10)))
  const adminFilter = (c.req.query('admin_user_id') || '').trim()
  const actionFilter = (c.req.query('action') || '').trim()
  const typeFilter = (c.req.query('target_type') || '').trim()
  const fromDate = (c.req.query('from') || '').trim()
  const toDate = (c.req.query('to') || '').trim()
  const offset = (page - 1) * limit

  const conditions: string[] = []
  const bindings: unknown[] = []

  if (adminFilter) { conditions.push(`a.admin_user_id = ?`); bindings.push(adminFilter) }
  if (actionFilter) { conditions.push(`a.action = ?`); bindings.push(actionFilter) }
  if (typeFilter) { conditions.push(`a.target_type = ?`); bindings.push(typeFilter) }
  if (fromDate) { conditions.push(`a.created_at >= ?`); bindings.push(fromDate) }
  if (toDate) { conditions.push(`a.created_at <= ?`); bindings.push(toDate) }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

  let totalRow: { cnt: number } | null | undefined
  let rows: any

  try {
    ;[totalRow, rows] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM admin_audit_log a ${where}`)
        .bind(...bindings).first<{ cnt: number }>(),
      c.env.DB.prepare(
        `SELECT a.id, a.admin_user_id, u.email AS admin_email,
                a.action, a.target_type, a.target_id,
                a.before_json, a.after_json, a.ip, a.created_at
         FROM admin_audit_log a
         LEFT JOIN users u ON a.admin_user_id = u.id
         ${where}
         ORDER BY a.created_at DESC
         LIMIT ? OFFSET ?`
      ).bind(...bindings, limit, offset).all(),
    ])
  } catch {
    // admin_audit_log table doesn't exist yet (migration 0023 pending) — return empty
    totalRow = { cnt: 0 }
    rows = { results: [] }
  }

  return c.json({
    ok: true,
    meta: { page, limit, total: totalRow?.cnt ?? 0, pages: Math.ceil((totalRow?.cnt ?? 0) / limit) },
    data: rows.results,
  })
})

// ── GET /api/v1/superadmin/admins ────────────────────────────────────────────
// Lista todos los usuarios con acceso admin (desde tabla admin_users).
app.get('/api/v1/superadmin/admins', requireSuperAdmin('super_admin'), async (c) => {
  let rows: any
  try {
    rows = await c.env.DB.prepare(
      `SELECT au.user_id, au.role, au.granted_at, au.notes,
              u.email,
              gb.email AS granted_by_email
       FROM admin_users au
       JOIN users u ON au.user_id = u.id
       LEFT JOIN users gb ON au.granted_by = gb.id
       ORDER BY au.granted_at DESC`
    ).all()
  } catch {
    // admin_users table doesn't exist yet (migration 0023 pending) — return empty
    rows = { results: [] }
  }
  return c.json({ ok: true, data: rows.results })
})

// ── POST /api/v1/superadmin/profiles/:id/change-plan ─────────────────────────
// Cambia el plan base de un perfil (por profileId) desde Super Admin.
// Requiere rol mínimo 'support'.
// Body: { planId: string, reason?: string }
// Responde: { ok: true, message: "Plan updated", data: { profile_id, user_id, old_plan_id, new_plan_id, plan_name, audit_id } }
app.post('/api/v1/superadmin/profiles/:id/change-plan', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const profileId   = c.req.param('id')

  // Parse + validate body
  let body: { planId?: unknown; reason?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const newPlanId = typeof body.planId === 'string' ? body.planId.trim() : ''
  const reason    = typeof body.reason === 'string' ? body.reason.trim() : null

  if (!newPlanId) {
    return c.json({ ok: false, error: 'planId is required' }, 400)
  }

  // Verify plan exists and has operational limits (plans.is_active doesn't exist
  // in production — schema 0001 only has id+name. The canonical validation is
  // the presence of a plan_limits row, which is required for entitlements to work.)
  const planRow = await c.env.DB.prepare(
    `SELECT p.id, p.name
     FROM plans p
     INNER JOIN plan_limits pl ON pl.plan_id = p.id
     WHERE p.id = ? LIMIT 1`
  ).bind(newPlanId).first<{ id: string; name: string }>()
  if (!planRow) {
    return c.json({ ok: false, error: 'Plan not found or has no limits configured', plan_id: newPlanId }, 400)
  }

  // Fetch current profile (need old plan + userId for audit context)
  const profileRow = await c.env.DB.prepare(
    `SELECT id, user_id, plan_id, slug FROM profiles WHERE id = ? LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string; plan_id: string; slug: string }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  const oldPlanId = profileRow.plan_id

  // No-op guard
  if (oldPlanId === newPlanId) {
    return c.json({
      ok: true,
      message: 'Plan unchanged',
      data: {
        profile_id: profileId,
        user_id:    profileRow.user_id,
        old_plan_id: oldPlanId,
        new_plan_id: newPlanId,
      },
    })
  }

  // UPDATE + INSERT audit en batch atómico (mismo patrón que PATCH /subscribers/:userId/plan)
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE profiles SET plan_id = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(newPlanId, profileId),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'plan_changed', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify({ plan_id: oldPlanId, slug: profileRow.slug, user_id: profileRow.user_id }),
      JSON.stringify({ plan_id: newPlanId, plan_name: planRow.name, ...(reason ? { reason } : {}) }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: 'Plan updated',
    data: {
      profile_id:  profileId,
      user_id:     profileRow.user_id,
      slug:        profileRow.slug,
      old_plan_id: oldPlanId,
      new_plan_id: newPlanId,
      plan_name:   planRow.name,
      audit_id:    auditId,
    },
  })
})

// ── POST /api/v1/superadmin/profiles/:id/modules ──────────────────────────────
// Asigna manualmente un módulo a un perfil desde Super Admin.
// Requiere rol mínimo 'support'.
// Body: { moduleCode: string, reason?: string }
// Responde: { ok: true, message: "...", data: { profile_id, user_id, slug, module_code, module_name, audit_id } }
app.post('/api/v1/superadmin/profiles/:id/modules', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const profileId   = c.req.param('id')

  // Parse + validate body
  let body: { moduleCode?: unknown; reason?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const moduleCode = typeof body.moduleCode === 'string' ? body.moduleCode.trim() : ''
  const reason     = typeof body.reason === 'string' ? body.reason.trim() : null

  if (!moduleCode) {
    return c.json({ ok: false, error: 'moduleCode is required' }, 400)
  }

  // Verify module exists and is active (is_active added in migration 0013, DEFAULT 1)
  const moduleRow = await c.env.DB.prepare(
    `SELECT code, name FROM modules WHERE code = ? AND is_active = 1 LIMIT 1`
  ).bind(moduleCode).first<{ code: string; name: string }>()
  if (!moduleRow) {
    return c.json({ ok: false, error: 'Module not found', module_code: moduleCode }, 400)
  }

  // Verify profile exists
  const profileRow = await c.env.DB.prepare(
    `SELECT id, user_id, slug FROM profiles WHERE id = ? LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string; slug: string }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  // No-op guard — check if module already assigned to this profile
  const existing = await c.env.DB.prepare(
    `SELECT 1 FROM profile_modules WHERE profile_id = ? AND module_code = ? LIMIT 1`
  ).bind(profileId, moduleCode).first()
  if (existing) {
    return c.json({
      ok: true,
      message: 'Module already assigned',
      data: {
        profile_id:  profileId,
        user_id:     profileRow.user_id,
        module_code: moduleCode,
        module_name: moduleRow.name,
      },
    })
  }

  // INSERT + audit en batch atómico
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO profile_modules (profile_id, module_code, assigned_by, assignment_reason)
       VALUES (?, ?, ?, ?)`
    ).bind(profileId, moduleCode, adminUserId, reason),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'module_assigned', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify({ module_code: null, slug: profileRow.slug, user_id: profileRow.user_id }),
      JSON.stringify({ module_code: moduleCode, module_name: moduleRow.name, ...(reason ? { reason } : {}) }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: 'Module assigned',
    data: {
      profile_id:  profileId,
      user_id:     profileRow.user_id,
      slug:        profileRow.slug,
      module_code: moduleCode,
      module_name: moduleRow.name,
      audit_id:    auditId,
    },
  })
})

// ── DELETE /api/v1/superadmin/profiles/:id/modules/:module_code ───────────────
// Revoca manualmente un módulo asignado a un perfil desde Super Admin.
// Requiere rol mínimo 'support'.
// Query opcional: ?reason=... (también acepta reason en body si se envía JSON)
// Responde: { ok: true, message: "...", data: { profile_id, user_id, slug, module_code, revoked, audit_id? } }
app.delete('/api/v1/superadmin/profiles/:id/modules/:module_code', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const profileId   = c.req.param('id')
  const moduleCode  = c.req.param('module_code').trim()

  // reason: querystring tiene prioridad; si no, intentar body JSON (best-effort)
  let reason: string | null = c.req.query('reason') ?? null
  if (!reason) {
    try {
      const body = await c.req.json() as { reason?: unknown }
      if (typeof body.reason === 'string' && body.reason.trim()) reason = body.reason.trim()
    } catch { /* no body / not JSON — ignorar */ }
  }

  // Verify profile exists
  const profileRow = await c.env.DB.prepare(
    `SELECT id, user_id, slug FROM profiles WHERE id = ? LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string; slug: string }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  // Check if assignment exists (columnas reales: no created_at, sí activated_at)
  const existing = await c.env.DB.prepare(
    `SELECT module_code, assigned_by, assignment_reason, expires_at, activated_at
     FROM profile_modules WHERE profile_id = ? AND module_code = ? LIMIT 1`
  ).bind(profileId, moduleCode).first<{
    module_code: string; assigned_by: string | null;
    assignment_reason: string | null; expires_at: string | null; activated_at: string
  }>()

  // No-op: módulo no estaba asignado — respuesta limpia sin error
  if (!existing) {
    return c.json({
      ok: true,
      message: 'Module was not assigned — nothing to revoke',
      data: {
        profile_id:  profileId,
        user_id:     profileRow.user_id,
        slug:        profileRow.slug,
        module_code: moduleCode,
        revoked:     false,
      },
    })
  }

  // DELETE + audit en batch atómico
  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `DELETE FROM profile_modules WHERE profile_id = ? AND module_code = ?`
    ).bind(profileId, moduleCode),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'module_revoked', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify({
        module_code:       existing.module_code,
        assigned_by:       existing.assigned_by,
        assignment_reason: existing.assignment_reason,
        expires_at:        existing.expires_at,
        activated_at:      existing.activated_at,
        slug:              profileRow.slug,
        user_id:           profileRow.user_id,
      }),
      JSON.stringify({ module_code: null, ...(reason ? { revoke_reason: reason } : {}) }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: 'Module revoked',
    data: {
      profile_id:  profileId,
      user_id:     profileRow.user_id,
      slug:        profileRow.slug,
      module_code: moduleCode,
      revoked:     true,
      audit_id:    auditId,
    },
  })
})

// ── POST /api/v1/superadmin/profiles/:id/override ─────────────────────────────
// Crea o actualiza (PATCH-like) el override de límites/capacidades para un perfil.
// Requiere rol mínimo 'support'.
// Body: { max_links?, max_photos?, max_faqs?, max_products?, max_videos?,
//         can_use_vcard?, trial_plan_id?, trial_ends_at?, reason? }
// Semántica: campo OMITIDO → conserva valor previo. null EXPLÍCITO → limpia ese campo.
// Al menos un campo de override debe estar presente en el body (guard contra no-op).
// Responde: { ok: true, message: "...", data: { profile_id, user_id, slug, override, audit_id } }
app.post('/api/v1/superadmin/profiles/:id/override', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const profileId   = c.req.param('id')

  // Parse body
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  // Guard: al menos un campo de override debe estar presente en el body
  const OVERRIDE_KEYS = ['max_links', 'max_photos', 'max_faqs', 'max_products', 'max_videos', 'can_use_vcard', 'trial_plan_id', 'trial_ends_at']
  if (!OVERRIDE_KEYS.some(k => k in body)) {
    return c.json({ ok: false, error: 'Body must include at least one override field' }, 400)
  }

  // Validators estrictos — devuelven INVALID en lugar de silenciar errores
  const INVALID = Symbol('INVALID')
  const strictInt = (v: unknown): number | null | typeof INVALID => {
    if (v === null || v === undefined) return null
    if (Number.isInteger(v)) return v as number
    return INVALID  // string, float, boolean, objeto → rechazo explícito
  }
  const strictBool = (v: unknown): 1 | 0 | null | typeof INVALID => {
    if (v === null || v === undefined) return null
    if (v === true  || v === 1) return 1
    if (v === false || v === 0) return 0
    return INVALID  // string, número distinto de 0/1, objeto → rechazo explícito
  }
  const toTextOrNull = (v: unknown): string | null =>
    (typeof v === 'string' && v.trim()) ? v.trim() : null

  // Parsear + validar cada campo presente en body — ausentes quedan undefined
  let sent_max_links:    number | null | undefined
  let sent_max_photos:   number | null | undefined
  let sent_max_faqs:     number | null | undefined
  let sent_max_products: number | null | undefined
  let sent_max_videos:   number | null | undefined
  let sent_can_use_vcard: 1 | 0 | null | undefined

  if ('max_links' in body) {
    const r = strictInt(body.max_links)
    if (r === INVALID) return c.json({ ok: false, error: 'max_links must be an integer or null' }, 400)
    sent_max_links = r
  }
  if ('max_photos' in body) {
    const r = strictInt(body.max_photos)
    if (r === INVALID) return c.json({ ok: false, error: 'max_photos must be an integer or null' }, 400)
    sent_max_photos = r
  }
  if ('max_faqs' in body) {
    const r = strictInt(body.max_faqs)
    if (r === INVALID) return c.json({ ok: false, error: 'max_faqs must be an integer or null' }, 400)
    sent_max_faqs = r
  }
  if ('max_products' in body) {
    const r = strictInt(body.max_products)
    if (r === INVALID) return c.json({ ok: false, error: 'max_products must be an integer or null' }, 400)
    sent_max_products = r
  }
  if ('max_videos' in body) {
    const r = strictInt(body.max_videos)
    if (r === INVALID) return c.json({ ok: false, error: 'max_videos must be an integer or null' }, 400)
    sent_max_videos = r
  }
  if ('can_use_vcard' in body) {
    const r = strictBool(body.can_use_vcard)
    if (r === INVALID) return c.json({ ok: false, error: 'can_use_vcard must be true, false, 1, 0 or null' }, 400)
    sent_can_use_vcard = r
  }

  const sent_trial_plan_id = 'trial_plan_id' in body ? toTextOrNull(body.trial_plan_id) : undefined
  const sent_trial_ends_at = 'trial_ends_at' in body ? toTextOrNull(body.trial_ends_at) : undefined
  const sent_reason        = 'reason'        in body ? toTextOrNull(body.reason)        : undefined

  // Validar trial_plan_id si fue enviado y no es null
  if (sent_trial_plan_id !== undefined && sent_trial_plan_id !== null) {
    const planCheck = await c.env.DB.prepare(
      `SELECT id FROM plans WHERE id = ? LIMIT 1`
    ).bind(sent_trial_plan_id).first()
    if (!planCheck) return c.json({ ok: false, error: 'trial_plan_id not found', trial_plan_id: sent_trial_plan_id }, 400)
  }

  // Validar trial_ends_at si fue enviado y no es null (formato datetime básico)
  if (sent_trial_ends_at !== undefined && sent_trial_ends_at !== null) {
    if (isNaN(new Date(sent_trial_ends_at).getTime())) {
      return c.json({ ok: false, error: 'trial_ends_at is not a valid datetime' }, 400)
    }
  }

  // Verify profile exists
  const profileRow = await c.env.DB.prepare(
    `SELECT id, user_id, slug FROM profiles WHERE id = ? LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string; slug: string }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  // Snapshot before — necesario para el merge PATCH-like Y para auditoría
  const before = await c.env.DB.prepare(
    `SELECT max_links, max_photos, max_faqs, max_products, max_videos,
            can_use_vcard, trial_plan_id, trial_ends_at, override_reason,
            overridden_by, overridden_at
     FROM profile_plan_overrides WHERE profile_id = ? LIMIT 1`
  ).bind(profileId).first<{
    max_links: number|null; max_photos: number|null; max_faqs: number|null;
    max_products: number|null; max_videos: number|null; can_use_vcard: number|null;
    trial_plan_id: string|null; trial_ends_at: string|null; override_reason: string|null;
    overridden_by: string; overridden_at: string;
  }>()

  // Merge PATCH-like: sent_X !== undefined → usar nuevo valor (incluso si es null)
  //                   sent_X === undefined → conservar valor previo
  const merged = {
    max_links:       sent_max_links     !== undefined ? sent_max_links     : (before?.max_links     ?? null),
    max_photos:      sent_max_photos    !== undefined ? sent_max_photos    : (before?.max_photos    ?? null),
    max_faqs:        sent_max_faqs      !== undefined ? sent_max_faqs      : (before?.max_faqs      ?? null),
    max_products:    sent_max_products  !== undefined ? sent_max_products  : (before?.max_products  ?? null),
    max_videos:      sent_max_videos    !== undefined ? sent_max_videos    : (before?.max_videos    ?? null),
    can_use_vcard:   sent_can_use_vcard !== undefined ? sent_can_use_vcard : (before?.can_use_vcard ?? null),
    trial_plan_id:   sent_trial_plan_id !== undefined ? sent_trial_plan_id : (before?.trial_plan_id ?? null),
    trial_ends_at:   sent_trial_ends_at !== undefined ? sent_trial_ends_at : (before?.trial_ends_at ?? null),
    override_reason: sent_reason        !== undefined ? sent_reason        : (before?.override_reason ?? null),
  }

  const auditId = crypto.randomUUID()
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO profile_plan_overrides
         (profile_id, max_links, max_photos, max_faqs, max_products, max_videos,
          can_use_vcard, trial_plan_id, trial_ends_at, override_reason,
          overridden_by, overridden_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(profile_id) DO UPDATE SET
         max_links       = excluded.max_links,
         max_photos      = excluded.max_photos,
         max_faqs        = excluded.max_faqs,
         max_products    = excluded.max_products,
         max_videos      = excluded.max_videos,
         can_use_vcard   = excluded.can_use_vcard,
         trial_plan_id   = excluded.trial_plan_id,
         trial_ends_at   = excluded.trial_ends_at,
         override_reason = excluded.override_reason,
         overridden_by   = excluded.overridden_by,
         overridden_at   = datetime('now')`
    ).bind(
      profileId,
      merged.max_links, merged.max_photos, merged.max_faqs, merged.max_products, merged.max_videos,
      merged.can_use_vcard, merged.trial_plan_id, merged.trial_ends_at, merged.override_reason,
      adminUserId,
    ),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, 'override_set', 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      profileId,
      JSON.stringify(before ?? null),
      JSON.stringify({ ...merged, overridden_by: adminUserId, slug: profileRow.slug, user_id: profileRow.user_id }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: before ? 'Override updated' : 'Override created',
    data: {
      profile_id: profileId,
      user_id:    profileRow.user_id,
      slug:       profileRow.slug,
      override:   { ...merged, overridden_by: adminUserId },
      audit_id:   auditId,
    },
  })
})

// ── PATCH /api/v1/superadmin/profiles/:id/status ──────────────────────────────
// Activa o desactiva un perfil a nivel admin (campo is_active).
// Requiere rol mínimo 'support'.
// Body: { is_active: boolean | 1 | 0, reason?: string }
// Desactivar: sets is_active=0, guarda deactivation_reason si viene reason.
// Reactivar:  sets is_active=1, limpia deactivation_reason (ya no aplica).
// No-op limpio si el estado ya es el solicitado.
// Responde: { ok: true, message: "...", data: { profile_id, user_id, slug, is_active, audit_id? } }
app.patch('/api/v1/superadmin/profiles/:id/status', requireSuperAdmin('support'), async (c) => {
  const adminUserId = c.get('adminUserId') as string
  const profileId   = c.req.param('id')

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  // is_active es requerido y validado de forma estricta
  if (!('is_active' in body)) {
    return c.json({ ok: false, error: 'is_active is required' }, 400)
  }
  const v = body.is_active
  let newIsActive: 0 | 1
  if      (v === true  || v === 1) newIsActive = 1
  else if (v === false || v === 0) newIsActive = 0
  else return c.json({ ok: false, error: 'is_active must be true, false, 1 or 0' }, 400)

  const reason = (typeof body.reason === 'string' && body.reason.trim()) ? body.reason.trim() : null

  // Verify profile exists + snapshot current state
  const profileRow = await c.env.DB.prepare(
    `SELECT id, user_id, slug, is_active, deactivation_reason FROM profiles WHERE id = ? LIMIT 1`
  ).bind(profileId).first<{ id: string; user_id: string; slug: string; is_active: number; deactivation_reason: string | null }>()
  if (!profileRow) return c.json({ ok: false, error: 'Profile not found' }, 404)

  // No-op guard — estado ya es el solicitado
  if (profileRow.is_active === newIsActive) {
    return c.json({
      ok: true,
      message: 'Status unchanged',
      data: {
        profile_id: profileId,
        user_id:    profileRow.user_id,
        slug:       profileRow.slug,
        is_active:  newIsActive === 1,
      },
    })
  }

  const auditId = crypto.randomUUID()
  const ip      = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? null
  const action  = newIsActive === 1 ? 'profile_activated' : 'profile_deactivated'

  // deactivation_reason: se guarda al desactivar (reason o null); se borra al reactivar
  const newDeactivationReason = newIsActive === 0 ? reason : null

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE profiles
       SET is_active = ?, deactivation_reason = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).bind(newIsActive, newDeactivationReason, profileId),
    c.env.DB.prepare(
      `INSERT INTO admin_audit_log
         (id, admin_user_id, action, target_type, target_id, before_json, after_json, ip, created_at)
       VALUES (?, ?, ?, 'profile', ?, ?, ?, ?, datetime('now'))`
    ).bind(
      auditId,
      adminUserId,
      action,
      profileId,
      JSON.stringify({
        is_active:          profileRow.is_active === 1,
        deactivation_reason: profileRow.deactivation_reason,
        slug:               profileRow.slug,
        user_id:            profileRow.user_id,
      }),
      JSON.stringify({
        is_active:          newIsActive === 1,
        deactivation_reason: newDeactivationReason,
      }),
      ip,
    ),
  ])

  return c.json({
    ok: true,
    message: newIsActive === 1 ? 'Profile activated' : 'Profile deactivated',
    data: {
      profile_id:          profileId,
      user_id:             profileRow.user_id,
      slug:                profileRow.slug,
      is_active:           newIsActive === 1,
      deactivation_reason: newDeactivationReason,
      audit_id:            auditId,
    },
  })
})

// --- INTAP Agents MVP (Aislado) ---
// Deshabilitado temporalmente hasta definir auth, ownership y límites por plan.
const agentsDisabledResponse = (c: any) => c.json({
  ok: false,
  error: 'Agents module disabled',
  message: 'This module is not available in the current release.',
}, 410)

app.post('/api/v1/agents/workspaces', agentsDisabledResponse)
app.post('/api/v1/agents/chat/sessions', agentsDisabledResponse)
app.post('/api/v1/agents/chat/messages', agentsDisabledResponse)

registerMedicalProfileRoutes(app)

export default app
