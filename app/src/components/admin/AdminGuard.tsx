import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { apiGet, INTAP_ACTIVE_TAB_STORAGE } from '../../lib/api'
import { activeFreeDemoDelegationId, clearFreeDemoDelegation } from '../../lib/freeDemoDelegation'

interface Props {
  children: React.ReactNode
  /** If true, redirect to the free onboarding when user has no profile. */
  requireProfile?: boolean
  /** Keep Gratis and paid editors separated. */
  planScope?: 'free' | 'paid'
}

const SCAN_PUBLIC_CODE_KEY = 'kawvo_scan_public_code'
const TEAM_CODE_KEY = 'kawvo_team_join_code'

function readScanCode(): string {
  const raw = sessionStorage.getItem(SCAN_PUBLIC_CODE_KEY) || localStorage.getItem(SCAN_PUBLIC_CODE_KEY) || ''
  const code = raw.trim().toUpperCase()
  return /^[A-Z2-9]{8,24}$/.test(code) ? code : ''
}

function readTeamCode(): string {
  const raw = sessionStorage.getItem(TEAM_CODE_KEY) || localStorage.getItem(TEAM_CODE_KEY) || ''
  const code = raw.trim().toUpperCase()
  return /^TEAM-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code) ? code : ''
}

function saveTeamContext(publicCode: string, teamCode: string) {
  sessionStorage.setItem(SCAN_PUBLIC_CODE_KEY, publicCode)
  localStorage.setItem(SCAN_PUBLIC_CODE_KEY, publicCode)
  sessionStorage.setItem(TEAM_CODE_KEY, teamCode)
  localStorage.setItem(TEAM_CODE_KEY, teamCode)
}

function clearScanCode() {
  sessionStorage.removeItem(SCAN_PUBLIC_CODE_KEY)
  localStorage.removeItem(SCAN_PUBLIC_CODE_KEY)
}

function readTemplateData(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, any>
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { return {} }
  }
  return {}
}

function interruptedFreeOnboardingRoute(data: any): string | null {
  if (!data?.profile_id) return null
  const planId = data?.plan_id || data?.plan_code || 'free'
  if (planId !== 'free') return null

  const template = readTemplateData(data?.templateData ?? data?.template_data)
  if (template.team_member === true || String(template.team_member || '').toLowerCase() === 'true') return null
  const physicalFlow = readTemplateData(template.physical_activation_onboarding)
  if (physicalFlow.version === 1 && physicalFlow.status === 'complete') return null
  if (physicalFlow.version === 1 && physicalFlow.status === 'in_progress') return '/admin/free/onboarding/quick'

  const slug = String(data?.slug || '').trim().toLowerCase()
  if (!slug.startsWith('kawvo-')) return null

  const generated = template.free_starter_generated === true || String(template.free_starter_generated || '').toLowerCase() === 'true'
  const unconfirmed = template.free_starter_unconfirmed === true || String(template.free_starter_unconfirmed || '').toLowerCase() === 'true'
  const category = String(data?.category || template.free_starter_category || '').trim()
  const subcategory = String(data?.subcategory || template.free_starter_subcategory || '').trim()
  const leadSource = String(template.free_starter_lead_source || '').trim()

  if (!generated) {
    if (!category || !subcategory) return '/admin/free/onboarding/intro'
    if (!leadSource) return '/admin/free/onboarding/source'
    return '/admin/free/onboarding/builder'
  }
  if (unconfirmed) return '/admin/free/onboarding/review'
  return null
}

