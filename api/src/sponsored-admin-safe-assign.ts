import app from './index'
import { requireSuperAdmin } from './lib/admin-auth'

function clean(value:unknown,max=180){return String(value??'').trim().slice(0,max)}

app.post('/api/v1/superadmin/sponsors/:id/assign-artifacts',requireSuperAdmin('super_admin'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'')
  const body=await c.req.json().catch(()=>null)
  const codes: unknown = body?.public_codes
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 500 ||
      !codes.every(code => typeof code === 'string' && code.trim() && code.trim().length <= 64)) {
    return c.json({ok:false,error:'Selecciona entre 1 y 500 códigos de producto válidos.'},422)
  }
  const publicCodes = [...new Set(codes.map(code => code.trim().toUpperCase()))]
  const selection = JSON.stringify(publicCodes)
  const batchId = crypto.randomUUID()
  const batchName = clean(body.batch_name,100) || `Lote ${new Date().toISOString().slice(0,10)}`
  const db: D1Database = c.env.DB
  const stockOnly = body.stock_only === true
  const eligible = `
    FROM intap_artifacts a
    JOIN json_each(?) codes ON codes.value=a.public_code
    WHERE a.status IN ('available','unassigned') AND a.owner_user_id IS NULL
      AND a.profile_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM artifact_inventory_classification ic WHERE ic.artifact_id=a.id AND ic.modality<>'sponsored')
      ${stockOnly ? "AND EXISTS (SELECT 1 FROM artifact_display_identifiers di JOIN artifact_base_kits bk ON bk.artifact_id=di.artifact_id WHERE di.artifact_id=a.id AND di.product_line='P')" : ''}
      AND NOT EXISTS (SELECT 1 FROM sponsor_artifacts sa WHERE sa.artifact_id=a.id)
  `
  const [batch] = await db.batch([
    db.prepare(`INSERT INTO sponsor_batches(id,sponsor_id,name,quantity,city,zone,notes)
      SELECT ?,id,?,?,?,?,? FROM sponsor_tenants
      WHERE id=? AND is_active=1 AND (SELECT COUNT(*) ${eligible})=?`)
      .bind(batchId,batchName,publicCodes.length,clean(body.city,80),clean(body.zone,80),clean(body.notes,240),
        sponsorId,selection,publicCodes.length),
    db.prepare(`INSERT INTO sponsor_artifacts(sponsor_id,artifact_id,batch_id,status,artifact_role)
      SELECT ?,a.id,?,'available','beneficiary' ${eligible}
        AND EXISTS (SELECT 1 FROM sponsor_batches WHERE id=? AND sponsor_id=?)`)
      .bind(sponsorId,batchId,selection,batchId,sponsorId),
    db.prepare(`UPDATE artifact_activation_codes SET status='active'
      WHERE status='revoked'
        AND id IN (
          SELECT (SELECT ac.id FROM artifact_activation_codes ac WHERE ac.artifact_id=sa.artifact_id
            ORDER BY ac.created_at DESC,ac.id DESC LIMIT 1)
          FROM sponsor_artifacts sa JOIN artifact_display_identifiers di ON di.artifact_id=sa.artifact_id
          JOIN artifact_base_kits bk ON bk.artifact_id=sa.artifact_id
          WHERE sa.batch_id=? AND sa.sponsor_id=? AND di.product_line='P'
        )`).bind(batchId,sponsorId),
    db.prepare(`INSERT INTO admin_audit_log
      (id,admin_user_id,action,target_type,target_id,after_json,created_at)
      SELECT ?,?,'sponsor_artifacts_assigned','sponsor_batch',id,?,datetime('now')
      FROM sponsor_batches WHERE id=? AND sponsor_id=?`)
      .bind(crypto.randomUUID(),c.get('adminUserId'),JSON.stringify({sponsor_id:sponsorId,public_codes:publicCodes}),batchId,sponsorId),
  ])
  if (batch.meta.changes !== 1) {
    return c.json({ok:false,error:'El patrocinador o alguno de los códigos ya no está disponible. Actualiza la selección.'},409)
  }
  return c.json({ok:true,data:{batch_id:batchId,requested:publicCodes.length,assigned:publicCodes.length,rejected:[]}})
})

app.post('/api/v1/superadmin/sponsors/:id/master-artifact',requireSuperAdmin('super_admin'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'');const body=await c.req.json().catch(()=>({}));const code=clean(body.public_code,64).toUpperCase()
  if(!code)return c.json({ok:false,error:'Código requerido.'},422)
  const sponsor=await c.env.DB.prepare(`SELECT id,master_artifact_id FROM sponsor_tenants WHERE id=? LIMIT 1`).bind(sponsorId).first()
  if(!sponsor)return c.json({ok:false,error:'Patrocinador no encontrado.'},404)
  const artifact=await c.env.DB.prepare(`SELECT id,status,owner_user_id FROM intap_artifacts WHERE public_code=? LIMIT 1`).bind(code).first()
  if(!artifact)return c.json({ok:false,error:'Producto no encontrado.'},404)
  const artifactId=String((artifact as any).id)
  if((artifact as any).owner_user_id)return c.json({ok:false,error:'Ese producto ya fue reclamado por un usuario.'},409)
  if(!['available','unassigned'].includes(String((artifact as any).status||'')))return c.json({ok:false,error:'Ese producto no está disponible para asignarse como Master.'},409)
  const reserved = await c.env.DB.prepare(`
    SELECT 1 FROM artifact_display_identifiers di JOIN artifact_base_kits bk ON bk.artifact_id=di.artifact_id
    WHERE di.artifact_id=? AND di.product_line='P'
  `).bind(artifactId).first()
  if (reserved) return c.json({ok:false,error:'Este KIT está reservado para beneficiarios patrocinados.'},409)
  const existing=await c.env.DB.prepare(`SELECT sponsor_id,artifact_role FROM sponsor_artifacts WHERE artifact_id=? LIMIT 1`).bind(artifactId).first()
  if(existing&&!(String((existing as any).sponsor_id)===sponsorId&&String((existing as any).artifact_role)==='master'))return c.json({ok:false,error:'Ese producto ya pertenece a otro lote o patrocinador.'},409)
  const currentMaster=clean((sponsor as any).master_artifact_id,100)
  if(currentMaster&&currentMaster!==artifactId)return c.json({ok:false,error:'Este patrocinador ya tiene un llavero Master. Desvincúlalo administrativamente antes de asignar otro.'},409)
  if(!existing)await c.env.DB.prepare(`INSERT INTO sponsor_artifacts (sponsor_id,artifact_id,status,artifact_role) VALUES (?,?,'available','master')`).bind(sponsorId,artifactId).run()
  await c.env.DB.prepare(`UPDATE sponsor_tenants SET master_artifact_id=?,updated_at=datetime('now') WHERE id=?`).bind(artifactId,sponsorId).run()
  return c.json({ok:true,data:{public_code:code}})
})

export default app
