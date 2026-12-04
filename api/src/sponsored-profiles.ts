import { registerSponsorInventoryPage } from './sponsor-inventory-page'
import app from './index'
import './sponsored-consent-claim'
import { cookieNames } from './lib/cookies'
import { requireSuperAdmin } from './lib/admin-auth'
import { ensureSponsorOwnerProfileBase } from './sponsored-owner-profile-seed'
import { resolveOwnedSponsoredProfile, sponsoredProfileScope } from './sponsored-profile-scope'
import { resolveSponsorMembership } from './sponsored-multiprofile-access'
import {sponsoredMissingFields} from '../../shared/sponsored-publication-readiness'

const USERNAME_RE = /^[a-z0-9][a-z0-9-]{2,29}$/
const RESERVED_USERNAMES = new Set(['admin','api','app','www','superadmin','support','demo','med','p','l'])

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
function parseCookie(header: string, name: string): string | null { const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); const match=header.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`)); return match?decodeURIComponent(match[1]):null }
async function sessionUserId(c:any){const raw=parseCookie(c.req.header('Cookie')||'',cookieNames(c.env).session);if(!raw)return null;const row=await c.env.DB.prepare(`SELECT user_id FROM auth_sessions WHERE session_hash=? AND expires_at>datetime('now') AND revoked_at IS NULL LIMIT 1`).bind(await sha256Hex(raw)).first();return row?String((row as any).user_id||''):null}
async function requireUser(c:any,next:any){const userId=await sessionUserId(c);if(!userId)return c.json({ok:false,error:'Unauthorized'},401);c.set('userId',userId);await next()}
function cleanText(value:unknown,max=500){return String(value??'').trim().slice(0,max)}
function cleanUsername(value:unknown){return String(value??'').trim().toLowerCase().replace(/\s+/g,'-').replace(/[^a-z0-9-]/g,'').replace(/-+/g,'-').replace(/^-|-$/g,'')}
const RD_AREA_CODES=/^(809|829|849)/
function normalizeContactNumber(value:unknown){const input=String(value??'').trim();if(!input)return'';const hadPlus=input.startsWith('+');const digits=input.replace(/\D/g,'');if(digits.length===10&&RD_AREA_CODES.test(digits))return`+1${digits}`;if(digits.length===11&&digits.startsWith('1')&&RD_AREA_CODES.test(digits.slice(1)))return`+${digits}`;if(hadPlus&&digits.length>=7&&digits.length<=15)return`+${digits}`;return digits.length>=7&&digits.length<=15?digits:input.slice(0,40)}
function jsonArray(value:unknown,maxItems:number){return JSON.stringify((Array.isArray(value)?value:[]).slice(0,maxItems))}
function publicSponsoredProfile(row:any){const parse=(v:any)=>{try{const p=JSON.parse(String(v||'[]'));return Array.isArray(p)?p:[]}catch{return[]}};return {id:row.id,username:row.username,business_name:row.business_name,specialization:row.specialization,what_we_do:row.what_we_do,avatar_url:row.avatar_url,hero_url:row.hero_url,map_url:row.map_url,show_avatar:Number(row.show_avatar)===1,cover_variant:row.cover_variant||'standard',phone:normalizeContactNumber(row.phone),whatsapp:normalizeContactNumber(row.whatsapp),email:row.email,quote_email:row.quote_email,quote_email_source:row.quote_email_source,instagram:row.instagram,address:row.address,schedule:parse(row.schedule_json),gallery:parse(row.gallery_json),gallery_title:row.gallery_title||'Catálogo',palette_id:row.palette_id||'blue',status:row.status,quote_button_visible:Number(row.quote_button_visible??1)===1,appointment_button_visible:Number(row.appointment_button_visible??0)===1,modules:parse(row.modules_json),sponsor:{id:row.sponsor_id,name:row.sponsor_name,type:row.sponsor_type,logo_url:row.sponsor_logo_url,banner_title:row.banner_title||'Impulsado por',banner_image_url:row.banner_image_url,banner_cta_label:row.banner_cta_label||'Conocer más',banner_cta_type:row.banner_cta_type||'none',banner_cta_value:row.banner_cta_value,whatsapp_message_template:row.whatsapp_message_template,website_url:row.sponsor_website_url,contact_whatsapp:normalizeContactNumber(row.sponsor_contact_whatsapp)}}}
const SPONSORED_SELECT=`SELECT sp.*,COALESCE(NULLIF(TRIM(sp.email),''),NULLIF(TRIM(pc.email),''),NULLIF(TRIM(u.email),'')) AS quote_email,CASE WHEN NULLIF(TRIM(sp.email),'') IS NOT NULL THEN 'sponsored' WHEN NULLIF(TRIM(pc.email),'') IS NOT NULL THEN 'contact' WHEN NULLIF(TRIM(u.email),'') IS NOT NULL THEN 'account' ELSE 'none' END AS quote_email_source,st.name AS sponsor_name,st.sponsor_type,st.logo_url AS sponsor_logo_url,st.banner_title,st.banner_image_url,st.banner_cta_label,st.banner_cta_type,st.banner_cta_value,st.whatsapp_message_template,st.website_url AS sponsor_website_url,st.contact_whatsapp AS sponsor_contact_whatsapp FROM sponsored_profiles sp JOIN sponsor_tenants st ON st.id=sp.sponsor_id LEFT JOIN users u ON u.id=sp.user_id LEFT JOIN profiles p ON p.user_id=sp.user_id LEFT JOIN profile_contact pc ON pc.profile_id=p.id`

app.get('/api/v1/me/sponsored-profile',requireUser,async(c:any)=>{
  const userId=String(c.get('userId')||'');const scope=sponsoredProfileScope(c)
  if(scope==='master'){
    const membership=await resolveSponsorMembership(c,userId)
    if(membership)await ensureSponsorOwnerProfileBase(c,String((membership as any).sponsor_id),userId)
  }
  const owned=await resolveOwnedSponsoredProfile(c,userId,scope)
  if(!owned)return c.json({ok:true,data:null})
  const row=await c.env.DB.prepare(`${SPONSORED_SELECT} WHERE sp.id=? LIMIT 1`).bind(String((owned as any).id)).first()
  return c.json({ok:true,data:row?{...publicSponsoredProfile(row),profile_role:(row as any).profile_role==='sponsor_owner'?'sponsor_owner':'beneficiary'}:null})
})

// Claim is registered only by sponsored-consent-claim.ts; do not register a legacy bypass.

app.patch('/api/v1/me/sponsored-profile',requireUser,async(c:any)=>{const userId=String(c.get('userId')||'');const current=await resolveOwnedSponsoredProfile(c,userId,sponsoredProfileScope(c));if(!current)return c.json({ok:false,error:'No tienes un perfil patrocinado.'},404);const body=await c.req.json().catch(()=>({}));const currentUsername=cleanUsername((current as any).username);const requestedUsername=body.username!==undefined?cleanUsername(body.username):currentUsername;if(!currentUsername){if(!requestedUsername||!USERNAME_RE.test(requestedUsername)||RESERVED_USERNAMES.has(requestedUsername))return c.json({ok:false,error:'Primero elige un usuario válido de 3 a 30 caracteres.'},422);const keys=Object.keys(body||{}).filter(k=>k!=='username');if(keys.length)return c.json({ok:false,error:'Primero debes guardar tu usuario antes de editar las demás secciones.',code:'username_required'},422)}if(requestedUsername&&requestedUsername!==currentUsername){if(!USERNAME_RE.test(requestedUsername)||RESERVED_USERNAMES.has(requestedUsername))return c.json({ok:false,error:'Usuario no válido.'},422);const exists=await c.env.DB.prepare(`SELECT id FROM sponsored_profiles WHERE username=? AND id<>? LIMIT 1`).bind(requestedUsername,String((current as any).id)).first();if(exists)return c.json({ok:false,error:'Ese usuario ya está ocupado.'},409)}const next={username:requestedUsername||null,business_name:body.business_name!==undefined?cleanText(body.business_name,100):(current as any).business_name,specialization:body.specialization!==undefined?cleanText(body.specialization,100):(current as any).specialization,what_we_do:body.what_we_do!==undefined?cleanText(body.what_we_do,240):(current as any).what_we_do,avatar_url:body.avatar_url!==undefined?cleanText(body.avatar_url,800):(current as any).avatar_url,hero_url:body.hero_url!==undefined?cleanText(body.hero_url,800):(current as any).hero_url,map_url:body.map_url!==undefined?cleanText(body.map_url,1000):(current as any).map_url,show_avatar:body.show_avatar!==undefined?(body.show_avatar?1:0):Number((current as any).show_avatar??1),phone:body.phone!==undefined?normalizeContactNumber(body.phone):(current as any).phone,whatsapp:body.whatsapp!==undefined?normalizeContactNumber(body.whatsapp):(current as any).whatsapp,email:body.email!==undefined?cleanText(body.email,160).toLowerCase():(current as any).email,instagram:body.instagram!==undefined?cleanText(body.instagram,160):(current as any).instagram,address:body.address!==undefined?cleanText(body.address,180):(current as any).address,schedule_json:body.schedule!==undefined?jsonArray(body.schedule,7):String((current as any).schedule_json||'[]'),gallery_json:body.gallery!==undefined?jsonArray(body.gallery,10):String((current as any).gallery_json||'[]'),gallery_title:body.gallery_title!==undefined?cleanText(body.gallery_title,40)||'Catálogo':(current as any).gallery_title,palette_id:body.palette_id!==undefined?cleanText(body.palette_id,24)||'blue':(current as any).palette_id,quote_button_visible:body.quote_button_visible!==undefined?(body.quote_button_visible?1:0):Number((current as any).quote_button_visible??1),appointment_button_visible:body.appointment_button_visible!==undefined?(body.appointment_button_visible?1:0):Number((current as any).appointment_button_visible??0)};if(!next.quote_button_visible&&!next.appointment_button_visible)return c.json({ok:false,error:'Debes mantener visible al menos Cotizar / información o Agendar.'},422);if(next.appointment_button_visible){const agenda=await c.env.DB.prepare(`SELECT enabled FROM appointment_settings WHERE subject_type='sponsored' AND subject_id=? LIMIT 1`).bind(String((current as any).id)).first();if(Number((agenda as any)?.enabled||0)!==1)return c.json({ok:false,error:'Activa primero el módulo Agenda antes de mostrar el botón Agendar.'},422)}await c.env.DB.prepare(`UPDATE sponsored_profiles SET username=?,business_name=?,specialization=?,what_we_do=?,avatar_url=?,hero_url=?,map_url=?,show_avatar=?,phone=?,whatsapp=?,email=?,instagram=?,address=?,schedule_json=?,gallery_json=?,gallery_title=?,palette_id=?,quote_button_visible=?,appointment_button_visible=?,updated_at=datetime('now') WHERE id=?`).bind(next.username,next.business_name,next.specialization,next.what_we_do,next.avatar_url,next.hero_url,next.map_url,next.show_avatar,next.phone,next.whatsapp,next.email,next.instagram,next.address,next.schedule_json,next.gallery_json,next.gallery_title,next.palette_id,next.quote_button_visible,next.appointment_button_visible,String((current as any).id)).run();return c.json({ok:true})})

app.post('/api/v1/me/sponsored-profile/publish',requireUser,async(c:any)=>{
  const row=await resolveOwnedSponsoredProfile(c,String(c.get('userId')||''),sponsoredProfileScope(c))
  if(!row)return c.json({ok:false,error:'No tienes un perfil patrocinado.'},404)
  const missing=sponsoredMissingFields(row as Record<string,unknown>).map(item=>item.code)
  if(missing.length)return c.json({ok:false,error:'Completa los datos requeridos antes de publicar.',missing},422)
  // Compare-and-set the validated persisted identity/contact fields, so a concurrent edit cannot publish a different revision.
  const result=await c.env.DB.prepare(`UPDATE sponsored_profiles SET status='published',published_at=COALESCE(published_at,datetime('now')),updated_at=datetime('now') WHERE id=? AND username IS ? AND business_name IS ? AND specialization IS ? AND what_we_do IS ? AND whatsapp IS ? AND phone IS ? AND profile_role IS ?`).bind(String((row as any).id),(row as any).username??null,(row as any).business_name??null,(row as any).specialization??null,(row as any).what_we_do??null,(row as any).whatsapp??null,(row as any).phone??null,(row as any).profile_role??null).run()
  if(Number(result?.meta?.changes||0)!==1)return c.json({ok:false,error:'Los datos cambiaron. Revisa y confirma de nuevo la publicación.'},409)
  return c.json({ok:true,data:{public_path:`/p/${encodeURIComponent(String((row as any).username))}`}})
})
app.post('/api/v1/me/sponsored-profile/unpublish',requireUser,async(c:any)=>{const row=await resolveOwnedSponsoredProfile(c,String(c.get('userId')||''),sponsoredProfileScope(c));if(!row)return c.json({ok:false,error:'No tienes un perfil patrocinado.'},404);await c.env.DB.prepare(`UPDATE sponsored_profiles SET status='draft',updated_at=datetime('now') WHERE id=?`).bind(String((row as any).id)).run();return c.json({ok:true})})

app.get('/api/v1/superadmin/sponsors/:id/artifacts',requireSuperAdmin('viewer'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'')
  const sponsor=await c.env.DB.prepare(`SELECT id FROM sponsor_tenants WHERE id=? LIMIT 1`).bind(sponsorId).first()
  if(!sponsor)return c.json({ok:false,error:'Patrocinador no encontrado.'},404)

  const rawPage=Math.floor(Number(c.req.query('page')||1))
  const rawPageSize=Math.floor(Number(c.req.query('page_size')||10))
  const page=Number.isFinite(rawPage)&&rawPage>0?rawPage:1
  const pageSize=Number.isFinite(rawPageSize)?Math.max(5,Math.min(50,rawPageSize)):10
  const offset=(page-1)*pageSize
  const q=cleanText(c.req.query('q')||'',80).toUpperCase()
  const status=cleanText(c.req.query('status')||'',24)
  const role=cleanText(c.req.query('role')||'',24)

  const where:string[]=['sa.sponsor_id=?']
  const binds:any[]=[sponsorId]
  if(q){where.push(`(UPPER(a.public_code) LIKE ? OR UPPER(COALESCE(di.display_code,'')) LIKE ? OR UPPER(COALESCE(b.name,'')) LIKE ? OR UPPER(COALESCE(sp.business_name,'')) LIKE ? OR UPPER(COALESCE(sp.username,'')) LIKE ? OR UPPER(COALESCE(u.email,'')) LIKE ?)`);const like=`%${q}%`;binds.push(like,like,like,like,like,like)}
  if(status&&['available','activated','inactive'].includes(status)){where.push('sa.status=?');binds.push(status)}
  if(role&&['master','beneficiary'].includes(role)){where.push('sa.artifact_role=?');binds.push(role)}
  const whereSql=where.join(' AND ')

  const totalRow=await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM sponsor_artifacts sa JOIN intap_artifacts a ON a.id=sa.artifact_id LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id LEFT JOIN sponsored_profiles sp ON sp.id=sa.sponsored_profile_id LEFT JOIN users u ON u.id=COALESCE(sp.user_id,sa.beneficiary_user_id) LEFT JOIN sponsor_batches b ON b.id=sa.batch_id WHERE ${whereSql}`).bind(...binds).first()
  const total=Number((totalRow as any)?.total||0)
  const pages=Math.max(1,Math.ceil(total/pageSize))
  const safePage=Math.min(page,pages)
  const safeOffset=(safePage-1)*pageSize

  const result=await c.env.DB.prepare(`SELECT
    a.public_code,di.display_code,a.product_type,a.status AS artifact_status,
    sa.status,sa.artifact_role,sa.banner_enabled,sa.activated_at,sa.created_at,
    sp.username,sp.business_name,u.email AS email,sp.status AS profile_status,
    b.name AS batch_name,b.city,b.zone
    FROM sponsor_artifacts sa
    JOIN intap_artifacts a ON a.id=sa.artifact_id
    LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id
    LEFT JOIN sponsored_profiles sp ON sp.id=sa.sponsored_profile_id
    LEFT JOIN users u ON u.id=COALESCE(sp.user_id,sa.beneficiary_user_id)
    LEFT JOIN sponsor_batches b ON b.id=sa.batch_id
    WHERE ${whereSql}
    ORDER BY sa.created_at DESC
    LIMIT ? OFFSET ?`).bind(...binds,pageSize,safeOffset).all()

  const web=String(c.env.WEB_URL||'https://intaprd.com').replace(/\/$/,'')
  const rows=(result.results||[]).map((row:any)=>({...row,public_url:`${web}/l/${encodeURIComponent(String(row.public_code||''))}`}))
  return c.json({ok:true,data:rows,pagination:{page:safePage,page_size:pageSize,total,pages}})
})

