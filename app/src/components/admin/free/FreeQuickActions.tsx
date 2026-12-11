import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiGet, apiPut } from '../../../lib/api'
import { FreeBackButton, FreeLimitUpgradeCard, FreeUpgradeCard } from './FreePanelUi'

type QuickActionType = 'call' | 'instagram' | 'location' | 'email' | 'tiktok'
type QuickAction = { type: QuickActionType; url: string }
type QuickActionsPayload = { selected?: QuickAction[]; values?: Partial<Record<QuickActionType, string>> }

const OPTIONS: Array<{ type: QuickActionType; label: string; helper: string; recommended?: boolean; placeholder: string }> = [
  { type: 'call', label: 'Llamar', helper: 'Acceso directo a tu teléfono.', recommended: true, placeholder: '809 000 0000' },
  { type: 'instagram', label: 'Instagram', helper: 'Escribe solo @tuusuario, tuusuario o pega el enlace completo.', recommended: true, placeholder: '@tuusuario' },
  { type: 'location', label: 'Ubicación', helper: 'Abre la ubicación que configures en la sección Mapa.', recommended: true, placeholder: '' },
  { type: 'email', label: 'Email', helper: 'Permite escribirte por correo con un toque.', placeholder: 'correo@empresa.com' },
  { type: 'tiktok', label: 'TikTok', helper: 'Acceso directo a tu cuenta de TikTok.', placeholder: 'https://tiktok.com/@tuusuario' },
]

const MAX_SELECTED = 3
const RD_AREA_CODES = /^(809|829|849)/

function normalizePhoneUri(raw: string) {
  const value = raw.trim()
  if (!value) return ''
  const hadPlus = value.startsWith('+')
  const digits = value.replace(/\D/g, '')
  if (digits.length === 10 && RD_AREA_CODES.test(digits)) return `tel:+1${digits}`
  if (digits.length === 11 && digits.startsWith('1') && RD_AREA_CODES.test(digits.slice(1))) return `tel:+${digits}`
  if (hadPlus && digits.length >= 7 && digits.length <= 15) return `tel:+${digits}`
  return digits.length >= 7 && digits.length <= 15 ? `tel:${digits}` : ''
}

