import app from './index'
import { baseKitRecords } from './base-kit-records'
import { kitBaseLinks } from './kit-destinations'
import { requireSuperAdmin } from './lib/admin-auth'
import { generateHumanCode, hashActivationCode, physicalArtifactCode } from './artifacts'

const PRODUCT_TYPES=new Set(['card','ping','bracelet','keychain','stand','qr','other'])
function clean(v:unknown,max=120){return String(v??'').trim().slice(0,max)}
async function uniquePublicCode(c:any,length=10){for(let i=0;i<12;i++){const code=generateHumanCode(length);const exists=await c.env.DB.prepare(`SELECT id FROM intap_artifacts WHERE public_code=? LIMIT 1`).bind(code).first();if(!exists)return code}throw new Error('No se pudo generar un código único.')}
async function buildArtifact(c:any,productType:string){const artifactId=crypto.randomUUID();const publicCode=await uniquePublicCode(c,10);const activationCode=generateHumanCode(20);const activationHash=await hashActivationCode(activationCode);const activationId=crypto.randomUUID();return{artifactId,publicCode,activationCode,activationHash,activationId,productType}}
function masterAccessUrl(c:any,publicCode:string){const web=String(c.env.WEB_URL||'https://intaprd.com').replace(/\/$/,'');return `${web}/l/${encodeURIComponent(publicCode)}`}

