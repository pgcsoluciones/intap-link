import { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../../lib/api'

type StockItem = { id: string; display_code: string; public_code: string; product_type: string }
type Folder = { id: string; name: string }
const productLabels: Record<string, string> = { keychain: 'Llavero', card: 'Tarjeta', qr: 'QR', ping: 'Ping', bracelet: 'Pulsera', stand: 'Estación', other: 'Otro' }
const pageSizes = [25, 50, 100]

export default function SponsorKitStock({ sponsorId, sponsorName, onAssigned }: {
  sponsorId: string
  sponsorName: string
  onAssigned: () => void
}) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [folder, setFolder] = useState('')
  const [manufacturingCode, setManufacturingCode] = useState('')
  const [query, setQuery] = useState('')
  const [product, setProduct] = useState('')
  const [size, setSize] = useState(pageSizes[0])
  const [filter, setFilter] = useState({ query: '', folder: '', product: '', manufacturingCode: '' })
  const [selected, setSelected] = useState<string[]>([])
  const [items, setItems] = useState<StockItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let live = true
    apiGet<{ ok: boolean; data: Folder[] }>('/superadmin/artifact-folders')
      .then(result => { if (live && result.ok) setFolders(result.data) })
      .catch(() => { if (live) setError('No fue posible cargar las carpetas.') })
    return () => { live = false }
  }, [])

  useEffect(() => {
    let live = true
    setLoading(true)
    const params = new URLSearchParams({
      sponsored_stock: '1', limit: String(size), offset: String(page * size), q: filter.query, folder: filter.folder, product_type: filter.product, manufacturing_code: filter.manufacturingCode
    })
    apiGet<{ ok: boolean; data?: { items: StockItem[]; total: number }; error?: string }>('/superadmin/artifacts?' + params)
      .then(result => {
        if (!live) return
        if (!result.ok || !result.data) throw new Error(result.error || 'No se pudo cargar el inventario.')
        setItems(result.data.items)
        setTotal(result.data.total)
      })
      .catch(failure => {
        if (!live) return
        setItems([])
        setTotal(0)
        setError(failure.message)
      })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [filter, page, revision, size])

  async function assign() {
    if (saving || loading || !selected.length) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const result = await apiPost<{ ok: boolean; data?: { assigned: number }; error?: string }>(
        '/superadmin/sponsors/' + encodeURIComponent(sponsorId) + '/assign-artifacts',
        { public_codes: selected, stock_only: true, batch_name: 'Inventario patrocinado' }
      )
      if (!result.ok || !result.data) throw new Error(result.error || 'No se pudo asignar el lote.')
      setMessage(`${result.data.assigned} KIT asignados a ${sponsorName}.`)
      setSelected([])
      setPage(0)
      onAssigned()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo asignar el lote.')
      setSelected([])
      setPage(0)
    } finally {
      setRevision(current => current + 1)
      setSaving(false)
    }
  }

  return <section className="rounded-3xl border bg-white p-5">
    <h2 className="text-xl font-black">Asignar KIT disponibles</h2>
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault()
      setPage(0)
      setError('')
      setFilter({query: query.trim(), folder, product, manufacturingCode: manufacturingCode.trim()})
    }}>
      <input aria-label="Código físico o público" value={query} onChange={event => setQuery(event.target.value)} placeholder="Código físico o público" className="min-w-0 max-w-full rounded-xl border p-2" />
      <input aria-label="Código de un dispositivo del lote de fabricación" value={manufacturingCode} onChange={event => setManufacturingCode(event.target.value)} placeholder="Código de un dispositivo del lote" className="min-w-0 max-w-full rounded-xl border p-2" />
      <select aria-label="Carpeta" value={folder} onChange={event => setFolder(event.target.value)} className="min-w-0 max-w-full rounded-xl border p-2">
        <option value="">Todas las carpetas</option>
        <option value="unfiled">Sin clasificar</option>
        {folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select aria-label="Tipo de dispositivo" value={product} onChange={event => setProduct(event.target.value)} className="min-w-0 max-w-full rounded-xl border p-2">
        <option value="">Todos los dispositivos</option>
        {Object.entries(productLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button disabled={saving} className="rounded-xl border px-3">Buscar</button>
    </form>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="mt-2 text-sm text-emerald-700">{message}</p>}
    {loading ? <p role="status" className="mt-3 text-sm">Cargando KIT…</p> : <ul className="mt-3 divide-y">
      {items.map(item => <li key={item.id}><label className="flex min-w-0 items-center gap-2 py-2">
        <input type="checkbox" checked={selected.includes(item.public_code)} disabled={saving}
          onChange={event => setSelected(current => event.target.checked
            ? [...current, item.public_code]
            : current.filter(code => code !== item.public_code))} />
        <span className="break-all"><strong>{item.display_code}</strong> · {item.public_code} · {productLabels[item.product_type] || item.product_type}</span>
      </label></li>)}
      {!items.length && <li className="py-2 text-sm">No hay KIT disponibles para estos filtros.</li>}
    </ul>}
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" disabled={loading || saving || page === 0} onClick={() => setPage(page - 1)} className="rounded-xl border px-3 py-2 disabled:opacity-40">Anterior</button>
      <span className="text-sm">{total} disponibles</span>
      <select aria-label="KIT por página" value={size} disabled={saving} onChange={event => {
        setPage(0)
        setSize(Number(event.target.value))
      }} className="rounded-xl border p-2">
        {pageSizes.map(value => <option key={value} value={value}>{value} por página</option>)}
      </select>
      <button type="button" disabled={loading || saving || (page + 1) * size >= total} onClick={() => setPage(page + 1)} className="rounded-xl border px-3 py-2 disabled:opacity-40">Siguiente</button>
      <button type="button" disabled={saving || loading || !selected.length || selected.length > 500} onClick={() => void assign()} className="rounded-xl bg-slate-900 px-3 py-2 text-white disabled:opacity-40">Asignar {selected.length} a {sponsorName}</button>
    </div>
  </section>
}
