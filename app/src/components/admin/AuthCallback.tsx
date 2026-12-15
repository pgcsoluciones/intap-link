import { activatorAccessPath } from '../../../../shared/commercial-activator-access'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { API_BASE, apiGet } from '../../lib/api'
import {sponsoredContinuationPath,sponsoredContinuationLogin} from '../../lib/sponsored-activation-continuation'

const SCAN_PUBLIC_CODE_KEY = 'kawvo_scan_public_code'
const TEAM_CODE_KEY = 'kawvo_team_join_code'
const SPONSOR_MASTER_CODE_KEY = 'kawvo_sponsor_master_code'
const TRIAL_LEAD_TOKEN_KEY = 'kawlink_trial_lead_token'

function readScanCode(): string {
  const value = sessionStorage.getItem(SCAN_PUBLIC_CODE_KEY) || localStorage.getItem(SCAN_PUBLIC_CODE_KEY) || ''
  const code = value.trim().toUpperCase()
  return /^[A-Z2-9]{8,24}$/.test(code) ? code : ''
}

function readTeamCode(): string {
  const value = sessionStorage.getItem(TEAM_CODE_KEY) || localStorage.getItem(TEAM_CODE_KEY) || ''
  const code = value.trim().toUpperCase()
  return /^TEAM-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code) ? code : ''
}

function readSponsorMasterCode(): string {
  const value = sessionStorage.getItem(SPONSOR_MASTER_CODE_KEY) || localStorage.getItem(SPONSOR_MASTER_CODE_KEY) || ''
  const code = value.trim().toUpperCase()
  return /^[A-Z2-9]{8,24}$/.test(code) ? code : ''
}

