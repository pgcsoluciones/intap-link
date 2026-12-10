import {sponsoredEntryUrl} from './sponsored-shell-gate'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { API_BASE, apiGet, apiPost } from '../../../lib/api'
import {sponsoredContinuationLogin} from '../../../lib/sponsored-activation-continuation'

const KEY='kawvo_sponsored_public_code'
const PANEL_KEY='kawvo_sponsored_panel_resume'
const CONSENT_VERSION='sponsored-v1.1-2026-09-17'

export default function SponsoredActivation(){
  const navigate=useNavigate(); const [params]=useSearchParams()
  const [loading,setLoading]=useState(true); const [requiresLogin,setRequiresLogin]=useState(false); const [resumePanelUrl,setResumePanelUrl]=useState(''); const [error,setError]=useState(''); const [sponsor,setSponsor]=useState<any>(null); const [label,setLabel]=useState('Llavero Kawvo'); const [displayCode,setDisplayCode]=useState(''); const [accepted,setAccepted]=useState(false); const [email,setEmail]=useState(''); const [identityConfirmed,setIdentityConfirmed]=useState(false); const [switching,setSwitching]=useState(false)
  const code=String(params.get('public_code')||sessionStorage.getItem(KEY)||localStorage.getItem(KEY)||'').trim().toUpperCase()

  function activateLater(){
    // Posponer no activa ni reclama el producto. Limpia cualquier reanudación implícita.
    sessionStorage.removeItem(KEY);localStorage.removeItem(KEY)
    sessionStorage.removeItem(PANEL_KEY);localStorage.removeItem(PANEL_KEY)
    window.location.replace('https://intaprd.com/')
  }

  function enterSponsoredPanel(nextUrl='/admin/sponsored'){
    sessionStorage.removeItem(KEY);localStorage.removeItem(KEY)
    sessionStorage.setItem(PANEL_KEY,'1');localStorage.setItem(PANEL_KEY,'1')
    navigate(sponsoredEntryUrl(nextUrl,window.location.search,import.meta.env.MODE,window.location.hostname),{replace:true})
  }

  useEffect(()=>{setDisplayCode('');if(!code){setError('No encontramos el código de este producto.');setLoading(false);return}sessionStorage.setItem(KEY,code);localStorage.setItem(KEY,code);let alive=true;(async()=>{try{const me:any=await apiGet('/me').catch(()=>({ok:false}));if(!alive)return;setRequiresLogin(!me?.ok);setEmail(me?.ok?String(me.data?.email||'').trim().toLowerCase():'');setIdentityConfirmed(false);setAccepted(false);const status:any=await apiPost('/public/artifacts/scan/status',{public_code:code});if(!alive)return;if(!status?.ok){setError(status?.error||'No pudimos validar este producto.');return}setDisplayCode(status.state==='sponsored_pending_activation' ? String(status.artifact?.display_code||'') : '');setSponsor(status.sponsor||null);setLabel(status.artifact?.label||'Producto Kawvo');if(status.state==='activated'&&status.next_url){sessionStorage.removeItem(KEY);localStorage.removeItem(KEY);window.location.replace(status.next_url);return}if(status.state==='sponsored_draft_owner'&&status.next_url){setResumePanelUrl(String(status.next_url));return}if(status.state!=='sponsored_pending_activation'&&status.state!=='sponsored_draft_owner'){setError(status.message||'Este producto no está disponible para activación.')}}catch{if(alive)setError('No pudimos validar este producto.')}finally{if(alive)setLoading(false)}})();return()=>{alive=false}},[code,navigate])

  function clearPending(){
    for(const storage of [sessionStorage,localStorage]){
      storage.removeItem(KEY);storage.removeItem(PANEL_KEY);
      storage.removeItem('kawvo_intap_active_tab_v1');
    }
  }
  async function switchAccount(){
    if(loading||switching)return
    setSwitching(true);setError('');setIdentityConfirmed(false);setAccepted(false)
    try{
      const result:any=await apiPost('/auth/logout',{})
      if(!result?.ok)throw Error('No pudimos cerrar la sesión actual.')
      const verify=await fetch(API_BASE+'/me',{credentials:'include',cache:'no-store'})
      if(verify.status!==401)throw Error('No pudimos confirmar el cierre de sesión. No se activó el producto.')
      clearPending()
      window.location.assign(sponsoredContinuationLogin(code))
    }catch(e){setError(e instanceof Error?e.message:'No pudimos cambiar de cuenta.')}
    finally{setSwitching(false)}
  }
  async function activate(){
    if(loading||switching||!accepted||requiresLogin||!email||!identityConfirmed)return
    setLoading(true);setError('')
    try{
      const json:any=await apiPost('/me/sponsored-profile/claim',{public_code:code,consent_accepted:true,consent_version:CONSENT_VERSION,confirm_account:true,confirm_email:email})
      if(!json?.ok){
        setIdentityConfirmed(false);setAccepted(false)
        setError(json?.error||'No pudimos activar este producto.')
        return
      }
      if(email==='intapcard@gmail.com'){clearPending();navigate('/admin/accounts',{replace:true});return}
      enterSponsoredPanel(String(json.data?.next_url||'/admin/sponsored'))
    }catch{setError('No pudimos completar la activación. Verifica el estado antes de reintentar.')}
    finally{setLoading(false)}
  }

  const sponsorName=sponsor?.name||'tu patrocinador'
  return <main className="min-h-screen bg-[#f7f9fc] px-5 py-8 font-['Inter',sans-serif] text-slate-950"><section className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[460px] flex-col justify-center"><div className="rounded-[30px] border border-slate-200 bg-white p-6 text-center shadow-[0_20px_60px_rgba(15,23,42,0.08)]">
    {sponsor?.logo_url?<img src={sponsor.logo_url} alt={sponsor.name||'Patrocinador'} className="mx-auto mb-5 max-h-16 max-w-[180px] object-contain"/>:<p className="text-[11px] font-black uppercase tracking-[.22em] text-cyan-600">KAWVO LINK</p>}
    <h1 className="mt-3 text-[28px] font-black tracking-[-.04em]">Impulsamos tu crecimiento digital</h1>
    <p className="mt-3 text-[15px] leading-6 text-slate-500">{sponsor?.name?`${sponsor.name} te entrega esta herramienta para ayudarte a presentar mejor tu trabajo y fortalecer tu presencia digital.`:'Activa tu producto patrocinado y crea tu presentación profesional.'}</p>
    {!error&&displayCode&&<p className="mt-2 text-sm font-bold text-slate-700">Estás configurando el dispositivo <strong>{displayCode}</strong></p>}
    <div className="mt-6 rounded-2xl bg-slate-50 p-4 text-left"><p className="text-[11px] font-black uppercase tracking-[.12em] text-slate-400">Producto</p><p className="mt-1 font-black">{label}</p><p className="mt-3 text-xs font-bold text-slate-500">Número físico</p><p className="mt-1 text-lg font-black text-slate-950">{displayCode||'No disponible en el registro'}</p></div>

    {!resumePanelUrl&&!loading&&<div className="mt-5 rounded-2xl border border-slate-200 p-4 text-left">
      <h2 className="font-black">Confirma tu cuenta</h2>
      {email?<><p className="mt-2 break-all text-sm">Sesión activa: <strong>{email}</strong></p>
        <p className="mt-2 text-sm text-slate-600">Si continúas, esta presentación quedará asociada a este correo. Si pertenece a otra persona, utiliza su cuenta.</p>
        <label className="mt-3 flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={identityConfirmed} disabled={switching} onChange={e=>{setIdentityConfirmed(e.target.checked);setError('')}}/> Confirmo que deseo vincular el producto a este correo.</label>
        <button type="button" disabled={switching} onClick={()=>void switchAccount()} className="mt-3 min-h-11 w-full rounded-xl border border-slate-300 px-3 py-3 text-sm font-bold">{switching?'Verificando cierre…':'Usar otro correo'}</button>
        <p className="mt-2 text-xs text-slate-500">Para cambiar de cuenta, inicia sesión con el otro correo. Volverás a este producto para confirmar la nueva cuenta. El código no se consume al cambiar.</p>
      </>:<><p className="mt-2 text-sm">Inicia sesión con el correo propietario para continuar con este producto.</p><button type="button" onClick={()=>{clearPending();window.location.assign(sponsoredContinuationLogin(code))}} className="mt-3 min-h-11 w-full rounded-xl border px-3 py-3 font-bold">Iniciar sesión</button></>}
    </div>}
    {!error&&!requiresLogin&&email&&<div className="mt-5 rounded-[22px] border border-cyan-100 bg-cyan-50/60 p-4 text-left"><p className="text-sm font-black text-slate-800">Antes de activar, queremos que lo tengas claro</p><p className="mt-2 text-[13px] leading-6 text-slate-600">Esta presentación digital es impulsada por <strong>{sponsorName}</strong> como una contribución a la digitalización y modernización de sus clientes y aliados.</p><p className="mt-2 text-[13px] leading-6 text-slate-600">Como parte de este beneficio, al final de tu presentación aparecerá un <strong>cintillo discreto</strong> identificando a {sponsorName} como la marca que impulsa esta iniciativa. Su finalidad es acompañar y fortalecer tu presencia digital, no competir con tu negocio.</p><p className="mt-2 text-[13px] leading-6 text-slate-600"><strong>Tu presentación y tus datos son únicamente tuyos.</strong> Tú eres el único dueño y responsable de la información que publiques y decides qué mostrar en tu perfil. <strong>{sponsorName} no tendrá acceso a tu cuenta, tus credenciales ni a los datos que administres.</strong> El cintillo solo reconoce su aporte a esta iniciativa y no le otorga control sobre tu presentación.</p><label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-3"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} className="mt-1 h-4 w-4 shrink-0"/><span className="text-[13px] leading-5 text-slate-700"><strong>Estoy de acuerdo</strong> con estas condiciones de patrocinio y deseo activar mi presentación digital.</span></label></div>}

    <button type="button" onClick={activateLater} className="mt-4 w-full rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-black text-slate-700">Activar luego</button>
    {resumePanelUrl&&<button type="button" onClick={()=>enterSponsoredPanel(resumePanelUrl)} className="mt-4 w-full rounded-2xl bg-cyan-700 px-4 py-4 text-sm font-black text-white">Abrir mi presentación en borrador</button>}
    {error&&<p className="mt-4 rounded-xl bg-rose-50 px-3 py-3 text-sm font-semibold text-rose-600">{error}</p>}
    {!error&&!resumePanelUrl&&!requiresLogin&&email&&<><button type="button" onClick={()=>void activate()} disabled={loading||switching||!identityConfirmed||!accepted} className="mt-6 w-full rounded-2xl bg-slate-950 px-4 py-4 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-35">{loading?'Preparando…':'Aceptar y activar mi llavero'}</button><p className="mt-4 text-xs leading-5 text-slate-400">Tu presentación patrocinada será permanente y podrás personalizar tus datos cuando quieras.</p></>}
  </div></section></main>
}
