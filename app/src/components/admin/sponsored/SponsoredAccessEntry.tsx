import {sponsoredEntryUrl} from './sponsored-shell-gate'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { API_BASE, apiGet, apiPost } from '../../../lib/api'

const PROFILE_KEY='kawvo_sponsored_public_code'
const MASTER_KEY='kawvo_sponsor_master_code'
const PANEL_KEY='kawvo_sponsored_panel_resume'
function valid(value:string){return /^[A-Z2-9]{8,24}$/.test(value)}

export default function SponsoredAccessEntry(){
  const location=useLocation();const navigate=useNavigate();const[params]=useSearchParams()
  const[error,setError]=useState('')
  const[busy,setBusy]=useState(true)
  const[wrongAccount,setWrongAccount]=useState(false)
  const[currentEmail,setCurrentEmail]=useState('')
  const[confirmRequired,setConfirmRequired]=useState(false)
  const[confirmed,setConfirmed]=useState(false)
  const isMaster=location.pathname.startsWith('/admin/sponsor/entry')
  const code=String(params.get('public_code')||'').trim().toUpperCase()

  useEffect(()=>{
    let alive=true
    async function run(){
      if(isMaster){
        if(!valid(code)){if(alive){setError('No encontramos el código del llavero Master.');setBusy(false)};return}
        sessionStorage.setItem(MASTER_KEY,code);localStorage.setItem(MASTER_KEY,code)
      }else if(valid(code)){
        sessionStorage.setItem(PROFILE_KEY,code);localStorage.setItem(PROFILE_KEY,code)
      }else{
        sessionStorage.setItem(PANEL_KEY,'1');localStorage.setItem(PANEL_KEY,'1')
      }

      try{
        const me:any=await apiGet('/me')
        if(!alive)return
        if(!me?.ok){navigate('/admin/login',{replace:true});return}

        if(!isMaster){
          navigate(sponsoredEntryUrl(valid(code)?`/admin/sponsored/activate?public_code=${encodeURIComponent(code)}`:'/admin/sponsored',location.search,import.meta.env.MODE,window.location.hostname),{replace:true})
          return
        }

        setCurrentEmail(String(me?.data?.email||me?.email||''))
        const status:any=await apiPost('/public/artifacts/scan/status',{public_code:code})
        if(!alive)return
        if(!status?.ok){setError(status?.error||'No pudimos validar el llavero Master.');setBusy(false);return}

        if(status.state==='sponsored_master_public'&&status.next_url){
          sessionStorage.removeItem(MASTER_KEY)
          localStorage.removeItem(MASTER_KEY)
          window.location.replace(status.next_url)
          return
        }

        if(status.state==='sponsored_master_login'){
          setConfirmRequired(status.confirmation_required===true)
          setConfirmed(false)
          setWrongAccount(status.confirmation_required!==true)
          setBusy(false)
          return
        }

        if(status.state==='sponsored_master'){
          // Inspection found an existing authorized Master. It performs no writes.
          sessionStorage.removeItem(MASTER_KEY)
          localStorage.removeItem(MASTER_KEY)
          const target=status.manage_url?new URL(status.manage_url):null
          navigate(target?target.pathname+target.search:'/admin/sponsored?sponsor_master=1',{replace:true})
          return
        }

        setError(status.message||'Esta cuenta no puede activar este llavero Master.')
        setBusy(false)
      }catch{
        if(alive){setError('No pudimos validar tu acceso. Intenta nuevamente.');setBusy(false)}
      }
    }
    void run()
    return()=>{alive=false}
  },[code,isMaster,navigate])

  async function activateMaster(){
    if(busy||!confirmed||!confirmRequired||!currentEmail)return
    setBusy(true);setError('')
    try{
      const j:any=await apiPost('/me/sponsored/master-claim',{public_code:code,confirm_account:true,confirm_email:currentEmail})
      if(!j?.ok)throw Error(j?.error||'No pudimos activar este Master.')
      sessionStorage.removeItem(MASTER_KEY);localStorage.removeItem(MASTER_KEY)
      navigate(j.data?.next_url==='/admin/accounts'?'/admin/accounts':'/admin/sponsor',{replace:true})
    }catch(e){setError(e instanceof Error?e.message:'No pudimos activar este Master.');setConfirmed(false)}
    finally{setBusy(false)}
  }
  async function switchAccount(){
    setBusy(true);setError('')
    try{
      const result:any=await apiPost('/auth/logout',{})
      if(!result?.ok)throw Error('No pudimos cerrar la sesión.')
      const verify=await fetch(API_BASE+'/me',{credentials:'include',cache:'no-store'})
      if(verify.status!==401)throw Error('No pudimos verificar el cierre de sesión.')
      sessionStorage.setItem(MASTER_KEY,code);localStorage.setItem(MASTER_KEY,code)
      navigate('/admin/login?resume=sponsor_master',{replace:true})
    }catch(e){setError(e instanceof Error?e.message:'No pudimos cambiar de cuenta.');setBusy(false)}
  }

  return <main className="min-h-screen bg-[#f7f9fc] px-5 py-8 font-['Inter'] text-slate-950"><section className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-[460px] items-center justify-center"><div className="w-full rounded-[28px] border border-slate-200 bg-white p-6 text-center shadow-[0_18px_55px_rgba(15,23,42,.08)]"><p className="text-[11px] font-black uppercase tracking-[.22em] text-cyan-600">KAWVO LINK</p>{confirmRequired?<><h1 className="mt-3 text-2xl font-black">Confirma tu cuenta Master</h1><p className="mt-3 break-all text-sm">Sesión actual: <strong>{currentEmail}</strong></p><label className="mt-4 flex min-h-11 items-center gap-3 text-left text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo que este correo administrará el patrocinio.</label><button type="button" disabled={busy||!confirmed} onClick={()=>void activateMaster()} className="mt-4 min-h-11 w-full rounded-xl bg-slate-950 p-3 font-bold text-white disabled:opacity-40">Confirmar y activar Master</button><button type="button" disabled={busy} onClick={()=>void switchAccount()} className="mt-3 min-h-11 w-full rounded-xl border p-3 font-bold">Usar otro correo</button><a href="/admin/home" className="mt-3 block text-sm">Cancelar</a>{error&&<p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}</>:wrongAccount?<><h1 className="mt-3 text-2xl font-black">Usa la cuenta del patrocinador</h1><p className="mt-3 text-sm leading-6 text-slate-500">Ya hay una sesión iniciada{currentEmail?<> con <strong className="text-slate-700">{currentEmail}</strong></>:null}, pero no corresponde al correo registrado para este patrocinador.</p><p className="mt-2 text-sm leading-6 text-slate-500">Cierra esta sesión y entra con la cuenta del patrocinador para activar el Master. No perderás el código.</p><button type="button" onClick={()=>void switchAccount()} disabled={busy} className="mt-5 w-full rounded-2xl bg-slate-950 px-4 py-4 text-sm font-black text-white disabled:opacity-40">{busy?'Cerrando sesión…':'Cerrar sesión y usar cuenta patrocinador'}</button><p className="mt-4 text-xs text-slate-400">Código Master {code}</p></>:<><h1 className="mt-3 text-xl font-black">{error?'No pudimos continuar':'Validando tu acceso…'}</h1><p className={`mt-2 text-sm ${error?'text-rose-600':'text-slate-500'}`}>{error||(busy?'Un momento, estamos comprobando que la cuenta coincida con el patrocinador.':'Un momento, estamos preparando tu acceso.')}</p></>}</div></section></main>
}
