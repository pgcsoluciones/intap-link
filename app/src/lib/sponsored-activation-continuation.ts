// A public identifier is a navigation hint, never an activation credential.
export function sponsoredContinuationCode(value:unknown):string {
  const code=String(value??'').trim().toUpperCase()
  return /^[A-Z2-9]{8,24}$/.test(code)?code:''
}
export function sponsoredContinuationPath(value:unknown):string {
  const code=sponsoredContinuationCode(value)
  return code?'/admin/sponsored/activate?public_code='+encodeURIComponent(code):''
}
export function sponsoredContinuationLogin(value:unknown):string {
  const code=sponsoredContinuationCode(value)
  return code?'/admin/login?resume=sponsored&public_code='+encodeURIComponent(code):'/admin/login'
}
