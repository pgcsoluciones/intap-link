export type ActivationLink={kind:'physical'|'medical'|'medical_master'|'trial';identifier:string;target:string}
const product=/^[A-Z2-9]{8,24}$/
const medical=/^MED-[A-Z2-9]{3}-[A-Z2-9]{3}$/
const master=/^MEDM-[A-Z2-9]{3}-[A-Z2-9]{3}$/
const trial=/^[a-f0-9]{64}$/i
// Parse only issued activation URL shapes. Never navigate to the raw user input.
export function parseActivationLink(raw:string,hostname:string):ActivationLink|null{
  const preview=hostname==='app.preview.intaprd.com'
  if(!preview&&hostname!=='app.intaprd.com')return null
  const app=preview?'https://app.preview.intaprd.com':'https://app.intaprd.com'
  const web=preview?'https://preview.intaprd.com':'https://intaprd.com'
  const input=raw.trim()
  if(input.length>2048||!/^https:\/\//i.test(input)||/[\\\s]/.test(input))return null
  let u:URL
  try{u=new URL(input)}catch{return null}
  if(u.protocol!=='https:'||u.username||u.password||u.hash)return null
  const physicalWeb=u.origin===web||(!preview&&['https://www.intaprd.com','https://link.intaprd.com','https://link.avanxy.com'].includes(u.origin))
  const isApp=u.origin===app
  const keys=Array.from(u.searchParams.keys())
  const single=(key:string)=>keys.length===1&&keys[0]===key?u.searchParams.get(key)||'':''
  const physicalPath=physicalWeb?u.pathname.match(/^\/l\/([A-Z2-9]{8,24})\/?$/i):isApp?u.pathname.match(/^\/activate-product\/([A-Z2-9]{8,24})\/?$/i):null
  const direct=isApp&&['/admin/sponsored/entry','/admin/sponsored/activate','/admin/sponsor/entry'].includes(u.pathname)?single('public_code'):''
  const identifier=(physicalPath&&!keys.length?physicalPath[1]:direct).toUpperCase()
  if(product.test(identifier))return {kind:'physical',identifier,target:web+'/l/'+encodeURIComponent(identifier)}
  if(isApp&&u.pathname==='/claim/kawmed'){
    const code=single('code').toUpperCase()
    if(medical.test(code))return {kind:'medical',identifier:code,target:'/claim/kawmed?code='+encodeURIComponent(code)}
  }
  if(isApp&&u.pathname==='/claim/kawmed-master'){
    const code=single('code').toUpperCase()
    if(master.test(code))return {kind:'medical_master',identifier:code,target:'/claim/kawmed-master?code='+encodeURIComponent(code)}
  }
  if((isApp||physicalWeb)&&['/trial/login','/trial/activate'].includes(u.pathname)){
    const token=single('lead_token').toLowerCase()
    if(trial.test(token))return {kind:'trial',identifier:token,target:'/trial/activate?lead_token='+encodeURIComponent(token)}
  }
  return null
}
