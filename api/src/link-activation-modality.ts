// A new independent presentation must not take over a verified Team or
// Sponsored or Medical account. Management roles alone, and public contact addresses,
// are not ownership of a presentation.
export const INDEPENDENT_MODALITY_CONFLICT_SQL = `
  SELECT 1 FROM team_members WHERE user_id=?
  UNION ALL
  SELECT 1 FROM sponsored_profiles WHERE user_id=?
  UNION ALL
  SELECT 1 FROM medical_profiles WHERE user_id=?
`
export const LINK_MODALITY_CONFLICT = {
  ok: false as const,
  code: 'link_email_already_associated',
  error: 'Este correo ya está asociado a una presentación de otra modalidad. Utiliza otro correo para activar esta presentación.',
}
export async function independentModalityConflict(db: D1Database, userId: string): Promise<boolean> {
  return Boolean(await db.prepare(INDEPENDENT_MODALITY_CONFLICT_SQL).bind(userId, userId, userId).first())
}
