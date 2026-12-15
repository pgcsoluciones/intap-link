import type { Context, Hono } from 'hono'
import { isPublicCodeShape } from './artifacts'

const targets = {
  kawlink: {
    validCode: isPublicCodeShape,
    inventory: 'kawlink_commercial_inventory',
    table: 'kawlink_commercial_enablements',
    key: 'artifact_id',
  },
  kawmed: {
    validCode: (value: string) => /^MED-[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(value),
    inventory: 'kawmed_code_commercial_inventory',
    table: 'kawmed_code_commercial_enablements',
    key: 'code_id',
  },
  kawmed_master: {
    validCode: (value: string) => /^MEDM-[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(value),
    inventory: 'kawmed_master_commercial_inventory',
    table: 'kawmed_master_commercial_enablements',
    key: 'master_id',
  },
}

type CommercialEnv = { Bindings: { DB: D1Database; ADMIN_EMAILS?: string } }

// Use the actual session identity, even when an App tab has a delegated profile open.
const actorQuery = `WITH actor AS (
  SELECT u.id, (
    EXISTS(SELECT 1 FROM admin_users au WHERE au.user_id=u.id AND au.role='super_admin')
    OR lower(u.email) IN (SELECT value FROM json_each(?))
  ) AS is_admin, EXISTS(
    SELECT 1 FROM commercial_activation_agents g
    WHERE g.user_id=u.id AND g.active=1 AND g.email=lower(trim(u.email))
  ) AS is_agent
  FROM auth_sessions s JOIN users u ON u.id=s.user_id
  WHERE s.session_hash=? AND s.revoked_at IS NULL AND s.expires_at>datetime('now')
)`

const verifiedGrantTarget = `
  SELECT u.id AS user_id, lower(trim(u.email)) AS email FROM users u
  WHERE lower(trim(u.email))=? AND (SELECT count(*) FROM users WHERE lower(trim(email))=lower(trim(u.email)))=1
  AND (
    EXISTS(SELECT 1 FROM auth_magic_links ml WHERE ml.email=lower(trim(u.email)) AND ml.used_at IS NOT NULL)
    OR EXISTS(SELECT 1 FROM account_verification_challenges v WHERE v.user_id=u.id
      AND v.email=lower(trim(u.email)) AND v.purpose='email_new' AND v.consumed_at IS NOT NULL)
  )`

const revokeTarget = `
  SELECT g.user_id, g.email FROM commercial_activation_agents g WHERE g.email=?`

export function registerCommercialEnablementRoutes<E extends CommercialEnv>(
  app: Hono<E>,
  getSessionHash: (c: Context<E>) => Promise<string | null>,
) {
  async function authority(c: Context<E>) {
    const hash = await getSessionHash(c)
    if (!hash) return null
    const admins = String(c.env.ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean)
    return { db: c.env.DB, bindings: [JSON.stringify(admins), hash] as const }
  }

  app.post('/api/v1/me/commercial-enablement/enable', async c => {
    const session = await authority(c)
    if (!session) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') || '')) {
      return c.json({ ok: false, error: 'La solicitud debe enviarse como JSON.' }, 415)
    }
    const body = await c.req.json().catch(() => null)
    const product = body?.product
    const target = typeof product === 'string' && Object.hasOwn(targets, product)
      ? targets[product as keyof typeof targets] : undefined
    const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
    if (!target || !target.validCode(code)) return c.json({ ok: false, error: 'Producto o código inválido.' }, 422)

    const { db, bindings } = session
    const [write, result] = await db.batch<{ allowed: number; commercial_state: string | null }>([
      db.prepare(`${actorQuery}
        INSERT INTO ${target.table}(${target.key},enabled_by)
        SELECT i.id,a.id FROM ${target.inventory} i CROSS JOIN actor a
        WHERE i.code=? AND i.commercial_state='pending' AND (a.is_admin OR a.is_agent)
        ON CONFLICT(${target.key}) DO NOTHING`).bind(...bindings, code),
      db.prepare(`${actorQuery}
        SELECT a.is_admin OR a.is_agent AS allowed,
          CASE WHEN a.is_admin OR a.is_agent THEN i.commercial_state END AS commercial_state
        FROM actor a LEFT JOIN ${target.inventory} i ON i.code=?`).bind(...bindings, code),
    ])
    const row = result.results[0]
    if (!row) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!row.allowed) return c.json({ ok: false, error: 'Tu cuenta no puede habilitar dispositivos.' }, 403)
    if (row.commercial_state !== 'enabled') {
      return c.json({ ok: false, error: 'El dispositivo no está disponible para habilitación.' }, 409)
    }
    return c.json({ ok: true, data: { enabled: true, changed: write.meta.changes > 0 } })
  })

  app.get('/api/v1/superadmin/commercial-enablement/agents', async c => {
    const session = await authority(c)
    if (!session) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    const result = await session.db.prepare(`${actorQuery}
      SELECT a.is_admin, g.email, g.user_id,
        CASE WHEN g.active=1 AND g.email=lower(trim(u.email)) THEN 1 ELSE 0 END AS active
      FROM actor a LEFT JOIN commercial_activation_agents g ON a.is_admin=1
      LEFT JOIN users u ON u.id=g.user_id
      ORDER BY g.email`).bind(...session.bindings).all()
    if (!result.results.length) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!result.results[0].is_admin) return c.json({ ok: false, error: 'Se requiere Super Admin.' }, 403)
    const data = result.results.filter(row => row.user_id).map(({ email, active, user_id }) => ({ email, active, user_id }))
    return c.json({ ok: true, data })
  })

  app.post('/api/v1/superadmin/commercial-enablement/agents', async c => {
    const session = await authority(c)
    if (!session) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') || '')) {
      return c.json({ ok: false, error: 'La solicitud debe enviarse como JSON.' }, 415)
    }
    const body = await c.req.json().catch(() => null)
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const grant = body?.action === 'grant'
    if ((!grant && body?.action !== 'revoke') || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ ok: false, error: 'Indica un correo y una acción válidos.' }, 422)
    }
    const { db, bindings } = session
    const target = grant ? verifiedGrantTarget : revokeTarget
    const mutation = grant
      ? `INSERT INTO commercial_activation_agents(user_id,email,changed_by,active)
         SELECT t.user_id,t.email,a.id,1 FROM target t CROSS JOIN actor a
         WHERE a.is_admin=1 AND t.user_id<>a.id
         ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,changed_by=excluded.changed_by,active=1
         WHERE commercial_activation_agents.email<>excluded.email OR commercial_activation_agents.active=0`
      : `UPDATE commercial_activation_agents SET active=0,changed_by=(SELECT id FROM actor)
         WHERE active=1 AND user_id IN (SELECT user_id FROM target) AND EXISTS(SELECT 1 FROM actor WHERE is_admin=1)`
    const [write, result] = await db.batch<{ is_admin: number; user_id: string | null }>([
      db.prepare(`${actorQuery}, target AS (${target}) ${mutation}`).bind(...bindings, email),
      db.prepare(`${actorQuery}, target AS (${target})
        SELECT a.is_admin,t.user_id FROM actor a LEFT JOIN target t ON a.is_admin=1 AND (?=0 OR t.user_id<>a.id) LIMIT 1`)
        .bind(...bindings, email, Number(grant)),
    ])
    const row = result.results[0]
    if (!row) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!row.is_admin) return c.json({ ok: false, error: 'Se requiere Super Admin.' }, 403)
    if (!row.user_id) return c.json({ ok: false, error: 'El correo no corresponde a una cuenta elegible para esta acción.' }, 409)
    return c.json({ ok: true, data: { changed: write.meta.changes > 0 } })
  })
}