export default function AdminGuard({ children, requireProfile = true, planScope }: Props) {
  const navigate = useNavigate()
  const location = useLocation()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setReady(false)

    let scanCode = readScanCode()
    let teamCode = readTeamCode()
    let hasTeamActivationContext = Boolean(scanCode && teamCode)
    const insideTeamFlow = location.pathname === '/admin/free/team' || location.pathname.startsWith('/admin/free/team/')
    const delegatedDemoId = activeFreeDemoDelegationId()

    apiGet('/me').then(async (json: any) => {
      if (!json.ok) {
        if (delegatedDemoId) {
          clearFreeDemoDelegation()
          window.location.replace('/superadmin/free-demos')
          return
        }
        // Never drop a validated Team activation into a generic login. The two
        // identifiers are the source of truth needed to resume Master preparation.
        if (hasTeamActivationContext) {
          navigate(`/admin/login?activation=team&public_code=${encodeURIComponent(scanCode)}&team_code=${encodeURIComponent(teamCode)}`, { replace: true })
        } else {
          navigate('/admin/login', { replace: true })
        }
        return
      }

      // Intapcard may own several accounts. An authenticated session must not
      // silently activate another dashboard because of a remembered sponsor,
      // medical profile, or a stale URL in another browser tab.
      const loggedInEmail = String(json.data?.email||'').trim().toLowerCase()

      // A valid server-side scan intent keeps this activation route ahead of
      // the role home redirect after a returning user signs in.
      const scanActivationEntry = location.pathname === '/admin/artifacts/activate' &&
        new URLSearchParams(location.search).get('scan') === '1'
      let hasVerifiedScanActivation = false
      if (scanActivationEntry) {
        const pendingScan: any = await apiGet('/me/artifacts/scan/pending')
          .catch(() => ({ ok: false }))
        const pendingCode = String(pendingScan?.data?.public_code || '').trim().toUpperCase()
        hasVerifiedScanActivation = Boolean(
          pendingScan?.ok &&
          /^[A-Z2-9]{8,24}$/.test(pendingCode)
        )
      }
      if (loggedInEmail === 'intapcard@gmail.com' && location.pathname !== '/admin/accounts') {
        const selected:any = await apiGet('/me/intapcard/active-account').catch(()=>({ok:false}))
        const active = selected?.ok ? selected.data?.active : null
        if (!active) { navigate('/admin/accounts', {replace:true}); return }
        if (!selected.data?.tab_session_valid) {
          const fresh=String(selected.data?.new_tab_token||'')
          const local=String(sessionStorage.getItem(INTAP_ACTIVE_TAB_STORAGE)||'')
          // Fresh cross-domain public->App navigation may attach to the already
          // selected account. A stale old tab cannot silently renew its token.
          if (!local && /^[a-f0-9]{32}$/.test(fresh)) {
            sessionStorage.setItem(INTAP_ACTIVE_TAB_STORAGE,fresh)
            json = await apiGet('/me')
            if (!json?.ok) {navigate('/admin/accounts',{replace:true});return}
          }
          else {navigate('/admin/accounts',{replace:true});return}
        }
        const path = location.pathname
        const requestedSlug=new URLSearchParams(location.search).get('slug')
        if (path==='/admin/free/shell-preview' && requestedSlug && requestedSlug!==String(json.data?.slug||'')) {navigate('/admin/accounts',{replace:true});return}
        const kind=String(active.kind||'')
        const allowed = (
          hasVerifiedScanActivation ||
          (kind==='medical' && (path==='/admin/medical'||path.startsWith('/admin/medical/')) && !path.startsWith('/admin/medical/demo')) ||
          (kind==='medical_master' && (path==='/admin/sponsor/kawmed'||(path==='/admin/medical/agenda'&&new URLSearchParams(location.search).get('scope')==='sponsor_master'))) ||
          (kind==='sponsor' && (path==='/admin/sponsor'||(path==='/admin/sponsored/agenda'&&new URLSearchParams(location.search).get('scope')==='master'))) ||
          (kind==='sponsored' && (path==='/admin/sponsored'||path.startsWith('/admin/sponsored/')) && !path.includes('/entry') && !path.includes('/activate')) ||
          (kind==='free' && (path==='/admin/free'||path.startsWith('/admin/free/'))) ||
          (kind==='paid' && (path==='/admin'||path.startsWith('/admin/onboarding/')))
        )
        if (!allowed) {
          navigate('/admin/accounts',{replace:true})
          return
        }
        // Directly opening an old sponsored link must not reselect another
        // profile by its URL query. Only the account chooser can switch.
        if (kind==='sponsored') {
          const requested=new URLSearchParams(location.search).get('profile_id')
          if (requested && requested!==String(active.id)) {
            navigate('/admin/accounts',{replace:true})
            return
          }
        }
      }

      if (delegatedDemoId && location.pathname.startsWith('/admin/free')) {
        const planId = json.data?.plan_id || json.data?.plan_code || 'free'
        if (!json.data?.profile_id || planId !== 'free') {
          clearFreeDemoDelegation()
          window.location.replace('/superadmin/free-demos')
          return
        }
        setReady(true)
        return
      }

      // OAuth and magic-link authentication may return in a tab/browser context
      // where session/local storage is unavailable. Recover the validated Team
      // activation from the short-lived HttpOnly handoff cookie before allowing
      // the generic dashboard route to win.
      if (!hasTeamActivationContext && !insideTeamFlow && (location.pathname === '/admin' || location.pathname === '/')) {
        const resume: any = await apiGet('/me/team/browser-resume').catch(() => ({ ok: false, resume: false }))
        if (resume?.ok && resume?.resume && resume?.data?.public_code && resume?.data?.team_code) {
          scanCode = String(resume.data.public_code).trim().toUpperCase()
          teamCode = String(resume.data.team_code).trim().toUpperCase()
          hasTeamActivationContext = Boolean(scanCode && teamCode)
          saveTeamContext(scanCode, teamCode)
          navigate(String(resume.data.resume_url || `/admin/free/team/assign?public_code=${encodeURIComponent(scanCode)}&team_code=${encodeURIComponent(teamCode)}`), { replace: true })
          return
        }
      }

      // A validated Team code and product pair always outranks the independent
      // scan-to-claim and starter recovery flows. This prevents a Team device
      // from ever materializing an independent Free draft by navigation overlap.
      if (hasTeamActivationContext && !insideTeamFlow) {
        navigate(`/admin/free/team/assign?public_code=${encodeURIComponent(scanCode)}&team_code=${encodeURIComponent(teamCode)}`, { replace: true })
        return
      }

      // Resolve the authenticated account before generic Free onboarding can win.
      // Sponsored beneficiary, sponsor owner, Free and paid/Med accounts each have
      // their own home. This also protects direct visits to the wrong onboarding.
      const accountHome:any = await apiGet('/me/home-route').catch(() => ({ ok:false }))
      if (accountHome?.ok && accountHome?.data?.route) {
        const route = String(accountHome.data.route)
        const kind = String(accountHome.data.kind || '')
        const path = location.pathname
        const insideSponsor = path === '/admin/sponsor' || path.startsWith('/admin/sponsor/')
        const insideSponsored = path === '/admin/sponsored' || path.startsWith('/admin/sponsored/')
        const genericEntry = path === '/admin' || path === '/' || path === '/admin/free/onboarding/welcome'

        if (kind === 'sponsor' && !insideSponsor && !hasVerifiedScanActivation) {
          navigate(route, { replace:true })
          return
        }
        if (kind === 'sponsored' && !insideSponsored && !hasVerifiedScanActivation) {
          navigate(route, { replace:true })
          return
        }
        if (genericEntry && route !== path && !(kind === 'multiaccount' && path === '/admin' && new URLSearchParams(location.search).get('account') === 'paid') && !(kind === 'mixed_link_sponsored' && path === '/admin' && new URLSearchParams(location.search).get('account') === 'paid')) {
          navigate(route, { replace:true })
          return
        }
      }

      if (location.pathname !== '/admin/accounts' && location.pathname !== '/admin/artifacts/activate' && !insideTeamFlow && !hasTeamActivationContext) {
        if (scanCode) {
          const scanPending: any = await apiGet('/me/artifacts/scan/pending')
            .catch(() => ({ ok: false }))

          if (scanPending.ok && scanPending.data?.public_code) {
            navigate('/admin/artifacts/activate?scan=1', { replace: true })
            return
          }

          // A stored scan code without a live server-side intent is stale.
          // Do not recreate activation from localStorage on every admin visit:
          // that can trap every login route in /admin/artifacts/activate.
          clearScanCode()
        }
      }

      const pendingActivation = sessionStorage.getItem('intap_activation_public_code')
      if (pendingActivation && json.data?.profile_id && location.pathname !== '/admin/accounts' && location.pathname !== '/admin/artifacts/activate' && !insideTeamFlow && !hasTeamActivationContext) {
        navigate('/admin/artifacts/activate', { replace: true })
        return
      }

      if (requireProfile && !json.data?.profile_id) {
        navigate('/admin/free/onboarding/welcome', { replace: true })
        return
      }

      const planId = json.data?.plan_id || json.data?.plan_code || 'free'
      if (json.data?.profile_id && planScope === 'free' && planId !== 'free') {
        navigate('/admin', { replace: true })
        return
      }
      if (json.data?.profile_id && planScope === 'paid' && planId === 'free') {
        navigate('/admin/free', { replace: true })
        return
      }

      const insideOnboarding = location.pathname.startsWith('/admin/free/onboarding/')
      const insideArtifactFlow = location.pathname.startsWith('/admin/artifacts')
      if (location.pathname !== '/admin/accounts' && !insideOnboarding && !insideArtifactFlow && !insideTeamFlow && !hasTeamActivationContext) {
        const resume = interruptedFreeOnboardingRoute(json.data)
        if (resume) {
          navigate(resume, { replace: true })
          return
        }
      }

      setReady(true)
    }).catch(() => {
      if (hasTeamActivationContext) {
        navigate(`/admin/login?activation=team&public_code=${encodeURIComponent(scanCode)}&team_code=${encodeURIComponent(teamCode)}`, { replace: true })
      } else {
        navigate('/admin/login', { replace: true })
      }
    })
  }, [location.pathname, navigate, planScope, requireProfile])

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#f7f9fc] flex items-center justify-center">
        <div role="status" className="text-center text-base text-slate-700"><div className="loading-spinner mx-auto mb-3" />Cargando tu información…</div>
      </div>
    )
  }

  return <>{children}</>
}