export default function AuthCallback() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [error, setError] = useState('')
  const activatorPath = !searchParams.get('flow') ? activatorAccessPath(searchParams.get('activator_product'), searchParams.get('activator_code')) : ''

  useEffect(() => {
    const token = searchParams.get('token')
    const authFlow = searchParams.get('flow')
    const leadToken = searchParams.get('lead_token') || ''
    if (/^[a-f0-9]{64}$/i.test(leadToken)) sessionStorage.setItem(TRIAL_LEAD_TOKEN_KEY, leadToken)
    if (!token) {
      setError('Enlace inválido: falta el token')
      return
    }

    fetch(`${API_BASE}/auth/magic-link/verify?token=${encodeURIComponent(token)}${authFlow ? `&flow=${encodeURIComponent(authFlow)}` : ''}`, { credentials: 'include' })
      .then((res) => res.json())
      .then(async (json: any) => {
        if (!json.ok) {
          setError(json.error || 'Enlace inválido o expirado')
          return
        }

        const authMode = sessionStorage.getItem('kawvo_auth_mode') || localStorage.getItem('kawvo_auth_mode') || 'login'
        sessionStorage.removeItem('kawvo_auth_mode')
        localStorage.removeItem('kawvo_auth_mode')

        if (authFlow === 'trial') {
          const storedLead=sessionStorage.getItem(TRIAL_LEAD_TOKEN_KEY)||''
          navigate('/trial/activate'+(/^[a-f0-9]{64}$/i.test(storedLead)?'?lead_token='+encodeURIComponent(storedLead):''), { replace: true })
          return
        }
        if (authFlow === 'free_demo_claim') {
          navigate(String(json.data?.next_url || '/admin/free/credentials?claimed=1'), { replace: true })
          return
        }

        if (activatorPath) { navigate(activatorPath, { replace: true }); return }

        const sponsoredPath=!authFlow?sponsoredContinuationPath(searchParams.get('sponsored_code')):''
        if(sponsoredPath){navigate(sponsoredPath,{replace:true});return}

        const demoInvite=String(searchParams.get('demo_invite')||sessionStorage.getItem('kawmed_demo_invite')||localStorage.getItem('kawmed_demo_invite')||'')
        if(/^(?:[a-f0-9]{64}|i-[a-f0-9-]{36})$/.test(demoInvite)){
          sessionStorage.removeItem('kawmed_demo_invite')
          localStorage.removeItem('kawmed_demo_invite')
          navigate('/admin/medical/demo/'+demoInvite,{replace:true})
          return
        }
        const medicalCode=String(sessionStorage.getItem('kawvo_kawmed_claim_code')||localStorage.getItem('kawvo_kawmed_claim_code')||'').toUpperCase()
        const medicalMasterCode=String(sessionStorage.getItem('kawvo_kawmed_master_code')||localStorage.getItem('kawvo_kawmed_master_code')||'').toUpperCase()
        if(/^MED-[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(medicalCode)&&(sessionStorage.getItem('kawvo_kawmed_claim_resume')==='1'||localStorage.getItem('kawvo_kawmed_claim_resume')==='1')){
          sessionStorage.removeItem('kawvo_kawmed_claim_resume');localStorage.removeItem('kawvo_kawmed_claim_resume')
          navigate('/claim/kawmed?code='+encodeURIComponent(medicalCode),{replace:true});return
        }
        if(/^MEDM-[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(medicalMasterCode)&&(sessionStorage.getItem('kawvo_kawmed_master_resume')==='1'||localStorage.getItem('kawvo_kawmed_master_resume')==='1')){
          sessionStorage.removeItem('kawvo_kawmed_master_resume');localStorage.removeItem('kawvo_kawmed_master_resume')
          navigate('/claim/kawmed-master?code='+encodeURIComponent(medicalMasterCode),{replace:true});return
        }
        // El acceso ordinario de Intapcard no debe reabrir un patrocinador
        // por un código antiguo guardado en este navegador. Las reanudaciones
        // explícitas de KawMed, Demo y Trial ya se resolvieron arriba.
        const resolvedHome:any = await apiGet('/me/home-route').catch(() => ({ ok:false }))
        if(resolvedHome?.ok&&resolvedHome?.data?.kind==='multiaccount'){
          navigate('/admin/accounts',{replace:true})
          return
        }
        const sponsorMasterCode = readSponsorMasterCode()
        if (sponsorMasterCode) {
          navigate(`/admin/sponsor/entry?public_code=${encodeURIComponent(sponsorMasterCode)}`, { replace: true })
          return
        }

        const scanCode = readScanCode()
        const teamCode = readTeamCode()

        // Team corporate preparation is a separate activation branch. A normal
        // Team member never claims the physical product into an independent
        // Free account. After authentication we always return the Master to the
        // corporate assignment screen with both identifiers intact.
        if (scanCode && teamCode) {
          navigate(`/admin/free/team/assign?public_code=${encodeURIComponent(scanCode)}&team_code=${encodeURIComponent(teamCode)}`, { replace: true })
          return
        }

        if (scanCode) {
          navigate(`/activate-product/${encodeURIComponent(scanCode)}?resume=1`, { replace: true })
          return
        }

        const pendingPublicCode = sessionStorage.getItem('intap_activation_public_code')
        if (pendingPublicCode) {
          navigate('/admin/artifacts/activate', { replace: true })
          return
        }

        const intent: any = await apiGet('/me/artifacts/activation/intent').catch(() => ({ ok: false }))
        if (intent.ok) {
          navigate('/admin/artifacts/activate', { replace: true })
          return
        }

        const home:any = resolvedHome
        if (home?.ok && home?.data?.route) {
          navigate(String(home.data.route), { replace:true })
          return
        }

        navigate(authMode === 'register' ? '/admin/free/onboarding/welcome' : '/admin', { replace: true })
      })
      .catch(() => setError('Error de conexión. Inténtalo de nuevo.'))
  }, [navigate, searchParams, activatorPath])

  return (
    <main className="min-h-screen bg-[#f7f9fc] px-5 py-8 font-['Inter',sans-serif] text-slate-950">
      <section className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[430px] flex-col items-center justify-center text-center">
        <div className="w-full rounded-[28px] border border-slate-200 bg-white p-6 shadow-[0_18px_55px_rgba(15,23,42,0.08)]">
          {error ? (
            <>
              <p className="text-[11px] font-black uppercase tracking-[0.22em] text-rose-500">KAWVO LINK</p>
              <h1 className="mt-3 text-xl font-black">No pudimos abrir este enlace</h1>
              <p className="mt-2 text-sm leading-6 text-slate-500">{error}</p>
              <a href={activatorPath || (searchParams.get('flow')==='trial'?'/trial/login'+(searchParams.get('lead_token')?'?lead_token='+encodeURIComponent(searchParams.get('lead_token')||''):''):!searchParams.get('flow')&&searchParams.get('sponsored_code')?sponsoredContinuationLogin(searchParams.get('sponsored_code')):'/admin/login')} className="mt-5 inline-flex rounded-2xl bg-slate-950 px-5 py-3 text-sm font-extrabold text-white">Solicitar nuevo acceso</a>
            </>
          ) : (
            <>
              <p className="text-[11px] font-black uppercase tracking-[0.22em] text-cyan-600">KAWVO LINK</p>
              <h1 className="mt-3 text-xl font-black">Validando tu acceso…</h1>
              <p className="mt-2 text-sm text-slate-500">Un momento, estamos retomando tu proceso.</p>
            </>
          )}
        </div>
      </section>
    </main>
  )
}
