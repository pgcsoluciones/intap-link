import SponsoredKitProducts from './SponsoredKitProducts'
import ReviewsTenantPanel from '../shared/ReviewsTenantPanel'
import {KawvoActionContent} from '../shared/KawvoAdminIcon'
import type {SponsorPresentationHost} from './sponsor-shell-navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation,useNavigate } from 'react-router-dom'
import AppointmentManager from '../../appointments/AppointmentManager'
import KawvoProfileIdentity from '../shared/KawvoProfileIdentity'
import KawvoReadyToPublish from '../shared/KawvoReadyToPublish'
import SponsoredUnifiedShell,{SponsoredProfileIndex,SponsoredAgendaIndex} from './SponsoredUnifiedShell'
import { FaAddressCard, FaCalendarAlt, FaClock, FaInstagram, FaMapMarkerAlt, FaWhatsapp } from 'react-icons/fa'
import { activeIntapTabHeaders, API_BASE, apiGet, apiPatch, apiPost } from '../../../lib/api'
import { optimizeImageBlobForUpload } from '../../../lib/imageUploadOptimization'
import ImageCropModal from '../ImageCropModal'
import FreeSupportPanel from '../free/FreeSupportPanel'
import SponsoredStarterOnboarding from './SponsoredStarterOnboarding'
import {sponsoredMissingFields} from '../../../lib/sponsored-publication-readiness'
import { SponsoredBankAccountsSection } from './SponsoredBankAccounts'
import { shouldReplaceSponsoredDraft, shouldShowSponsoredShell,installSponsoredPopGuard,isSponsoredShellRequest,sponsoredShellUrl,sponsoredSurface,type SponsoredTab,type SponsoredModule }  from './sponsored-shell-gate'

const palettes=[
  ['blue','Azul profesional','#174a9f','#eef5ff'],
  ['teal','Verde azulado','#0f766e','#ecfdf5'],
  ['slate','Gris elegante','#334155','#f1f5f9'],
  ['burgundy','Borgoña','#9f1239','#fff1f2'],
  ['gold','Dorado','#8a6423','#fffbeb'],
]
const emptySchedule=[{day:'Lunes a Viernes',hours:'8:00 AM - 6:00 PM'},{day:'Sábados',hours:'9:00 AM - 1:00 PM'}]
const SPONSOR_URL='https://nfc.kawvoia.com/respuesta?origen=perfil-patrocinado&interes=patrocinador'
type PendingImage={file:File;kind:'avatar'|'hero'|'gallery'}|null
type FeedbackTarget='identity'|'location'|'gallery'|'actions'|''
type PublicationAnchor='home'|'master'|'editor'|'ready'
const RD_AREA_CODES=/^(809|829|849)/

