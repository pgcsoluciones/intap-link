import app from './index'
import { teamSessionEmailConflict, TEAM_EMAIL_CONFLICT_CODE, TEAM_EMAIL_CONFLICT_MESSAGE } from './team-email-guard'

/**
 * Authority guard for the retired self-join endpoint.
 *
 * Team devices are prepared only by the Team Master through
 * /me/team/corporate/assign. Keeping this sole guard registered in the Worker
 * prevents an old client/bookmark from converting an independent Free profile
 * into a Team member or consuming a physical product through the obsolete path.
 */
app.post('/api/v1/me/team/join', async (c: any) => {
  // The /me session middleware supplies the verified owner. An old caller
  // must never be able to learn about another email or make any writes.
  const userId = String(c.get('userId') || '')
  if (!userId) return c.json({ ok: false, error: 'Unauthorized' }, 401)
  if (await teamSessionEmailConflict(c.env.DB, userId)) {
    return c.json({ ok: false, error: TEAM_EMAIL_CONFLICT_MESSAGE, code: TEAM_EMAIL_CONFLICT_CODE }, 409)
  }
  return c.json({
    ok: false,
    error: 'Este flujo de vinculación fue reemplazado. Los dispositivos Team deben ser preparados por el Administrador Master.',
    code: 'TEAM_MASTER_PREPARATION_REQUIRED',
  }, 409)
})

export default app
