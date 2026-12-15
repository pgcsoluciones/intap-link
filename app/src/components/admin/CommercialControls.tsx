import { activatorAccessPath } from '../../../../shared/commercial-activator-access'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { apiGet, apiPost } from '../../lib/api'

type Product = 'kawlink' | 'kawmed' | 'kawmed_master'
type Status = { state: string; can_enable: boolean; can_block: boolean }
type Agent = { email: string; active: number }
const route = '/me/commercial-enablement'
const agentRoute = '/superadmin/commercial-enablement/agents'
const button = 'min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold disabled:opacity-50'
const states: Record<string, string> = {
  legacy: 'Exento por antigüedad', enabled: 'Habilitada', pending: 'Bloqueada', linked: 'Dispositivo vinculado',
  unavailable: 'No disponible', derived: 'Depende del dispositivo principal', review: 'Requiere revisión',
}

export function CommercialControls({ product, code, scan = false, fallback }: { product: Product; code: string; scan?: boolean; fallback?: string }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const query = new URLSearchParams({ product, code }).toString()
  useEffect(() => {
    let current = true
    setStatus(null)
    setChecking(true)
    setError('')
    setMessage('')
    apiGet(route + '/status?' + query).then(result => {
      if (current && result.ok) setStatus(result.data)
    }).catch(() => { if (current && !scan) setError('No se pudo consultar el estado comercial.') })
      .finally(() => { if (current) setChecking(false) })
    return () => { current = false }
  }, [query, scan])

  async function update(block: boolean) {
    if (!window.confirm(block ? '¿Bloquear la venta de este dispositivo?' : '¿Habilitar este dispositivo para venta?')) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await apiPost(block ? '/superadmin/commercial-enablement/block' : route + '/enable', { product, code })
      if (!result.ok) throw new Error(result.error || 'No se pudo guardar la acción.')
      if (scan && !block) {
        setStatus({ state: 'enabled', can_enable: false, can_block: false })
        setMessage('Dispositivo habilitado para venta. El comprador ya puede usar el mismo enlace.')
        return
      }
      const fresh = await apiGet(route + '/status?' + query)
      setStatus(fresh.ok ? fresh.data : null)
      setMessage(block ? 'Venta bloqueada.' : 'Dispositivo habilitado para venta.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la acción.')
    } finally {
      setBusy(false)
    }
  }

  if (scan && checking) return <p role="status" className="text-sm">Verificando el permiso de habilitación…</p>
  if (scan && !status?.can_enable && !message) {
    return fallback ? <div className="rounded-xl bg-slate-50 p-4 text-sm">
      <p role="status">{fallback}</p>
      {activatorAccessPath(product, code) && <a className="mt-2 inline-block text-xs underline" href={activatorAccessPath(product, code)}>Activar</a>}
    </div> : null
  }
  if (!status && !error && !message) return null
  return <section aria-label="Habilitación comercial" className="space-y-2 rounded-xl border border-slate-200 p-3">
    {status && <p className="text-sm font-bold">Venta por escaneo · {states[status.state] || 'No disponible'}</p>}
    {status?.can_enable && <button type="button" disabled={busy} className={button} onClick={() => void update(false)}>Habilitar para venta</button>}
    {!scan && status?.can_block && <button type="button" disabled={busy} className={button} onClick={() => void update(true)}>Bloquear venta por escaneo</button>}
    {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>
}

export function CommercialAgents() {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    let current = true
    apiGet(agentRoute).then(result => { if (current && result.ok) setAgents(result.data) }).catch(() => {
      if (current) setError('No se pudo consultar la lista de activadores.')
    })
    return () => { current = false }
  }, [])

  async function update(action: 'grant' | 'revoke', address: string) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await apiPost(agentRoute, { email: address, action })
      if (!result.ok) throw new Error(result.error || 'No se pudo cambiar el permiso.')
      const fresh = await apiGet(agentRoute)
      if (!fresh.ok) throw new Error('El permiso se cambió. Recarga para consultar la lista.')
      setAgents(fresh.data)
      if (action === 'grant') setEmail('')
      setMessage(action === 'grant' ? 'Activador asignado.' : 'Permiso retirado.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cambiar el permiso.')
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!busy && email.trim()) void update('grant', email.trim())
  }

  if (!agents) return error ? <p role="alert">{error}</p> : null
  return <section className="mb-4 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-black">Activadores comerciales</h2>
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">
        Correo autorizado
        <input className="min-h-11 w-full rounded-xl border border-slate-300 px-3" type="email" required value={email} onChange={event => setEmail(event.target.value)} />
      </label>
      <button className={button} disabled={busy}>Asignar activador</button>
    </form>
    <ul className="space-y-2">{agents.filter(agent => agent.active).map(agent =>
      <li key={agent.email} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
        <span className="break-all text-sm">{agent.email}</span>
        <button type="button" className={button} disabled={busy} onClick={() => {
          if (window.confirm('¿Retirar el permiso de activación?')) void update('revoke', agent.email)
        }}>Retirar permiso</button>
      </li>
    )}</ul>
    {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>
}
