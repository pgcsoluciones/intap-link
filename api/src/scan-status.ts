import { commercialBlock, commerciallyBlocked } from './commercial-activation-guard'
import app from './index'
import { cookieNames, isPreviewEnvironment } from './lib/cookies'
import { isPublicCodeShape } from './artifacts'
import { kitRedirectPath, isKitDestination } from './kit-destinations'

function configuredWebUrl(c: any): string {
  const fallback = isPreviewEnvironment(c.env) ? 'https://preview.intaprd.com' : 'https://intaprd.com'
  return String(c.env.WEB_URL || fallback).replace(/\/$/, '')
}

function configuredAppUrl(c: any): string {
  const fallback = isPreviewEnvironment(c.env) ? 'https://app.preview.intaprd.com' : 'https://app.intaprd.com'
  return String(c.env.APP_URL || fallback).replace(/\/$/, '')
}

function parseCookie(header: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = header.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function sessionUserId(c: any): Promise<string | null> {
  const rawSession = parseCookie(c.req.header('Cookie') || '', cookieNames(c.env).session)
  if (!rawSession) return null
  const sessionHash = await sha256Hex(rawSession)
  const session = await c.env.DB.prepare(
    `SELECT user_id FROM auth_sessions
      WHERE session_hash = ? AND expires_at > datetime('now') AND revoked_at IS NULL LIMIT 1`,
  ).bind(sessionHash).first()
  return session ? String((session as any).user_id) : null
}

function productLabel(type: string): string {
  const labels: Record<string, string> = {
    card: 'Tarjeta NFC', ping: 'Ping NFC', bracelet: 'Pulsera NFC', keychain: 'Llavero NFC',
    stand: 'Estación de Contacto', qr: 'Código QR', other: 'Producto Kawvo',
  }
  return labels[type] || labels.other
}

app.post('/api/v1/public/artifacts/scan/status', async (c: any) => {
  let body: any = {}
  try { body = await c.req.json() } catch { return c.json({ ok: false, error: 'Solicitud inválida.' }, 400) }

  const publicCode = String(body?.public_code || '').trim().toUpperCase()
  if (!isPublicCodeShape(publicCode)) return c.json({ ok: false, error: 'Producto no válido.' }, 400)

  const artifact = await c.env.DB.prepare(
    `SELECT a.id, a.public_code, di.display_code, a.product_type, a.status, a.owner_user_id, a.profile_id,
            ic.modality AS inventory_modality, p.template_data AS profile_template_data,
            km.destination AS kit_destination, p.slug AS profile_slug, p.user_id AS profile_user_id, p.is_active AS profile_is_active, p.is_published AS profile_is_published,
            tm.id AS team_member_id, tm.user_id AS team_member_user_id, tm.status AS team_member_status, tm.admin_role AS team_admin_role,
            tw.id AS team_id, tw.name AS team_name, tw.master_profile_id AS team_master_profile_id,
            mp.slug AS team_master_slug, mp.name AS team_master_name
       FROM intap_artifacts a
       LEFT JOIN artifact_kit_metadata km ON km.artifact_id=a.id
       LEFT JOIN artifact_inventory_classification ic ON ic.artifact_id=a.id
       LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id
       LEFT JOIN profiles p ON p.id = a.profile_id
       LEFT JOIN team_members tm ON tm.artifact_id = a.id
       LEFT JOIN team_workspaces tw ON tw.id = tm.team_id
       LEFT JOIN profiles mp ON mp.id = tw.master_profile_id
      WHERE a.public_code = ? LIMIT 1`,
  ).bind(publicCode).first()

  if (!artifact) return c.json({ ok: false, error: 'Producto no encontrado.' }, 404)

  const artifactId = String((artifact as any).id)
  const status = String((artifact as any).status || '')
  if (['available', 'unassigned'].includes(status)) {
    if (await commerciallyBlocked(c.env, 'kawlink', artifactId, 'id', true)) return c.json(commercialBlock, 409)
  }
  const productType = String((artifact as any).product_type || 'other')
  const profileSlug = String((artifact as any).profile_slug || '').trim()
  const teamMemberId = String((artifact as any).team_member_id || '')
  const teamMemberUserId = String((artifact as any).team_member_user_id || '')
  const currentUserId = teamMemberUserId ? await sessionUserId(c) : null
  const inventoryModality = String((artifact as any).inventory_modality || 'standard')
  const activationMode = inventoryModality === 'team' ? 'team' : inventoryModality === 'sponsor_master' ? 'sponsor_master' : 'independent'
  const base = { public_code: publicCode, display_code: String((artifact as any).display_code||''), product_type: productType, label: productLabel(productType), activation_mode: activationMode }

  // Un producto Team ya vinculado nunca vuelve a mostrar activación.
  if (teamMemberId) {
    const profileIsActive = Number((artifact as any).profile_is_active) === 1
    const profileIsPublished = Number((artifact as any).profile_is_published) === 1
    const memberActive = String((artifact as any).team_member_status || '') === 'active'

    if (status === 'activated' && memberActive && profileSlug && profileIsActive && profileIsPublished) {
      return c.json({ ok: true, state: 'activated', artifact: base, next_url: `${configuredWebUrl(c)}/${encodeURIComponent(profileSlug)}` })
    }

    const isRoleUser = ['editor', 'subadmin'].includes(String((artifact as any).team_admin_role || 'member'))
    const canOpenTeam = Boolean(currentUserId && currentUserId === teamMemberUserId && isRoleUser)
    const notAssigned = !profileSlug || !String((artifact as any).profile_id || '')
    return c.json({
      ok: true,
      state: notAssigned ? 'team_unassigned' : (status === 'suspended' || !memberActive ? 'team_unavailable' : 'team_pending'),
      artifact: base,
      team: {
        id: String((artifact as any).team_id || ''),
        name: String((artifact as any).team_name || (artifact as any).team_master_name || 'Team'),
      },
      message: notAssigned
        ? 'Este dispositivo pertenece a un Team, pero todavía no tiene un perfil asignado.'
        : status === 'suspended' || !memberActive
          ? 'El perfil de este dispositivo no está disponible actualmente.'
          : 'Este dispositivo pertenece a un Team y su perfil todavía no está publicado.',
      manage_url: canOpenTeam ? `${configuredAppUrl(c)}/admin/free/team` : null,
    })
  }

  if (status === 'activated') {
    const profileIsActive = Number((artifact as any).profile_is_active) === 1
    const profileIsPublished = Number((artifact as any).profile_is_published) === 1

    if (profileSlug && profileIsActive && profileIsPublished) {
      return c.json({ ok: true, state: 'activated', artifact: base, next_url: configuredWebUrl(c) + kitRedirectPath(profileSlug, isKitDestination((artifact as any).kit_destination) ? (artifact as any).kit_destination : 'profile') })
    }

    if (profileSlug && profileIsActive && !profileIsPublished) {
      const ownerUserId = String((artifact as any).owner_user_id || '')
      const profileUserId = String((artifact as any).profile_user_id || '')
      const viewerId = await sessionUserId(c)
      const isOwner = Boolean(viewerId && (viewerId === ownerUserId || viewerId === profileUserId))
      let profileTemplateData: any = (artifact as any).profile_template_data
      if (typeof profileTemplateData === 'string') {
        try { profileTemplateData = JSON.parse(profileTemplateData) } catch { profileTemplateData = {} }
      }
      const onboarding = profileTemplateData && typeof profileTemplateData === 'object'
        ? (profileTemplateData as any).physical_activation_onboarding
        : null
      const resumeOnboarding = Boolean(isOwner && Number(onboarding?.version) === 1 && onboarding?.status === 'in_progress')
      return c.json({
        ok: true,
        state: isOwner ? 'profile_draft_owner' : 'profile_draft',
        artifact: base,
        message: isOwner ? 'Tu Perfil Digital todavía está en construcción.' : 'Este Perfil Digital todavía está en construcción.',
        next_url: isOwner ? `${configuredAppUrl(c)}${resumeOnboarding ? '/admin/free/onboarding/quick' : '/admin/free'}` : null,
        login_url: isOwner ? null : `${configuredAppUrl(c)}/admin/login?resume_profile=1&public_code=${encodeURIComponent(publicCode)}`,
      })
    }

    return c.json({ ok: true, state: 'unavailable', artifact: base, message: 'El Perfil Digital vinculado a este producto no está disponible actualmente.' })
  }

  if (status === 'suspended' || status === 'revoked') {
    return c.json({ ok: true, state: 'blocked', artifact: base, message: 'Este producto no está disponible actualmente.' })
  }

  if ((artifact as any).owner_user_id || !['available', 'unassigned'].includes(status)) {
    return c.json({ ok: true, state: 'unavailable', artifact: base, message: 'Este producto ya no está disponible para activación.' })
  }

  const activationCode = await c.env.DB.prepare(
    `SELECT id FROM artifact_activation_codes
      WHERE artifact_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > datetime('now'))
      ORDER BY created_at DESC, id DESC LIMIT 1`,
  ).bind(artifactId).first()

  if (!activationCode) return c.json({ ok: true, state: 'not_ready', artifact: base, message: 'Este producto todavía no está habilitado para activación.' })

  // Todo producto nuevo conserva las tres opciones. El vínculo Team se decide
  // al escanear y validar un código Team; no se bloquea previamente por reserva.
  return c.json({ ok: true, state: 'pending_activation', artifact: base })
})

export default app
