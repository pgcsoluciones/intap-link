import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiGet, apiPost } from '../../lib/api'

type Artifact = {
  id: string
  public_code: string
  product_type: string
  status: string
  profile_id: string | null
  profile_slug: string | null
  profile_name: string | null
  profile_is_active?: number | boolean | null
  profile_is_published?: number | boolean | null
  public_url: string
  activated_at?: string | null
  created_at?: string | null
}

function ProductLabel({ type }: { type: string }) {
  const labels: Record<string, string> = {
    card: 'Tarjeta NFC', ping: 'Ping NFC', bracelet: 'Brazalete NFC',
    keychain: 'Llavero NFC', stand: 'Estación de Contacto', qr: 'Código QR', other: 'Producto Kawvo',
  }
  return <>{labels[type] || labels.other}</>
}

function artifactTimestamp(item: Artifact): number {
  const raw = item.activated_at || item.created_at || ''
  const time = raw ? Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`) : Number.NaN
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER
}

function formattedAddedDate(item: Artifact): string {
  const raw = item.activated_at || item.created_at || ''
  if (!raw) return ''
  const date = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

// Activation is exclusively handled by the canonical QR/NFC flow.
export function ArtifactManager() {
  const navigate = useNavigate()
  const fromAccount = new URLSearchParams(window.location.search).get('from') === 'account'
  const [artifacts, setArtifacts] = useState<Artifact[]>([])
  const [me, setMe] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [busyId, setBusyId] = useState('')
  const [confirmUnlink, setConfirmUnlink] = useState<Artifact | null>(null)

  const refresh = () => Promise.all([apiGet('/me'), apiGet('/me/artifacts')])
    .then(([meResult, artifactsResult]: any[]) => {
      if (meResult.ok) setMe(meResult.data)
      if (artifactsResult.ok) setArtifacts(artifactsResult.data || [])
    })
    .finally(() => setLoading(false))

  useEffect(() => { refresh() }, [])

  const principalId = useMemo(() => {
    if (artifacts.length === 0) return ''
    return [...artifacts].sort((a, b) => artifactTimestamp(a) - artifactTimestamp(b))[0]?.id || ''
  }, [artifacts])

  const runAction = async (item: Artifact, action: 'deactivate' | 'reactivate' | 'unlink' | 'link-current') => {
    if (busyId) return
    setBusyId(item.id)
    setMessage('')
    const result: any = await apiPost(`/me/artifacts/${item.id}/${action}`, {})
      .catch(() => ({ ok: false, error: 'No pudimos actualizar este producto.' }))
    setBusyId('')
    if (!result.ok) {
      setMessage(result.error || 'No pudimos actualizar este producto.')
      return
    }
    const success: Record<typeof action, string> = {
      deactivate: 'Producto desactivado. Podrás reactivarlo cuando quieras.',
      reactivate: 'Producto reactivado correctamente.',
      unlink: 'Producto desvinculado del perfil. El producto sigue siendo tuyo.',
      'link-current': 'Producto vinculado a tu perfil actual.',
    }
    setMessage(success[action])
    setConfirmUnlink(null)
    await refresh()
  }

  const productCta = loading ? 'Cargando…' : artifacts.length > 0 ? 'Agregar un producto' : 'Activar un producto'

  return (
    <main className="min-h-screen bg-[#f7f9fc] px-5 py-8 font-['Inter'] text-slate-950">
      <section className="mx-auto mb-4 w-full max-w-[760px]">{fromAccount && <button type="button" onClick={() => navigate('/admin/free/account')} className="text-sm font-black text-slate-600">← Regresar a Mi cuenta</button>}</section>
      <section className="mx-auto w-full max-w-3xl">
        <Link to="/admin" className="text-xs font-bold text-slate-500">← Volver al panel</Link>
        <div className="mt-5 mb-7 flex items-end justify-between gap-4"><div><p className="text-[11px] font-black uppercase tracking-[0.22em] text-cyan-600">KAWVO LINK</p><h1 className="mt-2 text-3xl font-black">Mis productos físicos</h1></div><Link to="/admin/artifacts/activate" className="rounded-xl bg-slate-950 px-4 py-3 text-xs font-black text-white">{productCta}</Link></div>
        <p className="mb-5 text-sm leading-6 text-slate-600">Administra los productos vinculados a tu cuenta.</p>
        {message && <p className="mb-4 rounded-xl bg-cyan-50 px-3 py-2 text-sm font-bold text-cyan-700">{message}</p>}

        {loading ? <p className="text-slate-400">Cargando…</p> : <div className="grid gap-4 sm:grid-cols-2">{artifacts.map(item => {
          const suspended = item.status === 'suspended'
          const linked = Boolean(item.profile_id)
          const busy = busyId === item.id
          const principal = item.id === principalId
          const addedDate = formattedAddedDate(item)
          return (
            <div key={item.id} className={`rounded-[24px] border bg-white p-5 shadow-sm ${principal ? 'border-cyan-300 ring-1 ring-cyan-100' : 'border-slate-200'}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-400"><ProductLabel type={item.product_type} />{principal ? ' · Producto principal' : ''}</p>
                  <p className="mt-2 font-mono text-lg font-bold">{item.public_code}</p>
                  {addedDate && <p className="mt-1 text-xs font-semibold text-slate-400">Agregado el {addedDate}</p>}
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${suspended ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{suspended ? 'Desactivado' : 'Activo'}</span>
              </div>

              <p className="mt-3 text-sm text-slate-500">{item.profile_slug ? `Vinculado a /${item.profile_slug}` : 'Sin perfil vinculado'}</p>

              {!linked && me?.profile_id && (
                <button type="button" disabled={busy} onClick={() => void runAction(item, 'link-current')} className="mt-4 w-full rounded-xl bg-slate-950 px-3 py-3 text-sm font-black text-white disabled:opacity-40">Vincular a mi perfil</button>
              )}

              {linked && !suspended && (
                <button type="button" disabled={busy} onClick={() => void runAction(item, 'deactivate')} className="mt-4 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm font-black text-amber-800 disabled:opacity-40">Desactivar temporalmente</button>
              )}

              {linked && suspended && (
                <button type="button" disabled={busy} onClick={() => void runAction(item, 'reactivate')} className="mt-4 w-full rounded-xl bg-slate-950 px-3 py-3 text-sm font-black text-white disabled:opacity-40">Reactivar producto</button>
              )}

              {linked && (
                <button type="button" disabled={busy} onClick={() => setConfirmUnlink(item)} className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-black text-slate-600 disabled:opacity-40">Desvincular del perfil</button>
              )}

              {item.profile_slug && item.status === 'activated' && Number(me?.is_published) === 1 && <a href={item.public_url} className="mt-4 block text-center text-sm font-black text-cyan-700">Abrir perfil →</a>}
            </div>
          )
        })}</div>}
      </section>

      {confirmUnlink && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-[430px] rounded-[28px] bg-white p-6 shadow-2xl">
            <h2 className="text-xl font-black">¿Desvincular este producto?</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">El producto seguirá perteneciendo a tu cuenta, pero dejará de apuntar a este perfil hasta que lo vincules nuevamente.</p>
            <button type="button" onClick={() => void runAction(confirmUnlink, 'unlink')} disabled={Boolean(busyId)} className="mt-5 w-full rounded-2xl bg-slate-950 px-4 py-4 text-sm font-black text-white disabled:opacity-40">Sí, desvincular</button>
            <button type="button" onClick={() => setConfirmUnlink(null)} disabled={Boolean(busyId)} className="mt-3 w-full rounded-2xl border border-slate-200 px-4 py-4 text-sm font-black text-slate-600">Cancelar</button>
          </div>
        </div>
      )}
    </main>
  )
}

function CenteredMessage({ text, action }: { text: string; action?: React.ReactNode }) {
  return <main className="min-h-screen bg-[#f7f9fc] px-5 py-8 font-['Inter'] text-slate-950"><section className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[430px] flex-col items-center justify-center text-center"><div className="w-full rounded-[28px] border border-slate-200 bg-white p-6 shadow-[0_18px_55px_rgba(15,23,42,0.08)]"><p className="text-lg font-black">{text}</p>{action && <div className="mt-4 text-sm">{action}</div>}</div></section></main>
}