app.patch('/api/v1/superadmin/sponsors/:id/artifacts/:code/banner',requireSuperAdmin('super_admin'),async(c:any)=>{
  const sponsorId=String(c.req.param('id')||'')
  const publicCode=cleanText(c.req.param('code')||'',64).toUpperCase()
  const body=await c.req.json().catch(()=>({}))
  if(typeof body.enabled!=='boolean')return c.json({ok:false,error:'Estado del cintillo requerido.'},422)
  const row=await c.env.DB.prepare(`SELECT sa.artifact_id FROM sponsor_artifacts sa JOIN intap_artifacts a ON a.id=sa.artifact_id WHERE sa.sponsor_id=? AND a.public_code=? LIMIT 1`).bind(sponsorId,publicCode).first()
  if(!row)return c.json({ok:false,error:'Código patrocinado no encontrado.'},404)
  await c.env.DB.prepare(`UPDATE sponsor_artifacts SET banner_enabled=? WHERE sponsor_id=? AND artifact_id=?`).bind(body.enabled?1:0,sponsorId,String((row as any).artifact_id)).run()
  return c.json({ok:true,data:{public_code:publicCode,banner_enabled:body.enabled?1:0}})
})
app.get('/api/v1/sponsor/me',requireUser,async(c:any)=>{const userId=String(c.get('userId')||'');const membership=await resolveSponsorMembership(c,userId);const tenant=membership?await c.env.DB.prepare(`SELECT st.*,sm.role FROM sponsor_members sm JOIN sponsor_tenants st ON st.id=sm.sponsor_id WHERE sm.user_id=? AND sm.sponsor_id=? AND sm.status='active' AND st.is_active=1 LIMIT 1`).bind(userId,String((membership as any).sponsor_id)).first():null;if(tenant&&String((tenant as any).role||'')==='owner')await ensureSponsorOwnerProfileBase(c,String((tenant as any).id),userId);return c.json({ok:true,data:tenant||null})})
app.get('/api/v1/sponsor/artifacts',requireUser,async(c:any)=>{const membership=await resolveSponsorMembership(c,String(c.get('userId')||''));if(!membership)return c.json({ok:false,error:'No tienes acceso a un patrocinador.'},403);const result=await c.env.DB.prepare(`SELECT a.public_code,di.display_code,a.product_type,sa.status,sa.artifact_role,sa.activated_at,sp.username,sp.business_name,COALESCE(NULLIF(sp.email,''),u.email) AS email,sp.phone AS business_phone,sp.whatsapp AS business_whatsapp,sp.status AS profile_status,b.name AS batch_name,b.city,b.zone FROM sponsor_artifacts sa JOIN intap_artifacts a ON a.id=sa.artifact_id LEFT JOIN artifact_display_identifiers di ON di.artifact_id=a.id LEFT JOIN sponsored_profiles sp ON sp.id=COALESCE(sa.sponsored_profile_id,(SELECT x.id FROM sponsored_profiles x WHERE x.artifact_id=a.id ORDER BY x.created_at DESC LIMIT 1)) LEFT JOIN users u ON u.id=COALESCE(sp.user_id,sa.beneficiary_user_id) LEFT JOIN sponsor_batches b ON b.id=sa.batch_id WHERE sa.sponsor_id=? ORDER BY sa.created_at DESC`).bind(String((membership as any).sponsor_id)).all();return c.json({ok:true,data:result.results||[]})})
app.patch('/api/v1/sponsor/settings',requireUser,async(c:any)=>{const membership=await resolveSponsorMembership(c,String(c.get('userId')||''));if(!membership||!['owner','admin'].includes(String((membership as any).role)))return c.json({ok:false,error:'No tienes permiso para editar el patrocinio.'},403);const body=await c.req.json().catch(()=>({}));await c.env.DB.prepare(`UPDATE sponsor_tenants SET logo_url=?,banner_title=?,banner_image_url=?,banner_cta_label=?,banner_cta_type=?,banner_cta_value=?,whatsapp_message_template=?,contact_whatsapp=?,website_url=?,updated_at=datetime('now') WHERE id=?`).bind(cleanText(body.logo_url,800),cleanText(body.banner_title,80)||'Impulsado por',cleanText(body.banner_image_url,800),cleanText(body.banner_cta_label,60)||'Conocer más',['beneficiary_whatsapp','sponsor_whatsapp','sponsor_url','none'].includes(String(body.banner_cta_type))?String(body.banner_cta_type):'none',cleanText(body.banner_cta_value,800),cleanText(body.whatsapp_message_template,240)||'Hola, me interesa saber más sobre estos productos.',normalizeContactNumber(body.contact_whatsapp),cleanText(body.website_url,800),String((membership as any).sponsor_id)).run();return c.json({ok:true})})

