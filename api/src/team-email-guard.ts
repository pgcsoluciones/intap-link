// Team seats remain internal identities. An explicitly supplied collaborator
// email must not collide with an existing account/presentation. Inherited
// Master contact information is not a collaborator identity.
export const TEAM_EMAIL_CONFLICT_CODE = 'team_email_already_associated'
export const TEAM_EMAIL_CONFLICT_MESSAGE = 'Este correo ya está asociado a una presentación. Utiliza otro correo para el colaborador.'

export function normalizeTeamEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

// Used both before assignment and in the first statement of its atomic batch.
// No user/contact data is returned to the caller.
export const TEAM_EMAIL_CONFLICT_SQL = `
  SELECT 1 FROM users u
   WHERE lower(trim(u.email)) = ?
     AND lower(trim(u.email)) NOT IN ('','intapcard@gmail.com')
     AND (
       EXISTS (SELECT 1 FROM profiles p WHERE p.user_id=u.id)
       OR EXISTS (SELECT 1 FROM sponsored_profiles sp WHERE sp.user_id=u.id)
       OR EXISTS (SELECT 1 FROM medical_profiles mp WHERE mp.user_id=u.id)
       OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id=u.id)
     )
`

export const TEAM_ASSIGNMENT_EMAIL_CONFLICT_SQL = `
  ${TEAM_EMAIL_CONFLICT_SQL}
  UNION ALL
  SELECT 1 FROM team_members tm
    JOIN profile_contact pc ON pc.profile_id=tm.profile_id
   WHERE lower(trim(pc.email)) = ?
     AND lower(trim(pc.email)) NOT IN ('','intapcard@gmail.com')
     AND EXISTS (
       SELECT 1 FROM json_each(CASE WHEN json_valid(tm.permissions_json) THEN tm.permissions_json ELSE '[]' END)
        WHERE value='email'
     )
`

export async function teamEmailConflict(db: D1Database, email: string): Promise<boolean> {
  const normalized = normalizeTeamEmail(email)
  if (!normalized) return false
  return Boolean(await db.prepare(TEAM_ASSIGNMENT_EMAIL_CONFLICT_SQL).bind(normalized, normalized).first())
}

// The seat insert deliberately fails the existing users.email NOT NULL
// constraint on a concurrent conflict; D1 rolls back the entire batch.
export function prepareTeamSeatInsert(db: D1Database, seatId: string, syntheticEmail: string, collaboratorEmail: string) {
  return db.prepare(`
    INSERT INTO users(id,email)
    VALUES(?, CASE WHEN EXISTS (${TEAM_ASSIGNMENT_EMAIL_CONFLICT_SQL}) THEN NULL ELSE ? END)
  `).bind(seatId, normalizeTeamEmail(collaboratorEmail), normalizeTeamEmail(collaboratorEmail), syntheticEmail)
}

export async function teamSessionEmailConflict(db: D1Database, userId: string): Promise<boolean> {
  const identity = await db.prepare('SELECT email FROM users WHERE id=? LIMIT 1').bind(userId).first<{ email: string }>()
  return Boolean(identity && await db.prepare(TEAM_EMAIL_CONFLICT_SQL).bind(normalizeTeamEmail(identity.email)).first())
}
