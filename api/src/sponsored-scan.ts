import { commercialBlock, commerciallyBlocked, commercialClaimGuard } from './commercial-activation-guard'
import { confirmedIdentity } from './activation-confirmation'
import { sponsoredClaimAuthority } from './sponsored-claim-authority'
import app from './index'
import { cookieNames, isPreviewEnvironment } from './lib/cookies'
import { ensureSponsorOwnerProfileBase } from './sponsored-owner-profile-seed'
import { sponsoredMultiProfileAccess } from './sponsored-multiprofile-access'

function configuredWebUrl(c:any){const fallback=isPreviewEnvironment(c.env)?'https://preview.intaprd.com':'https://intaprd.com';return String(c.env.WEB_URL||fallback).replace(/\/$/,'')}
function configuredAppUrl(c:any){const fallback=isPreviewEnvironment(c.env)?'https://app.preview.intaprd.com':'https://app.intaprd.com';return String(c.env.APP_URL||fallback).replace(/\/$/,'')}
function parseCookie(header:string,name:string){const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const match=header.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));return match?decodeURIComponent(match[1]):null}
async function sha256Hex(input:string){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));return Array.from(new Uint8Array(hash)).map(b=>b.toString(16).padStart(2,'0')).join('')}
async function sessionUserId(c:any){const raw=parseCookie(c.req.header('Cookie')||'',cookieNames(c.env).session);if(!raw)return null;const row=await c.env.DB.prepare(`SELECT user_id FROM auth_sessions WHERE session_hash=? AND expires_at>datetime('now') AND revoked_at IS NULL LIMIT 1`).bind(await sha256Hex(raw)).first();return row?String((row as any).user_id||''):null}
function productLabel(type:string){const labels:Record<string,string>={card:'Tarjeta NFC',ping:'Ping NFC',bracelet:'Pulsera NFC',keychain:'Llavero NFC',stand:'Estación de Contacto',qr:'Código QR',other:'Producto Kawvo'};return labels[type]||labels.other}
app.post('/api/v1/public/artifacts/scan/status',async(c:any,next:any)=>{
  let body:any={}
  try{body=await c.req.json()}catch{return next()}
  const publicCode=String(body?.public_code||'').trim().toUpperCase()
  if(!publicCode)return next()
  const row=await c.env.DB.prepare(`SELECT a.id,a.public_code,di.display_code,a.product_type,a.status AS artifact_status,a.owner_user_id,sa.sponsor_id,sa.status AS sponsor_artifact_status,sa.artifact_role,sa.beneficiary_user_id,sa.sponsored_profile_id,sp.id AS sponsored_profile_id_resolved,sp.username,sp.status AS sponsored_profile_status,sp.user_id AS sponsored_user_id,st.name AS sponsor_name,st.logo_url AS sponsor_logo_url,st.banner_image_url AS sponsor_banner_image_url,st.banner_title,st.sponsor_type,st.is_active AS sponsor_is_active,st.contact_email AS sponsor_contact_email,st.contact_whatsapp AS sponsor_contact_whatsapp,st.profile_slug,st.master_artifact_id FROM intap_artifacts a LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id JOIN sponsor_artifacts sa ON sa.artifact_id=a.id JOIN sponsor_tenants st ON st.id=sa.sponsor_id LEFT JOIN sponsored_profiles sp ON sp.id=COALESCE(sa.sponsored_profile_id,(SELECT sp2.id FROM sponsored_profiles sp2 WHERE sp2.artifact_id=a.id ORDER BY sp2.created_at DESC LIMIT 1)) WHERE a.public_code=? LIMIT 1`).bind(publicCode).first().catch(()=>null)
  if(!row)return next()

  const artifactId=String((row as any).id||'')
  const artifactStatus=String((row as any).artifact_status||'')
  if (c.env.COMMERCIAL_GATE_ENFORCED === '1' && (row as any).artifact_role === 'master' && (
      (row as any).master_artifact_id !== artifactId ||
      Number((row as any).sponsor_is_active) !== 1 ||
      ['revoked','suspended'].includes(artifactStatus) ||
      String((row as any).sponsor_artifact_status) === 'inactive'
    )) return c.json({ok:true,state:'blocked',message:'Este Master no está disponible.'})
  if (['available', 'unassigned'].includes(artifactStatus) && String((row as any).sponsor_artifact_status) === 'available') {
    if (await commerciallyBlocked(c.env, 'kawlink', artifactId, 'id', true)) return c.json(commercialBlock, 409)
  }
  const productType=String((row as any).product_type||'other')
  const currentUserId=await sessionUserId(c)
  const sponsorId=String((row as any).sponsor_id||'')
  let sponsorMembership=currentUserId?await c.env.DB.prepare(`SELECT role FROM sponsor_members WHERE sponsor_id=? AND user_id=? AND status='active' LIMIT 1`).bind(sponsorId,currentUserId).first():null
  const sponsor={id:sponsorId,name:String((row as any).sponsor_name||'Patrocinador'),logo_url:String((row as any).sponsor_logo_url||''),banner_title:String((row as any).banner_title||'Impulsado por'),type:String((row as any).sponsor_type||'merchant')}
  const artifact={public_code:publicCode,display_code:String((row as any).display_code||''),product_type:productType,label:productLabel(productType)}

  if(String((row as any).artifact_role||'beneficiary')==='master'){
    // Master inspection is read-only and never consumes or claims the physical artifact.
    const publicOwnerProfile=await c.env.DB.prepare(`SELECT username,status FROM sponsored_profiles WHERE sponsor_id=? AND profile_role='sponsor_owner' ORDER BY created_at ASC LIMIT 1`).bind(sponsorId).first().catch(()=>null)
    const ownerUsername=String((publicOwnerProfile as any)?.username||'')
    const ownerStatus=String((publicOwnerProfile as any)?.status||'')
    if(ownerStatus==='published'&&ownerUsername){
      return c.json({ok:true,state:'sponsored_master_public',artifact,sponsor,next_url:`${configuredWebUrl(c)}/p/${encodeURIComponent(ownerUsername)}`})
    }

    if(!currentUserId){
      return c.json({ok:true,state:'sponsored_master_login',artifact,sponsor,message:'Este es el llavero Master del patrocinador. Inicia sesión con el correo registrado para activarlo.',manage_url:null,login_url:`${configuredAppUrl(c)}/admin/sponsor/entry?public_code=${encodeURIComponent(publicCode)}`})
    }

    if(Number((row as any).sponsor_is_active)!==1||['revoked','suspended'].includes(artifactStatus)||String((row as any).sponsor_artifact_status)==='inactive')
      return c.json({ok:true,state:'blocked',artifact,sponsor,message:'Este Master no está disponible.'})
    const entryUrl=`${configuredAppUrl(c)}/admin/sponsor/entry?public_code=${encodeURIComponent(publicCode)}`
    if(!sponsorMembership){
      const user=await c.env.DB.prepare('SELECT email FROM users WHERE id=? LIMIT 1').bind(currentUserId).first()
      const accountEmail=String((user as any)?.email||'').trim().toLowerCase()
      const registeredEmail=String((row as any).sponsor_contact_email||'').trim().toLowerCase()
      const eligible=Boolean(registeredEmail&&accountEmail&&registeredEmail===accountEmail)
      return c.json({ok:true,state:'sponsored_master_login',artifact,sponsor,confirmation_required:eligible,message:eligible?'Confirma tu correo para activar este Master.':'Este Master debe activarse con el correo registrado por Super Admin.',manage_url:null,login_url:entryUrl})
    }
    const role=String((sponsorMembership as any)?.role||'viewer')
    if(role==='owner'){
      const profile=await c.env.DB.prepare("SELECT id,username,status FROM sponsored_profiles WHERE sponsor_id=? AND user_id=? AND profile_role='sponsor_owner' LIMIT 1").bind(sponsorId,currentUserId).first()
      if(!profile)return c.json({ok:true,state:'sponsored_master_login',artifact,sponsor,confirmation_required:true,message:'Confirma tu correo para preparar tu presentación Master.',manage_url:null,login_url:entryUrl})
      return c.json({ok:true,state:'sponsored_master',artifact,sponsor,message:'Master reconocido.',profile:{username:(profile as any)?.username||null,status:(profile as any)?.status||'draft'},manage_url:`${configuredAppUrl(c)}/admin/sponsored?sponsor_master=1`,sponsor_panel_url:`${configuredAppUrl(c)}/admin/sponsor`})
    }
    return c.json({ok:true,state:'sponsored_master',artifact,sponsor,message:`Este es el llavero Master · código ${publicCode}.`,manage_url:`${configuredAppUrl(c)}/admin/sponsor?master=${encodeURIComponent(publicCode)}`,login_url:null})
  }

  const sponsoredStatus=String((row as any).sponsor_artifact_status||'')
  const profileStatus=String((row as any).sponsored_profile_status||'')
  const username=String((row as any).username||'')
  const beneficiary=String((row as any).sponsored_user_id||(row as any).beneficiary_user_id||(row as any).owner_user_id||'')
  const resolvedProfileId=String((row as any).sponsored_profile_id_resolved||(row as any).sponsored_profile_id||'')

  // Authorized sponsor managers inspect their own physical stations before any beneficiary
  // redirect. This is read-only and must never consume an activation, even if already claimed.
  const sponsorRole=String((sponsorMembership as any)?.role||'')
  if(sponsorRole==='owner'||sponsorRole==='admin'){
    const inspectedStatus=resolvedProfileId||sponsoredStatus==='activated'||artifactStatus==='activated'?'activated':
      sponsoredStatus==='inactive'||['revoked','suspended'].includes(artifactStatus)?'inactive':'available'
    return c.json({ok:true,state:'sponsored_sponsor_inspection',artifact,sponsor,inspection_status:inspectedStatus,
      manage_url:`${configuredAppUrl(c)}/admin/sponsor?code=${encodeURIComponent(publicCode)}`})
  }

  // Treat a resolved profile association as activated even when legacy rows have
  // a stale sponsor_artifacts status. This avoids sending the owner back through
  // consent after the first successful claim. Once activated, commercial inactivity cannot remove or block the beneficiary public profile.
  if(resolvedProfileId||sponsoredStatus==='activated'||artifactStatus==='activated'){
    if(profileStatus==='published'&&username)return c.json({ok:true,state:'activated',artifact,sponsor,next_url:`${configuredWebUrl(c)}/p/${encodeURIComponent(username)}`})
    const isOwner=Boolean(currentUserId&&beneficiary&&currentUserId===beneficiary)
    const multiProfileOwner=Boolean(isOwner&&resolvedProfileId&&await sponsoredMultiProfileAccess(c,String(currentUserId||'')))
    const ownerPanelUrl=multiProfileOwner?`${configuredAppUrl(c)}/admin/sponsored?profile_id=${encodeURIComponent(resolvedProfileId)}`:`${configuredAppUrl(c)}/admin/sponsored`
    return c.json({ok:true,state:isOwner?'sponsored_draft_owner':'sponsored_draft',artifact,sponsor,message:isOwner?'Tu presentación patrocinada todavía está en construcción.':'Esta presentación todavía está en construcción.',next_url:isOwner?ownerPanelUrl:null,login_url:isOwner?null:`${configuredAppUrl(c)}/admin/sponsored/entry?public_code=${encodeURIComponent(publicCode)}`})
  }

  if(sponsoredStatus==='inactive')return c.json({ok:true,state:'blocked',artifact,sponsor,message:'Este producto patrocinado está inactivo.'})
  if(Number((row as any).sponsor_is_active)!==1)return c.json({ok:true,state:'blocked',artifact,sponsor,message:'Este patrocinio no está habilitado para nuevas activaciones.'})
  if(!['available','unassigned'].includes(artifactStatus)||(row as any).owner_user_id)return c.json({ok:true,state:'unavailable',artifact,sponsor,message:'Este producto patrocinado ya no está disponible para activación.'})

  const activation=await c.env.DB.prepare(`SELECT id FROM artifact_activation_codes WHERE artifact_id=? AND status='active' AND (expires_at IS NULL OR expires_at>datetime('now')) ORDER BY created_at DESC,id DESC LIMIT 1`).bind(artifactId).first()
  if(!activation)return c.json({ok:true,state:'not_ready',artifact,sponsor,message:'Este producto patrocinado todavía no está habilitado para activación.'})
  return c.json({ok:true,state:'sponsored_pending_activation',artifact,sponsor,message:'Impulsamos tu crecimiento digital. Activa ahora tu llavero y personaliza tu presentación.',next_url:`${configuredAppUrl(c)}/admin/sponsored/activate?public_code=${encodeURIComponent(publicCode)}`})
})

