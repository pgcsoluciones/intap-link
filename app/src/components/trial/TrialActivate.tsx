import { useEffect, useState } from 'react'
import { API_BASE, apiGet, apiPost } from '../../lib/api'
const WEB_ORIGIN=(import.meta.env.VITE_WEB_URL??'https://intaprd.com').replace(/\/$/,'')
const LEAD_TOKEN_KEY='kawlink_trial_lead_token'
export default function TrialActivate(){
  const query=new URLSearchParams(window.location.search).get('lead_token')||''
  const leadToken=/^[a-f0-9]{64}$/i.test(query)?query:''
  const invalid=Boolean(query&&!leadToken)
  const [email,setEmail]=useState(''),[ready,setReady]=useState(false),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    let alive=true
    sessionStorage.removeItem(LEAD_TOKEN_KEY)
    if(invalid){setError('El enlace no es válido. Solicita uno actualizado.');return}
    apiGet('/me').then((j:any)=>{if(alive){setEmail(j?.ok?String(j.data?.email||''):'');setReady(true)}}).catch(()=>{if(alive)setError('No pudimos verificar tu sesión.')})
    return()=>{alive=false}
  },[leadToken,invalid])
  const login='/trial/login'+(leadToken?'?lead_token='+encodeURIComponent(leadToken):'')
  async function activate(){
    if(!email||!confirmed||busy||invalid)return
    setBusy(true);setError('')
    try{
      const j:any=await apiPost('/me/trials/online/start',{lead_token:leadToken||undefined,confirm_account:true,confirm_email:email})
      if(!j?.ok)throw Error(j?.error||'No pudimos activar tu prueba.')
      if(!j.data?.id)throw Error('No pudimos verificar tu presentación.')
      sessionStorage.removeItem(LEAD_TOKEN_KEY);window.location.replace(WEB_ORIGIN+'/trial/mi/'+encodeURIComponent(j.data.id))
    }catch(e){setError(e instanceof Error?e.message:'No pudimos conectar.');setConfirmed(false)}
    finally{setBusy(false)}
  }
  async function switchUser(){
    if(busy)return
    setBusy(true);setError('')
    try{
      const j:any=await apiPost('/auth/logout',{})
      if(!j?.ok)throw Error('No pudimos cerrar tu sesión.')
      const verify=await fetch(API_BASE+'/me',{credentials:'include',cache:'no-store'})
      if(verify.status!==401)throw Error('No pudimos verificar el cierre de sesión.')
      window.location.replace(login)
    }catch(e){setError(e instanceof Error?e.message:'No pudimos cambiar de cuenta.')}
    finally{setBusy(false)}
  }
  return <main className="min-h-screen bg-slate-50 px-5 py-8"><section className="mx-auto max-w-md rounded-3xl border bg-white p-6"><p className="text-xs font-black text-cyan-700">KAWLINK · PRUEBA GRATUITA</p><h1 className="mt-3 text-2xl font-black">Confirma tu prueba</h1>
    {ready&&!invalid&&(email?<><p className="mt-4 break-all text-sm">Sesión actual: <strong>{email}</strong></p><p className="mt-2 text-sm">Tu prueba quedará asociada a este correo.</p><label className="mt-4 flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo que deseo activar mi prueba con este correo.</label><button type="button" disabled={busy||!confirmed} onClick={()=>void activate()} className="mt-4 min-h-11 w-full rounded-xl bg-slate-950 p-3 font-bold text-white disabled:opacity-40">Activar mis 4 días</button><button type="button" disabled={busy} onClick={()=>void switchUser()} className="mt-3 min-h-11 w-full rounded-xl border p-3 font-bold">Usar otro correo</button></>:<a className="mt-4 block rounded-xl border p-3 text-center font-bold" href={login}>Iniciar sesión</a>)}
    {!ready&&!error&&<p className="mt-4 text-sm">Verificando sesión…</p>}{error&&<p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<a href="/admin/login" className="mt-4 block text-center text-sm">Cancelar</a></section></main>
}
