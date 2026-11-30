// Browser QA of the exact App tree, mock HTTP only; no real account or deployment.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
const candidate='4ed50f4d9f46fa44dfe494650be56cea9f57470b'
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim()
for(const tree of ['app','shared','package.json','package-lock.json'])assert.equal(git('rev-parse',candidate+':'+tree),git('rev-parse','HEAD:'+tree),tree+' differs from candidate')
const app='https://app.preview.intaprd.com',web='https://preview.intaprd.com'
const dist=path.resolve('app/dist')
const index=fs.readFileSync(path.join(dist,'index.html'))
const types={'.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.jpg':'image/jpeg','.ico':'image/x-icon','.webp':'image/webp'}
const browser=await chromium.launch({headless:true,args:['--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>','--disable-background-networking']})
const cases=[]
const code='QATESTABC2',master='QATESTABC3',email='fixture@example.invalid',special='intapcard@gmail.com'
const pass=label=>{cases.push(label);console.log('PASS',label)}
async function scenario(name,opts,fn){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'})
 const calls=[],blocked=[],errors=[],unhandled=[]
 const me=opts.email||email
 let signedIn=true
 const ok=data=>({ok:true,data})
 const home=opts.home||{kind:'none',route:'/admin/free/onboarding/welcome'}
 const respond=(status,body)=>({status,contentType:'application/json',body:JSON.stringify(body)})
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url())
  // Never call route.continue or fetch. All official hostnames below are virtual.
  if(url.origin===web){
   if(req.isNavigationRequest())return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>QA virtual Web</title><h1>Virtual destination only</h1>'})
   return route.abort()
  }
  if(url.origin!==app){blocked.push(url.origin);return route.abort()}
  const p=url.pathname
  if(!p.startsWith('/api/')){
   const file=path.resolve(dist,'.'+p)
   if(file.startsWith(dist+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({status:200,contentType:types[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)})
   if(req.isNavigationRequest())return route.fulfill({status:200,contentType:'text/html',body:index})
   return route.fulfill({status:404,body:''})
  }
  const method=req.method(),body=req.postDataJSON()
  calls.push({method,p,body,query:url.search})
  if(p==='/api/v1/me')return route.fulfill(signedIn?respond(200,ok({email:me,profile_id:opts.profile?'fixture-profile':null,slug:'fixture',plan_id:'free'})):respond(401,{ok:false,error:'Unauthorized'}))
  if(p==='/api/v1/me/home-route')return route.fulfill(respond(200,ok(home)))
  if(p==='/api/v1/me/intapcard/accounts')return route.fulfill(respond(200,ok({items:opts.items||[]})))
  if(p==='/api/v1/me/intapcard/activation-link')return route.fulfill(respond(200,ok({kind:opts.classification||'product'})))
  if(p==='/api/v1/public/artifacts/scan/status')return route.fulfill(respond(200,body?.public_code===master?{ok:true,state:'sponsored_master_login',confirmation_required:true}:{ok:true,state:'sponsored_pending_activation',artifact:{label:'QA NFC'},sponsor:{name:'QA sponsor'}}))
  if(p==='/api/v1/me/sponsored-profile/claim')return route.fulfill(respond(409,{ok:false,error:'QA: vinculación rechazada',code:'sponsored_existing_link'}))
  if(p==='/api/v1/me/sponsored/master-claim')return route.fulfill(respond(409,{ok:false,error:'QA: Master rechazado'}))
  if(p==='/api/v1/me/trials/online/start')return route.fulfill(respond(409,{ok:false,error:'QA: correo Trial distinto'}))
  if(p==='/api/v1/auth/logout'){if(opts.logout==='success')signedIn=false;return route.fulfill(respond(200,ok({})))}
  if(p==='/api/v1/public/kawmed-master/MEDM-ABC-DEF')return route.fulfill(respond(200,ok({sponsor_name:'QA Medical',master_code:'MEDM-ABC-DEF',status:'available'})))
  if(p==='/api/v1/me/kawmed-master/access/MEDM-ABC-DEF')return route.fulfill(respond(200,ok({allowed:opts.medicalAllowed!==false,current_email:me})))
  if(p==='/api/v1/me/kawmed-master/claim')return route.fulfill(respond(409,{ok:false,error:'QA: Medical rechazado'}))
  if(method==='GET')return route.fulfill(respond(404,{ok:false,error:'QA: not modeled'}))
  unhandled.push({method,p})
  return route.fulfill(respond(409,{ok:false,error:'QA: mutation not modeled'}))
 })
 const page=await context.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 const go=p=>page.goto(app+p,{waitUntil:'domcontentloaded'})
 const button=name=>page.getByRole('button',{name,exact:true})
 const count=p=>calls.filter(c=>c.p===p&&c.method==='POST').length
 const last=p=>calls.filter(c=>c.p===p).at(-1)?.body
 const disabled=async name=>assert.equal(await button(name).isDisabled(),true,name+' must be disabled')
 const waitText=t=>page.getByText(t,{exact:false}).first().waitFor({state:'visible',timeout:15000})
 try{
  await fn({page,go,button,count,last,disabled,waitText,calls})
  assert.deepEqual(errors,[],name+' uncaught browser errors')
  assert.deepEqual(unhandled,[],name+' unexpected mutations')
  pass(name)
 }finally{await context.close()}
}
try{
 await scenario('Multicuenta link-first rejects raw, external and cross-environment input; duplicate Link blocked',{email:special,home:{kind:'multiaccount',route:'/admin/accounts'},items:[{kind:'free',id:'qa-free',title:'QA Free'}]},async({page,go,button,waitText,calls})=>{
  await go('/admin/accounts')
  await page.getByRole('button',{name:/Agregar cuenta nueva/}).click()
  const input=page.getByRole('textbox',{name:'Enlace de activación'})
  await input.waitFor()
  assert.equal(await page.locator('select').count(),0)
  await input.fill('QATESTABC2')
  assert.equal(await input.evaluate(e=>e.validity.typeMismatch),true)
  await button('Continuar con la activación').click()
  assert.equal(calls.filter(c=>c.p.includes('activation-link')).length,0)
  for(const url of ['https://example.invalid/l/QATESTABC2','https://intaprd.com/l/QATESTABC2']){
   await input.fill(url);await button('Continuar con la activación').click()
   await waitText('Pega un enlace completo de activación Kawvo válido')
  }
  await input.fill(web+'/l/'+code);await button('Continuar con la activación').click()
  await waitText('Este correo ya tiene un perfil Free/Link')
  assert.equal(calls.filter(c=>c.p.includes('activation-link')).length,1)
  assert.equal(new URL(page.url()).pathname,'/admin/accounts')
 })
 await scenario('Multicuenta classifies sponsor link and navigates only to intercepted canonical destination',{email:special,home:{kind:'multiaccount',route:'/admin/accounts'},classification:'sponsored'},async({page,go,button,waitText})=>{
  await go('/admin/accounts')
  await page.getByRole('button',{name:/Agregar cuenta nueva/}).click()
  await page.getByRole('textbox',{name:'Enlace de activación'}).fill(app+'/admin/sponsored/entry?public_code='+code)
  await button('Continuar con la activación').click()
  await page.waitForURL(web+'/l/'+code)
  await waitText('Virtual destination only')
 })
 await scenario('Sponsored explicit identity then separate consent; no claim before click',{profile:true},async({page,go,button,count,last,disabled,waitText})=>{
  await go('/admin/sponsored/activate?public_code='+code)
  await waitText(email)
  const endpoint='/api/v1/me/sponsored-profile/claim'
  assert.equal(count(endpoint),0)
  await disabled('Aceptar y activar mi llavero')
  await page.getByLabel(/Confirmo que deseo vincular/).check()
  await disabled('Aceptar y activar mi llavero')
  await page.getByLabel(/Estoy de acuerdo/).check()
  assert.equal(count(endpoint),0)
  await button('Aceptar y activar mi llavero').click()
  await waitText('QA: vinculación rechazada')
  assert.equal(count(endpoint),1)
  assert.equal(last(endpoint).confirm_email,email)
  assert.equal(last(endpoint).public_code,code)
  assert.equal(last(endpoint).confirm_account,true)
  assert.equal(last(endpoint).consent_accepted,true)
 })
 await scenario('Sponsored switch refuses navigation while session remains live',{},async({page,go,button,count,waitText})=>{
  await go('/admin/sponsored/activate?public_code='+code)
  await waitText(email)
  await button('Usar otro correo').click()
  await waitText('No pudimos confirmar el cierre de sesión')
  assert.equal(new URL(page.url()).pathname,'/admin/sponsored/activate')
  assert.equal(count('/api/v1/me/sponsored-profile/claim'),0)
 })
 await scenario('Master requires confirmation before explicit claim',{},async({page,go,button,count,last,disabled,waitText})=>{
  await go('/admin/sponsor/entry?public_code='+master)
  await waitText('Confirma tu cuenta Master')
  const endpoint='/api/v1/me/sponsored/master-claim'
  assert.equal(count(endpoint),0)
  await disabled('Confirmar y activar Master')
  await page.getByLabel(/Confirmo que este correo/).check()
  await button('Confirmar y activar Master').click()
  await waitText('QA: Master rechazado')
  assert.equal(count(endpoint),1)
  assert.equal(last(endpoint).confirm_email,email)
  assert.equal(last(endpoint).public_code,master)
 })
 await scenario('Trial does not auto-claim and uses confirmed email and URL token',{},async({page,go,button,count,last,disabled,waitText})=>{
  const token='a'.repeat(64),endpoint='/api/v1/me/trials/online/start'
  await go('/trial/activate?lead_token='+token)
  await waitText(email)
  assert.equal(count(endpoint),0)
  await disabled('Activar mis 4 días')
  await page.getByLabel(/Confirmo que deseo activar mi prueba/).check()
  assert.equal(count(endpoint),0)
  await button('Activar mis 4 días').click()
  await waitText('QA: correo Trial distinto')
  assert.equal(count(endpoint),1)
  assert.equal(last(endpoint).lead_token,token)
  assert.equal(last(endpoint).confirm_email,email)
 })
 await scenario('Medical Master rejects missing URL even if old code is stored',{},async({page,go,waitText,calls})=>{
  await page.addInitScript(()=>localStorage.setItem('kawvo_kawmed_master_code','MEDM-ABC-DEF'))
  await go('/claim/kawmed-master')
  await waitText('El enlace Master no es válido')
  assert.equal(await page.locator('input').count(),0)
  assert.equal(calls.filter(c=>c.p.includes('/kawmed-master/')).length,0)
 })
 await scenario('Medical Master validates explicit link and never requests typed code',{},async({page,go,waitText})=>{
  await go('/claim/kawmed-master?code=MEDM-ABC-DEF')
  await waitText('QA Medical')
  await waitText(email)
  assert.equal(await page.locator('input:not([type=checkbox])').count(),0)
  assert.equal(await page.getByLabel(/Confirmo que este correo/).isChecked(),false)
 })
 await scenario('Medical Master switch refuses navigation while session remains live',{medicalAllowed:false},async({page,go,button,count,waitText})=>{
  await go('/claim/kawmed-master?code=MEDM-ABC-DEF')
  await waitText(email)
  await button('Cerrar sesión y usar correo autorizado').click()
  await waitText('No pudimos verificar el cierre de sesión')
  assert.equal(new URL(page.url()).pathname,'/claim/kawmed-master')
  assert.equal(count('/api/v1/me/kawmed-master/claim'),0)
 })
 for(const launch of ['/admin/home?source=pwa','/admin/free/home?source=pwa']){
  await scenario('Neutral PWA launch '+launch+' clears stale activation hints and offers mixed account choices',{profile:true,home:{kind:'mixed_link_sponsored',route:'/admin/home',choices:[{kind:'free',title:'Mi presentación Link',detail:'fixture-free',route:'/admin/free'},{kind:'sponsored',title:'Mi presentación patrocinada',detail:'fixture-sponsored',route:'/admin/sponsored'}]}},async({page,go,waitText,count})=>{
   await page.addInitScript(()=>{for(const key of ['kawvo_scan_public_code','kawvo_team_join_code','kawvo_sponsored_public_code','kawvo_sponsor_master_code','kawvo_sponsored_panel_resume','intap_activation_public_code']){sessionStorage.setItem(key,'QATESTABC2');localStorage.setItem(key,'QATESTABC2')}})
   await go(launch)
   await waitText('Elige tu presentación')
   await page.getByRole('link',{name:/Mi presentación Link/}).waitFor()
   await page.getByRole('link',{name:/Mi presentación patrocinada/}).waitFor()
   assert.equal(count('/api/v1/me/sponsored-profile/claim'),0)
   assert.equal(await page.evaluate(()=>localStorage.getItem('kawvo_sponsored_public_code')),null)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  })
 }
 console.log('P0_BROWSER_MOCK_QA_PASS',cases.length,'scenarios; no external network or real credentials; service workers blocked')
}finally{
 fs.writeFileSync('p0-browser-receipt.json',JSON.stringify({candidate,passed:cases,scope:'real App build, simulated HTTP in Chromium, no actual Cloudflare D1, no physical NFC or PWA install, service worker blocked'},null,2))
 await browser.close()
}
