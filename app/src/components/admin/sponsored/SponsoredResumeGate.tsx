import {sponsoredEntryUrl,isSponsoredShellRequest} from './sponsored-shell-gate'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { apiGet } from '../../../lib/api'

const PROFILE_KEY='kawvo_sponsored_public_code'
const MASTER_KEY='kawvo_sponsor_master_code'
const PANEL_KEY='kawvo_sponsored_panel_resume'
function valid(value:string){return /^[A-Z2-9]{8,24}$/.test(value)}

export default function SponsoredResumeGate(){
  const location=useLocation();const navigate=useNavigate()
  useEffect(()=>{
    if(location.pathname==='/admin/home'||(location.pathname==='/admin/free/home'&&new URLSearchParams(location.search).get('source')==='pwa')||location.pathname.startsWith('/admin/medical')||location.pathname.startsWith('/claim/kawmed')||location.pathname.startsWith('/trial/activate')||location.pathname==='/admin/accounts'||location.pathname==='/admin/login'||location.pathname==='/admin/check-email'||location.pathname.startsWith('/auth/')||location.pathname.startsWith('/admin/sponsored/entry')||location.pathname.startsWith('/admin/sponsor/entry'))return
    const profileCode=String(sessionStorage.getItem(PROFILE_KEY)||localStorage.getItem(PROFILE_KEY)||'').trim().toUpperCase()
    const masterCode=String(sessionStorage.getItem(MASTER_KEY)||localStorage.getItem(MASTER_KEY)||'').trim().toUpperCase()
    const panelResume=(sessionStorage.getItem(PANEL_KEY)||localStorage.getItem(PANEL_KEY))==='1'
    if(!valid(profileCode)&&!valid(masterCode)&&!panelResume)return
    if(valid(profileCode)&&location.pathname==='/admin/sponsored/activate')return
    if(panelResume&&(location.pathname==='/admin/sponsored'||location.pathname==='/admin/sponsored/select'||(isSponsoredShellRequest(import.meta.env.MODE,window.location.hostname,location.search)&&location.pathname.startsWith('/admin/sponsored/'))))return

    // A Master must always pass again through SponsoredAccessEntry after login.
    // That route calls scan/status, validates the registered sponsor email,
    // creates the owner membership/profile when appropriate and only then opens the panel.
    if(valid(masterCode)&&location.pathname==='/admin/sponsor'){
      const currentMaster=String(new URLSearchParams(location.search).get('master')||'').trim().toUpperCase()
      if(currentMaster===masterCode){
        navigate(`/admin/sponsor/entry?public_code=${encodeURIComponent(masterCode)}`,{replace:true})
        return
      }
    }

    let alive=true
    apiGet('/me').then((json:any)=>{
      if(!alive||!json?.ok)return
      // La cuenta multicuenta selecciona su perfil desde el directorio. Un código
      // patrocinado antiguo guardado en el navegador no debe reemplazar esa elección.
      if(String(json?.data?.email||json?.email||'').trim().toLowerCase()==='intapcard@gmail.com')return
      if(valid(masterCode)){
        navigate(`/admin/sponsor/entry?public_code=${encodeURIComponent(masterCode)}`,{replace:true})
        return
      }
      if(valid(profileCode)){
        navigate(`/admin/sponsored/activate?public_code=${encodeURIComponent(profileCode)}`,{replace:true})
        return
      }
      if(panelResume)navigate(sponsoredEntryUrl('/admin/sponsored',location.search,import.meta.env.MODE,window.location.hostname),{replace:true})
    }).catch(()=>undefined)
    return()=>{alive=false}
  },[location.pathname,location.search,navigate])
  return null
}