app.get('/api/v1/superadmin/sponsors',requireSuperAdmin('viewer'),async(c:any)=>{const result=await c.env.DB.prepare(`SELECT st.*, COALESCE((SELECT sbl.max_accounts FROM sponsor_bank_limits sbl WHERE sbl.sponsor_id=st.id LIMIT 1),3) AS bank_account_limit,(SELECT COUNT(*) FROM sponsor_artifacts sa WHERE sa.sponsor_id=st.id) AS products_total,(SELECT COUNT(*) FROM sponsor_artifacts sa WHERE sa.sponsor_id=st.id AND sa.status='activated') AS products_activated,(SELECT COUNT(*) FROM sponsored_profiles sp WHERE sp.sponsor_id=st.id AND sp.status='published') AS profiles_published FROM sponsor_tenants st ORDER BY st.created_at DESC`).all();return c.json({ok:true,data:result.results||[]})})
app.post('/api/v1/superadmin/sponsors',requireSuperAdmin('super_admin'),async(c:any)=>{const body=await c.req.json().catch(()=>({}));const name=cleanText(body.name,120);const slug=cleanUsername(body.slug||name);const sponsorType=body.sponsor_type==='brand'?'brand':'merchant';if(!name||!slug)return c.json({ok:false,error:'Nombre y slug son requeridos.'},422);const id=crypto.randomUUID();await c.env.DB.prepare(`INSERT INTO sponsor_tenants (id,name,slug,sponsor_type,logo_url,contact_email,contact_whatsapp,website_url,created_by_admin_user_id) VALUES (?,?,?,?,?,?,?,?,?)`).bind(id,name,slug,sponsorType,cleanText(body.logo_url,800),cleanText(body.contact_email,160),normalizeContactNumber(body.contact_whatsapp),cleanText(body.website_url,800),String(c.get('adminUserId')||'')).run();if(body.owner_user_id)await c.env.DB.prepare(`INSERT OR IGNORE INTO sponsor_members (sponsor_id,user_id,role,status) VALUES (?,?,'owner','active')`).bind(id,cleanText(body.owner_user_id,100)).run();return c.json({ok:true,data:{id}},201)})
app.patch('/api/v1/superadmin/sponsors/:id',requireSuperAdmin('super_admin'),async(c:any)=>{const id=c.req.param('id');const body=await c.req.json().catch(()=>({}));const bankAccountLimit=Math.min(5,Math.max(2,Math.floor(Number(body.bank_account_limit||3))));await c.env.DB.batch([c.env.DB.prepare(`UPDATE sponsor_tenants SET name=?,sponsor_type=?,logo_url=?,contact_email=?,contact_whatsapp=?,website_url=?,is_active=?,updated_at=datetime('now') WHERE id=?`).bind(cleanText(body.name,120),body.sponsor_type==='brand'?'brand':'merchant',cleanText(body.logo_url,800),cleanText(body.contact_email,160),cleanText(body.contact_whatsapp,40),cleanText(body.website_url,800),body.is_active===false?0:1,id),c.env.DB.prepare(`INSERT INTO sponsor_bank_limits(sponsor_id,max_accounts,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(sponsor_id) DO UPDATE SET max_accounts=excluded.max_accounts,updated_at=datetime('now')`).bind(id,bankAccountLimit)]);return c.json({ok:true,data:{bank_account_limit:bankAccountLimit}})})
app.post('/api/v1/superadmin/sponsors/:id/assign-artifacts',requireSuperAdmin('super_admin'),async(c:any)=>{const sponsorId=c.req.param('id');const body=await c.req.json().catch(()=>({}));const publicCodes=Array.isArray(body.public_codes)?body.public_codes.map((v:any)=>cleanText(v,64).toUpperCase()).filter(Boolean):[];if(!publicCodes.length)return c.json({ok:false,error:'Agrega al menos un código de producto.'},422);const batchId=crypto.randomUUID();const batchName=cleanText(body.batch_name,100)||`Lote ${new Date().toISOString().slice(0,10)}`;await c.env.DB.prepare(`INSERT INTO sponsor_batches (id,sponsor_id,name,quantity,city,zone,notes) VALUES (?,?,?,?,?,?,?)`).bind(batchId,sponsorId,batchName,publicCodes.length,cleanText(body.city,80),cleanText(body.zone,80),cleanText(body.notes,240)).run();let assigned=0;for(const code of publicCodes){const artifact=await c.env.DB.prepare(`SELECT id,status,owner_user_id FROM intap_artifacts WHERE public_code=? LIMIT 1`).bind(code).first();if(!artifact||(artifact as any).owner_user_id||!['available','unassigned'].includes(String((artifact as any).status||'')))continue;await c.env.DB.prepare(`INSERT OR IGNORE INTO sponsor_artifacts (sponsor_id,artifact_id,batch_id,status,artifact_role) VALUES (?,?,?,'available','beneficiary')`).bind(sponsorId,String((artifact as any).id),batchId).run();assigned++}return c.json({ok:true,data:{batch_id:batchId,requested:publicCodes.length,assigned}})})
app.post('/api/v1/superadmin/sponsors/:id/master-artifact',requireSuperAdmin('super_admin'),async(c:any)=>{const sponsorId=c.req.param('id');const body=await c.req.json().catch(()=>({}));const code=cleanText(body.public_code,64).toUpperCase();const artifact=await c.env.DB.prepare(`SELECT id,status,owner_user_id FROM intap_artifacts WHERE public_code=? LIMIT 1`).bind(code).first();if(!artifact)return c.json({ok:false,error:'Producto no encontrado.'},404);const artifactId=String((artifact as any).id);await c.env.DB.batch([c.env.DB.prepare(`INSERT OR REPLACE INTO sponsor_artifacts (sponsor_id,artifact_id,status,artifact_role) VALUES (?,?,'available','master')`).bind(sponsorId,artifactId),c.env.DB.prepare(`UPDATE sponsor_tenants SET master_artifact_id=?,updated_at=datetime('now') WHERE id=?`).bind(artifactId,sponsorId)]);return c.json({ok:true})})
app.patch('/api/v1/superadmin/sponsors/:id/modules',requireSuperAdmin('super_admin'),async(c:any)=>{const sponsorId=c.req.param('id');const body=await c.req.json().catch(()=>({}));const modules=Array.isArray(body.modules)?body.modules:[];for(const item of modules){const code=cleanText(item?.code,80);if(!code)continue;await c.env.DB.prepare(`INSERT INTO sponsor_module_grants (sponsor_id,module_code,enabled,updated_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(sponsor_id,module_code) DO UPDATE SET enabled=excluded.enabled,updated_at=datetime('now')`).bind(sponsorId,code,item?.enabled===false?0:1).run()}return c.json({ok:true})})

export default app
registerSponsorInventoryPage(app,requireUser)
