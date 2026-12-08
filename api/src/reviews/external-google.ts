import { normalizeGoogleReviewUrl } from '../../../shared/google-review-link'
export { normalizeGoogleReviewUrl, buildGoogleReviewUrl } from '../../../shared/google-review-link'
/** KAW-R4-001: provider-specific URL validation, independent of profile type. */
/** Owner-confirmed label, not Google Places metadata. Bind it to the exact normalized destination. */
export function normalizeReviewBusinessName(value:unknown):string|null {
  if(typeof value!=='string'||value.length>120||/[\u0000-\u001f\u007f]/.test(value))return null
  return value.trim()
}
export function parseReviewBusinessWrite(raw:unknown,url:string):{encoded:string|null}|null {
  if(!raw||typeof raw!=='object')return null
  if(!Object.prototype.hasOwnProperty.call(raw,'googleReviewBusinessName'))return {encoded:null}
  const name=normalizeReviewBusinessName((raw as Record<string,unknown>).googleReviewBusinessName)
  if(name===null||(!url&&name))return null
  return {encoded:name?JSON.stringify({url,name}):''}
}
export function readReviewBusinessName(encoded:unknown,url:string):string {
  if(typeof encoded!=='string'||!encoded||!url)return ''
  try{
    const data=JSON.parse(encoded)
    return data?.url===url?(normalizeReviewBusinessName(data.name)||''):''
  }catch{return ''}
}
export type ExternalReviewSettings = Readonly<{ enabled: boolean; googleReviewUrl: string }>
export function parseExternalReviewSettings(value: unknown): ExternalReviewSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.enabled !== 'boolean') return null
  if (raw.enabled === false && raw.googleReviewUrl === '') return { enabled: false, googleReviewUrl: '' }
  const googleReviewUrl = normalizeGoogleReviewUrl(raw.googleReviewUrl)
  return googleReviewUrl ? { enabled: raw.enabled, googleReviewUrl } : null
}
/** Only call with settings and eligibility obtained from an authorized profile adapter. */
export function publicExternalReviews(settings: unknown, eligible: boolean, published: boolean): { googleReviewUrl: string } | null {
  if (!eligible || !published) return null
  const parsed = parseExternalReviewSettings(settings)
  return parsed?.enabled ? { googleReviewUrl: parsed.googleReviewUrl } : null
}
