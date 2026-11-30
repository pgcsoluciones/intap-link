export function confirmedIdentity(body:any,email:unknown){
  const expected=typeof email==='string'?email.trim().toLowerCase():''
  return body?.confirm_account===true&&typeof body.confirm_email==='string'&&expected!==''&&body.confirm_email.trim().toLowerCase()===expected
}
export function confirmedProduct(body:any,email:unknown,publicCode:unknown){
  return confirmedIdentity(body,email)&&typeof body.public_code==='string'&&typeof publicCode==='string'&&body.public_code.trim().toUpperCase()===publicCode
}
