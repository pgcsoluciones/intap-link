export type SponsoredMissingModule='identity'|'contact'|'starter'
export function sponsoredMissingFields(data:Record<string,unknown>|null|undefined){
  if(!data)return []
  const present=(key:string)=>Boolean(String(data[key]??'').trim())
  const result:Array<{label:string;module:SponsoredMissingModule}>=[]
  if(!present('username'))result.push({label:'Nombre de usuario',module:'starter'})
  if(!present('business_name'))result.push({label:'Nombre o empresa',module:'identity'})
  if(data.profile_role!=='sponsor_owner'){
    if(!present('specialization'))result.push({label:'Especialización o cargo',module:'identity'})
    if(!present('what_we_do'))result.push({label:'Descripción de tu actividad',module:'identity'})
  }
  if(!present('whatsapp')&&!present('phone'))result.push({label:'Datos de contacto (WhatsApp o teléfono)',module:'contact'})
  return result
}
