import {useKitSectionLinks} from './useKitSectionLinks'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPut } from '../../../lib/api'
import { normalizeGoogleReviewUrl } from '../../../../../shared/google-review-link'
import { FiStar } from 'react-icons/fi'
import { KawvoActionContent } from './KawvoAdminIcon'
import GoogleReviewLinkEditor, {type GoogleSearchCapability} from './GoogleReviewLinkEditor'
import { useProfileQrDownload } from './useProfileQrDownload'

type Settings={googleSearch?:GoogleSearchCapability;enabled:boolean;googleReviewUrl:string;googleReviewBusinessName?:string;published:boolean;publicUrl:string;stats:{days:number;views:number;qr:number;clicks:number;clickRate:number|null}}
type PanelProps={profileId:string;endpoint?:string;showAccessStatus?:boolean;homeShortcut?:boolean;scopeQuery?:string;publication?:{published:boolean;publicUrl:string};onPendingChange?:(dirty:boolean,busy:boolean)=>void}
/** Reusable UI; endpoint and identity are supplied by an authorized product adapter. */
export default function ReviewsTenantPanel(props:PanelProps){
  // A pending load/save from another identity cannot populate this instance's name or URL.
  return <ReviewsTenantPanelForProfile key={JSON.stringify([props.endpoint??'/me/profile/reviews',props.profileId,props.scopeQuery??''])} {...props}/>
}
function ReviewsTenantPanelForProfile({profileId,endpoint='/me/profile/reviews',showAccessStatus=false,homeShortcut=false,scopeQuery='',publication,onPendingChange}:PanelProps){
  const kitLinks=useKitSectionLinks(
    profileId,
    endpoint==='/me/profile/reviews' && !scopeQuery
  )
  const path=endpoint+'/'+encodeURIComponent(profileId)
  const requestPath=path+(scopeQuery?'?'+scopeQuery:'')
  const [data,setData]=useState<Settings|null>(null)
  const [days,setDays]=useState(30)
  const readPath=requestPath+(scopeQuery?'&':'?')+'days='+days
  const [enabled,setEnabled]=useState(false)
  const [visibilityTouched,setVisibilityTouched]=useState(false)
  const [url,setUrl]=useState('')
  // null = manual; empty = search with no verified selection.
  const [searchDraft,setSearchDraft]=useState<string|null>(null)
  const [manualName,setManualName]=useState('')
  const [searchName,setSearchName]=useState('')
  const changeSearchDraft=useCallback((next:string|null)=>{setSearchDraft(next);setSearchName('')},[])
  const changeManualUrl=(next:string)=>{
    if(!normalizeGoogleReviewUrl(next.trim())||normalizeGoogleReviewUrl(next.trim())!==normalizeGoogleReviewUrl(url.trim()))setManualName('')
    setUrl(next)
  }
  const [message,setMessage]=useState('')
  const [loadError,setLoadError]=useState(false)
  const [unavailable,setUnavailable]=useState(false)
  const [busy,setBusy]=useState(false)
  const [expanded,setExpanded]=useState(!homeShortcut)
  useEffect(()=>{
    let live=true
    setData(null);setVisibilityTouched(false);changeSearchDraft(null);setManualName('');setMessage('');setLoadError(false);setUnavailable(false)
    apiGet(readPath).then(r=>{
      if(!live)return
      if(!r?.ok){if(r?.error==='Reseñas no disponible temporalmente.')setLoadError(true);else setUnavailable(true);return}
      setData(r.data);setEnabled(r.data.enabled);setUrl(r.data.googleReviewUrl);setManualName(r.data.googleReviewBusinessName??'')
    }).catch(()=>{if(live)setLoadError(true)})
    return()=>{live=false}
  },[readPath,changeSearchDraft])
  const effectiveName=(searchDraft===null?manualName:searchName).trim()
  const supportsBusinessName=typeof data?.googleReviewBusinessName==='string'
  const effectiveUrl=searchDraft===null?url:searchDraft
  const autoEnabled=!visibilityTouched&&Boolean(data)&&!data?.googleReviewUrl&&Boolean(normalizeGoogleReviewUrl(effectiveUrl.trim()))
  const effectiveEnabled=enabled||autoEnabled
  const dirty=Boolean(data&&(effectiveEnabled!==data.enabled||(searchDraft===null?url:searchDraft)!==data.googleReviewUrl||searchDraft!==null||(supportsBusinessName&&effectiveName!==data.googleReviewBusinessName)))
  useEffect(()=>{onPendingChange?.(dirty,busy)},[dirty,busy,onPendingChange])
  useEffect(()=>()=>onPendingChange?.(false,false),[onPendingChange])
  if(loadError)return <p role="status" className="text-sm text-slate-600">Reseñas no está disponible temporalmente.</p>
  if(!data)return showAccessStatus?<p role="status" className="rounded-xl border bg-white p-4 text-sm text-slate-600">{unavailable?'Reseñas no está disponible para esta cuenta.':'Cargando configuración de reseñas…'}</p>:null
  if(homeShortcut&&!expanded)return <button type="button" onClick={()=>setExpanded(true)} className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left text-slate-800"><KawvoActionContent name="reviews" title="Reseñas" detail="Google, QR y estadísticas"/></button>
  const shareUrl=kitLinks?.reviews || (publication?publication.publicUrl+'?share=reviews#resenas':data.publicUrl+'?share=reviews#resenas')
  const qrUrl=kitLinks?.reviews || (publication?publication.publicUrl+'?src=reviews-qr#resenas':data.publicUrl+'?src=reviews-qr#resenas')
  const published=publication?.published??data.published
  const canShare=data.enabled&&published&&Boolean((publication?.publicUrl??data.publicUrl)&&data.googleReviewUrl)
  const canSave=searchDraft===null||Boolean(searchDraft&&(!supportsBusinessName||effectiveName))
  const save=async()=>{
    if(!canSave||busy)return
    setBusy(true);setMessage('')
    try{
      const r=await apiPut(requestPath,{enabled:effectiveEnabled,googleReviewUrl:effectiveUrl.trim(),...(supportsBusinessName?{googleReviewBusinessName:effectiveName}:{})})
      if(!r?.ok){setMessage(r?.error||'No se pudo guardar.');return}
      const next=await apiGet(readPath)
      if(!next?.ok){setMessage('Guardado; vuelve a abrir el módulo para comprobarlo.');return}
      setVisibilityTouched(false);setData(next.data);setEnabled(next.data.enabled);setUrl(next.data.googleReviewUrl);setManualName(next.data.googleReviewBusinessName??'');changeSearchDraft(null);setMessage('Configuración guardada.')
    }catch{setMessage('No pudimos comprobar el guardado.')}finally{setBusy(false)}
  }
  const copy=async()=>{
    try{await navigator.clipboard.writeText(shareUrl);setMessage('Enlace copiado.')}catch{setMessage('No pudimos copiar. Selecciona el enlace.')}
  }
  return <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900">
    {homeShortcut&&<button type="button" onClick={()=>setExpanded(false)} className="mb-3 min-h-11 text-sm font-bold text-cyan-800">Volver a Inicio</button>}
    <div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-cyan-800"><FiStar className="h-5 w-5" aria-hidden="true"/></span><div className="min-w-0"><h2 className="text-base font-bold">Reseñas</h2><p className="text-xs text-slate-600">Invita a tus clientes a opinar en Google.</p></div></div>
    <div className="mt-4"><GoogleReviewLinkEditor key={requestPath+'|'+data.googleReviewUrl} path={path} scopeQuery={scopeQuery} value={url} onChange={changeManualUrl} searchDraft={searchDraft} onSearchDraftChange={changeSearchDraft} businessNameEnabled={supportsBusinessName} reviewBusinessName={searchDraft===null?manualName:searchName} onReviewBusinessNameChange={searchDraft===null?setManualName:setSearchName} capability={data.googleSearch} disabled={busy}/></div>
    <form className="mt-4 space-y-3" onSubmit={e=>{e.preventDefault();void save()}}>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={effectiveEnabled} onChange={e=>{setVisibilityTouched(true);setEnabled(e.target.checked)}} disabled={busy}/> Mostrar sección de reseñas</label>
      {!canSave&&<p role="status" className="text-sm text-slate-600">Selecciona un establecimiento real y confirma su nombre para guardar, o vuelve al modo manual. Tu enlace guardado no se ha modificado.</p>}
      <button disabled={busy||!canSave} className="min-h-11 w-full rounded-xl bg-slate-900 px-3 font-bold text-white disabled:opacity-50">{busy?'Guardando…':'Guardar'}</button>
    </form>
    {canShare&&<div className="mt-4 space-y-2"><label className="block text-sm">Enlace de reseñas<input readOnly value={shareUrl} className="mt-1 w-full min-w-0 rounded-xl border p-3 text-sm"/></label><div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><button type="button" className="min-h-11 rounded-xl border p-2 text-sm font-bold" onClick={()=>void copy()}>Copiar</button><a href={'https://wa.me/?text='+encodeURIComponent('Tu opinión es de suma importancia para nosotros.\n'+shareUrl)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center rounded-xl border p-2 text-sm font-bold">Compartir</a><ReviewQrAction key={qrUrl} qrUrl={qrUrl} onFeedback={setMessage}/></div></div>}
    {!published&&<p className="mt-3 text-xs text-slate-600">El enlace y QR estarán disponibles al publicar tu presentación.</p>}
    {message&&<p role="status" className="mt-3 break-words text-sm text-slate-700">{message}</p>}
    <div className="mt-5 border-t pt-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Estadísticas de reseñas</h3><label className="text-sm">Período <select value={days} disabled={busy||dirty} onChange={e=>setDays(Number(e.target.value))} className="min-h-11 rounded-lg border p-2"><option value={7}>7 días</option><option value={30}>30 días</option><option value={90}>90 días</option></select></label></div>
      <div className="mt-3 grid grid-cols-2 gap-2">{[['Visitas',data.stats.views],['Accesos atribuidos al QR',data.stats.qr],['Clics en Google',data.stats.clicks],['Tasa de clics',data.stats.clickRate===null?'—':data.stats.clickRate+'%']].map(([label,value])=><div key={label} className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-600">{label}</p><strong className="text-xl">{value}</strong></div>)}</div>
      <p className="mt-2 text-xs text-slate-500">Los clics no acreditan reseñas publicadas. El origen QR se atribuye al enlace marcado.</p>
    </div>
  </section>
}

/** The published/enabled gate stays in the parent; unmount invalidates pending QR work. */
function ReviewQrAction({qrUrl,onFeedback}:{qrUrl:string;onFeedback:(message:string)=>void}){
  const {qrBusy,previewQr,qrModal}=useProfileQrDownload({targetUrl:qrUrl,filename:'kawvo-resenas.png',onFeedback,description:'Este QR abre directamente la sección de reseñas de tu perfil Kawvo.',imageAlt:'Vista previa del código QR de reseñas'})
  return <><button type="button" disabled={qrBusy} className="min-h-11 rounded-xl border p-2 text-sm font-bold disabled:opacity-50" onClick={()=>void previewQr()}>{qrBusy?'Generando QR…':'Descargar QR'}</button>{qrModal}</>
}
