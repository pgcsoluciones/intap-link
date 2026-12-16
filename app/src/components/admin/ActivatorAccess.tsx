import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { activatorTarget } from '../../../../shared/commercial-activator-access'
import { apiGet, apiPost } from '../../lib/api'

const primary = 'min-h-11 w-full rounded-xl bg-slate-950 px-4 py-3 text-sm font-bold text-white disabled:opacity-50'

export default function ActivatorAccess() {
  const [params] = useSearchParams()
  const target = activatorTarget(params.get('product'), params.get('code'))
  const product = target?.product
  const code = target?.code
  const [state, setState] = useState<'checking' | 'login' | 'pending' | 'enabled' | 'unavailable'>('checking')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let active = true
    if (!product || !code) {
      setState('unavailable')
      return
    }
    setState('checking')
    setNotice('')
    setError('')
    const query = new URLSearchParams({ product, code })
    apiGet('/me/commercial-enablement/status?' + query).then(result => {
      if (!active) return
      setState(result.ok ? result.data.can_enable ? 'pending' : result.data.state === 'enabled' ? 'enabled' : 'unavailable' : 'login')
    }).catch(() => {
      if (!active) return
      setState('login')
      setError('No se pudo comprobar la sesión. Intenta de nuevo.')
    })
    return () => { active = false }
  }, [product, code])

  async function sendLink(event: FormEvent) {
    event.preventDefault()
    if (!product || !code || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await apiPost('/auth/magic-link/start', { email, mode: 'login', activator_product: product, activator_code: code })
      if (!result.ok) throw new Error(result.error || 'No se pudo enviar el enlace.')
      setNotice('Revisa tu correo. El enlace te llevará de vuelta a este dispositivo.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo enviar el enlace.')
    } finally {
      setBusy(false)
    }
  }

  async function enable() {
    if (!product || !code || busy || !window.confirm('¿Habilitar este dispositivo para venta?')) return
    setBusy(true)
    setError('')
    try {
      const result = await apiPost('/me/commercial-enablement/enable', { product, code })
      if (!result.ok) throw new Error(result.error || 'No se pudo habilitar el dispositivo.')
      setState('enabled')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo habilitar el dispositivo.')
    } finally {
      setBusy(false)
    }
  }

  const isOperator = state === 'pending' || state === 'enabled'
  return <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8 text-slate-950">
    <section className="w-full max-w-md space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
      <h1 className="text-2xl font-black">{isOperator ? 'Habilitar dispositivo' : 'Acceso para activadores'}</h1>
      {code && <p className="break-all font-mono text-sm text-slate-600">{code}</p>}
      {state === 'checking' && <p role="status">Verificando tu sesión…</p>}
      {state === 'unavailable' && <p>Este dispositivo no está disponible para habilitación.</p>}
      {state === 'enabled' && <p role="status" className="font-semibold text-emerald-800">Dispositivo habilitado. El comprador ya puede usar el mismo enlace.</p>}
      {state === 'pending' && <button type="button" className={primary} disabled={busy} onClick={() => void enable()}>Habilitar para venta</button>}
      {state === 'login' && product && code && <>
        <a className="block rounded-xl border border-slate-300 px-4 py-3 text-center text-sm font-bold"
          href={'/api/v1/auth/google/start?' + new URLSearchParams({ activator_product: product, activator_code: code })}>
          Continuar con Google
        </a>
  <div className="my-4 flex items-center gap-3">
    <span className="h-px flex-1 bg-slate-200" />
    <span className="text-xs text-slate-500">o</span>
    <span className="h-px flex-1 bg-slate-200" />
  </div>
<form className="space-y-3" onSubmit={sendLink}>
          <label className="block text-sm font-bold">Correo autorizado
            <input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-left font-normal" />
          </label>
          <button className={primary} disabled={busy}>Enviar enlace de acceso</button>
        </form>
      </>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {(error || (state === 'login' && params.has('error'))) && <p role="alert" className="text-sm text-red-700">{error || 'No se completó el inicio de sesión. Intenta de nuevo.'}</p>}
      {!isOperator && state !== 'checking' && <button type="button" className="mx-auto block min-h-11 text-sm font-semibold text-slate-700 underline" onClick={() => dialog.current?.showModal()}>Soy comprador</button>}
      <dialog ref={dialog} aria-labelledby="buyer-title" className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white p-5 backdrop:bg-slate-950/50">
        <h2 id="buyer-title" className="text-lg font-black">Tu dispositivo está pendiente de habilitación</h2>
        <p className="mt-2 text-sm text-slate-700">Contacta al vendedor para que lo habilite. Después podrás volver a escanear el mismo QR o NFC.</p>
        <form method="dialog" className="mt-4"><button className={primary}>Entendido</button></form>
      </dialog>
    </section>
  </main>
}