app.post('/api/v1/superadmin/sponsors/:id/generate-batch',requireSuperAdmin('super_admin'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'')
  const body=await c.req.json().catch(()=>null)
  const quantity=Number(body?.quantity)
  if(!Number.isInteger(quantity)||quantity<1||quantity>500)return c.json({ok:false,error:'La cantidad debe estar entre 1 y 500.'},422)
  const requestId=body?.request_id ?? crypto.randomUUID()
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))return c.json({ok:false,error:'Solicitud inválida.'},400)
  const productType=PRODUCT_TYPES.has(String(body?.product_type))?String(body.product_type):'keychain'
  const requestedName=clean(body?.batch_name,100),batchName=requestedName||`Lote ${new Date().toISOString().slice(0,10)}`
  const city=clean(body?.city,80),zone=clean(body?.zone,80),notes=clean(body?.notes,240)
  const fingerprint=JSON.stringify(['base-kit-v1',productType,quantity,null,{modality:'sponsored',sponsorId,requestedName,city,zone,notes}])
  const db:D1Database=c.env.DB
  const actor=String(c.get('adminUserId'))
  const replay=async()=>{
    const receipt=await db.prepare('SELECT fingerprint,response_json FROM artifact_kit_requests WHERE id=?').bind(requestId).first<{fingerprint:string;response_json:string}>()
    if(!receipt)return null
    if(receipt.fingerprint!==fingerprint)return c.json({ok:false,error:'Solicitud ya utilizada.'},409)
    const codes=JSON.parse(receipt.response_json)
    return c.json({ok:true,data:{batch_id:codes[0].batch_id,batch_name:codes[0].batch_name,quantity,product_type:productType,codes}},200)
  }
  const previous=await replay()
  if(previous)return previous
  const sponsor=await db.prepare('SELECT id,is_active FROM sponsor_tenants WHERE id=? LIMIT 1').bind(sponsorId).first<{id:string;is_active:number}>()
  if(!sponsor)return c.json({ok:false,error:'Patrocinador no encontrado.'},404)
  if(Number(sponsor.is_active)!==1)return c.json({ok:false,error:'Patrocinador inactivo.'},409)
  const batchId=crypto.randomUUID()
  const web=String(c.env.WEB_URL||'https://intaprd.com').replace(/\/$/,'')
  for(let attempt=0;attempt<3;attempt++){
    const last=await db.prepare("SELECT COALESCE(MAX(sequence_number),0) AS last FROM artifact_display_identifiers WHERE product_line='P'").first<{last:number}>()
    const start=Number(last?.last||0)
    if(start+quantity>32767)return c.json({ok:false,error:'Se agotó la numeración de cuatro caracteres para patrocinados.'},409)
    const statements:D1PreparedStatement[]=[db.prepare(`INSERT INTO sponsor_batches(id,sponsor_id,name,quantity,city,zone,notes)
      SELECT ?,id,?,?,?,?,? FROM sponsor_tenants WHERE id=? AND is_active=1`).bind(batchId,batchName,quantity,city,zone,notes,sponsorId)]
    const codes=[]
    for(let j=0;j<quantity;j++){
      const item=await buildArtifact(c,productType)
      const sequence=start+j+1,displayCode=physicalArtifactCode('P',sequence),publicUrl=web+'/l/'+encodeURIComponent(item.publicCode)
      statements.push(
        db.prepare("INSERT INTO intap_artifacts(id,public_code,product_type,status,created_at,updated_at) VALUES (?,?,?,'available',datetime('now'),datetime('now'))").bind(item.artifactId,item.publicCode,productType),
        db.prepare("INSERT INTO artifact_display_identifiers(artifact_id,display_code,product_line,sequence_number) VALUES (?,?,'P',?)").bind(item.artifactId,displayCode,sequence),
        db.prepare("INSERT INTO artifact_activation_codes(id,artifact_id,activation_code_hash,status,created_at) VALUES (?,?,?,'active',datetime('now'))").bind(item.activationId,item.artifactId,item.activationHash),
        ...baseKitRecords(db,item.artifactId,'sponsored',actor),
        db.prepare("INSERT INTO sponsor_artifacts(sponsor_id,artifact_id,batch_id,status,artifact_role) VALUES (?,?,?,'available','beneficiary')").bind(sponsorId,item.artifactId,batchId),
      )
      codes.push({id:item.artifactId,display_code:displayCode,public_code:item.publicCode,public_url:publicUrl,product_type:productType,status:'available',modality:'sponsored',kit_links:kitBaseLinks(publicUrl),batch_id:batchId,batch_name:batchName})
    }
    statements.push(
      db.prepare('INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES (?,?,?)').bind(requestId,fingerprint,JSON.stringify(codes)),
      db.prepare("INSERT INTO admin_audit_log(id,admin_user_id,action,target_type,target_id,after_json,created_at) VALUES (?,?,'sponsor_artifacts_assigned','sponsor_batch',?,?,datetime('now'))").bind(crypto.randomUUID(),actor,batchId,JSON.stringify({sponsor_id:sponsorId,public_codes:codes.map(code=>code.public_code)})),
    )
    try{await db.batch(statements)}catch(error){
      const previous=await replay();if(previous)return previous
      if(attempt<2&&/UNIQUE constraint failed: (artifact_display_identifiers\.|intap_artifacts\.public_code)/i.test(String(error)))continue
      return c.json({ok:false,error:'No se pudo completar el lote. Conserva la misma solicitud.'},409)
    }
    return c.json({ok:true,data:{batch_id:batchId,batch_name:batchName,quantity,product_type:productType,codes}},201)
  }
  return c.json({ok:false,error:'Conflicto de inventario.'},409)
})

