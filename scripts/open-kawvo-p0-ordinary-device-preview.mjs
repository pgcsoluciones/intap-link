// Open the existing isolated Preview in Chrome, using its normal App route.
// No deploy, resource creation, provider login, or user-entered QA key.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
const ROOT=path.join(os.homedir(),'intap-release-logs')
const ORIGIN='https://kawvo-p0-qa.fliaprince.workers.dev'
const CANDIDATE='6f683817d9d934b7bfec9d783bd7f37eb880d4bd'
const BUILD='1064f245fa473b8bc3cc26ec2b5b5d4ce7c46c9c'
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319',UUID='820ab72e-c7c3-4eab-90a0-0eec7604a1e1'
const GATE='__Host-kawvo_qa',SESSION='intap_preview_session_id'
const need=(v,m)=>{if(!v)throw new Error(m)}
function read(f,priv=false){
 const p=path.join(ROOT,f),st=fs.lstatSync(p)
 need(st.isFile()&&!st.isSymbolicLink()&&(!priv||(st.mode&0o077)===0),'unsafe local receipt or fixture permissions')
 return JSON.parse(fs.readFileSync(p,'utf8'))
}
const delay=ms=>new Promise(r=>setTimeout(r,ms))
let browser=null,ws=null
try{
 const stage=read('p0-qa-functional-preview-journal/report.json')
 const access=read('p0-qa-native-worker-journal/private-access.json',true)
 const f=read('p0-qa-d1-b2b-fixtures-journal/private-fixtures.json',true)
 need(stage.status==='P0_QA_FUNCTIONAL_PREVIEW_READY'&&stage.candidate===CANDIDATE&&stage.build===BUILD&&stage.account===ACCOUNT&&stage.uuid===UUID&&stage.origin===ORIGIN&&stage.productionWrites===0&&stage.officialPreviewWrites===0,'functional stage receipt mismatch')
 need(access.origin===ORIGIN&&/^[a-f0-9]{64}$/.test(access.key)&&Date.parse(access.expires)>Date.now(),'QA access expired or invalid')
 const actor=f.users.link
 const hash=createHash('sha256').update(actor.raw).digest('hex')
 need(f.candidate==='4ed50f4d9f46fa44dfe494650be56cea9f57470b'&&f.account===ACCOUNT&&f.uuid===UUID&&f.specialEmailDeferred===true&&actor.email==='qa-link-owner@example.invalid'&&/^synthetic-[a-f0-9]{64}$/.test(actor.raw)&&f.rows.some(x=>x.table==='auth_sessions'&&x.row.user_id===actor.id&&x.row.session_hash===hash),'synthetic session mismatch')
 // Verify this exact frontend is available through the existing protected frontdoor.
 const h=await fetch(ORIGIN+'/__qa/health',{headers:{'X-Kawvo-QA-Key':access.key},redirect:'error',signal:AbortSignal.timeout(15000)})
 const info=await h.json().catch(()=>null)
 need(h.ok&&info?.build===BUILD&&info?.mode==='functional-preview','existing functional Worker health HTTP '+h.status)
 const r=await fetch(ORIGIN+'/admin/home',{headers:{Cookie:GATE+'='+access.key+'; '+SESSION+'='+actor.raw},redirect:'error',signal:AbortSignal.timeout(15000)})
 const html=await r.text()
 need(r.ok&&html.includes('/__qa/app/assets/'),'normal App route HTTP '+r.status)
 const chrome=['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',path.join(os.homedir(),'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')].find(fs.existsSync)
 need(chrome,'Google Chrome not found')
 // Never attach to the operator's normal browser profile or import real cookies.
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'kawvo-p0-browser-'))
 fs.chmodSync(profile,0o700)
 browser=spawn(chrome,['--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check','about:blank'],{detached:true,stdio:'ignore'})
 browser.unref()
 let port
 for(let i=0;i<50;i++){
  try{port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);if(Number.isInteger(port)&&port>0&&port<65536)break}catch{}
  await delay(200)
 }
 need(Number.isInteger(port)&&port>0&&port<65536,'isolated Chrome did not start')
 let target
 for(let i=0;i<20;i++){
  try{const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2000)})).json();target=targets.find(x=>x.type==='page'&&x.url==='about:blank');if(target)break}catch{}
  await delay(200)
 }
 need(target,'isolated browser tab missing')
 const endpoint=new URL(target.webSocketDebuggerUrl)
 need(endpoint.protocol==='ws:'&&['127.0.0.1','localhost'].includes(endpoint.hostname)&&Number(endpoint.port)===port&&endpoint.pathname.startsWith('/devtools/page/'),'unsafe local debugging endpoint')
 ws=new WebSocket(endpoint.toString())
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('local browser connection timeout')),5000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve()},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('local browser connection failed'))},{once:true})})
 let next=0
 function call(method,params={}){
  return new Promise((resolve,reject)=>{
   const id=++next
   const listener=event=>{let msg;try{msg=JSON.parse(String(event.data))}catch{return}if(msg.id!==id)return;clearTimeout(timer);ws.removeEventListener('message',listener);if(msg.error)reject(new Error('local browser '+method+' failed'));else resolve(msg.result)}
   const timer=setTimeout(()=>{ws.removeEventListener('message',listener);reject(new Error('local browser '+method+' timeout'))},10000)
   ws.addEventListener('message',listener);ws.send(JSON.stringify({id,method,params}))
  })
 }
 for(const [name,value] of [[GATE,access.key],[SESSION,actor.raw]]){
  const result=await call('Network.setCookie',{name,value,url:ORIGIN+'/',path:'/',secure:true,httpOnly:true,sameSite:'Lax'})
  need(result.success===true,'synthetic browser cookie failed')
 }
 const nav=await call('Page.navigate',{url:ORIGIN+'/l/QATESTABCA'})
 need(!nav.errorText,'normal App navigation failed')
 ws.close()
 console.log('P0_QA_BROWSER_OPENED — Link ordinario; dispositivo QATESTABCA')
}catch(e){if(ws)try{ws.close()}catch{};if(browser)try{browser.kill()}catch{};console.error('BLOCKED:',e instanceof Error?e.message:'unknown error');process.exitCode=1}