export function normalizeInstagram(raw: string) {
  let value = raw.trim()
  if (!value) return ''
  value = value.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
  value = value.replace(/^@/, '').split(/[/?#]/)[0].trim()
  if (!/^[A-Za-z0-9._]{1,30}$/.test(value)) return ''
  return `https://instagram.com/${value}`
}

function normalizeActionUrl(type: QuickActionType, raw: string) {
  const value = raw.trim()
  if (!value) return ''
  if (type === 'call') return normalizePhoneUri(value)
  if (type === 'instagram') return normalizeInstagram(value)
  if (type === 'tiktok' && !/^https?:\/\//i.test(value) && !value.toLowerCase().startsWith('tiktok.com/')) {
    const username = value.replace(/^@/, '')
    return /^[A-Za-z0-9._]{1,24}$/.test(username) ? `https://www.tiktok.com/@${username}` : ''
  }
  if (type === 'email') {
    const email = value.replace(/^mailto:/i, '').trim()
    return email ? `mailto:${email}` : ''
  }
  if (/^https?:\/\//i.test(value)) return value
  return `https://${value}`
}

function displayValue(type: QuickActionType, value: string) {
  if (type === 'call') return value.replace(/^tel:/i, '')
  if (type === 'email') return value.replace(/^mailto:/i, '')
  if (type === 'instagram') return value.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '@').replace(/\/$/, '')
  return value
}

function isStarterValue(type: QuickActionType, value: string) {
  const raw = String(value || '')
  if (type === 'call') return raw.replace(/\D/g, '') === '18090000000' || raw.replace(/\D/g, '') === '8090000000'
  if (type === 'instagram') return raw.toLowerCase().includes('instagram.com/intaprd') || raw.toLowerCase() === '@intaprd'
  if (type === 'location') return raw.includes('Santo+Domingo%2C+Rep%C3%BAblica+Dominicana')
  return false
}

export type FreeQuickActionsHandle = { save: () => Promise<boolean> }
const FreeQuickActions = forwardRef<FreeQuickActionsHandle, { embedded?: boolean; selectedMapUrl?: string }>(function FreeQuickActions({ embedded = false, selectedMapUrl }, ref) {
  const navigate = useNavigate()
  const [selected, setSelected] = useState<QuickActionType[]>([])
  const [values, setValues] = useState<Partial<Record<QuickActionType, string>>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [limitReached, setLimitReached] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [initialSelectedCount, setInitialSelectedCount] = useState(0)

  useEffect(() => {
    if (embedded && selectedMapUrl !== undefined) setValues(current => ({ ...current, location: selectedMapUrl }))
  }, [embedded, selectedMapUrl])

  useEffect(() => {
    Promise.all([apiGet('/me/free/quick-actions'), apiGet('/me/contact')]).then(([json, contactJson]: any[]) => {
      if (!json?.ok) return setError(json?.error || 'No pudimos cargar tus botones de contacto.')
      const data = (json.data || {}) as QuickActionsPayload
      const contactPhone = contactJson?.ok ? String(contactJson.data?.phone || '').trim() : ''
      const contactEmail = contactJson?.ok ? String(contactJson.data?.email || '').trim() : ''
      const canonicalMapUrl = contactJson?.ok ? String(contactJson.data?.map_url || '').trim() : ''
      const storedSelected = (data.selected || []).map((item) => item.type).slice(0, MAX_SELECTED)
      setSelected(storedSelected)
      setInitialSelectedCount(storedSelected.length)
      setLoaded(true)

      const nextValues: Partial<Record<QuickActionType, string>> = {}
      OPTIONS.forEach((option) => {
        let stored = data.values?.[option.type] || data.selected?.find((item) => item.type === option.type)?.url || ''
        if (option.type === 'call' && contactPhone && (!stored || isStarterValue('call', stored))) stored = contactPhone
        if (option.type === 'email' && contactEmail && !stored) stored = contactEmail
        if (option.type === 'location' && canonicalMapUrl) stored = canonicalMapUrl
        nextValues[option.type] = displayValue(option.type, stored)
      })
      setValues(nextValues)
    }).catch(() => setError('No pudimos cargar tus accesos rápidos.')).finally(() => setLoading(false))
  }, [])

  function toggle(type: QuickActionType) {
    setMessage(''); setError('')
    setSelected((current) => {
      if (current.includes(type)) { setLimitReached(false); return current.filter((item) => item !== type) }
      if (current.length >= MAX_SELECTED) {
        setLimitReached(true)
        setError('Ya elegiste 3 accesos rápidos. Quita uno para cambiarlo o pasa al Plan Plus para ampliar tus opciones.')
        return current
      }
      const next = [...current, type]
      setLimitReached(next.length >= MAX_SELECTED)
      return next
    })
  }

  async function save(): Promise<boolean> {
    if (saving || loading || !loaded) return false
    setMessage(''); setError('')
    if (selected.length === 0 && embedded && initialSelectedCount === 0) return true
    if (selected.length === 0) { setError('Elige al menos un acceso rápido antes de guardar.'); return false }
    setSaving(true)
    try {
      const contactJson: any = selected.includes('location') ? await apiGet('/me/contact') : null
      const canonicalMapUrl = contactJson?.ok ? String(contactJson.data?.map_url || '').trim() : ''
      const invalid = selected.find((type) => !normalizeActionUrl(type, type === 'location' && canonicalMapUrl ? canonicalMapUrl : values[type] || ''))
      if (invalid) {
        if (invalid === 'location') setError('Configura tu mapa antes de guardar Ubicación como acceso rápido.')
        else setError(`Revisa el dato de ${OPTIONS.find((option) => option.type === invalid)?.label || 'seleccionado'} antes de guardar.`)
        return false
      }
      const items = selected.map((type) => ({
        type,
        url: normalizeActionUrl(type, type === 'location' && canonicalMapUrl ? canonicalMapUrl : values[type] || ''),
      }))
      const json: any = await apiPut('/me/free/quick-actions', { items })
      if (!json?.ok) { setError(json?.error || 'No se pudieron guardar tus accesos rápidos.'); return false }
      const normalizedValues = { ...values }
      items.forEach((item) => { normalizedValues[item.type] = displayValue(item.type, item.url) })
      setValues(normalizedValues)
      setSelected(items.map((item) => item.type))
      setInitialSelectedCount(items.length)
      sessionStorage.setItem('kawvo_free_quick_actions_reviewed', '1')
      setMessage('Botones de contacto guardados y marcados como revisados.')
      return true
    } catch { setError('No se pudieron guardar tus accesos rápidos.'); return false }
    finally { setSaving(false) }
  }

  useImperativeHandle(ref, () => ({ save }))

  return (
    <main className="min-h-screen bg-[#f7f9fc] font-['Inter'] text-slate-950">
      <div className="mx-auto w-full max-w-[470px] px-5 pb-24 pt-5">
        {!embedded && <FreeBackButton onClick={() => navigate('/admin/free')} />}
        <div className="flex items-end justify-between gap-3"><div><p className="text-[11px] font-black uppercase tracking-[0.18em] text-cyan-600">Plan Gratis</p><h1 className="mt-1 text-2xl font-black tracking-[-0.04em]">Botones de contacto directo</h1></div><span className="rounded-full bg-white px-3 py-2 text-xs font-black text-slate-500 shadow-sm">{selected.length}/{MAX_SELECTED}</span></div>
        <p className="mt-2 text-sm leading-6 text-slate-500">Selecciona hasta 3 botones para que tus visitantes puedan contactarte, encontrarte o abrir tus redes con un toque.</p>
        <div className="mt-5 rounded-[24px] border border-slate-200 bg-white p-4"><p className="text-xs font-black text-slate-700">Cómo leer esta sección</p><p className="mt-1 text-xs leading-5 text-slate-500">El círculo azul indica un botón seleccionado. Puedes cambiar cualquiera de los tres cuando quieras.</p></div>
        {loading ? <div className="mt-5 rounded-[24px] border border-slate-200 bg-white p-5 text-sm text-slate-400">Cargando…</div> : <section className="mt-5 space-y-3">{OPTIONS.map((option) => {
          const active = selected.includes(option.type); const isLocation = option.type === 'location'; const locationConfigured = Boolean(values.location?.trim())
          return <article key={option.type} className={`rounded-[22px] border bg-white p-4 shadow-[0_10px_30px_rgba(15,23,42,.04)] ${active ? 'border-cyan-300 ring-2 ring-cyan-100' : 'border-slate-200'}`}><div className="flex items-start gap-3"><button type="button" onClick={() => toggle(option.type)} className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-black ${active ? 'border-cyan-600 bg-cyan-600 text-white' : 'border-slate-300 bg-white text-slate-300'}`} aria-pressed={active}>{active ? '✓' : ''}</button><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-black">{option.label}</h2>{option.recommended && <span className="rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-emerald-700">Recomendado</span>}</div><p className="mt-1 text-xs leading-5 text-slate-400">{option.helper}</p>{isLocation ? <div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"><div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className={`text-xs font-black ${locationConfigured ? 'text-emerald-700' : 'text-slate-500'}`}>{locationConfigured ? 'Mapa configurado' : 'Mapa pendiente de configurar'}</p></div>{embedded ? <span className="text-[11px] font-bold text-slate-500">Usa el mapa de arriba</span> : <button type="button" onClick={() => navigate('/admin/free/location')} className="shrink-0 rounded-xl bg-white px-3 py-2 text-[11px] font-black text-cyan-700 shadow-sm ring-1 ring-slate-200">Configurar mapa</button>}</div></div> : <input value={values[option.type] || ''} onChange={(event) => setValues((current) => ({ ...current, [option.type]: event.target.value }))} placeholder={option.placeholder} inputMode={option.type === 'email' ? 'email' : option.type === 'call' ? 'tel' : 'url'} className="mt-3 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:border-cyan-400" />}</div></div></article>
        })}</section>}
        {error && <p className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">{error}</p>}
        {message && <p className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-700">{message}</p>}
        {(limitReached || selected.length >= MAX_SELECTED) && <FreeLimitUpgradeCard text="Ya usas los 3 accesos rápidos incluidos. Puedes sustituir cualquiera de ellos o ampliar tu perfil con un Plan Plus." />}
        {!embedded && <button type="button" disabled={saving} onClick={() => void save()} className="mt-5 w-full rounded-2xl bg-gradient-to-r from-cyan-500 to-violet-600 py-3.5 text-sm font-black text-white disabled:opacity-40">{saving ? 'Guardando…' : 'Guardar botones de contacto'}</button>}
        {!embedded && selected.length < MAX_SELECTED && <div className="mt-5"><FreeUpgradeCard compact /></div>}
        {!embedded && <div className="mt-4"><FreeBackButton onClick={() => navigate('/admin/free')} /></div>}
      </div>
    </main>
  )
})

export default FreeQuickActions
