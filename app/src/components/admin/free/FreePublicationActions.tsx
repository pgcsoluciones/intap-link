import { useRef, useState } from 'react'
import { apiPost, apiPut } from '../../../lib/api'
import type { FreePublicationReadiness } from './FreeFirstRunGuide'

/** One existing publication mutation shared by the original and unified panel. */
export async function submitFreePublication(next:boolean){
  const result:any=await apiPut('/me/profile',{is_published:next})
  if(result?.ok&&next)void apiPost('/me/notifications/profile-published',{}).catch(()=>undefined)
  return result
}

type Props={
  published:boolean
  canPublish:boolean
  onSaved:(next:boolean)=>void
  onIncomplete:(readiness:FreePublicationReadiness)=>void
}
export default function FreePublicationActions({published,canPublish,onSaved,onIncomplete}:Props){
  const pending=useRef(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [confirmation,setConfirmation]=useState<boolean|null>(null)
  const [message,setMessage]=useState('')
  const change=async()=>{
    if(pending.current||(!published&&!canPublish))return
    const next=!published
    if(confirmation!==next)return
    setConfirmation(null)
    setMessage('')
    pending.current=true
    setBusy(true)
    setError('')
    try{
      const result=await submitFreePublication(next)
      if(result?.ok){onSaved(next);setMessage(next?'Perfil publicado y confirmado.':'Perfil despublicado y confirmado.')}
      else if(result?.error==='profile_incomplete'){
        if(result.readiness)onIncomplete(result.readiness)
        setError(result.message||'Completa los datos mínimos antes de publicar.')
      }else setError(result?.error||'No pudimos cambiar el estado de publicación.')
    }catch{setError('No pudimos confirmar el cambio. Inténtalo de nuevo.')}
    finally{pending.current=false;setBusy(false)}
  }
  if(!published&&!canPublish&&!error&&!busy)return null
  return <div className="mt-3">
    <button type="button" disabled={busy||(!published&&!canPublish)} onClick={()=>{setError('');setMessage('');setConfirmation(!published)}} className={'min-h-12 w-full rounded-xl px-4 text-sm font-bold disabled:opacity-50 '+(published?'border border-slate-200 bg-white text-slate-700':'bg-cyan-700 text-white')}>
      {busy?'Guardando…':published?'Ocultar presentación':'Publicar presentación'}
    </button>
    {confirmation===!published&&(published||canPublish)&&<div role="group" aria-label="Confirmar publicación de presentación" className="mt-3 space-y-3 rounded-2xl border border-cyan-200 bg-cyan-50 p-4"><p className="text-sm font-semibold">{published?'¿Despublicar esta presentación?':'¿Confirmar publicación?'}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>void change()} className="rounded-xl bg-cyan-800 px-4 py-3 font-bold text-white">{published?'Sí, despublicar':'Sí, publicar'}</button><button type="button" onClick={()=>setConfirmation(null)} className="rounded-xl border bg-white px-4 py-3 font-bold">Cancelar</button></div></div>}
    {message&&<p role="status" className="mt-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {error&&<p role="alert" className="mt-2 break-words text-sm text-rose-700">{error}</p>}
  </div>
}
