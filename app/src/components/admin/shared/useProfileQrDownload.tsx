import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Options = {
  targetUrl: string
  filename: string
  onFeedback: (message: string) => void
  description?: string
  imageAlt?: string
}

/** Existing Mi cuenta QR flow, extracted for reuse. One generator and one preview/download UI. */
export function useProfileQrDownload({targetUrl,filename,onFeedback,description='Este QR abre directamente tu perfil Kawvo.',imageAlt='Vista previa del código QR de tu perfil'}:Options){
  const [qrBusy,setQrBusy]=useState(false)
  const [qrPreview,setQrPreview]=useState<{targetUrl:string;filename:string;png:string}|null>(null)
  const sequence=useRef(0)
  const pending=useRef(false)

  // Invalidate pending work and close stale previews on identity/destination change or unmount.
  useEffect(()=>{
    setQrBusy(false)
    setQrPreview(null)
    return ()=>{sequence.current++;pending.current=false}
  },[targetUrl,filename])

  const previewQr=async()=>{
    if(!targetUrl||pending.current)return
    pending.current=true
    const request=++sequence.current
    setQrBusy(true)
    onFeedback('')
    try{
      const QRCode=await import('qrcode')
      const dataUrl=await QRCode.toDataURL(targetUrl,{width:1400,margin:3,errorCorrectionLevel:'H',color:{dark:'#111111',light:'#FFFFFF'}})
      if(sequence.current===request)setQrPreview({targetUrl,filename,png:dataUrl})
    }catch{
      if(sequence.current===request)onFeedback('No pudimos generar el QR en este momento.')
    }finally{
      if(sequence.current===request){pending.current=false;setQrBusy(false)}
    }
  }
  const close=()=>setQrPreview(null)
  const current=qrPreview?.targetUrl===targetUrl&&qrPreview?.filename===filename?qrPreview:null
  const downloadQr=()=>{
    if(!current)return
    const link=document.createElement('a')
    link.href=current.png
    link.download=current.filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    onFeedback('QR descargado.')
  }
  const qrModal=current?createPortal(
    <div className="fixed inset-0 z-[140] flex items-end justify-center bg-slate-950/55 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Vista previa del código QR" onMouseDown={event=>{if(event.target===event.currentTarget)close()}}>
      <article className="w-full max-w-[390px] rounded-[26px] bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between"><h2 className="text-lg font-black">Tu código QR</h2><button type="button" onClick={close} className="rounded-full bg-slate-100 px-3 py-2 text-xs font-bold text-slate-600">Cerrar</button></div>
        <div className="mt-5 flex justify-center"><img src={current.png} alt={imageAlt} className="h-56 w-56 rounded-2xl border border-slate-200"/></div>
        <p className="mt-4 text-center text-sm leading-6 text-slate-500">{description}</p>
        <button type="button" onClick={downloadQr} className="mt-4 w-full rounded-xl bg-slate-950 px-4 py-3 text-sm font-black text-white">Descargar código QR</button>
      </article>
    </div>,document.body):null
  return {qrBusy,previewQr,qrModal}
}