app.post('/api/v1/superadmin/sponsors/:id/generate-master',requireSuperAdmin('super_admin'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'')
  const db:D1Database=c.env.DB
  async function readExisting(){
    const existing=await db.prepare(`SELECT a.public_code,di.display_code,bk.artifact_id AS base_kit_id
      FROM sponsor_tenants st JOIN intap_artifacts a ON a.id=st.master_artifact_id
      JOIN sponsor_artifacts sa ON sa.artifact_id=a.id AND sa.sponsor_id=st.id AND sa.artifact_role='master'
      LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id
      LEFT JOIN artifact_base_kits bk ON bk.artifact_id=a.id WHERE st.id=?`).bind(sponsorId).first<{public_code:string;display_code:string|null;base_kit_id:string|null}>()
    if(!existing)return null
    const publicUrl=masterAccessUrl(c,existing.public_code)
    return c.json({ok:true,data:{public_code:existing.public_code,display_code:existing.display_code,public_url:publicUrl,activation_url:publicUrl,kit_links:existing.base_kit_id?kitBaseLinks(publicUrl):null,already_exists:true}})
  }
  const sponsor=await db.prepare('SELECT id,is_active,master_artifact_id FROM sponsor_tenants WHERE id=? LIMIT 1').bind(sponsorId).first<{id:string;is_active:number;master_artifact_id:string|null}>()
  if(!sponsor)return c.json({ok:false,error:'Patrocinador no encontrado.'},404)
  const existing=await readExisting()
  if(existing)return existing
  if(sponsor.master_artifact_id||Number(sponsor.is_active)!==1)return c.json({ok:false,error:'Master inconsistente o patrocinador inactivo.'},409)
  const actor=String(c.get('adminUserId'))
  for(let attempt=0;attempt<3;attempt++){
    const last=await db.prepare("SELECT COALESCE(MAX(sequence_number),0) AS last FROM artifact_display_identifiers WHERE product_line='P'").first<{last:number}>()
    const sequence=Number(last?.last||0)+1
    if(sequence>32767)return c.json({ok:false,error:'Serie física agotada.'},409)
    const item=await buildArtifact(c,'keychain'),displayCode=physicalArtifactCode('P',sequence),publicUrl=masterAccessUrl(c,item.publicCode)
    const code={id:item.artifactId,public_code:item.publicCode,display_code:displayCode,product_type:'keychain',status:'available',modality:'sponsor_master',public_url:publicUrl,kit_links:kitBaseLinks(publicUrl)}
    try{
      await db.batch([
        db.prepare(`INSERT INTO intap_artifacts(id,public_code,product_type,status,created_at,updated_at)
          SELECT ?,?,'keychain','available',datetime('now'),datetime('now')
          FROM sponsor_tenants WHERE id=? AND is_active=1 AND master_artifact_id IS NULL`).bind(item.artifactId,item.publicCode,sponsorId),
        ...baseKitRecords(db,item.artifactId,'sponsor_master',actor),
        db.prepare("INSERT INTO artifact_display_identifiers(artifact_id,display_code,product_line,sequence_number) VALUES (?,?,'P',?)").bind(item.artifactId,displayCode,sequence),
        db.prepare("INSERT INTO artifact_activation_codes(id,artifact_id,activation_code_hash,status,created_at) VALUES (?,?,?,'active',datetime('now'))").bind(item.activationId,item.artifactId,item.activationHash),
        db.prepare("INSERT INTO sponsor_artifacts(sponsor_id,artifact_id,status,artifact_role) VALUES (?,?,'available','master')").bind(sponsorId,item.artifactId),
        db.prepare("UPDATE sponsor_tenants SET master_artifact_id=?,updated_at=datetime('now') WHERE id=? AND master_artifact_id IS NULL").bind(item.artifactId,sponsorId),
        db.prepare('INSERT INTO artifact_kit_requests(id,fingerprint,response_json) VALUES (?,?,?)').bind(crypto.randomUUID(),JSON.stringify(['base-kit-v1','keychain',1,null,{modality:'sponsor_master',sponsorId}]),JSON.stringify([code])),
      ])
    }catch(error){
      const existing=await readExisting();if(existing)return existing
      if(attempt<2&&/UNIQUE constraint failed: (artifact_display_identifiers\.|intap_artifacts\.public_code)/i.test(String(error)))continue
      return c.json({ok:false,error:'No se pudo generar el Master. Actualiza el patrocinador.'},409)
    }
    return c.json({ok:true,data:{...code,activation_url:publicUrl,already_exists:false}},201)
  }
  return c.json({ok:false,error:'Conflicto de inventario.'},409)
})

export default app