function normalizePhone(input:string){const value=input.trim();if(!value)return'';const hadPlus=value.startsWith('+');const digits=value.replace(/\D/g,'');if(digits.length===10&&RD_AREA_CODES.test(digits))return`+1${digits}`;if(digits.length===11&&digits.startsWith('1')&&RD_AREA_CODES.test(digits.slice(1)))return`+${digits}`;if(hadPlus&&digits.length>=7&&digits.length<=15)return`+${digits}`;return digits.length>=7&&digits.length<=15?digits:value}
function mapsSearchUrl(query:string){return`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
function mapsEmbedUrl(query:string){return`https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`}
function publicOrigin(){const host=window.location.hostname.toLowerCase();if(host==='app.preview.intaprd.com')return'https://preview.intaprd.com';if(host==='app.intaprd.com')return'https://intaprd.com';const configured=String(import.meta.env.VITE_WEB_URL||'').replace(/\/$/,'');return configured||'https://intaprd.com'}

export default function SponsoredDashboard({mode='beneficiary',masterShell}:{mode?:'beneficiary'|'master';masterShell?:SponsorPresentationHost}){
  const isMaster=mode==='master'
  const location=useLocation(),navigate=useNavigate()
  const masterRequested=isMaster&&Boolean(masterShell)
  const shellRequested=masterRequested||!isMaster&&isSponsoredShellRequest(import.meta.env.MODE,window.location.hostname,location.search)
  const surface=masterRequested?masterShell!.surface:sponsoredSurface(location.search),shellTab=surface.tab
  const lastSurface=useRef(surface)
  const legacyPanel=new URLSearchParams(location.search).get('sp_legacy')==='1'
  const[bankPending,setBankPending]=useState(false)
  const[reviewsPending,setReviewsPending]=useState(false),[reviewsBusy,setReviewsBusy]=useState(false)
  const onReviewsPending=useCallback((dirty:boolean,busy:boolean)=>{setReviewsPending(dirty);setReviewsBusy(busy)},[])
  const[bankAllowed,setBankAllowed]=useState(false),[agendaAllowed,setAgendaAllowed]=useState(false)
  const[publicationConfirm,setPublicationConfirm]=useState<PublicationAnchor|null>(null)
  const[publicationFeedback,setPublicationFeedback]=useState<PublicationAnchor|null>(null)
  const tourRequested=useRef(false)
  const operationLock=useRef(false),requestSerial=useRef(0),approvedExit=useRef(false)
  const loadedContext=useRef({query:'',id:''})
  const [draftChanged,setDraftChanged]=useState(false)
  const draftRevision=useRef(0)
  const markDraft=()=>{if(!shellRequested)return;approvedExit.current=false;draftRevision.current+=1;setDraftChanged(true)}
  const selectedProfileId=!isMaster?String(new URLSearchParams(window.location.search).get('profile_id')||'').trim():''
  const profileParams=new URLSearchParams()
  if(isMaster)profileParams.set('scope','master')
  else if(selectedProfileId)profileParams.set('profile_id',selectedProfileId)
  const profileScopeQuery=profileParams.toString()?`?${profileParams.toString()}`:''
  const profileScopeParam=profileParams.toString()?`&${profileParams.toString()}`:''
  const avatarRef=useRef<HTMLInputElement>(null)
  const heroRef=useRef<HTMLInputElement>(null)
  const galleryRef=useRef<HTMLInputElement>(null)
  const galleryBatchRef=useRef<HTMLInputElement>(null)
  const[commercialLinks,setCommercialLinks]=useState<{contact_url:string;contact_label:string;resource_url:string;resource_label:string}>({contact_url:'',contact_label:'',resource_url:'',resource_label:''})
  const[data,setData]=useState<any>(null)
  const[loading,setLoading]=useState(true)
  const[publicationReminder,setPublicationReminder]=useState(false)
  const remindedProfiles=useRef(new Set<string>())
  const[saving,setSaving]=useState(false)
  const[uploading,setUploading]=useState('')
  const[pending,setPending]=useState<PendingImage>(null)
  const[message,setMessage]=useState('')
  const[error,setError]=useState('')
  const[feedbackTarget,setFeedbackTarget]=useState<FeedbackTarget>('')
  const[previewQuery,setPreviewQuery]=useState('')
  const[selectedLocation,setSelectedLocation]=useState(false)
  const[locating,setLocating]=useState(false)
  const[viewMode,setViewMode]=useState<'edit'|'preview'>('edit')
  const[galleryBatchProgress,setGalleryBatchProgress]=useState('');const[agendaEnabled,setAgendaEnabled]=useState(false)
  const[isIntapMulticuenta,setIsIntapMulticuenta]=useState(false)
  useEffect(()=>{
    let alive=true
    setIsIntapMulticuenta(false)
    apiGet('/me/intapcard/active-account').then((r:any)=>{
      if(alive)setIsIntapMulticuenta(Boolean(r?.ok&&r.data?.active?.kind===(isMaster?'sponsor':'sponsored')&&(isMaster||!selectedProfileId||r.data.active.id===selectedProfileId)))
    }).catch(()=>{if(alive)setIsIntapMulticuenta(false)})
    return()=>{alive=false}
  },[isMaster,selectedProfileId])
  useEffect(()=>{if(isMaster)return;apiGet(`/me/sponsored-profile/commercial-links${profileScopeQuery}`).then((r:any)=>{if(r?.ok)setCommercialLinks(r.data)}).catch(()=>undefined)},[isMaster,profileScopeQuery])
  const[form,setForm]=useState<any>({username:'',business_name:'',specialization:'',what_we_do:'',avatar_url:'',hero_url:'',map_url:'',show_avatar:true,phone:'',whatsapp:'',email:'',instagram:'',address:'',schedule:emptySchedule,gallery:[],gallery_title:'Catálogo',palette_id:'blue',quote_button_visible:true,appointment_button_visible:false})

  useEffect(()=>{if(data?.id&&(!selectedProfileId||String(data.id)===selectedProfileId))lastSurface.current=surface},[location.search,data?.id])
  const shellEnabled=(masterRequested&&data?.sponsor?.id===masterShell?.sponsorId&&Boolean(data?.id))||shouldShowSponsoredShell({mode:import.meta.env.MODE,hostname:window.location.hostname,search:location.search,isMaster,legacyPanel,profileId:data?.id})
  const agendaModuleOpen=shellEnabled&&shellTab==='agenda'&&Boolean(surface.section)&&agendaAllowed
  const inFlight=Boolean(saving||uploading||pending||locating||reviewsBusy)
  useEffect(()=>{if(bankPending||reviewsPending||inFlight)approvedExit.current=false},[bankPending,reviewsPending,inFlight])
  function canExit(){
    if(!shellRequested)return true
    if(inFlight||operationLock.current||agendaModuleOpen){setFeedbackTarget('actions');setError(agendaModuleOpen?'Usa Volver desde Agenda para conservar sus cambios y regresar a tu presentación.':'Espera a que terminen las operaciones pendientes antes de salir.');return false}
    if((draftChanged||bankPending||reviewsPending)&&!window.confirm('Tienes cambios sin guardar. ¿Salir y descartar los cambios locales?'))return false
    approvedExit.current=true;return true
  }
  useEffect(()=>{
    if(!shellRequested)return
    const warn=(event:BeforeUnloadEvent)=>{if(!approvedExit.current&&(draftChanged||bankPending||reviewsPending||inFlight)){event.preventDefault();event.returnValue=''}}
    const beforeExit=(event:Event)=>{if(!canExit())event.preventDefault()}
    const intercept=(event:MouseEvent)=>{
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
      const target=event.target as Element|null,link=target?.closest('a[href]') as HTMLAnchorElement|null
      if(!link||link.target==='_blank'||link.hasAttribute('download'))return
      const destination=new URL(link.href,window.location.href)
      if(destination.href===window.location.href)return
      if(masterRequested&&destination.origin===window.location.origin&&destination.pathname==='/admin/sponsor'&&new URLSearchParams(destination.search).get('sm_sponsor')===masterShell?.sponsorId)return
      if(!canExit()){event.preventDefault();event.stopPropagation()}
    }
    const originIndex=window.history.state?.idx
    let restoring=false
    const pop=(event:PopStateEvent)=>{
      if(restoring){restoring=false;event.stopImmediatePropagation();return}
      const destination=new URL(window.location.href),next=destination.searchParams.get('profile_id')||''
      if(masterRequested&&destination.pathname==='/admin/sponsor'&&destination.searchParams.get('sm_sponsor')===masterShell?.sponsorId)return
      if(destination.pathname==='/admin/sponsored'&&next===selectedProfileId&&isSponsoredShellRequest(import.meta.env.MODE,window.location.hostname,destination.search))return
      if(canExit())return
      const targetIndex=event.state?.idx
      if(Number.isInteger(originIndex)&&Number.isInteger(targetIndex)&&originIndex!==targetIndex){event.stopImmediatePropagation();restoring=true;window.history.go(originIndex-targetIndex)}
    }
    window.addEventListener('beforeunload',warn);window.addEventListener('kawvo-sponsored-before-exit',beforeExit);const removePopGuard=masterRequested?()=>{}:installSponsoredPopGuard(pop);if(!masterRequested)document.addEventListener('click',intercept,true)
    return()=>{window.removeEventListener('beforeunload',warn);window.removeEventListener('kawvo-sponsored-before-exit',beforeExit);removePopGuard();document.removeEventListener('click',intercept,true)}
  },[shellRequested,draftChanged,bankPending,reviewsPending,inFlight,agendaModuleOpen,location.key])
  const shellNavigate=(tab:SponsoredTab,module?:SponsoredModule)=>{setPublicationConfirm(null);setPublicationFeedback(null);if(masterRequested){masterShell!.onNavigate({tab,module,query:surface.query});return}navigate(sponsoredShellUrl(selectedProfileId,{tab,module,query:surface.query}))}
  useEffect(()=>{
    if(!shellEnabled)return
    const reveal=(event:Event)=>{
      const labels=(event as CustomEvent<string[]>).detail||[],first=labels[0]||''
      const module:Record<string,SponsoredModule>={'Presentación':'identity','Contáctanos':'contact','Nuestro horario':'schedule','Galería':'gallery','Cuentas bancarias':'banks','Reseñas':'reviews','Apariencia':'appearance'}
      if(module[first])shellNavigate('profile',module[first])
      else if(first==='Guardar cambios')shellNavigate('profile','identity')
      else if(first==='Mi presentación')shellNavigate('home')
      else shellNavigate('more')
    }
    const openTour=()=>{tourRequested.current=true;shellNavigate('home')}
    window.addEventListener('kawvo-sponsored-tour-target',reveal);window.addEventListener('kawvo-sponsored-tour-open',openTour)
    return()=>{window.removeEventListener('kawvo-sponsored-tour-target',reveal);window.removeEventListener('kawvo-sponsored-tour-open',openTour)}
  },[shellEnabled,surface.query])
  useEffect(()=>{if(shellEnabled&&shellTab==='home'&&tourRequested.current){tourRequested.current=false;window.dispatchEvent(new Event('kawvo:sponsored-tour:start'))}},[shellEnabled,shellTab,location.key])
  useEffect(()=>{masterShell?.onReady(shellEnabled?String(data?.id||''):'',shellEnabled&&agendaAllowed)},[masterShell?.sponsorId,data?.id,shellEnabled,agendaAllowed])
  useEffect(()=>{if(masterRequested)setViewMode('edit')},[masterRequested,surface.tab,surface.module,surface.section])
  const moduleHidden=(module:SponsoredModule)=>shellEnabled&&(shellTab!=='profile'||surface.module!==module)
  // Do not turn a server-resolved profile ID into an explicit selector for ordinary accounts.

  function beginFeedback(target:FeedbackTarget){setPublicationFeedback(null);setFeedbackTarget(target);setError('');setMessage('')}
  const feedback=(target:FeedbackTarget)=>feedbackTarget===target&&(message||error)?<p className={`mt-2 rounded-xl px-3 py-2 text-sm font-semibold ${error?'bg-rose-50 text-rose-700':'bg-emerald-50 text-emerald-700'}`}>{error||message}</p>:null

  async function load({background=false,revisionAtStart,preserveForm=false}:{background?:boolean;revisionAtStart?:number;preserveForm?:boolean}={}){
    const serial=++requestSerial.current,loadRevision=revisionAtStart??draftRevision.current
    if(!background)setLoading(true)
    try{
      const json:any=await apiGet(`/me/sponsored-profile${profileScopeQuery}`)
      if(serial!==requestSerial.current)return null
      if(!json?.ok)throw new Error(json?.error||'No pudimos cargar tu perfil.')
      if(shellRequested&&(!json.data?.id||(masterRequested?json.data?.sponsor?.id!==masterShell?.sponsorId:json.data?.profile_role==='sponsor_owner')||(selectedProfileId&&String(json.data.id)!==selectedProfileId)||(background&&loadedContext.current.id&&String(json.data.id)!==loadedContext.current.id)))throw new Error('El perfil recibido no corresponde al perfil seleccionado. Comprueba la cuenta activa.')
      setData(json.data)
      if(json.data){
        loadedContext.current={query:profileScopeQuery,id:String(json.data.id||'')}
        setForm((current:any)=>!shouldReplaceSponsoredDraft(preserveForm,draftRevision.current,loadRevision)?current:({...current,...json.data,quote_button_visible:json.data.quote_button_visible!==false,appointment_button_visible:json.data.appointment_button_visible===true,schedule:Array.isArray(json.data.schedule)&&json.data.schedule.length?json.data.schedule:emptySchedule,gallery:Array.isArray(json.data.gallery)?json.data.gallery:[]}))
        if(shouldReplaceSponsoredDraft(preserveForm,draftRevision.current,loadRevision)){setPreviewQuery(String(json.data.address||''));setSelectedLocation(Boolean(json.data.map_url))}
        try{const agenda:any=await apiGet(`/me/sponsored-profile/appointments${profileScopeQuery}`);if(serial===requestSerial.current){const allowed=Boolean(agenda?.ok&&(!shellRequested||String(agenda.data?.profile?.id||'')===String(json.data.id)));setAgendaAllowed(allowed);setAgendaEnabled(allowed&&Boolean(agenda.data?.settings?.enabled))}}catch{if(serial===requestSerial.current){setAgendaEnabled(false);setAgendaAllowed(false)}}
      }
      return json.data
    }catch(e){setFeedbackTarget('actions');setError(e instanceof Error?e.message:'No pudimos cargar tu perfil.');if(background)throw e;return null}finally{if(!background&&serial===requestSerial.current)setLoading(false)}
  }
  useEffect(()=>{
    if(shellRequested&&data&&loadedContext.current.id&&(masterRequested?data?.sponsor?.id===masterShell?.sponsorId:selectedProfileId===loadedContext.current.id)){loadedContext.current.query=profileScopeQuery;return}
    if(shellRequested&&loadedContext.current.id&&loadedContext.current.query!==profileScopeQuery&&(draftChanged||bankPending||reviewsPending||inFlight)){
      navigate(sponsoredShellUrl(new URLSearchParams(loadedContext.current.query).get('profile_id')||'',lastSurface.current),{replace:true});setFeedbackTarget('actions');setError('Conservamos los cambios del perfil actual. Guárdalos antes de cambiar de perfil.');return
    }
    if(shellRequested&&data&&loadedContext.current.id&&loadedContext.current.query===profileScopeQuery)return
    if(loadedContext.current.query!==profileScopeQuery){setData(null);setDraftChanged(false);setBankPending(false);setBankAllowed(false);setAgendaAllowed(false);setAgendaEnabled(false);draftRevision.current=0}
    void load()
    return()=>{requestSerial.current+=1}
  },[profileScopeQuery])

  const publicUrl=useMemo(()=>form.username?`${publicOrigin()}/p/${form.username}`:'',[form.username])
  const hasUsername=Boolean(data?.username)
  const mapPreviewUrl=useMemo(()=>previewQuery?mapsEmbedUrl(previewQuery):'',[previewQuery])
  const essentials=[
    {label:'Nombre',done:Boolean(String(form.business_name||'').trim())},
    {label:'Cargo',done:Boolean(String(form.specialization||'').trim())},
    {label:'Usuario',done:Boolean(String(form.username||'').trim())},
    {label:'Foto',done:Boolean(form.avatar_url)},
    {label:'Portada',done:Boolean(form.hero_url)},
  ]
  const essentialsReady=essentials.every(item=>item.done)
  const publicationMissing=sponsoredMissingFields(data)
  const canPublishNow=Boolean(data&&publicationMissing.length===0)
  const publicationBlocked=Boolean(data?.status!=='published'&&!canPublishNow)
  const formMissing=sponsoredMissingFields(data?{...form,profile_role:data.profile_role}:null)
  const fieldMissing=(code:string)=>formMissing.some(item=>item.code===code)
  const publishDisabled=inFlight||publicationBlocked
  const [pendingPublicationField,setPendingPublicationField]=useState<string|null>(null)
  useEffect(()=>{
    if(!pendingPublicationField)return
    const frame=requestAnimationFrame(()=>{
      const field=document.getElementById(pendingPublicationField)
      if(!field||!field.getClientRects().length)return
      field.scrollIntoView({behavior:'smooth',block:'center'})
      if(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement)field.focus({preventScroll:true})
      setPendingPublicationField(null)
    })
    return ()=>cancelAnimationFrame(frame)
  },[pendingPublicationField,shellTab,surface.module,viewMode])
  function completeMissing(){
    const missing=formMissing[0]||publicationMissing[0]
    const target=missing?.module
    if(target!=='identity'&&target!=='contact')return
    beginFeedback('actions')
    setViewMode('edit')
    setPendingPublicationField(missing.code==='nombre'?'sponsored-business-name':missing.code==='qué hacemos'?'sponsored-description':missing.code==='especialización'?'sponsored-specialization':'sponsored-contact')
    if(shellEnabled&&(shellTab!=='profile'||surface.module!==target))shellNavigate('profile',target)
  }
  const missingNotice=publicationBlocked&&publicationMissing.length>0?<div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4"><p className="font-bold text-amber-950">Completa tu presentación</p><p className="mt-1 text-sm text-amber-950" role="status">{formMissing.length===0?'Guarda los cambios para habilitar la publicación.':<>Falta: {publicationMissing.map(item=>item.label).join(', ')}.</>}</p><button type="button" disabled={inFlight} onClick={formMissing.length===0?()=>void saveAll():completeMissing} className="mt-3 min-h-11 rounded-xl bg-cyan-800 px-4 py-3 text-sm font-bold text-white">{formMissing.length===0?'Guardar datos ahora':'Completar datos ahora →'}</button></div>:null
  useEffect(()=>{
    if(!publicationConfirm)return
    const frame=requestAnimationFrame(()=>document.getElementById('sponsored-confirm-'+publicationConfirm)?.scrollIntoView({block:'nearest',behavior:'auto'}))
    return ()=>cancelAnimationFrame(frame)
  },[publicationConfirm])
  const readinessError=Boolean(shellEnabled&&shellTab==='home'&&publicationMissing.length&&error.startsWith('Antes de publicar completa:'))
  useEffect(()=>{const key=String(data?.id||data?.username||'');if(!key||loading)return;if(shellEnabled){setPublicationReminder(false);return}if(data?.status==='published'){setPublicationReminder(false);return}if(canPublishNow&&!remindedProfiles.current.has(key)){remindedProfiles.current.add(key);setPublicationReminder(true)}},[data,loading,canPublishNow,shellEnabled])
  const palette=palettes.find(item=>item[0]===form.palette_id)||palettes[0]

  async function uploadImage(blob:Blob,kind:'avatar'|'hero'|'gallery'){
    markDraft()
    beginFeedback(kind==='gallery'?'gallery':'identity');setUploading(kind)
    try{
      const optimized=await optimizeImageBlobForUpload(blob,{maxDimension:kind==='avatar'?400:kind==='hero'?1200:1400,quality:.82,baseName:kind})
      const fd=new FormData();fd.append('file',optimized,optimized.name)
      const res=await fetch(`${API_BASE}/me/sponsored-profile/media?kind=${kind}${profileScopeParam}`,{method:'POST',credentials:'include',headers:activeIntapTabHeaders(),body:fd})
      const json:any=await res.json().catch(()=>null);if(!res.ok||!json?.ok)throw new Error(json?.error||'No pudimos subir la imagen.')
      const url=String(json.url||'')
      markDraft()
      if(kind==='avatar')setForm((v:any)=>({...v,avatar_url:url}))
      else if(kind==='hero')setForm((v:any)=>({...v,hero_url:url}))
      else setForm((v:any)=>({...v,gallery:[...v.gallery,{url,title:''}].slice(0,10)}))
      setMessage('Imagen optimizada y cargada.')
    }catch(e){setError(e instanceof Error?e.message:'No pudimos subir la imagen.')}finally{setUploading('')}
  }
  function chooseImage(file:File|undefined,kind:'avatar'|'hero'|'gallery'){if(!file)return;beginFeedback(kind==='gallery'?'gallery':'identity');if(file.size>12*1024*1024){setError('La imagen original supera 12 MB. Elige una más liviana.');return}if(kind==='gallery'&&form.gallery.length>=10)return;setPending({file,kind})}
  async function uploadGalleryBatch(files:File[]){
    if(files.length)markDraft()
    beginFeedback('gallery')
    const available=Math.max(0,10-(form.gallery?.length||0))
    if(available<=0){setError('La galería ya alcanzó el máximo de 10 imágenes.');return}
    const selected=files.slice(0,available)
    if(!selected.length)return
    const tooLarge=selected.find(file=>file.size>12*1024*1024)
    if(tooLarge){setError(`${tooLarge.name} supera 12 MB. Retírala del lote e intenta nuevamente.`);return}
    setUploading('gallery-batch')
    const uploaded:{url:string;title:string}[]=[]
    const failed:string[]=[]
    try{
      for(let i=0;i<selected.length;i++){
        const file=selected[i]
        setGalleryBatchProgress(`Subiendo ${i+1} de ${selected.length}`)
        try{
          const optimized=await optimizeImageBlobForUpload(file,{maxDimension:1400,quality:.82,baseName:`gallery-${i+1}`})
          const fd=new FormData();fd.append('file',optimized,optimized.name)
          const res=await fetch(`${API_BASE}/me/sponsored-profile/media?kind=gallery${profileScopeParam}`,{method:'POST',credentials:'include',headers:activeIntapTabHeaders(),body:fd})
          const json:any=await res.json().catch(()=>null)
          if(!res.ok||!json?.ok)throw new Error(json?.error||'No pudimos subir la imagen.')
          uploaded.push({url:String(json.url||''),title:''})
        }catch{failed.push(file.name)}
      }
      if(uploaded.length){markDraft();setForm((v:any)=>({...v,gallery:[...(v.gallery||[]),...uploaded].slice(0,10)}))}
      if(failed.length)setError(`Se subieron ${uploaded.length} imagen${uploaded.length===1?'':'es'}. Fallaron: ${failed.join(', ')}.`)
      else setMessage(`${uploaded.length} imagen${uploaded.length===1?'':'es'} agregada${uploaded.length===1?'':'s'} a la galería.`)
    }finally{
      setUploading('')
      setGalleryBatchProgress('')
    }
  }

  function searchLocation(){beginFeedback('location');const query=String(form.address||'').trim();if(!query){setError('Escribe el nombre del negocio o una dirección.');return}markDraft();setSelectedLocation(false);setForm((v:any)=>({...v,map_url:''}));setPreviewQuery(query)}
  function usePreviewLocation(){if(!previewQuery)return;markDraft();beginFeedback('location');setForm((v:any)=>({...v,map_url:mapsSearchUrl(previewQuery)}));setSelectedLocation(true);setMessage('Ubicación seleccionada.')}
  function useCurrentLocation(){markDraft();beginFeedback('location');if(!navigator.geolocation){setError('Este dispositivo no permite obtener tu ubicación actual.');return}setLocating(true);navigator.geolocation.getCurrentPosition((position)=>{markDraft();const coordinates=`${position.coords.latitude.toFixed(6)},${position.coords.longitude.toFixed(6)}`;setPreviewQuery(coordinates);setForm((v:any)=>({...v,address:v.address?.trim()||'Ubicación actual',map_url:mapsSearchUrl(coordinates)}));setSelectedLocation(true);setMessage('Ubicación actual seleccionada.');setLocating(false)},(geoError)=>{setLocating(false);setError(geoError.code===geoError.PERMISSION_DENIED?'Permite el acceso a tu ubicación o búscala escribiendo el nombre o la dirección.':'No pudimos obtener tu ubicación. Intenta buscarla por nombre o dirección.')},{enableHighAccuracy:true,timeout:10000,maximumAge:30000})}

  function setPublicAction(key:'quote_button_visible'|'appointment_button_visible',visible:boolean){
    beginFeedback('actions')
    const quote=key==='quote_button_visible'?visible:form.quote_button_visible!==false
    const agenda=key==='appointment_button_visible'?visible:form.appointment_button_visible===true
    if(key==='appointment_button_visible'&&visible&&!agendaEnabled){setError('Activa primero el módulo Agenda antes de mostrar Agendar.');return}
    if(!quote&&!agenda){setError('Debes mantener visible Cotizar / información, Agendar o ambos.');return}
    markDraft();setForm((current:any)=>({...current,[key]:visible}))
    setMessage(visible?'Botón visible en el perfil público.':'Botón oculto. Guarda los cambios para aplicar.')
  }
  const agendaManageUrl=isMaster?'/admin/sponsored/agenda?scope=master':selectedProfileId?'/admin/sponsored/agenda?profile_id='+encodeURIComponent(selectedProfileId):'/admin/sponsored/agenda'
  const shellAgendaUrl=sponsoredShellUrl(selectedProfileId,{tab:'agenda',query:surface.query})

  function leaveEditor(url:string){if(canExit())window.location.assign(url)}

  function profilePayload(){return {business_name:form.business_name,specialization:form.specialization,what_we_do:form.what_we_do,avatar_url:form.avatar_url,hero_url:form.hero_url,map_url:form.map_url,show_avatar:form.show_avatar,phone:normalizePhone(form.phone||''),whatsapp:normalizePhone(form.whatsapp||''),email:form.email,instagram:form.instagram,address:form.address,schedule:form.schedule,gallery:form.gallery,gallery_title:form.gallery_title,palette_id:form.palette_id,quote_button_visible:form.quote_button_visible!==false,appointment_button_visible:form.appointment_button_visible===true}}
  async function saveAll(){
    if(operationLock.current||saving||uploading||pending||locating)return
    operationLock.current=true
    const revision=draftRevision.current
    beginFeedback('actions');setSaving(true)
    try{
      const json:any=await apiPatch(`/me/sponsored-profile${profileScopeQuery}`,profilePayload())
      if(!json?.ok)throw new Error(json?.error||'No pudimos guardar los cambios.')
      await load({background:true,revisionAtStart:revision})
      if(revision===draftRevision.current)setDraftChanged(false)
      setError('');setMessage(revision===draftRevision.current?'Cambios guardados.':'Cambios enviados guardados. Hay ediciones posteriores sin guardar.');setFeedbackTarget('actions')
    }catch(e){setError(e instanceof Error?e.message:'No pudimos guardar los cambios.')}finally{operationLock.current=false;setSaving(false)}
  }
  async function togglePublish(anchor:PublicationAnchor){if(operationLock.current||publishDisabled)return;operationLock.current=true;setPublicationConfirm(null);const revision=draftRevision.current;beginFeedback('actions');setPublicationFeedback(anchor);setSaving(true);try{
    const wasPublished=data?.status==='published'
    if(!wasPublished){
      // La API valida datos persistidos. Guardar primero evita publicar una versión anterior del formulario.
      const saved:any=await apiPatch(`/me/sponsored-profile${profileScopeQuery}`,profilePayload())
      if(!saved?.ok)throw new Error(saved?.error||'No pudimos guardar el perfil antes de publicarlo.')
      if(shellRequested&&revision!==draftRevision.current)throw new Error('El formulario cambió durante el guardado. Conservamos los cambios; guarda y confirma la publicación de nuevo.')
    }
    const route=wasPublished?`/me/sponsored-profile/unpublish${profileScopeQuery}`:`/me/sponsored-profile/publish${profileScopeQuery}`
    const json:any=await apiPost(route,{})
    if(!json?.ok)throw new Error(Array.isArray(json?.missing)&&json.missing.length?`Antes de publicar completa: ${json.missing.join(', ')}.`:json?.error||'No pudimos actualizar el estado.')
    // Confirmar estado persistido del mismo perfil; no anunciar éxito por un POST solamente.
    const verified:any=await apiGet(`/me/sponsored-profile${profileScopeQuery}`)
    const expected=wasPublished?'draft':'published'
    if(!verified?.ok||!verified?.data||String(verified.data.id)!==String(data?.id)||verified.data.status!==expected){
      throw new Error('No se confirmó el estado de publicación del perfil seleccionado. Comprueba la cuenta activa antes de intentar otra vez.')
    }
    setData(verified.data)
    setError('');setMessage((wasPublished?'Perfil despublicado y confirmado.':'Perfil publicado y confirmado.')+(revision!==draftRevision.current?' Hay ediciones posteriores sin guardar.':''))
    await load({background:true,revisionAtStart:revision,preserveForm:wasPublished&&draftChanged});if(!wasPublished&&revision===draftRevision.current)setDraftChanged(false);setFeedbackTarget('actions')
  }catch(e){const failure=e instanceof Error?e.message:'No pudimos actualizar el estado.';await load({background:true,revisionAtStart:revision,preserveForm:true}).catch(()=>undefined);setError(failure)}finally{operationLock.current=false;setSaving(false)}}
  function publicationControls(anchor:PublicationAnchor){
    return <>{publicationConfirm===anchor&&!publicationBlocked&&<div id={'sponsored-confirm-'+anchor} role="group" aria-label="Confirmar publicación de presentación" className="mt-3 space-y-3 rounded-2xl border border-cyan-200 bg-cyan-50 p-4"><p className="text-sm font-semibold text-slate-900">{data.status==='published'?'¿Despublicar esta presentación?':'Se guardará el formulario antes de publicar este mismo perfil. ¿Confirmar publicación?'}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={publishDisabled} onClick={()=>void togglePublish(anchor)} className="rounded-xl bg-cyan-800 px-4 py-3 font-bold text-white disabled:opacity-40">{data.status==='published'?'Sí, despublicar':'Sí, publicar'}</button><button type="button" onClick={()=>setPublicationConfirm(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-3 font-bold">Cancelar</button></div></div>}{publicationFeedback===anchor&&feedback('actions')}</>
  }
  async function copy(){if(!publicUrl)return;beginFeedback('actions');await navigator.clipboard.writeText(publicUrl);setMessage('Enlace copiado.')}
  async function downloadQr(){if(!publicUrl)return;beginFeedback('actions');try{const QRCode=await import('qrcode');const dataUrl=await QRCode.toDataURL(publicUrl,{width:1400,margin:3,errorCorrectionLevel:'H'});const a=document.createElement('a');a.href=dataUrl;a.download=`${form.username}-qr.png`;a.click();setMessage('QR generado.')}catch{setError('No pudimos generar el QR.')}}

  if(loading)return<main className="min-h-screen bg-[#f7f9fc] px-5 py-10 font-['Inter'] text-slate-950"><div role="status" aria-live="polite" className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-6 text-center"><p className="text-sm font-semibold text-slate-600">Cargando presentación…</p></div></main>
  if(!data)return<main className="min-h-screen bg-[#f7f9fc] px-5 py-10 font-['Inter']"><div className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-6"><h1 className="text-2xl font-black">Perfil patrocinado</h1><p className="mt-2 text-slate-500">{error||'No tienes un perfil patrocinado activo.'}</p></div></main>

  const field='mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-sm font-semibold outline-none focus:border-cyan-400'
  const section='rounded-[28px] border border-slate-200 bg-white p-5 shadow-[0_18px_55px_rgba(15,23,42,.07)]'
  const heading='text-xl font-black tracking-[-.02em]'
  const previewContact=(label:string,subtitle:string,icon:React.ReactNode,primary=false)=><div className="grid min-h-[62px] grid-cols-[44px_minmax(0,1fr)] items-center rounded-full border px-2 py-1.5 pr-3 text-left text-sm font-bold transition-all" style={{borderColor:String(palette[2]),background:primary?String(palette[2]):'#fff',color:primary?'#fff':String(palette[2])}}><span className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[24px]" style={{background:primary?'rgba(255,255,255,.16)':String(palette[3])}}>{icon}</span><span className="min-w-0 px-2 text-center"><strong className="block text-[15px] font-black leading-tight">{label}</strong><small className={`mt-0.5 block truncate text-[11px] font-medium ${primary?'text-white/80':'text-slate-500'}`}>{subtitle}</small></span></div>

  if(shellRequested&&selectedProfileId&&String(data.id)!==selectedProfileId)return <main role="status" className="p-5">Verificando el perfil seleccionado…</main>

  const previewContent=<main className="min-h-screen bg-[#f7f9fc] px-4 py-6 font-['Inter'] text-slate-950"><div className="mx-auto max-w-[520px] space-y-4"><div className="flex items-center justify-between"><button onClick={()=>setViewMode('edit')} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black">← Volver a editar</button><span className="rounded-full bg-cyan-50 px-3 py-2 text-xs font-black text-cyan-800">Vista previa</span></div><article className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_18px_55px_rgba(15,23,42,.08)]"><div className="relative h-64 overflow-hidden" style={{background:`linear-gradient(135deg,${palette[2]} 0%,#0f172a 100%)`}}>{form.hero_url&&<img src={form.hero_url} alt="Portada" className="h-full w-full object-cover"/>}{form.show_avatar!==false&&form.avatar_url&&<img src={form.avatar_url} alt="Avatar" className="absolute bottom-3 left-1/2 h-24 w-24 -translate-x-1/2 rounded-full border-4 border-white object-cover shadow-xl"/>}</div><div className="px-5 pb-7 pt-6 text-center"><h1 className="text-2xl font-black uppercase">{form.business_name||'Nombre de empresa'}</h1><p className="mt-1 text-sm font-bold" style={{color:String(palette[2])}}>{form.specialization||'Especialización o actividad'}</p>{form.what_we_do&&<p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">{form.what_we_do}</p>}<div className="mt-6 border-t border-slate-200 pt-5 text-left"><h2 className="text-[19px] font-black">Contáctanos</h2><div className="mt-3 grid grid-cols-2 gap-2">{previewContact('WhatsApp','Escríbenos ahora',<FaWhatsapp/>,true)}{previewContact('Instagram','Síguenos',<FaInstagram/>)}{previewContact('Ubicación',form.address||'Ver ubicación',<FaMapMarkerAlt/>)}{previewContact('Guardar contacto','En tu dispositivo',<FaAddressCard/>)}</div></div>{(form.schedule||[]).length>0&&<div className="mt-6"><div className="rounded-[24px] border border-slate-200 bg-white p-4" style={{borderColor:`${String(palette[2])}2f`}}><div className="mb-3 flex items-center justify-start gap-2"><span className="grid h-10 w-10 place-items-center rounded-full text-lg" style={{background:String(palette[3]),color:String(palette[2])}}><FaClock/></span><h2 className="text-[20px] font-black">Nuestro horario</h2></div><div className="space-y-2">{form.schedule.map((item:any,index:number)=><div key={index} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2 rounded-2xl border px-3 py-2.5" style={{background:index%2===0?String(palette[3]):'#fff',borderColor:`${String(palette[2])}24`}}><span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-base" style={{color:String(palette[2]),border:`1px solid ${String(palette[2])}18`}}><FaCalendarAlt/></span><strong className="text-[14px] font-black">{item.day}</strong><span className="rounded-full px-3 py-1.5 text-[11.8px] font-black text-white" style={{background:String(palette[2])}}>{item.hours}</span></div>)}</div><p className="mt-3 text-center text-[11px] text-slate-500">En días especiales puede variar.</p></div></div>}<div className="mt-4 grid gap-2" style={{gridTemplateColumns:(form.quote_button_visible!==false&&agendaEnabled&&form.appointment_button_visible===true)?'minmax(0,1fr) minmax(0,1fr)':'1fr'}}>{form.quote_button_visible!==false&&<button type="button" className="w-full rounded-2xl px-4 py-3.5 text-sm font-black text-white" style={{background:String(palette[2])}}>Cotizar / información</button>}{agendaEnabled&&form.appointment_button_visible===true&&<button type="button" className="w-full rounded-2xl border px-4 py-3.5 text-sm font-black" style={{borderColor:String(palette[2]),color:String(palette[2])}}>Agendar</button>}</div>{form.gallery?.length>0&&<div className="mt-6 border-t border-slate-200 pt-5 text-left"><h2 className="text-[19px] font-black">{form.gallery_title||'Catálogo'}</h2><div className="mt-3 overflow-hidden"><div className="sponsored-preview-marquee flex w-max gap-2">{[...form.gallery,...form.gallery].map((item:any,index:number)=><div key={index} className="relative w-36 shrink-0 overflow-hidden rounded-xl"><img src={item.url} alt="" className="aspect-[4/3] w-full object-cover"/>{item.title&&<span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-5 text-[12px] font-bold text-white">{item.title}</span>}</div>)}</div></div><style>{`@keyframes sponsoredPreviewMarquee{from{transform:translateX(0)}to{transform:translateX(calc(-50% - 4px))}}.sponsored-preview-marquee{animation:sponsoredPreviewMarquee ${Math.max(16,(form.gallery?.length||1)*5)}s linear infinite}@media (prefers-reduced-motion:reduce){.sponsored-preview-marquee{animation:none}}`}</style></div>}<div className="mt-7 border-t border-slate-200 pt-4 text-center text-[12.5px] font-semibold text-slate-500">Compartir · Copiar enlace · Descargar QR · Iniciar sesión</div><div className="mt-4 text-center text-xs font-bold text-slate-500">{data.sponsor?.banner_title||'Impulsado por'} {data.sponsor?.name||'Patrocinador'}</div>{data.sponsor?.banner_image_url&&<img src={data.sponsor.banner_image_url} alt={data.sponsor?.name||'Patrocinador'} className="mt-2 block w-full object-contain" style={{aspectRatio:'3.2 / 1',background:'transparent'}}/>}<div className="mt-2 text-center text-[13px] font-semibold text-slate-400">Desarrollado por <a href="https://nfc.kawvoia.com" target="_blank" rel="noreferrer" className="font-black text-slate-500 underline decoration-slate-300 underline-offset-2">KawLink</a></div></div></article>{data.status==='published'&&publicUrl&&<button onClick={()=>window.open(publicUrl,'_blank')} className="w-full rounded-2xl bg-slate-950 px-4 py-4 text-sm font-black text-white">Abrir perfil publicado</button>}</div></main>

  if(viewMode==='preview'&&!shellEnabled)return previewContent

  return <SponsoredUnifiedShell variant={masterRequested?'master':'beneficiary'} embedded={masterRequested} enabled={shellEnabled} tab={shellTab} agenda={agendaAllowed} moduleOpen={agendaModuleOpen||(!hasUsername&&!masterRequested)} onNavigate={tab=>{setViewMode('edit');shellNavigate(tab)}}>
    {shellEnabled&&viewMode==='preview'&&previewContent}
    <div hidden={shellEnabled&&viewMode==='preview'}>
    {shellEnabled&&!isMaster&&!agendaModuleOpen&&<header className="mx-auto w-full max-w-[900px] px-4 pt-5"><KawvoProfileIdentity name={String(data.business_name||'Mi presentación patrocinada')} detail={data.sponsor?.name?`Impulsado por ${data.sponsor.name}`:'Beneficiario patrocinado'} avatar={form.avatar_url?<img src={form.avatar_url} alt="" className="h-14 w-14 rounded-2xl object-cover"/>:undefined} utilities={<>{isIntapMulticuenta&&<button type="button" onClick={()=>leaveEditor('/admin/accounts?from=sponsored&'+sponsoredShellUrl(String(data.id),surface).split('?')[1])} className="rounded-xl border border-slate-200 px-4 py-3 bg-white text-sm font-bold">Cambiar cuenta</button>}<button type="button" onClick={()=>{if(canExit())navigate(sponsoredShellUrl(selectedProfileId,surface)+'&sp_legacy=1')}} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold">Panel anterior</button></>} mobileUtilitiesRow/></header>}
    {shellEnabled&&hasUsername&&<div className="mx-auto w-full min-w-0 max-w-[900px] space-y-4 px-4 pt-5">
      {!agendaModuleOpen&&(!masterRequested||shellTab==='profile')&&<KawvoReadyToPublish identity={'sponsored:'+(isMaster?'master:':'beneficiary:')+data.id} ready={canPublishNow&&data.status!=='published'} title="Tu presentación está lista para publicar" onReview={()=>setPublicationConfirm('ready')}/>} {publicationControls('ready')}
      {!publicationFeedback&&!readinessError&&(error||message)&&<p role={error?'alert':'status'} className={'rounded-2xl p-4 text-sm '+(error?'bg-rose-50 text-rose-800':'bg-emerald-50 text-emerald-800')}>{error||message}</p>}

      {shellTab==='home'&&<section className="space-y-4"><h1 className="text-2xl font-black">Inicio</h1><div className="rounded-3xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-black">Mi presentación</h2><p className="mt-2 text-sm text-slate-600">{data.status==='published'?'Publicada':'En borrador'} · {data.username?'@'+data.username:'Usuario pendiente'}</p><p className="mt-2 text-sm text-slate-600">{draftChanged||bankPending||reviewsPending?'Tienes cambios locales sin guardar.':'Administra los datos y herramientas de tu perfil seleccionado.'}</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={()=>shellNavigate('profile')} className="rounded-xl bg-cyan-800 px-4 py-3 font-bold text-white">Administrar presentación</button>{agendaAllowed&&<button type="button" onClick={()=>shellNavigate('agenda')} className="rounded-xl border border-slate-200 px-4 py-3 font-bold">Abrir Agenda</button>}{publicUrl&&<button type="button" onClick={()=>setViewMode('preview')} className="rounded-xl border border-slate-200 px-4 py-3 font-bold">Vista previa</button>}</div></div><button type="button" onClick={()=>shellNavigate('profile','reviews')} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left"><KawvoActionContent name="reviews" title="Reseñas" detail="Google, QR y estadísticas"/></button>{!isMaster&&<SponsoredKitProducts key={String(data.id)+profileScopeQuery} profileId={String(data.id)} query={profileScopeQuery}/>}</section>}
      {shellTab==='profile'&&!surface.module&&<SponsoredProfileIndex title={isMaster?'Mi presentación':undefined} summary={<section aria-label="Estado de Mi presentación" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-bold">{data.business_name||'Mi presentación'}</h2><p className="text-sm text-slate-600">{data.status==='published'?'Publicada':data.status==='draft'?'Borrador':String(data.status||'Sin estado')} · {data.username?'@'+data.username:'Usuario pendiente'}</p>{draftChanged&&<p className="text-sm text-amber-800">Hay cambios locales sin guardar.</p>}<div className="flex flex-wrap gap-2">{publicUrl&&<button type="button" onClick={()=>setViewMode('preview')} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">Vista previa</button>}<button type="button" disabled={publishDisabled} onClick={()=>setPublicationConfirm('master')} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">{data.status==='published'?'Despublicar':'Publicar presentación'}</button>{publicUrl&&<a href={publicUrl} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">Ver presentación pública</a>}</div>{missingNotice}{publicationControls('master')}</section>} bankAllowed={bankAllowed} query={surface.query} onQuery={query=>masterRequested?masterShell!.onNavigate({tab:'profile',query}):navigate(sponsoredShellUrl(selectedProfileId,{tab:'profile',query}),{replace:true})} onOpen={module=>shellNavigate('profile',module)}/>}
      {shellTab==='profile'&&surface.module==='banks'&&!bankAllowed&&<p role="alert">No se pudo verificar el acceso a cuentas bancarias para este perfil.</p>}
      {shellTab==='profile'&&surface.module&&<button type="button" onClick={()=>shellNavigate('profile')} className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">{isMaster?'← Volver a Mi presentación':'← Volver a Perfil'}</button>}
      {shellTab==='agenda'&&(agendaAllowed?(surface.section?<AppointmentManager key={String(data.id)+':'+surface.section} apiBase="/me/sponsored-profile/appointments" query={profileParams.toString()} title="Agenda de mi presentación" expectedProfileId={String(data.id)} initialSection={surface.section} protectDrafts backLabel="Volver a Agenda" onBack={()=>shellNavigate('agenda')}/>:<SponsoredAgendaIndex profileId={String(data.id)} query={profileScopeQuery} onOpen={section=>masterRequested?masterShell!.onNavigate({tab:'agenda',section}):navigate(sponsoredShellUrl(selectedProfileId,{tab:'agenda',section,query:surface.query}))}/>):<p role="alert" className="rounded-2xl bg-amber-50 p-4 text-sm">La Agenda no está habilitada o no se pudo verificar su acceso para este perfil.</p>)}
      {shellTab==='more'&&<section className="space-y-4"><h1 className="text-2xl font-black">Más opciones</h1><p className="text-sm text-slate-600">Recursos autorizados para tu presentación.</p><div className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5">{commercialLinks.contact_url&&<a href={commercialLinks.contact_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">{commercialLinks.contact_label||'Contacto comercial'}</a>}{commercialLinks.resource_url&&<a href={commercialLinks.resource_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">{commercialLinks.resource_label||'Recurso de mi patrocinador'}</a>}<button type="button" onClick={()=>window.dispatchEvent(new Event('kawvo-sponsored-account-open'))} className="rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-bold">Mi cuenta y credenciales</button><button type="button" onClick={()=>window.dispatchEvent(new Event('kawvo-sponsored-install'))} className="rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-bold">Instalar aplicación</button><button type="button" onClick={()=>leaveEditor('/admin/sponsored/select?kawvo_sponsored_shell=1')} className="rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-bold">Seleccionar perfil</button></div><FreeSupportPanel hideBrand largeText/><a href={SPONSOR_URL} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Quiero ser patrocinador</a></section>}
    </div>}
    <div className="px-4 py-7" onChangeCapture={event=>{if(!(event.target as Element).closest('#sponsored-bank-accounts, #sponsored-reviews, #sponsored-kit-products'))markDraft()}}><div data-sponsored-tour-ready={hasUsername?'1':'0'} className="mx-auto max-w-[820px] space-y-5">
    {!shellEnabled&&!isMaster&&(commercialLinks.contact_url||commercialLinks.resource_url)&&<nav aria-label="Herramientas privadas del patrocinador" className="mb-4 flex flex-wrap gap-2 rounded-2xl border border-cyan-100 bg-cyan-50 p-3 text-sm">{commercialLinks.contact_url&&<a href={commercialLinks.contact_url} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white px-4 py-2 font-bold text-cyan-800">{commercialLinks.contact_label||'Contacto comercial'}</a>}{commercialLinks.resource_url&&<a href={commercialLinks.resource_url} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white px-4 py-2 font-bold text-cyan-800">{commercialLinks.resource_label||'Catálogo'}</a>}</nav>}
      <header hidden={shellEnabled} className="rounded-[28px] border border-slate-200 bg-white p-5 shadow-[0_12px_35px_rgba(15,23,42,.04)]"><div className="flex items-center gap-4"><div className="h-16 w-16 overflow-hidden rounded-full border border-slate-200 bg-slate-100">{form.avatar_url?<img src={form.avatar_url} alt="" className="h-full w-full object-cover"/>:<div className="grid h-full place-items-center text-2xl text-slate-400">👤</div>}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h1 className="truncate text-xl font-black">{form.business_name||'Mi presentación'}</h1><span className="rounded-full bg-violet-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[.08em] text-violet-700">Patrocinado</span></div><p className="mt-1 truncate text-sm font-semibold text-slate-500">{form.username?`@${form.username}`:'Usuario pendiente'}{form.specialization?` · ${form.specialization}`:''}</p><p className="mt-1 text-xs text-slate-400">{data.sponsor?.name?`Impulsado por ${data.sponsor.name}`:'Perfil patrocinado permanente'}</p></div><span className={`rounded-full px-3 py-2 text-xs font-black ${data.status==='published'?'bg-emerald-50 text-emerald-700':'bg-amber-50 text-amber-700'}`}>{data.status==='published'?'Publicado':'Borrador'}</span></div></header>

    <nav hidden={shellEnabled} aria-label="Acciones del perfil patrocinado" className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-4">
      <button type="button" onClick={()=>{setViewMode('edit');if(isMaster)document.getElementById('sponsored-identity')?.scrollIntoView({behavior:'smooth'});else window.scrollTo({top:0,behavior:'smooth'})}} className="rounded-xl bg-slate-100 px-3 py-3 text-sm font-bold">Editar perfil</button>
      <button type="button" onClick={()=>shellEnabled?navigate(shellAgendaUrl):window.location.assign(agendaManageUrl)} className="rounded-xl bg-slate-100 px-3 py-3 text-sm font-bold">Agenda</button>
      <span title="Las notificaciones patrocinadas tendrán su propio módulo" className="rounded-xl bg-slate-50 px-3 py-3 text-center text-sm font-bold text-slate-400">Notificaciones · Próximamente</span>
      {isIntapMulticuenta&&<button type="button" onClick={()=>shellEnabled?leaveEditor('/admin/accounts'):window.location.assign('/admin/accounts')} className="rounded-xl bg-cyan-50 px-3 py-3 text-sm font-black text-cyan-800">Cambiar cuenta</button>}
    </nav>
    {!shellEnabled&&!isMaster&&<SponsoredKitProducts key={String(data.id)+profileScopeQuery} profileId={String(data.id)} query={profileScopeQuery}/>}
    {!hasUsername&&<SponsoredStarterOnboarding mode={isMaster?'master':'beneficiary'} profileId={selectedProfileId||undefined} onComplete={shellRequested?async()=>{const revision=draftRevision.current;const saved=await load();if(saved?.username&&revision===draftRevision.current)setDraftChanged(false)}:load}/>}

    {!shellEnabled&&publicationReminder&&canPublishNow&&data?.status!=='published'&&<div role="dialog" aria-modal="true" aria-label="Tu perfil todavía no está publicado" className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-5"><div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"><h2 className="text-xl font-black text-slate-950">Tu perfil aún no está publicado</h2><p className="mt-3 text-sm leading-6 text-slate-600">Los datos obligatorios guardados cumplen las condiciones de publicación; la fotografía y la portada pueden seguir pendientes. Para que tus clientes puedan ver tu presentación, presiona <strong>Publicar presentación</strong>.</p><div className="mt-5 flex flex-wrap gap-2"><button type="button" onClick={()=>{setPublicationReminder(false);setPublicationConfirm('home')}} className="rounded-xl bg-cyan-700 px-5 py-3 text-sm font-black text-white">Publicar ahora</button><button type="button" onClick={()=>setPublicationReminder(false)} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold">Más tarde</button></div></div></div>}
    {hasUsername&&<>
      <section hidden={shellEnabled&&shellTab!=='home'} className={section}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-[11px] font-black uppercase tracking-[.12em] text-slate-400">Estado de publicación</p><h2 className="mt-1 text-lg font-black">{data.status==='published'?'Tu presentación está publicada':'Tu presentación está en borrador'}</h2><p className="mt-1 text-sm text-slate-500">{data.status==='published'?'Está visible para tus clientes.':'Publícala cuando tengas listos tus datos principales.'}</p></div>
          <button type="button" onClick={()=>setPublicationConfirm('home')} disabled={publishDisabled} className={`shrink-0 rounded-2xl px-5 py-3 text-sm font-black disabled:opacity-40 ${data.status==='published'?'border border-slate-200 bg-white text-slate-700':canPublishNow?'bg-cyan-600 text-white animate-pulse motion-reduce:animate-none':'bg-cyan-600 text-white'}`}>{saving?'Procesando…':data.status==='published'?'Despublicar':'Publicar presentación'}</button>
        </div>
        {missingNotice}
        {publicationControls('home')}
        {!shellEnabled&&!publicationFeedback&&feedback('actions')}
      </section>

      <section hidden={moduleHidden('actions')} className={section}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div><p className="text-[11px] font-black uppercase tracking-[.12em] text-slate-400">Acciones públicas</p><h2 className="mt-1 text-lg font-black">Botones principales del perfil</h2><p className="mt-1 text-sm leading-6 text-slate-500">Puedes mostrar Cotizar / información, Agendar o ambos. El perfil nunca puede quedar sin una de estas acciones.</p></div>
          <button type="button" onClick={()=>shellEnabled?navigate(shellAgendaUrl):window.location.assign(agendaManageUrl)} className="shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-700">{agendaEnabled?'Gestionar Agenda':'Activar Agenda'}</button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4"><span><strong className="block text-sm font-black">Cotizar / información</strong><small className="mt-1 block text-xs leading-5 text-slate-500">Formulario de solicitud de información y cotización.</small></span><input type="checkbox" checked={form.quote_button_visible!==false} onChange={e=>setPublicAction('quote_button_visible',e.target.checked)} className="h-5 w-5 shrink-0"/></label>
          <label className={'flex items-center justify-between gap-4 rounded-2xl border px-4 py-4 '+(agendaEnabled?'border-slate-200 bg-slate-50':'border-slate-200 bg-slate-100 opacity-70')}><span><strong className="block text-sm font-black">Agendar</strong><small className="mt-1 block text-xs leading-5 text-slate-500">{agendaEnabled?'Calendario con disponibilidad real.':'Primero activa el módulo Agenda.'}</small></span><input type="checkbox" disabled={!agendaEnabled} checked={form.appointment_button_visible===true} onChange={e=>setPublicAction('appointment_button_visible',e.target.checked)} className="h-5 w-5 shrink-0"/></label>
        </div>
        {!publicationFeedback&&feedback('actions')}
      </section>

      <section hidden={shellEnabled} className={section}><div className="flex items-start justify-between gap-3"><div><p className="text-[11px] font-black uppercase tracking-[.12em] text-cyan-700">Empieza por aquí · recomendado</p><h2 className="mt-1 text-xl font-black">Personaliza tu perfil</h2><p className="mt-1 text-sm text-slate-500">Ya tienes un borrador base. Sustituye los datos e imágenes de ejemplo por los tuyos antes de publicar.</p></div><span className={`rounded-full px-3 py-2 text-xs font-black ${essentialsReady?'bg-emerald-50 text-emerald-700':'bg-amber-50 text-amber-700'}`}>{essentials.filter(i=>i.done).length}/5</span></div><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">{essentials.map(item=><div key={item.label} className={`rounded-2xl border p-3 ${item.done?'border-emerald-200 bg-emerald-50':'border-amber-200 bg-amber-50'}`}><div className={`text-sm font-black ${item.done?'text-emerald-700':'text-amber-700'}`}>{item.done?'✓':'○'} {item.label}</div></div>)}</div><div className="mt-4 grid grid-cols-2 gap-2"><button onClick={()=>document.getElementById('sponsored-identity')?.scrollIntoView({behavior:'smooth'})} className="rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white">Editar perfil</button><button onClick={()=>setViewMode('preview')} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-700">Vista previa</button></div></section>

      <section hidden={moduleHidden('identity')} id="sponsored-identity" className={section}><h2 className={heading}>Presentación</h2><p className="mt-1 text-sm leading-6 text-slate-500">Reemplaza el contenido de ejemplo por tus datos reales. La plantilla patrocinada es universal y no se cambia.</p>
        <div className="mt-5 flex items-center gap-4 rounded-2xl bg-amber-50/50 p-3"><div className="h-20 w-20 overflow-hidden rounded-full border border-slate-200 bg-slate-100">{form.avatar_url?<img src={form.avatar_url} alt="" className="h-full w-full object-cover"/>:<div className="grid h-full place-items-center text-3xl text-slate-400">👤</div>}</div><div className="flex-1"><p className="text-sm font-bold">Foto de perfil</p><button type="button" onClick={()=>avatarRef.current?.click()} disabled={Boolean(uploading)} className="mt-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold">{uploading==='avatar'?'Subiendo…':form.avatar_url?'Cambiar foto':'Subir foto'}</button><input ref={avatarRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{const f=e.target.files?.[0];e.target.value='';chooseImage(f,'avatar')}}/></div></div>
        <div className="mt-4 rounded-2xl bg-amber-50/50 p-3"><div className="flex items-center justify-between"><div><p className="text-sm font-bold">Portada</p><p className="mt-1 text-xs text-slate-500">Imagen principal de tu presentación.</p></div><button type="button" onClick={()=>heroRef.current?.click()} disabled={Boolean(uploading)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold">{form.hero_url?'Cambiar portada':'Subir portada'}</button></div><button type="button" onClick={()=>heroRef.current?.click()} className="mt-3 block aspect-video w-full overflow-hidden rounded-2xl border border-amber-200 bg-slate-100">{form.hero_url?<img src={form.hero_url} alt="Portada" className="h-full w-full object-cover"/>:<span className="grid h-full place-items-center text-sm font-bold text-slate-400">Agrega tu portada</span>}</button><input ref={heroRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{const f=e.target.files?.[0];e.target.value='';chooseImage(f,'hero')}}/></div>
        <div className="mt-5 space-y-4"><label className="block rounded-2xl bg-amber-50/60 p-3"><span className="text-sm font-bold">Nombre / empresa</span><input id="sponsored-business-name" aria-invalid={fieldMissing('nombre')} className={field} value={form.business_name||''} onChange={e=>setForm({...form,business_name:e.target.value})}/></label><label className="block rounded-2xl bg-amber-50/60 p-3"><span className="text-sm font-bold">Especialización o cargo</span><input id="sponsored-specialization" aria-invalid={fieldMissing('especialización')} className={field} value={form.specialization||''} onChange={e=>setForm({...form,specialization:e.target.value})}/></label><label className="block rounded-2xl bg-white p-3"><span className="text-sm font-bold">Descripción de tu actividad (Qué hacemos)</span><textarea id="sponsored-description" aria-invalid={fieldMissing('qué hacemos')} aria-describedby={fieldMissing('qué hacemos')?'sponsored-description-hint':undefined} className={`${field} min-h-24 resize-y ${fieldMissing('qué hacemos')?'!border-amber-500':''}`} maxLength={240} value={form.what_we_do||''} onChange={e=>setForm({...form,what_we_do:e.target.value})}/>{fieldMissing('qué hacemos')&&<span id="sponsored-description-hint" className="mt-2 block text-sm text-amber-900">Reemplaza la descripción de ejemplo por una propia y guarda los cambios.</span>}</label><label className="flex items-center gap-2 px-3 text-sm font-bold text-slate-600"><input type="checkbox" checked={form.show_avatar!==false} onChange={e=>setForm({...form,show_avatar:e.target.checked})}/> Mostrar avatar</label></div>
        {feedback('identity')}
      </section>

      <section hidden={moduleHidden('contact')} id="sponsored-contact" className={section}><h2 className={heading}>Contáctanos</h2><p className="mt-1 text-sm leading-6 text-slate-500">Configura los medios de contacto de la empresa. Los números dominicanos se guardan automáticamente con +1.</p><div className="mt-5 space-y-4">{[['WhatsApp','whatsapp','809 123 4567','tel'],['Teléfono','phone','809 000 0000','tel'],['Correo comercial','email','ventas@empresa.com','email'],['Instagram','instagram','@usuario','text']].map(([label,key,placeholder,type])=><label key={key} className="block rounded-2xl bg-amber-50/50 p-3"><span className="text-xs font-bold uppercase tracking-[.12em] text-slate-600">{label}</span><input type={type} value={form[key]||''} onChange={e=>setForm({...form,[key]:e.target.value})} placeholder={placeholder} className={field}/></label>)}</div>{data?.quote_email_source==='account'&&!String(form.email||'').trim()&&<div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3"><p className="text-sm font-black text-amber-900">Las cotizaciones por correo están usando el correo de tu cuenta.</p><p className="mt-1 text-xs leading-5 text-amber-800">Define un correo comercial arriba para recibir solicitudes en la dirección que prefieras.</p></div>}</section>

      <section hidden={moduleHidden('location')} className={section}><h2 className={heading}>Ubicación</h2><p className="mt-1 text-sm leading-6 text-slate-500">Encuentra tu negocio o dirección sin salir del panel, confirma el punto en el mapa y guárdalo en tu perfil.</p><label className="mt-5 block text-xs font-black text-slate-600">Nombre del negocio o dirección<input value={form.address||''} onChange={e=>{setForm({...form,address:e.target.value,map_url:''});setSelectedLocation(false)}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();searchLocation()}}} placeholder="Ej. Ferretería Beato, Villa Consuelo" className={field}/></label><button type="button" onClick={searchLocation} className="mt-3 w-full rounded-2xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm font-black text-cyan-700">Buscar ubicación</button>{feedback('location')}<div className="my-4 flex items-center gap-3 text-[11px] font-bold uppercase tracking-[.12em] text-slate-300"><span className="h-px flex-1 bg-slate-200"/>o<span className="h-px flex-1 bg-slate-200"/></div><button type="button" onClick={useCurrentLocation} disabled={locating} className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-700 disabled:opacity-50">{locating?'Buscando tu ubicación…':'Usar mi ubicación actual'}</button>{mapPreviewUrl&&<div className="mt-5"><div className="overflow-hidden rounded-[22px] border border-slate-200 bg-slate-100"><iframe title="Vista previa de ubicación" src={mapPreviewUrl} className="h-[290px] w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade"/></div><p className="mt-3 text-xs leading-5 text-slate-500">Verifica que el mapa muestre el lugar correcto. Si no coincide, ajusta el nombre o la dirección y vuelve a buscar.</p>{!selectedLocation?<button type="button" onClick={usePreviewLocation} className="mt-3 w-full rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white">Usar esta ubicación</button>:<div className="mt-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">✓ Ubicación seleccionada</div>}</div>}</section>

      <section hidden={moduleHidden('schedule')} className={section}><h2 className={heading}>Nuestro horario</h2><p className="mt-1 text-sm text-slate-500">Muestra cuándo atiende la empresa.</p><div className="mt-4 space-y-3">{(form.schedule||[]).map((item:any,index:number)=><div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input className={field} value={item.day||''} onChange={e=>{const s=[...form.schedule];s[index]={...s[index],day:e.target.value};setForm({...form,schedule:s})}}/><input className={field} value={item.hours||''} onChange={e=>{const s=[...form.schedule];s[index]={...s[index],hours:e.target.value};setForm({...form,schedule:s})}}/><button type="button" onClick={()=>{markDraft();setForm({...form,schedule:form.schedule.filter((_:any,i:number)=>i!==index)})}} className="self-end rounded-xl border border-slate-200 px-3 py-3 text-xs font-black text-slate-500">Quitar</button></div>)}</div><button type="button" disabled={(form.schedule||[]).length>=7} onClick={()=>{markDraft();setForm({...form,schedule:[...(form.schedule||[]),{day:'',hours:''}].slice(0,7)})}} className="mt-4 rounded-xl border border-slate-200 px-4 py-2 text-xs font-black disabled:opacity-40">Agregar horario</button></section>

      <div id="sponsored-reviews" hidden={moduleHidden('reviews')}><ReviewsTenantPanel key={String(data.id)+':'+profileScopeQuery} profileId={String(data.id)} endpoint="/me/sponsored-profile/reviews" scopeQuery={profileParams.toString()} publication={{published:data.status==='published',publicUrl:data.username?publicOrigin()+'/p/'+encodeURIComponent(String(data.username)):''}} showAccessStatus onPendingChange={onReviewsPending}/></div>
      <div hidden={moduleHidden('banks')}>{shellRequested?<SponsoredBankAccountsSection mode={isMaster?'master':'beneficiary'} profileId={selectedProfileId||undefined} onPendingChange={shellRequested?setBankPending:undefined} onAccessChange={shellRequested?setBankAllowed:undefined}/>:<SponsoredBankAccountsSection mode={isMaster?'master':'beneficiary'} profileId={selectedProfileId||undefined}/>}</div>

      <section hidden={moduleHidden('gallery')} className={section}><div className="flex items-center justify-between gap-3"><div><h2 className={heading}>Galería / Catálogo</h2><p className="mt-1 text-sm text-slate-500">Hasta 10 imágenes. Las primeras imágenes son ejemplos del sector: sustitúyelas por trabajos reales.</p></div><span className="text-xs font-black text-slate-400">{form.gallery.length}/10</span></div><label className="mt-4 block rounded-2xl bg-amber-50/50 p-3"><span className="text-sm font-bold">Título de la sección</span><input className={field} value={form.gallery_title||'Catálogo'} onChange={e=>setForm({...form,gallery_title:e.target.value})}/></label><div className="mt-4 grid gap-2 sm:grid-cols-2"><button type="button" onClick={()=>galleryRef.current?.click()} disabled={form.gallery.length>=10||Boolean(uploading)} className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black disabled:opacity-40">{uploading==='gallery'?'Subiendo…':'Agregar imagen'}</button><button type="button" onClick={()=>galleryBatchRef.current?.click()} disabled={form.gallery.length>=10||Boolean(uploading)} className="w-full rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white disabled:opacity-40">{uploading==='gallery-batch'?(galleryBatchProgress||'Subiendo lote…'):'Agregar varias'}</button></div>{feedback('gallery')}<input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{const f=e.target.files?.[0];e.target.value='';chooseImage(f,'gallery')}}/><input ref={galleryBatchRef} type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void uploadGalleryBatch(files)}}/><div className="mt-4 grid gap-3 sm:grid-cols-2">{form.gallery.map((item:any,index:number)=><div key={index} className="rounded-2xl border border-slate-200 bg-slate-50 p-3"><img src={item.url} alt="" className="h-32 w-full rounded-xl object-cover"/><input className={field} value={item.title||''} onChange={e=>{const g=[...form.gallery];g[index]={...g[index],title:e.target.value};setForm({...form,gallery:g})}} placeholder="Título de la imagen"/><button type="button" onClick={()=>{markDraft();setForm({...form,gallery:form.gallery.filter((_:any,i:number)=>i!==index)})}} className="mt-2 rounded-xl border border-rose-200 px-3 py-2 text-xs font-black text-rose-600">Quitar</button></div>)}</div></section>

      <section hidden={moduleHidden('appearance')} className={section}><h2 className={heading}>Apariencia</h2><p className="mt-1 text-sm text-slate-500">La plantilla patrocinada es universal. Solo eliges la gama de colores disponible.</p><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">{palettes.map(([id,name,accent,soft])=><button type="button" key={id} onClick={()=>{markDraft();setForm({...form,palette_id:id})}} className={`overflow-hidden rounded-2xl border text-left ${form.palette_id===id?'border-cyan-500 ring-2 ring-cyan-100':'border-slate-200'}`}><div className="h-10" style={{background:`linear-gradient(90deg,${accent},${soft})`}}/><div className="px-3 py-2 text-xs font-black text-slate-700">{name}</div></button>)}</div></section>

      <section hidden={shellEnabled&&(shellTab!=='profile'||!surface.module||surface.module==='reviews')} className={section}><div className="grid gap-3 sm:grid-cols-2"><button onClick={()=>void saveAll()} disabled={saving} className="rounded-2xl bg-slate-950 px-4 py-4 text-sm font-black text-white disabled:opacity-40">{saving?'Guardando…':'Guardar cambios'}</button><button type="button" onClick={()=>setPublicationConfirm('editor')} disabled={publishDisabled} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-black text-slate-800 disabled:cursor-not-allowed disabled:opacity-40">{data.status==='published'?'Despublicar':'Publicar presentación'}</button></div>{missingNotice}{publicationControls('editor')}{!publicationFeedback&&feedback('actions')}{publicUrl&&<div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><button onClick={()=>setViewMode('preview')} className="rounded-xl bg-slate-100 px-3 py-3 text-xs font-black">Vista previa</button><button onClick={()=>void copy()} className="rounded-xl bg-slate-100 px-3 py-3 text-xs font-black">Copiar enlace</button><button onClick={()=>void downloadQr()} className="rounded-xl bg-slate-100 px-3 py-3 text-xs font-black">Descargar QR</button><button disabled={data.status!=='published'} onClick={()=>{if(data.status==='published'&&data.username)window.open('https://wa.me/?text='+encodeURIComponent(`Conoce el perfil de ${data.business_name||data.username} en Kawvo Link:\n${publicOrigin()}/p/${encodeURIComponent(data.username)}?share=perfil&card=3`),'_blank','noopener,noreferrer')}} className="rounded-xl bg-slate-100 px-3 py-3 text-xs font-black">Compartir</button></div>}</section>
      <section hidden={shellEnabled} aria-label="Soporte técnico" className="space-y-3 pb-8"><FreeSupportPanel hideBrand largeText/>{!isMaster&&<a href={SPONSOR_URL} target="_blank" rel="noreferrer" className="block rounded-2xl border border-slate-200 bg-white p-4 text-center text-sm font-black text-slate-700 no-underline">Quiero ser patrocinador</a>}</section>
    </>}

    {pending&&<ImageCropModal file={pending.file} aspectRatio={pending.kind==='avatar'?1:pending.kind==='hero'?16/9:4/3} outputWidth={pending.kind==='avatar'?400:pending.kind==='hero'?1200:1400} onSave={async(blob)=>{const kind=pending.kind;setPending(null);await uploadImage(blob,kind)}} onCancel={()=>setPending(null)}/>}
  </div></div>
    </div>
  </SponsoredUnifiedShell>
}
