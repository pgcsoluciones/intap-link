import {useEffect,useState} from 'react'
import {apiGet} from '../../lib/api'
import {isFreeDemoDelegationActive} from '../../lib/freeDemoDelegation'
import {resolvePwaWelcomeRoute, type PwaWelcomeRoute} from '../../lib/pwa-welcome-route'
import FreePwaHome, {type MeData} from './free/FreePwaHome'
const routes=new Set(['/admin/free','/admin','/admin/sponsor','/admin/sponsored','/admin/sponsored/select','/admin/medical','/admin/sponsor/kawmed','/admin/accounts','/admin/free/onboarding/welcome'])
export default function AccountHomeEntry(){
  const [choices,setChoices]=useState<Array<{kind:string;title:string;detail:string;route:string}>>([])
  const [error,setError]=useState('')
  const [welcome,setWelcome]=useState<{me:MeData;home:PwaWelcomeRoute}|null>(null)
  useEffect(()=>{
    let alive=true
    // Neutral launch is not permission to resume an activation.
    // Clear only activation hints, never credentials or persistent account data.
    for(const storage of [sessionStorage,localStorage])for(const key of ['kawvo_scan_public_code','kawvo_team_join_code','kawvo_sponsored_public_code','kawvo_sponsor_master_code','kawvo_sponsored_panel_resume','intap_activation_public_code','kawvo_kawmed_claim_resume','kawvo_kawmed_master_resume','kawvo_kawmed_claim_code','kawvo_kawmed_master_code','kawvo_team_resume_url','kawlink_trial_lead_token','kawmed_demo_invite'])storage.removeItem(key)
    apiGet('/me').then(async(me:any)=>{
      if(!alive)return
      if(!me?.ok){window.location.replace('/admin/login');return}
      const home:any=await apiGet('/me/home-route')
      if(!alive)return
      if(!home?.ok)throw Error('No pudimos determinar tu cuenta.')
      if(home.data?.kind==='mixed_link_sponsored'){
        const list=Array.isArray(home.data.choices)?home.data.choices:[]
        if(list.length!==2||list.some((x:any)=>!['/admin/free','/admin?account=paid','/admin/sponsored'].includes(x.route)))throw Error('Selección de cuenta no válida.')
        setChoices(list);return
      }
      const route=String(home.data?.route||'')
      if(!routes.has(route))throw Error('No pudimos verificar la ruta de tu cuenta.')
      // Only the installed-app entry restores the welcome UI. Keep normal
      // neutral routing, selectors, and delegated demo flows unchanged.
      const isPwaEntry=new URLSearchParams(window.location.search).get('source')==='pwa'
      const resolved=isPwaEntry&&!isFreeDemoDelegationActive()?resolvePwaWelcomeRoute(home.data):null
      if(resolved){
        if(!me.data||typeof me.data!=='object')throw Error('No pudimos verificar tu cuenta.')
        setWelcome({me:me.data,home:resolved});return
      }
      window.location.replace(route)
    }).catch(e=>{if(alive)setError(e instanceof Error?e.message:'No pudimos verificar tu cuenta.')})
    return()=>{alive=false}
  },[])
  if(welcome)return <FreePwaHome resolvedAccount={welcome}/>
  return <main className="min-h-screen bg-slate-50 px-5 py-8"><section className="mx-auto max-w-md rounded-3xl border bg-white p-6"><h1 className="text-2xl font-black">{choices.length?'Elige tu presentación':'Verificando tu cuenta Kawvo'}</h1>{choices.map(x=><a key={x.kind} href={x.route} className="mt-4 block min-h-11 rounded-xl border p-4"><strong>{x.title}</strong><p className="break-all text-sm text-slate-600">{x.detail}</p></a>)}{error&&<p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}</section></main>
}
