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

const ownedSponsorMaster = `EXISTS (SELECT 1 FROM sponsor_artifacts sa
  JOIN sponsor_tenants st ON st.id=sa.sponsor_id AND st.master_artifact_id=sa.artifact_id
  JOIN sponsor_members sm ON sm.sponsor_id=st.id AND sm.role='owner' AND sm.status='active'
  WHERE sa.artifact_id=i.id AND sa.artifact_role='master')`

type CommercialEnv = { Bindings: { DB: D1Database; ADMIN_EMAILS?: string } }

// Use the actual session identity, even when an App tab has a delegated profile open.
const actorQuery = `WITH actor AS (
  SELECT u.id, (
    EXISTS(SELECT 1 FROM admin_users au WHERE au.user_id=u.id AND au.role='super_admin')
    OR lower(u.email) IN (SELECT value FROM json_each(?))
  ) AS is_admin, EXISTS(
    SELECT 1 FROM commercial_activation_email_grants g
    WHERE g.active=1 AND g.email=lower(trim(u.email))
  ) AS is_agent
  FROM auth_sessions s JOIN users u ON u.id=s.user_id
  WHERE s.session_hash=? AND s.revoked_at IS NULL AND s.expires_at>datetime('now')
)`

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

  app.get('/api/v1/me/commercial-enablement/status', async c => {
    const session = await authority(c)
    if (!session) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    const product = c.req.query('product') || ''
    const target = Object.hasOwn(targets, product) ? targets[product as keyof typeof targets] : undefined
    const code = (c.req.query('code') || '').trim().toUpperCase()
    if (!target || !target.validCode(code)) return c.json({ ok: false, error: 'Producto o código inválido.' }, 422)
    const row = await session.db.prepare(`${actorQuery}
      SELECT a.is_admin OR a.is_agent AS allowed, i.commercial_state AS state,
        a.is_admin=1 AND i.commercial_state='enabled'
          AND ${product === 'kawlink' ? `NOT ${ownedSponsorMaster}` : '1'} AS can_block
      FROM actor a LEFT JOIN ${target.inventory} i ON i.code=?
      WHERE a.is_admin=1 OR a.is_agent=1`).bind(...session.bindings, code).first<{state: string | null; can_block: number}>()
    if (!row) return c.json({ ok: false, error: 'Tu cuenta no puede gestionar la habilitación.' }, 403)
    if (!row.state) return c.json({ ok: false, error: 'Dispositivo no encontrado.' }, 404)
    c.header('Cache-Control', 'private, no-store')
    return c.json({ ok: true, data: { state: row.state, can_enable: row.state === 'pending', can_block: Boolean(row.can_block) } })
  })

  app.post('/api/v1/superadmin/commercial-enablement/block', async c => {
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

    const eligible = `SELECT i.id, a.id AS actor_id FROM ${target.inventory} i CROSS JOIN actor a
      WHERE i.code=? AND a.is_admin=1 AND i.commercial_state='enabled'
      AND ${product === 'kawlink' ? `NOT ${ownedSponsorMaster}` : '1'}`
    const [audit, write, result] = await session.db.batch<{is_admin: number; state: string | null}>([
      session.db.prepare(`${actorQuery}
        INSERT INTO commercial_enablement_events(product,device_id,actor_user_id,occurred_at,action)
        SELECT ?,id,actor_id,datetime('now'),'block' FROM (${eligible})`).bind(...session.bindings, product, code),
      session.db.prepare(`${actorQuery} DELETE FROM ${target.table}
        WHERE ${target.key} IN (SELECT id FROM (${eligible}))`).bind(...session.bindings, code),
      session.db.prepare(`${actorQuery} SELECT a.is_admin, i.commercial_state AS state
        FROM actor a LEFT JOIN ${target.inventory} i ON i.code=?`).bind(...session.bindings, code),
    ])
    const row = result.results[0]
    if (!row?.is_admin) return c.json({ ok: false, error: 'Se requiere Super Admin.' }, 403)
    if (row.state !== 'pending' || (audit.meta.changes > 0) !== (write.meta.changes > 0)) {
      return c.json({ ok: false, error: 'Solo se puede bloquear un dispositivo habilitado que siga sin vincular.' }, 409)
    }
    return c.json({ ok: true, data: { blocked: true, changed: write.meta.changes > 0 } })
  })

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
      SELECT a.is_admin, g.email, g.active
      FROM actor a LEFT JOIN commercial_activation_email_grants g ON a.is_admin=1
      ORDER BY g.email`).bind(...session.bindings).all()
    if (!result.results.length) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!result.results[0].is_admin) return c.json({ ok: false, error: 'Se requiere Super Admin.' }, 403)
    const data = result.results.filter(row => row.email).map(({ email, active }) => ({ email, active }))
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
    const mutation = grant
      ? `INSERT INTO commercial_activation_email_grants(email,changed_by,active)
         SELECT ?,a.id,1 FROM actor a WHERE a.is_admin=1
         ON CONFLICT(email) DO UPDATE SET changed_by=excluded.changed_by,active=1
         WHERE commercial_activation_email_grants.active=0`
      : `UPDATE commercial_activation_email_grants SET active=0,changed_by=(SELECT id FROM actor)
         WHERE email=? AND active=1 AND EXISTS(SELECT 1 FROM actor WHERE is_admin=1)`
    const [write, result] = await db.batch<{ is_admin: number }>([
      db.prepare(`${actorQuery} ${mutation}`).bind(...bindings, email),
      db.prepare(`${actorQuery} SELECT is_admin FROM actor`).bind(...bindings),
    ])
    const row = result.results[0]
    if (!row) return c.json({ ok: false, error: 'Inicia sesión para continuar.' }, 401)
    if (!row.is_admin) return c.json({ ok: false, error: 'Se requiere Super Admin.' }, 403)
    return c.json({ ok: true, data: { changed: write.meta.changes > 0 } })
  })
}
