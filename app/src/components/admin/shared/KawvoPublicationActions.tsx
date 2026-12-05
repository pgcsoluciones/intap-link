import { useEffect, useId, useRef, useState } from 'react'
import KawvoReadyToPublish from './KawvoReadyToPublish'

type Props = {
  published: boolean
  canPublish: boolean
  onChange: (publish: boolean) => Promise<void>
  readyIdentity?: string
}

export default function KawvoPublicationActions({ published, canPublish, onChange, readyIdentity }: Props) {
  const confirmationId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [requested, setRequested] = useState<boolean | null>(null)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const allowed = published || canPublish
  const confirming = allowed && requested === !published

  useEffect(() => {
    if (!confirming) return
    const frame = requestAnimationFrame(() => {
      confirm.current?.focus({ preventScroll: true })
      confirm.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [confirming])

  function open() {
    if (!allowed || pending.current) return
    setNotice(null)
    setRequested(!published)
  }

  function cancel() {
    if (pending.current) return
    setRequested(null)
    trigger.current?.focus()
  }

  async function change() {
    if (!confirming || pending.current) return
    const next = !published
    pending.current = true
    setBusy(true)
    setNotice(null)
    try {
      await onChange(next)
      setRequested(null)
      setNotice({ error: false, text: next ? 'Presentación publicada.' : 'Presentación despublicada.' })
    } catch (error) {
      setNotice({
        error: true,
        text: error instanceof Error ? error.message : 'No pudimos confirmar el cambio. Inténtalo de nuevo.',
      })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <>
    {readyIdentity && <KawvoReadyToPublish
      identity={readyIdentity}
      ready={!published && canPublish}
      canPrompt={!confirming && !busy}
      title="Tu presentación está lista para publicar"
      onReview={open}
    />}
    {allowed && <button ref={trigger} type="button" disabled={busy} onClick={open}
      aria-expanded={confirming} aria-controls={confirming ? confirmationId : undefined}
      className={'mt-3 min-h-11 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50 '+(published ? 'border border-slate-200 bg-white text-slate-700' : 'bg-cyan-800 text-white')}>
      {published ? 'Despublicar' : 'Publicar presentación'}
    </button>}
    {confirming && <div id={confirmationId} role="group" aria-label={published ? 'Confirmar despublicación' : 'Confirmar publicación'}
      onKeyDown={event => { if (event.key === 'Escape') cancel() }}
      className="mt-3 space-y-3 rounded-2xl border border-cyan-200 bg-cyan-50 p-4 text-slate-900">
      <p className="text-sm font-semibold">{published ? '¿Despublicar esta presentación?' : '¿Publicar esta presentación?'}</p>
      <div className="flex flex-wrap gap-2">
        <button ref={confirm} type="button" disabled={busy} aria-busy={busy} onClick={() => void change()}
          className="min-h-11 rounded-xl bg-cyan-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          {busy ? 'Procesando…' : published ? 'Sí, despublicar' : 'Sí, publicar'}
        </button>
        <button type="button" disabled={busy} onClick={cancel} className="min-h-11 rounded-xl border bg-white px-4 py-2 text-sm font-bold disabled:opacity-50">Cancelar</button>
      </div>
    </div>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className={'mt-3 break-words rounded-xl p-3 text-sm '+(notice.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800')}>{notice.text}</p>}
  </>
}
