// New sponsored claims only. Identity is derived from the authenticated session.
export async function sponsoredClaimAuthority(c:any,userId:string,body:any,multiProfileAllowed:boolean){
  const user=await c.env.DB.prepare('SELECT email FROM users WHERE id=? LIMIT 1').bind(userId).first()
  const email=String((user as any)?.email||'').trim().toLowerCase()
  if(body?.confirm_account!==true)return {ok:false,status:422 as const,code:'sponsored_confirmation_required',error:'Confirma expresamente el correo antes de activar.'}
  if(!email||typeof body?.confirm_email!=='string'||body.confirm_email.trim().toLowerCase()!==email)return {ok:false,status:403 as const,code:'sponsored_account_mismatch',error:'La sesión no corresponde al correo confirmado. Vuelve a verificar tu cuenta.'}
  // Interim safeguard: ordinary Link accounts must not silently acquire a
  // new sponsored dashboard that takes precedence over their existing home.
  // Special multicuenta retains its existing server-authorized exception.
  if(!multiProfileAllowed){
    const link=await c.env.DB.prepare('SELECT id FROM profiles WHERE user_id=? LIMIT 1').bind(userId).first()
    if(link)return {ok:false,status:409 as const,code:'sponsored_existing_link',error:'Este correo ya administra una presentación Link. Usa otro correo para activar el patrocinado sin sustituir tu acceso habitual.'}
    const medical=await c.env.DB.prepare('SELECT id FROM medical_profiles WHERE user_id=? LIMIT 1').bind(userId).first()
    if(medical)return {ok:false,status:409 as const,code:'sponsored_existing_medical',error:'Este correo ya administra una presentación KawMed. Usa otro correo para activar el patrocinado.'}
  }
  return {ok:true,status:200 as const,code:'',error:''}
}
