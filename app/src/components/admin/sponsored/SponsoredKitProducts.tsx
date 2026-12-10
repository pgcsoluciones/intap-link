import { useEffect,useState } from 'react'
import { apiGet,apiPatch } from '../../../lib/api'
import { downloadQrPng } from '../../../../../shared/qr-file-delivery'
type Kit={id:string;public_code:string;display_code?:string;name?:string;location?:string;kit_links:{principal:string;banks:string;reviews:string}}
export default function SponsoredKitProducts({profileId,query}:{profileId:string;query:string}){
  const [kit,setKit]=useState<Kit|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
  const [name,setName]=useState(''),[location,setLocation]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('')
  const path='/me/sponsored-profile/kit/'+encodeURIComponent(profileId)+query
  useEffect(()=>{
    let live=true
    setKit(null);setLoading(true);setError('');setNotice('')
    apiGet<{ok:boolean;data:Kit|null}>(path).then(response=>{
      if(!live)return
      setKit(response.data);setName(response.data?.name||'');setLocation(response.data?.location||'')
    }).catch(err=>{if(live)setError(err instanceof Error?err.message:'No se pudo consultar el KIT.')}).finally(()=>{if(live)setLoading(false)})
    return()=>{live=false}
  },[path])
  async function save(){
    setBusy(true);setNotice('');setError('')
    try{await apiPatch(path,{name,location});setNotice('Datos privados guardados.')}
    catch(err){setError(err instanceof Error?err.message:'No se pudieron guardar.')}
    finally{setBusy(false)}
  }
  async function share(url:string,key:string,download:boolean){
    setError('');setNotice('')
    try{
      if(download){const {toDataURL}=await import('qrcode');downloadQrPng(await toDataURL(url,{width:1400,margin:4,errorCorrectionLevel:'H'}),'kawlink-'+key+'.png')}
      else {await navigator.clipboard.writeText(url);setNotice('Enlace copiado.')}
    }catch{setError('No se pudo completar la acción.')}
  }
  if(!loading&&!error&&!kit)return null
  return <section id="sponsored-kit-products" className="min-w-0 space-y-3 rounded-3xl border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-black">Mis productos</h2>
    {loading&&<p role="status">Consultando KIT…</p>}
    {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
    {notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {kit&&<>
      <p className="text-sm font-bold break-all">Código físico: {kit.display_code||kit.public_code}</p>
      <p className="text-sm text-slate-600">Puedes reutilizar los QR de tu KIT sin generar nuevos dispositivos. Los destinos respetan la publicación y los módulos habilitados.</p>
      <label className="block text-sm font-semibold">Nombre privado<input value={name} maxLength={120} onChange={e=>setName(e.target.value)} className="mt-1 w-full min-w-0 rounded-xl border p-2"/></label>
      <label className="block text-sm font-semibold">Ubicación privada<input value={location} maxLength={160} onChange={e=>setLocation(e.target.value)} className="mt-1 w-full min-w-0 rounded-xl border p-2"/></label>
      <button type="button" disabled={busy} onClick={()=>void save()} className="rounded-xl bg-cyan-800 px-4 py-2 font-bold text-white disabled:opacity-50">Guardar datos privados</button>
      {([{key:kit.public_code,label:'Presentación',url:kit.kit_links.principal},{key:'bk-'+kit.public_code,label:'Cuentas bancarias',url:kit.kit_links.banks},{key:'rs-'+kit.public_code,label:'Reseñas',url:kit.kit_links.reviews}]).map(link=><div key={link.key} className="min-w-0 rounded-xl border p-3">
        <p className="font-bold">{link.label}</p><p className="break-all text-xs text-slate-600">{link.url}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={()=>void share(link.url,link.key,false)} className="rounded-lg border px-3 py-2 text-sm font-bold">Copiar enlace</button>
          <button type="button" onClick={()=>void share(link.url,link.key,true)} className="rounded-lg border px-3 py-2 text-sm font-bold">Descargar QR</button>
        </div>
      </div>)}
    </>}
  </section>
}
