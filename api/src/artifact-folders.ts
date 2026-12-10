import { requireSuperAdmin } from './lib/admin-auth'

const root = '/api/v1/superadmin/artifact-folders'
const folderName = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const validName = (name: string) => name.length > 0 && name.length <= 100

// Routes are registered against the same Worker as the inventory.
export function registerArtifactFolderRoutes(app: any) {
  app.get(root, requireSuperAdmin('viewer'), async (c: any) => {
    const rows = await c.env.DB.prepare(`
      SELECT f.id, f.name, COUNT(m.artifact_id) AS total
      FROM artifact_folders f
      LEFT JOIN artifact_folder_members m ON m.folder_id=f.id
      GROUP BY f.id, f.name ORDER BY f.name COLLATE NOCASE, f.id
    `).all()
    return c.json({ ok: true, data: rows.results })
  })

  app.post(root, requireSuperAdmin('super_admin'), async (c: any) => {
    const body = await c.req.json().catch(() => null)
    const name = folderName(body?.name)
    if (!validName(name)) return c.json({ ok: false, error: 'Nombre de carpeta inválido.' }, 400)
    const id = crypto.randomUUID()
    const row = await c.env.DB.prepare(`
      INSERT INTO artifact_folders(id,name) VALUES (?,?)
      ON CONFLICT(name) DO NOTHING RETURNING id
    `).bind(id,name).first()
    if (!row) return c.json({ ok: false, error: 'Ya existe una carpeta con ese nombre.' }, 409)
    return c.json({ ok: true, data: { id, name } }, 201)
  })

  app.patch(root + '/:id', requireSuperAdmin('super_admin'), async (c: any) => {
    const body = await c.req.json().catch(() => null)
    const name = folderName(body?.name)
    if (!validName(name)) return c.json({ ok: false, error: 'Nombre de carpeta inválido.' }, 400)
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(`
      UPDATE artifact_folders SET name=?
      WHERE id=? AND NOT EXISTS (
        SELECT 1 FROM artifact_folders WHERE name=? AND id<>?
      ) RETURNING id
    `).bind(name,id,name,id).first()
    if (!row) return c.json({ ok: false, error: 'Carpeta inexistente o nombre en uso.' }, 409)
    return c.json({ ok: true })
  })

  app.delete(root + '/:id', requireSuperAdmin('super_admin'), async (c: any) => {
    // Folder membership is removed by FK cascade. Artifacts are retained.
    const id = c.req.param('id')
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO artifact_inventory_events(artifact_id,action,actor,previous_value)
        SELECT m.artifact_id,'folder_changed',?,f.name FROM artifact_folder_members m
        JOIN artifact_folders f ON f.id=m.folder_id WHERE f.id=?`).bind(c.get('adminUserId'),id),
      c.env.DB.prepare(`INSERT INTO medical_code_folder_events(medical_code_id,actor,previous_folder)
        SELECT m.medical_code_id,?,f.name FROM medical_code_folder_members m
        JOIN artifact_folders f ON f.id=m.folder_id WHERE f.id=?`).bind(c.get('adminUserId'),id),
      c.env.DB.prepare('DELETE FROM artifact_folders WHERE id=?').bind(id),
    ])
    return c.json({ ok: true })
  })

  app.post(root + '/move', requireSuperAdmin('super_admin'), async (c: any) => {
    const body = await c.req.json().catch(() => null)
    const ids: unknown = body?.artifact_ids
    const folder: unknown = body?.folder_id
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 500 ||
        !ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128) ||
        new Set(ids).size !== ids.length ||
        !(folder === null || (typeof folder === 'string' && folder.length > 0 && folder.length <= 128))) {
      return c.json({ ok: false, error: 'Selección de productos o carpeta inválida.' }, 400)
    }
    const selection = JSON.stringify(ids)
    const db: D1Database = c.env.DB
    const guard = `(SELECT COUNT(*) FROM intap_artifacts WHERE id IN (SELECT value FROM json_each(?))) = ?`
    const move = folder === null
      ? db.prepare(`DELETE FROM artifact_folder_members WHERE artifact_id IN (SELECT value FROM json_each(?)) AND ${guard}`)
          .bind(selection,selection,ids.length)
      : db.prepare(`INSERT INTO artifact_folder_members(artifact_id,folder_id)
          SELECT value,? FROM json_each(?)
          WHERE ${guard} AND EXISTS (SELECT 1 FROM artifact_folders WHERE id=?)
          ON CONFLICT(artifact_id) DO UPDATE SET folder_id=excluded.folder_id`)
          .bind(folder,selection,selection,ids.length,folder)
    const [verification] = await db.batch<{ valid: number }>([
      db.prepare(`SELECT ${guard} AND (? IS NULL OR EXISTS (SELECT 1 FROM artifact_folders WHERE id=?)) AS valid`)
        .bind(selection,ids.length,folder,folder),
      db.prepare(`INSERT INTO artifact_inventory_events(artifact_id,action,actor,previous_value,next_value)
        SELECT a.id,'folder_changed',?,old.name,new.name FROM intap_artifacts a
        LEFT JOIN artifact_folder_members m ON m.artifact_id=a.id
        LEFT JOIN artifact_folders old ON old.id=m.folder_id
        LEFT JOIN artifact_folders new ON new.id=?
        WHERE a.id IN (SELECT value FROM json_each(?)) AND m.folder_id IS NOT ?
        AND ${guard} AND (? IS NULL OR new.id IS NOT NULL)`
      ).bind(c.get('adminUserId'),folder,selection,folder,selection,ids.length,folder),
      move,
    ])
    if (!verification.results[0]?.valid) return c.json({ ok: false, error: 'La selección o la carpeta cambió. Actualiza el inventario.' }, 409)
    return c.json({ ok: true })
  })
}