/** Only an explicit authenticated action may grant a new Master membership. */
app.post('/api/v1/me/sponsored/master-claim',async(c:any)=>{
  const userId=await sessionUserId(c)
  if(!userId)return c.json({ok:false,error:'Unauthorized'},401)
  const body=await c.req.json().catch(()=>({}))
  const code=String(body?.public_code||'').trim().toUpperCase()
  if(!/^[A-Z2-9]{8,24}$/.test(code))return c.json({ok:false,error:'Enlace Master inválido.'},422)
  const user=await c.env.DB.prepare('SELECT email FROM users WHERE id=? LIMIT 1').bind(userId).first()
  const email=String((user as any)?.email||'').trim().toLowerCase()
  if(!confirmedIdentity(body,email))return c.json({ok:false,error:'El correo confirmado no coincide con la sesión.'},403)
  const master=await c.env.DB.prepare(`SELECT a.id,sa.sponsor_id,st.contact_email FROM sponsor_artifacts sa JOIN intap_artifacts a ON a.id=sa.artifact_id JOIN sponsor_tenants st ON st.id=sa.sponsor_id
    WHERE a.public_code=? AND st.master_artifact_id=a.id AND sa.artifact_role='master' AND st.is_active=1 AND sa.status<>'inactive' AND a.status NOT IN ('revoked','suspended') LIMIT 1`).bind(code).first()
  if(!master)return c.json({ok:false,error:'Master no disponible.'},409)
  const sponsorId=String((master as any).sponsor_id||'')
  const membership=await c.env.DB.prepare("SELECT role,status FROM sponsor_members WHERE sponsor_id=? AND user_id=? LIMIT 1").bind(sponsorId,userId).first()
  const multi=await sponsoredMultiProfileAccess(c,userId)
  const artifactId=String((master as any).id||'')
  if (await commerciallyBlocked(c.env, 'kawlink', artifactId, 'id', true)) return c.json(commercialBlock, 409)
  if(membership){
    if((membership as any).role!=='owner'||(membership as any).status!=='active')return c.json({ok:false,error:'Tu membresía no autoriza activar este Master.'},403)
  }else{
    const authority=await sponsoredClaimAuthority(c,userId,body,multi)
    if(!authority.ok)return c.json({ok:false,error:authority.error,code:authority.code},authority.status as 403|409|422)
    if(String((master as any).contact_email||'').trim().toLowerCase()!==email)return c.json({ok:false,error:'Utiliza el correo registrado para este patrocinador.'},403)
    // No replacement of an existing owner; validate current tenant/email/device again in the write.
    try {
      await c.env.DB.batch([
        ...commercialClaimGuard(c.env, 'kawlink', artifactId),
        c.env.DB.prepare(`INSERT INTO sponsor_members(sponsor_id,user_id,role,status)
      SELECT ?,?,'owner','active' WHERE NOT EXISTS(SELECT 1 FROM sponsor_members WHERE sponsor_id=? AND role='owner' AND status='active')
      AND EXISTS(SELECT 1 FROM sponsor_tenants st JOIN sponsor_artifacts sa ON sa.sponsor_id=st.id JOIN intap_artifacts a ON a.id=sa.artifact_id
        WHERE st.id=? AND st.master_artifact_id=a.id AND st.is_active=1 AND LOWER(TRIM(st.contact_email))=? AND a.public_code=? AND sa.artifact_role='master' AND sa.status<>'inactive' AND a.status NOT IN ('revoked','suspended'))
      ON CONFLICT(sponsor_id,user_id) DO NOTHING`).bind(sponsorId,userId,sponsorId,sponsorId,email,code),
      ])
    } catch (error) {
      console.error('[sponsored/master-claim] rejected', error)
      return c.json({ok:false,error:'El estado del Master cambió durante la activación.'},409)
    }
  }
  const owner=await c.env.DB.prepare("SELECT 1 FROM sponsor_members WHERE sponsor_id=? AND user_id=? AND role='owner' AND status='active' LIMIT 1").bind(sponsorId,userId).first()
  if(!owner)return c.json({ok:false,error:'No se pudo acreditar la propiedad del Master. Contacta a Super Admin.'},409)
  const profile=await ensureSponsorOwnerProfileBase(c,sponsorId,userId)
  if(!profile)return c.json({ok:false,error:'No se pudo preparar el perfil Master. Verifica tu acceso antes de reintentar.'},409)
  return c.json({ok:true,data:{next_url:multi?'/admin/accounts':'/admin/sponsor'}},201)
})

export default app