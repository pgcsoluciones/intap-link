import { useEffect, useState, type ReactNode } from 'react'
import { apiGet } from '../../lib/api'

export type SuperAdminSection =
  | 'dashboard'
  | 'subscribers'
  | 'billing'
  | 'paymentLinks'
  | 'landing'
  | 'plans'
  | 'gateways'
  | 'audit'
  | 'admins'
  | 'settings'

type SuperAdminNavSection = SuperAdminSection | 'products' | 'support' | 'feedback' | 'demo' | 'freeDemos' | 'trials' | 'resources' | 'promotions' | 'sponsors' | 'sponsorBrand' | 'kawmed'

const sidebarItems: Array<{ key: SuperAdminNavSection; label: string }> = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'subscribers', label: 'Suscriptores' },
  { key: 'sponsors', label: 'Perfil patrocinado' },
  { key: 'sponsorBrand', label: 'Marca patrocinador' },
  { key: 'demo', label: 'Resultados Demo' },
  { key: 'freeDemos', label: 'Demos Free' },
  { key: 'kawmed', label: 'KawMed' },
  { key: 'trials', label: 'Trials' },
  { key: 'support', label: 'Soporte / tickets' },
  { key: 'resources', label: 'Recursos de usuarios' },
  { key: 'feedback', label: 'Onboarding / bajas' },
  { key: 'billing', label: 'Billing / Pagos' },
  { key: 'paymentLinks', label: 'Enlaces de pago' },
  { key: 'products', label: 'Productos / códigos' },
  { key: 'promotions', label: 'Promociones de funciones' },
  { key: 'landing', label: 'Landing marketing' },
  { key: 'plans', label: 'Planes y módulos' },
  { key: 'gateways', label: 'Pasarelas' },
  { key: 'audit', label: 'Auditoría' },
  { key: 'admins', label: 'Admins / Roles' },
  { key: 'settings', label: 'Configuración' },
]

type SuperAdminLayoutProps = {
  currentSection?: SuperAdminNavSection
  onNavigate?: (section: any) => void
  onLogout?: () => void
  responsive?: boolean
  children: ReactNode
}

export default function SuperAdminLayout({
  currentSection = 'dashboard',
  onNavigate,
  onLogout,
  responsive = false,
  children,
}: SuperAdminLayoutProps) {
  const [supportCount, setSupportCount] = useState(0)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGet('/superadmin/support-tickets')
      .then((json: any) => {
        if (!cancelled && json?.ok) setSupportCount(Number(json.data?.open_count || 0))
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [currentSection])

  function navigate(section: SuperAdminNavSection) {
    const routes: Partial<Record<SuperAdminNavSection, string>> = {
      products: '/superadmin/products',
      sponsors: '/superadmin/sponsors',
      sponsorBrand: '/superadmin/sponsors/brand',
      support: '/superadmin/support',
      resources: '/superadmin/resources',
      feedback: '/superadmin/feedback',
      demo: '/superadmin/demo',
      freeDemos: '/superadmin/free-demos',
      kawmed: '/superadmin/kawmed',
      trials: '/superadmin/trials',
      promotions: '/superadmin/promotions',
    }
    const route = routes[section]
    if (route) {
      if (typeof window !== 'undefined' && window.location.pathname !== route) window.location.href = route
      return
    }
    onNavigate?.(section)
  }

  return (
    <div className={responsive ? 'grid-cols-1 md:grid-cols-[270px_minmax(0,1fr)]' : undefined} style={{ minHeight: '100vh', background: '#f5f7fb', color: '#102033', display: 'grid', gridTemplateColumns: responsive ? undefined : '270px 1fr' }}>
      <aside style={{ background: '#ffffff', borderRight: '1px solid #e5e7eb', padding: '24px 18px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: 1, color: '#6b7280', textTransform: 'uppercase' }}>KAWVO LINK</div>
          <div style={{ fontSize: 24, fontWeight: 900, marginTop: 6 }}>Super Admin</div>
          <div style={{ fontSize: 13, color: '#6b7280', marginTop: 6, lineHeight: 1.45 }}>Consola SaaS para perfiles, soporte, planes, pagos y operación.</div>
        </div>

        {responsive && <button type="button" aria-controls="superadmin-navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(open => !open)} className="rounded-xl border border-slate-200 px-3 py-2 text-left text-sm font-bold md:hidden">Menú de Super Admin</button>}
        <nav id={responsive ? 'superadmin-navigation' : undefined} className={responsive && !mobileNavOpen ? 'hidden md:flex' : 'flex'} style={{ flexDirection: 'column', gap: 8 }}>
          {sidebarItems.map((item) => {
            const isActive = currentSection === item.key
            return (
              <button key={item.key} type="button" onClick={() => navigate(item.key)} style={{ textAlign: 'left', border: 'none', borderRadius: 12, padding: '12px 14px', background: isActive ? '#102033' : '#f3f4f6', color: isActive ? '#ffffff' : '#1f2937', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>{item.label}</span>
                {item.key === 'support' && supportCount > 0 && (
                  <span style={{ minWidth: 22, height: 22, padding: '0 6px', borderRadius: 999, background: '#06b6d4', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 900 }}>
                    {supportCount > 99 ? '99+' : supportCount}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className={responsive && !mobileNavOpen ? 'hidden md:block' : undefined} style={{ marginTop: 'auto' }}>
          <button type="button" onClick={onLogout} style={{ width: '100%', border: 'none', borderRadius: 12, padding: '12px 14px', background: '#ef4444', color: '#ffffff', fontWeight: 800, cursor: 'pointer' }}>Cerrar sesión</button>
        </div>
      </aside>

      <main style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <header className={responsive ? 'flex-wrap px-4 py-4 sm:px-7' : undefined} style={{ background: '#ffffff', borderBottom: '1px solid #e5e7eb', padding: responsive ? undefined : '18px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <div style={{ fontSize: 24, fontWeight: 900 }}>Panel de control</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginTop: 4 }}>Gestión administrativa, soporte, monetización, usuarios y operación SaaS.</div>
          </div>
          <div style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0', padding: '8px 12px', borderRadius: 999, fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}>Super Admin activo</div>
        </header>
        <section className={responsive ? 'p-3 sm:px-7 sm:py-6' : undefined} style={{ padding: responsive ? undefined : '24px 28px' }}>{children}</section>
      </main>
    </div>
  )
}
