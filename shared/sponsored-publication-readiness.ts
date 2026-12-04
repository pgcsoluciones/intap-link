import {FREE_PROFILE_STARTER_CONTENT} from './free-profile-starter-content'

export type SponsoredMissingModule='identity'|'contact'|'starter'
export type SponsoredPublicationMissing={code:'usuario'|'nombre'|'especialización'|'qué hacemos'|'contacto';label:string;module:SponsoredMissingModule}
type Profile=Record<string,unknown>
const text=(value:unknown)=>typeof value==='string'?value.trim():''
const normalize=(value:unknown)=>text(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const placeholderNames=new Set(['Tu nombre o negocio','Tu nombre','Nombre del negocio','Nombre de tu negocio','Tu nombre o empresa'].map(normalize))
const starterDescriptions=new Set(Object.values(FREE_PROFILE_STARTER_CONTENT).map(pack=>normalize(pack.bio)))
export function sponsoredMissingFields(data:Profile|null|undefined):SponsoredPublicationMissing[]{
  if(!data)return []
  const result:SponsoredPublicationMissing[]=[]
  const username=text(data.username)
  const name=normalize(data.business_name)
  if(!/^[a-z0-9][a-z0-9-]{2,29}$/.test(username))result.push({code:'usuario',label:'Nombre de usuario',module:'starter'})
  if(!name||placeholderNames.has(name))result.push({code:'nombre',label:'Nombre real de la persona o negocio',module:'identity'})
  // Master takes its verified tenant identity from the existing seed; retain its original optional specialization/bio contract.
  if(data.profile_role!=='sponsor_owner'){
    if(!normalize(data.specialization))result.push({code:'especialización',label:'Actividad o especialización',module:'identity'})
    const description=normalize(data.what_we_do)
    if(!description||starterDescriptions.has(description))result.push({code:'qué hacemos',label:'Descripción propia de tu actividad (reemplaza el ejemplo)',module:'identity'})
  }
  if(!text(data.whatsapp)&&!text(data.phone))result.push({code:'contacto',label:'Datos de contacto (WhatsApp o teléfono)',module:'contact'})
  return result
}
