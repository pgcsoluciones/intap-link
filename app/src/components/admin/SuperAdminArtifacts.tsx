import { CommercialAgents, CommercialControls } from './CommercialControls'
import { useEffect, useRef, useState } from 'react'
import { apiDelete, apiGet, apiPatch, apiPost } from '../../lib/api'
import SuperAdminLayout from './SuperAdminLayout'
import * as XLSX from 'xlsx'
import { downloadQrFile, downloadQrPng } from '../../../../shared/qr-file-delivery'
import { qrVectorPdf } from './shared/qr-vector-pdf'
import { buildLotQrZip } from './shared/qr-lot-zip'

type ProductType = 'card' | 'ping' | 'bracelet' | 'keychain' | 'stand' | 'qr' | 'other'
type ArtifactStatus = 'unassigned' | 'available' | 'activated' | 'suspended' | 'revoked'
type CodeStatus = 'active' | 'used' | 'revoked' | 'expired' | 'none'

type KitLinks = { principal: string; banks: string; reviews: string }

type ArtifactItem = {
  modality?: string | null
  destination?: 'profile'|'banks'|'reviews'
  kit_bound?: boolean
  kit_links?: KitLinks | null
  display_code?: string|null
  id: string
  public_code: string
  product_type: ProductType
  status: ArtifactStatus
  owner_user_id?: string | null
  owner_email?: string | null
  profile_id?: string | null
  profile_slug?: string | null
  profile_name?: string | null
  profile_is_active?: number | boolean | null
  profile_is_published?: number | boolean | null
  activation_code_status?: CodeStatus
  activation_code_expires_at?: string | null
  activation_code_used_at?: string | null
  activated_at?: string | null
  created_at?: string | null
  updated_at?: string | null
  claim_at?: string | null
  public_url?: string
}

type CreatedArtifact = ArtifactItem & { kit_links: KitLinks; public_url: string }

type ProfileOption = {
  id: string
  slug: string
  name?: string | null
  email?: string | null
  is_active?: number | boolean
  is_published?: number | boolean
}

const PRODUCT_TYPES: Array<{ value: ProductType; label: string }> = [
  { value: 'card', label: 'Tarjeta NFC' },
  { value: 'ping', label: 'Ping NFC' },
  { value: 'bracelet', label: 'Brazalete' },
  { value: 'keychain', label: 'Llavero' },
  { value: 'stand', label: 'Stand / exhibidor' },
  { value: 'qr', label: 'QR físico' },
  { value: 'other', label: 'Otro producto' },
]

const STATUS_LABELS: Record<ArtifactStatus, string> = {
  unassigned: 'Sin asignar',
  available: 'Disponible',
  activated: 'Activado',
  suspended: 'Suspendido',
  revoked: 'Revocado',
}

const CODE_LABELS: Record<CodeStatus, string> = {
  active: 'Activo',
  used: 'Utilizado',
  revoked: 'Revocado',
  expired: 'Vencido',
  none: 'Sin código',
}

type ArtifactHistoryEvent = { id: string; action: string; at: string; actor?: string; batch?: string; previous?: string|null; next?: string|null }
const HISTORY_LABELS: Record<string, string> = { created: 'Generado', sponsor_assigned: 'Asignado a patrocinador', activated: 'Activado', classified: 'Clasificación comercial', folder_changed: 'Cambio de carpeta', delivered: 'Entrega registrada', status_changed: 'Cambio de estado' }
const MODALITY_LABELS: Record<string,string> = { standard:'Kawlink estándar', free:'Free', plus:'Plus', team:'Team', sponsored:'Patrocinado', sponsor_master:'Master Patrocinador', unclassified:'Sin modalidad registrada' }

type InventoryFolder = { id: string; name: string; total: number }
const FOLDERS_ENDPOINT = '/superadmin/artifact-folders'

const PAGE_SIZES = [25, 50, 100]

function destinationLabel(value?: string) { return value==='banks'?'Cuentas bancarias':value==='reviews'?'Reseñas':'Presentación' }

function productLabel(type: ProductType) {
  return PRODUCT_TYPES.find(item => item.value === type)?.label || 'Producto INTAP'
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value.endsWith('Z') || value.includes('+') ? value : `${value.replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('es-DO')
}

function downloadArtifactsExcel(items: ArtifactItem[], filename: string) {
  const rows = items.map(item => ({
    'Código físico': item.display_code ?? '',
    'Código público': item.public_code,
    'Tipo de producto': productLabel(item.product_type),
    'Modalidad comercial': MODALITY_LABELS[item.modality || 'unclassified'] || item.modality,
    'Destino': destinationLabel(item.destination),
    'Enlace permanente': item.public_url ?? '',
    'Código BK': item.kit_links ? 'bk-' + item.public_code : '',
    'Enlace BK': item.kit_links?.banks ?? '',
    'Código RS': item.kit_links ? 'rs-' + item.public_code : '',
    'Enlace RS': item.kit_links?.reviews ?? '',
    'Estado': STATUS_LABELS[item.status],
    'Vencimiento': item.activation_code_expires_at ? formatDate(item.activation_code_expires_at) : '',
    'Fecha de generación': item.created_at ? formatDate(item.created_at) : '',
  }))
  const workbook = XLSX.utils.book_new()
  const worksheet = XLSX.utils.json_to_sheet(rows)
  worksheet['!cols'] = [16, 20, 22, 24, 22, 58, 20, 58, 20, 58, 16, 24, 24].map(wch => ({ wch }))
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Códigos INTAP')
  XLSX.writeFile(workbook, filename)
}

export default function SuperAdminArtifacts() {
  const [productType, setProductType] = useState<ProductType>('card')
  const [expiresAt, setExpiresAt] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [created, setCreated] = useState<CreatedArtifact | null>(null)
  const [copied, setCopied] = useState('')

  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([])
  const [profiles, setProfiles] = useState<ProfileOption[]>([])
  const [loadingInventory, setLoadingInventory] = useState(true)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [modalityFilter, setModalityFilter] = useState('')
  const [productFilter, setProductFilter] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState({total:0,available:0,activated:0,suspended:0})
  const inventoryRequest = useRef(0)
  const [destinationFilter, setDestinationFilter] = useState('')
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])
  const [folders, setFolders] = useState<InventoryFolder[]>([])
  const [folder, setFolder] = useState('')
  const [manufacturingCode, setManufacturingCode] = useState('')
  const [folderName, setFolderName] = useState('')
  const [generationMode, setGenerationMode] = useState('standard')
  const [generationFolder, setGenerationFolder] = useState('')
  const [moveFolder, setMoveFolder] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [folderBusy, setFolderBusy] = useState(false)
  const appliedFilters = useRef({query:'',status:'',product:'',destination:'',folder:'',manufacturingCode:'',modality:'',pageSize:PAGE_SIZES[0]})
  const [selected, setSelected] = useState<ArtifactItem | null>(null)
  const [history, setHistory] = useState<ArtifactHistoryEvent[]>([])
  const [historyError, setHistoryError] = useState('')
  const [historyLoading, setHistoryLoading] = useState(false)
  const detailDialog = useRef<HTMLDialogElement>(null)
  const detailRequest = useRef(0)
  const [exportingBatch, setExportingBatch] = useState(false)
  const [qrProgress, setQrProgress] = useState('')
  const batchExportLock = useRef(false)
  const [selectedProfileId, setSelectedProfileId] = useState('')
  const [rotateExpiresAt, setRotateExpiresAt] = useState('')
  const [batchCount, setBatchCount] = useState(10)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchResults, setBatchResults] = useState<CreatedArtifact[]>([])

  const [kitProfile, setKitProfile] = useState('')
  const [kitBanks, setKitBanks] = useState(0)
  const [kitReviews, setKitReviews] = useState(0)
  const [kitType, setKitType] = useState<ProductType>('keychain')
  const [kitBusy, setKitBusy] = useState(false)
  const [kitPending, setKitPending] = useState<{request_id:string;profile_id:string;quantity?:number;destination?:string;banks_quantity?:number;reviews_quantity?:number;product_type:ProductType}|null>(() => {
    try { return JSON.parse(sessionStorage.getItem('kawlink-kit-pending-v1') || 'null') } catch { return null }
  })
  const [kitResults, setKitResults] = useState<Array<{id:string;public_code:string;display_code:string;public_url:string;destination:string}>>([])
  async function expandKit() {
    if (kitBusy) return
    if (!kitPending && (!kitProfile || !Number.isInteger(kitBanks) || !Number.isInteger(kitReviews) || kitBanks<0 || kitReviews<0 || kitBanks+kitReviews<1 || kitBanks+kitReviews>25)) return
    if (!kitPending && !window.confirm('¿Asignar estos productos a la presentación seleccionada?')) return
    const payload = kitPending || {request_id:crypto.randomUUID(),profile_id:kitProfile,banks_quantity:kitBanks,reviews_quantity:kitReviews,product_type:kitType}
    try { sessionStorage.setItem('kawlink-kit-pending-v1',JSON.stringify(payload)) } catch { setError('No se pudo guardar la solicitud de forma segura. No se enviaron productos.'); return }
    setKitPending(payload)
    setKitBusy(true); setError(''); setMessage('')
    try {
      const json:any = await apiPost('/superadmin/artifacts/kit-expand',payload)
      if (!json?.ok || !Array.isArray(json.data)) throw new Error(json?.error || 'No se pudo confirmar la ampliación.')
      setKitResults(json.data); sessionStorage.removeItem('kawlink-kit-pending-v1'); setKitPending(null)
      setMessage('Ampliación confirmada. Los enlaces físicos son permanentes.')
      await loadInventory()
    } catch(err) { setError((err instanceof Error ? err.message : 'Resultado no confirmado.')+' Reintenta la misma solicitud para evitar duplicados.') }
    finally { setKitBusy(false) }
  }

  const loadInventory = async (targetPage = 1, filters = appliedFilters.current) => {
    const request = ++inventoryRequest.current
    const size = filters.pageSize
    setLoadingInventory(true)
    try {
      const params = new URLSearchParams({ limit: String(size), offset: String((targetPage - 1) * size) })
      if (filters.query.trim()) params.set('q', filters.query.trim())
      if (filters.status) params.set('status', filters.status)
      if (filters.modality) params.set('modality', filters.modality)
      if (filters.product) params.set('product_type', filters.product)
      if (filters.manufacturingCode) params.set('manufacturing_code', filters.manufacturingCode)
      if (filters.folder) params.set('folder', filters.folder)
      if (filters.destination) params.set('destination', filters.destination)
      const [artifactsJson, subscribersJson]: any[] = await Promise.all([
        apiGet(`/superadmin/artifacts?${params.toString()}`),
        apiGet('/superadmin/subscribers?limit=100'),
      ])

      if (request !== inventoryRequest.current) return
      if (!artifactsJson?.ok || !Number.isSafeInteger(artifactsJson.data?.total) || !artifactsJson.data?.stats) throw new Error(artifactsJson?.error || 'No se pudo cargar el inventario completo.')
      const items = artifactsJson.data.items
      const lastPage = Math.max(1, Math.ceil(artifactsJson.data.total / size))
      if (targetPage > lastPage) { await loadInventory(lastPage, filters); return }
      setArtifacts(Array.isArray(items) ? items : [])
      setTotal(artifactsJson.data.total)
      setStats(artifactsJson.data.stats)
      setPage(targetPage)
      setPageSize(size)

      if (subscribersJson?.ok) {
        const subscribers = subscribersJson.data?.subscribers || subscribersJson.data || []
        setProfiles((Array.isArray(subscribers) ? subscribers : [])
          .filter((item: any) => item.profile_id && item.slug)
          .map((item: any) => ({
            id: item.profile_id,
            slug: item.slug,
            name: item.profile_name || item.name || null,
            email: item.email || null,
            is_active: item.is_active,
            is_published: item.is_published,
          })))
      }
    } catch (err) {
      if (request === inventoryRequest.current) setError(err instanceof Error ? err.message : 'No se pudo cargar el inventario.')
    } finally {
      if (request === inventoryRequest.current) setLoadingInventory(false)
    }
  }

  const searchInventory = (product = productFilter, size = appliedFilters.current.pageSize) => {
    const filters = {query,status:statusFilter,product,destination:destinationFilter,folder,manufacturingCode,modality:modalityFilter,pageSize:size}
    appliedFilters.current = filters
    void loadInventory(1, filters)
  }
  async function loadFolders() {
    const response = await apiGet<{ ok: boolean; data: InventoryFolder[] }>(FOLDERS_ENDPOINT)
    if (!response.ok) throw new Error('No se pudieron cargar las carpetas.')
    setFolders(response.data)
  }

  async function changeFolders(action: 'create' | 'rename' | 'delete' | 'move') {
    if (folderBusy) return
    const active = folders.find(item => item.id === folder)
    if (action === 'delete' && (!active || !window.confirm(`¿Eliminar la carpeta «${active.name}»? Sus productos pasarán a Sin clasificar.`))) return
    setFolderBusy(true)
    setError('')
    try {
      const path = FOLDERS_ENDPOINT + '/' + encodeURIComponent(folder)
      const response = await ({
        create: () => apiPost(FOLDERS_ENDPOINT, { name: folderName }),
        rename: () => apiPatch(path, { name: folderName }),
        delete: () => apiDelete(path),
        move: () => apiPost(FOLDERS_ENDPOINT + '/move', { artifact_ids: picked, folder_id: moveFolder || null }),
      }[action])()
      if (!response.ok) throw new Error(response.error || 'No se pudo actualizar la carpeta.')
      if (action === 'delete') {
        setFolder('')
        if (generationFolder === folder) setGenerationFolder('')
        if (moveFolder === folder) setMoveFolder('')
        if (appliedFilters.current.folder === folder) appliedFilters.current = { ...appliedFilters.current, folder: '' }
      }
      setFolderName('')
      setPicked([])
      await Promise.all([loadFolders(), loadInventory()])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo actualizar la carpeta.')
    } finally {
      setFolderBusy(false)
    }
  }

  function toggleArtifact(id: string) {
    setPicked(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  }

  useEffect(() => {
    void loadInventory()
    void loadFolders().catch(failure => setError(failure.message))
  }, [])
  const selectedId = selected?.id
  useEffect(() => {
    const dialog = detailDialog.current
    if (selectedId && dialog && !dialog.open) dialog.showModal()
  }, [selectedId])

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(page, pageCount)
  const pagedArtifacts = artifacts
  const shownFrom = total ? (safePage - 1) * pageSize + 1 : 0
  const shownTo = Math.min(safePage * pageSize, total)

  async function generateKits(quantity:number) {
    if(saving || batchRunning) return
    if(!Number.isInteger(quantity) || quantity<1 || quantity>100) {
      setError('Cantidad inválida.')
      return
    }

    const storageKey='kawlink-base-kit-pending-v1'
    let payload:any

    try {
      const previous=sessionStorage.getItem(storageKey)
      if(previous){
        payload=JSON.parse(previous)
        if(!window.confirm('Existe una generación pendiente. ¿Recuperar la misma solicitud sin duplicar productos?')) return
      }else{
        if(!window.confirm('¿Generar '+quantity+' kit(s) con enlaces principal, BK y RS?')) return
        payload={
          request_id:crypto.randomUUID(),
          quantity,
          product_type:productType,
          expires_at:expiresAt || null,
          modality:generationMode,
          folder_id:generationFolder || null
        }
        sessionStorage.setItem(storageKey,JSON.stringify(payload))
      }
    }catch{
      setError('No se pudo preparar una solicitud segura.')
      return
    }

    setSaving(true)
    setBatchRunning(payload.quantity>1)
    setError('')
    setMessage('')
    setCreated(null)
    setBatchResults([])

    try{
      const json:any=await apiPost('/admin/artifacts',payload)
      if(!json?.ok || !json?.data)
        throw new Error(json?.error || 'No se pudo confirmar la generación.')

      const products:CreatedArtifact[]=Array.isArray(json.data)
        ? json.data : [json.data]

      if(products.length!==payload.quantity ||
         products.some(item=>!item.kit_links?.principal ||
           !item.kit_links?.banks || !item.kit_links?.reviews))
        throw new Error('Respuesta de kit incompleta.')

      if(products.length===1) setCreated(products[0])
      else setBatchResults(products)

      sessionStorage.removeItem(storageKey)
      setMessage(products.length+' kit(s) generados correctamente.')
      await Promise.all([loadInventory(), loadFolders()])
    }catch(err){
      setError((err instanceof Error ? err.message : 'Generación no confirmada.')+
        ' Conserva esta sesión y reintenta la misma solicitud.')
    }finally{
      setSaving(false)
      setBatchRunning(false)
    }
  }

  async function createArtifact(){
    await generateKits(1)
  }

  async function createBatch(){
    await generateKits(Number(batchCount))
  }

  async function downloadBatchExcel(id: string) {
    if (batchExportLock.current) return
    batchExportLock.current = true
    setError('')
    setExportingBatch(true)
    try {
      const json = await apiGet<{ ok: boolean; data?: { items: ArtifactItem[] }; error?: string }>(
        `/superadmin/artifacts/${encodeURIComponent(id)}/batch`
      )
      const items = json.data?.items
      if (!json.ok || !items?.length) throw new Error(json.error || 'No se pudo recuperar el lote.')
      downloadArtifactsExcel(items, `kawlink-lote-${items[0].public_code}.xlsx`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar el Excel del lote.')
    } finally {
      batchExportLock.current = false
      setExportingBatch(false)
    }
  }

  async function downloadBatchQr(id: string) {
    if (batchExportLock.current) return
    batchExportLock.current = true
    setError('')
    setExportingBatch(true)
    setQrProgress('Recuperando lote…')
    try {
      const json = await apiGet<{ok:boolean;data?:{items:ArtifactItem[]};error?:string}>(`/superadmin/artifacts/${encodeURIComponent(id)}/batch`)
      const items = json.data?.items
      if (!json.ok || !items?.length) throw new Error(json.error || 'No se pudo recuperar el lote.')
      const zip = await buildLotQrZip(items, (done, total) => setQrProgress(`Preparando QR ${done}/${total}…`))
      downloadQrFile(zip, `kawlink-lote-${items[0].public_code}-qr-vectoriales.zip`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar el lote de QR.')
    } finally {
      batchExportLock.current = false
      setQrProgress('')
      setExportingBatch(false)
    }
  }

  function downloadCodeExcel(item: ArtifactItem) {
    setError('')
    try {
      downloadArtifactsExcel([item], `kawlink-${item.public_code}.xlsx`)
    } catch {
      setError('No se pudo descargar el Excel del código.')
    }
  }

  async function downloadArtifactQr(code: string, url: string, format: 'png' | 'pdf') {
    setError('')
    try {
      const filename = `kawlink-${code}.${format}`
      if (format === 'pdf') {
        downloadQrFile(await qrVectorPdf(url), filename)
      } else {
        const { toDataURL } = await import('qrcode')
        const png = await toDataURL(url, { width: 1400, margin: 4, errorCorrectionLevel: 'H' })
        downloadQrPng(png, filename)
      }
    } catch {
      setError(`No se pudo descargar el QR en ${format.toUpperCase()}.`)
    }
  }

  async function copyValue(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
      window.setTimeout(() => setCopied(''), 1600)
    } catch {
      setError('No se pudo copiar automáticamente. Copia el valor manualmente.')
    }
  }

  async function openDetail(id: string, refresh = false) {
    const request = ++detailRequest.current
    if (!refresh) {
      setError('')
      setMessage('')
      setCopied('')
      setRotateExpiresAt('')
    }
    try {
      const json = await apiGet<{ ok: boolean; data?: ArtifactItem; error?: string }>(
        `/superadmin/artifacts/${encodeURIComponent(id)}`
      )
      if (request !== detailRequest.current) return
      if (!json?.ok || !json?.data) throw new Error(json?.error || 'No se pudo abrir el producto.')
      const detail = json.data
      setSelected(detail)
      setSelectedProfileId(detail.profile_id || '')
      setHistory([])
      setHistoryError('')
      setHistoryLoading(true)
      void apiGet<{ok:boolean;data?:ArtifactHistoryEvent[]}>(`/superadmin/artifacts/${encodeURIComponent(id)}/history`)
        .then(result => {
          if (request !== detailRequest.current) return
          if (!result.ok || !result.data) throw new Error('No se pudo cargar el historial.')
          setHistory(result.data)
        })
        .catch(() => { if (request === detailRequest.current) setHistoryError('No se pudo cargar el historial.') })
        .finally(() => { if (request === detailRequest.current) setHistoryLoading(false) })
    } catch (err) {
      if (request === detailRequest.current) {
        setError(err instanceof Error ? err.message : 'No se pudo abrir el producto.')
      }
    }
  }

  async function saveProfile() {
    if (!selected || saving) return
    const request = detailRequest.current
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const json: any = await apiPatch(`/superadmin/artifacts/${selected.id}/profile`, { profile_id: selectedProfileId || null })
      if (!json?.ok) throw new Error(json?.error || 'No se pudo actualizar el destino.')
      setMessage('Destino dinámico actualizado. La URL física no cambió.')
      await loadInventory()
      if (request === detailRequest.current) await openDetail(selected.id, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el destino.')
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(nextStatus: 'activated' | 'suspended' | 'revoked') {
    if (!selected || saving) return
    const request = detailRequest.current
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const json: any = await apiPatch(`/superadmin/artifacts/${selected.id}/status`, { status: nextStatus })
      if (!json?.ok) throw new Error(json?.error || 'No se pudo cambiar el estado.')
      setMessage(`Estado actualizado a ${STATUS_LABELS[nextStatus]}.`)
      await loadInventory()
      if (request === detailRequest.current) await openDetail(selected.id, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el estado.')
    } finally {
      setSaving(false)
    }
  }

  async function rotateActivationCode() {
    if (!selected || saving) return
    if (!window.confirm('Se revocará cualquier código de activación todavía activo y se generará uno nuevo. ¿Continuar?')) return
    const request = detailRequest.current
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const json: any = await apiPost(`/superadmin/artifacts/${selected.id}/activation-code/rotate`, {
        expires_at: rotateExpiresAt || null,
      })
      if (!json?.ok) throw new Error(json?.error || 'No se pudo generar un nuevo código.')
      setMessage('Credencial interna renovada. El enlace público permanece igual.')
      await loadInventory()
      if (request === detailRequest.current) await openDetail(selected.id, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar un nuevo código.')
    } finally {
      setSaving(false)
    }
  }

  const selectedLinks = selected ? [
    { label: destinationLabel(selected.destination), code: selected.public_code, url: selected.public_url },
    ...(selected.kit_links ? [
      { label: 'Cuentas bancarias · BK', code: 'bk-' + selected.public_code, url: selected.kit_links.banks },
      { label: 'Reseñas · RS', code: 'rs-' + selected.public_code, url: selected.kit_links.reviews },
    ] : []),
  ] : []

  return (
    <SuperAdminLayout
      currentSection="products"
      responsive
      onNavigate={(section) => {
        if (section === 'products') return
        window.location.href = '/superadmin'
      }}
      onLogout={() => { window.location.href = '/admin/login' }}
    >
      <div className="mx-auto max-w-6xl space-y-6 text-slate-900">
        <section className="rounded-3xl bg-white p-6 shadow-sm md:p-8">
          <header className="mb-8">
            <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-600">INTAP LINK</p>
            <h1 className="mt-2 text-3xl font-black">Productos, códigos y enlaces dinámicos</h1>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Provisiona productos, revisa el estado real de cada código, identifica quién reclamó un producto y administra el perfil destino sin cambiar la URL grabada en NFC o QR.
            </p>
          </header>

          {error && <p className="mb-5 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">{error}</p>}
          {message && <p className="mb-5 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">{message}</p>}

          <div className="grid gap-4 md:grid-cols-4">
            <Stat label="Total" value={stats.total} />
            <Stat label="Disponibles" value={stats.available} />
            <Stat label="Activados" value={stats.activated} />
            <Stat label="Suspendidos" value={stats.suspended} />
          </div>
        </section>

        <section className="rounded-3xl bg-white p-5 shadow-sm space-y-4">
          <h2 className="text-xl font-black">Ampliación de kit</h2>
          <p className="text-sm text-slate-600">Agrega productos a una presentación existente, sin crear otra cuenta.</p>
          <fieldset disabled={kitBusy || !!kitPending} className="grid gap-3 md:grid-cols-2">
            <label className="min-w-0 text-sm">Presentación<select className="block w-full rounded-xl border p-3" value={kitProfile} onChange={e=>setKitProfile(e.target.value)}><option value="">Seleccionar</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name || p.slug} · {p.slug}</option>)}</select></label>
            <label className="flex items-center justify-between gap-3 text-sm">Cuentas bancarias (BK)<input className="w-24 rounded-xl border p-3" type="number" min={0} max={25} step={1} value={kitBanks} onChange={e=>setKitBanks(Number(e.target.value))}/></label>
            <label className="text-sm">Producto<select className="block w-full rounded-xl border p-3" value={kitType} onChange={e=>setKitType(e.target.value as ProductType)}>{PRODUCT_TYPES.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
            <label className="flex items-center justify-between gap-3 text-sm">Reseñas (RS)<input className="w-24 rounded-xl border p-3" type="number" min={0} max={25} step={1} value={kitReviews} onChange={e=>setKitReviews(Number(e.target.value))}/></label>
          </fieldset>
          {kitPending && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">Solicitud pendiente: {kitPending.quantity ?? ((kitPending.banks_quantity || 0)+(kitPending.reviews_quantity || 0))} producto(s). Reintenta la misma solicitud para evitar duplicados.</p>}
          <button type="button" disabled={kitBusy || (!kitPending && (!kitProfile || !Number.isInteger(kitBanks) || !Number.isInteger(kitReviews) || kitBanks<0 || kitReviews<0 || kitBanks+kitReviews<1 || kitBanks+kitReviews>25))} onClick={()=>void expandKit()} className="w-full rounded-xl bg-emerald-700 p-3 font-bold text-white disabled:opacity-50">{kitBusy?'Procesando…':kitPending?'Reintentar misma solicitud':'Confirmar ampliación'}</button>
          {kitResults.length > 0 && <div className="flex flex-wrap gap-2"><button type="button" disabled={exportingBatch} onClick={() => void downloadBatchExcel(kitResults[0].id)} className="rounded-xl border px-4 py-2 text-sm font-bold disabled:opacity-50">Descargar Excel del lote completo</button><button type="button" disabled={exportingBatch} onClick={() => void downloadBatchQr(kitResults[0].id)} className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{qrProgress || 'Descargar QR PDF vectoriales del lote (ZIP)'}</button></div>}
          {kitResults.map(item=><div key={item.id} className="rounded-xl border p-3 break-all"><ArtifactCode code={item.display_code} onOpen={() => void openDetail(item.id)} /> · {destinationLabel(item.destination)}<p className="text-sm">{item.public_url}</p><button type="button" onClick={()=>void copyValue(item.id,item.public_url)} className="text-sm font-bold text-emerald-700">{copied===item.id?'Copiado':'Copiar enlace'}</button></div>)}
        </section>

        <section className="grid gap-6 lg:grid-cols-[1fr_.9fr]">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-black">Generar kit Kawlink</h2>
            <p className="mt-1 text-sm text-slate-500">Cada producto incluye presentación principal, cuentas bancarias (BK) y reseñas (RS).</p>

            <label className="mt-5 block text-xs font-black text-slate-600">Tipo de producto</label>
            <select value={productType} onChange={(event) => setProductType(event.target.value as ProductType)} className="mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold outline-none focus:border-emerald-400">
              {PRODUCT_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>

            <label className="mt-5 block text-xs font-black text-slate-600">
              Modalidad comercial del lote
              <span className="block font-normal">Free, Plus y Team clasifican el stock. La activación y los permisos conservan sus flujos vigentes.</span>
              <select value={generationMode} onChange={event => setGenerationMode(event.target.value)} className="mt-2 block w-full min-w-0 rounded-xl border p-2">
                {Object.entries(MODALITY_LABELS).filter(([value])=>value!=='unclassified'&&value!=='sponsor_master').map(([value,label])=><option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <div className="mt-3 flex flex-wrap gap-2 text-sm"><a className="rounded-lg border px-3 py-2 font-bold" href="/superadmin/sponsors">Master Patrocinador</a><a className="rounded-lg border px-3 py-2 font-bold" href="/superadmin/kawmed">Códigos KawMed</a></div>
            <label className="mt-5 block text-xs font-black text-slate-600">
              Carpeta del lote
              <select value={generationFolder} onChange={event => setGenerationFolder(event.target.value)} className="mt-2 block w-full min-w-0 rounded-xl border p-2">
                <option value="">Sin clasificar</option>
                {folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="mt-5 block text-xs font-black text-slate-600">Vencimiento del código (opcional)</label>
            <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className="mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:border-emerald-400" />
            <p className="mt-2 text-xs leading-5 text-slate-400">Déjalo vacío si el código no debe vencer antes de ser utilizado.</p>

            <button type="button" disabled={saving} onClick={() => void createArtifact()} className="mt-5 w-full rounded-2xl bg-slate-950 px-4 py-3.5 text-sm font-black text-white disabled:opacity-50">
              {saving ? 'Procesando…' : 'Generar kit completo'}
            </button>

            <div className="mt-5 border-t border-slate-100 pt-5">
              <div className="flex items-end gap-3">
                <label className="flex-1 text-xs font-black text-slate-600">
                  Cantidad para lote
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={batchCount}
                    onChange={event => setBatchCount(Math.max(2, Math.min(100, Number(event.target.value) || 2)))}
                    className="mt-2 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:border-violet-400"
                  />
                </label>
                <button
                  type="button"
                  disabled={saving || batchRunning}
                  onClick={() => void createBatch()}
                  className="rounded-2xl bg-violet-600 px-5 py-3 text-sm font-black text-white disabled:opacity-50"
                >
                  {batchRunning ? `Generando ${batchResults.length}/${batchCount}…` : 'Generar lote'}
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-400">Máximo 100 por lote. Cada kit incluye tres enlaces permanentes.</p>
            </div>
          </div>

          <div className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-5 shadow-sm">
            <h2 className="text-xl font-black text-emerald-950">Regla del enlace dinámico</h2>
            <p className="mt-2 text-sm leading-6 text-emerald-900/75">El NFC o QR usa siempre la URL pública del producto. El destino puede cambiar desde aquí sin reprogramar el dispositivo.</p>
            <div className="mt-5 rounded-2xl border border-emerald-200 bg-white p-4 text-sm text-slate-700">
              <p className="font-black">Separación correcta</p>
              <p className="mt-2 leading-6">La activación comienza al escanear el producto principal. BK y RS abren sus secciones cuando el perfil está publicado.</p>
            </div>
          </div>
        </section>

        {created && (
          <section className="rounded-3xl border-2 border-violet-200 bg-violet-50 p-5 shadow-sm">
            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <div><p className="text-xs font-black uppercase tracking-[0.18em] text-violet-600">Producto generado</p><h2 className="mt-1 text-2xl font-black">Kit completo generado</h2></div>
              <span className="w-fit rounded-full bg-white px-3 py-1.5 text-xs font-black text-violet-700">{productLabel(created.product_type)}</span>
            </div>
            <div className="mt-5 grid gap-3">
              <ValueRow label="Cuentas bancarias · BK" value={created.kit_links.banks} actionLabel={copied==='bk'?'Copiado':'Copiar BK'} onAction={()=>void copyValue('bk',created.kit_links.banks)} />
              <ValueRow label="Reseñas · RS" value={created.kit_links.reviews} actionLabel={copied==='rs'?'Copiado':'Copiar RS'} onAction={()=>void copyValue('rs',created.kit_links.reviews)} />
              <ValueRow label="URL pública permanente" value={created.public_url} actionLabel={copied === 'url' ? 'Copiada' : 'Copiar URL'} onAction={() => void copyValue('url', created.public_url)} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl bg-white p-4">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Código público</p>
                  <ArtifactCode code={created.public_code} onOpen={() => void openDetail(created.id)} />
                </div>
                <InfoBox label="Estado" value={STATUS_LABELS[created.status]} />
              </div>
            </div>
            <p className="mt-4 text-xs font-bold">Los enlaces BK y RS no requieren activaciones independientes.</p>
          </section>
        )}

        {batchResults.length > 0 && (
          <section className="rounded-3xl border-2 border-violet-200 bg-violet-50 p-5 shadow-sm">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-600">Lote generado</p>
                <h2 className="mt-1 text-2xl font-black">{batchResults.length} códigos listos</h2>
                <p className="mt-1 text-xs text-violet-900/70">Descarga el Excel con los tres enlaces permanentes de cada kit.</p>
              </div>
              <button type="button" disabled={exportingBatch} onClick={() => void downloadBatchExcel(batchResults[0].id)} className="rounded-xl bg-violet-600 px-4 py-3 text-sm font-black text-white disabled:opacity-50">{exportingBatch && !qrProgress ? 'Preparando Excel…' : 'Descargar Excel del lote completo'}</button>
              <button type="button" disabled={exportingBatch} onClick={() => void downloadBatchQr(batchResults[0].id)} className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{qrProgress || 'Descargar QR PDF vectoriales del lote (ZIP)'}</button>
            </div>
            <div className="mt-5 max-h-[360px] overflow-auto rounded-2xl bg-white">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="bg-slate-50 text-xs"><tr><th className="p-3">Código</th><th className="p-3">Principal / BK / RS</th></tr></thead>
                <tbody>{batchResults.map(item=><tr key={item.id} className="border-t"><td className="p-3"><ArtifactCode code={item.display_code || item.public_code} onOpen={() => void openDetail(item.id)} /></td><td className="p-3 break-all"><p>{item.kit_links.principal}</p><p>{item.kit_links.banks}</p><p>{item.kit_links.reviews}</p></td></tr>)}</tbody>
              </table>
            </div>
          </section>
        )}

        <CommercialAgents />
        <section className="rounded-3xl bg-white p-6 shadow-sm md:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div><p className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">Inventario</p><h2 className="mt-1 text-2xl font-black">Productos generados</h2></div>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <input value={query} onChange={event => setQuery(event.target.value.toUpperCase())} placeholder="Código físico, público, email o slug" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-emerald-400" />
              <select value={productFilter} onChange={event => { setProductFilter(event.target.value); searchInventory(event.target.value) }} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold"><option value="">Todos los productos</option>{PRODUCT_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
              <select aria-label="Modalidad comercial" value={modalityFilter} onChange={e=>setModalityFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><option value="">Todas las modalidades</option>{Object.entries(MODALITY_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
              <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold"><option value="">Todos los estados</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              <select aria-label="Destino" value={destinationFilter} onChange={event => setDestinationFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold">
                <option value="">Todos los destinos</option>
                <option value="profile">Presentación</option>
                <option value="banks">Cuentas bancarias</option>
                <option value="reviews">Reseñas</option>
              </select>
              <select aria-label="Códigos por página" value={pageSize} onChange={event => searchInventory(productFilter, Number(event.target.value))} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold">
                {PAGE_SIZES.map(size => <option key={size} value={size}>{size} por página</option>)}
              </select>
              <input aria-label="Código de un dispositivo del lote de fabricación" value={manufacturingCode} onChange={event => setManufacturingCode(event.target.value)} placeholder="Código de un dispositivo del lote" className="rounded-xl border px-4 py-2.5 text-sm" />
              <button onClick={() => searchInventory()} className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white">Buscar</button>
            </div>
          </div>

          <fieldset className="mt-5 flex flex-wrap gap-2 rounded-xl border p-3" disabled={folderBusy}>
            <legend className="px-1 text-sm font-bold">Carpetas</legend>
            <select aria-label="Filtrar por carpeta" value={folder} onChange={event => setFolder(event.target.value)} className="min-w-0 max-w-full rounded-lg border p-2">
              <option value="">Todas las carpetas</option>
              <option value="unfiled">Sin clasificar</option>
              {folders.map(item => <option key={item.id} value={item.id}>{item.name} ({item.total})</option>)}
            </select>
            <button type="button" onClick={() => searchInventory()} className="rounded-lg border px-3 py-2">Filtrar por carpeta</button>
            <input aria-label="Nombre de carpeta" value={folderName} onChange={event => setFolderName(event.target.value)} maxLength={100} placeholder="Nombre de carpeta" className="min-w-0 max-w-full rounded-lg border p-2" />
            <button type="button" disabled={!folderName.trim()} onClick={() => void changeFolders('create')} className="rounded-lg border px-3 py-2 disabled:opacity-40">Crear</button>
            {folders.some(item => item.id === folder) && <>
              <button type="button" disabled={!folderName.trim()} onClick={() => void changeFolders('rename')} className="rounded-lg border px-3 py-2 disabled:opacity-40">Renombrar</button>
              <button type="button" onClick={() => void changeFolders('delete')} className="rounded-lg border px-3 py-2">Eliminar carpeta</button>
            </>}
          </fieldset>
          {picked.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2">
            <span role="status">{picked.length} seleccionados</span>
            <select aria-label="Carpeta de destino" value={moveFolder} onChange={event => setMoveFolder(event.target.value)} className="min-w-0 max-w-full rounded-lg border p-2">
              <option value="">Sin clasificar</option>
              {folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" disabled={folderBusy || picked.length > 500} onClick={() => void changeFolders('move')} className="rounded-lg border px-3 py-2 disabled:opacity-40">Mover selección</button>
            <button type="button" disabled={folderBusy} onClick={() => setPicked([])} className="rounded-lg border px-3 py-2">Limpiar selección</button>
          </div>}

          <ul className="mt-6 space-y-2 lg:hidden">
            {pagedArtifacts.map(item => (
              <li key={item.id} className="min-w-0 rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input type="checkbox" aria-label={`Seleccionar ${item.display_code || item.public_code}`} checked={picked.includes(item.id)} onChange={() => toggleArtifact(item.id)} className="mr-2 size-5 align-middle" />
                  <ArtifactCode code={item.display_code || item.public_code} onOpen={() => void openDetail(item.id)} />
                  <Badge>{STATUS_LABELS[item.status]}</Badge>
                </div>
                <p className="break-words text-xs text-slate-600">{productLabel(item.product_type)} · {item.profile_slug ? `/${item.profile_slug}` : 'Sin perfil'}</p><p className="break-all text-xs text-slate-500">{item.kit_links ? 'Kit base' : item.kit_bound ? 'Ampliación' : 'Producto individual'} · {destinationLabel(item.destination)} · {item.public_code}</p>
              </li>
            ))}
          </ul>
          <div className="mt-6 hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="border-b p-3">Código físico / público</th><th className="border-b p-3">Producto</th><th className="border-b p-3">Estado</th><th className="border-b p-3">Código activación</th><th className="border-b p-3">Propietario</th><th className="border-b p-3">Destino</th><th className="border-b p-3">Creado</th></tr></thead>
              <tbody>
                {pagedArtifacts.map(item => (
                  <tr key={item.id} className="border-b border-slate-100 align-top">
                    <td className="p-3"><input type="checkbox" aria-label={`Seleccionar ${item.display_code || item.public_code}`} checked={picked.includes(item.id)} onChange={() => toggleArtifact(item.id)} className="mr-2 size-5 align-middle" /><ArtifactCode code={item.display_code || item.public_code} onOpen={() => void openDetail(item.id)} />{item.display_code && <p className="break-all text-xs text-slate-500">{item.public_code}</p>}</td>
                    <td className="p-3">{productLabel(item.product_type)}<p className="text-xs text-slate-500">{item.kit_links ? 'Kit base' : item.kit_bound ? 'Ampliación' : 'Producto individual'}</p></td>
                    <td className="p-3"><Badge>{STATUS_LABELS[item.status] || item.status}</Badge></td>
                    <td className="p-3"><Badge>{CODE_LABELS[item.activation_code_status || 'none']}</Badge>{item.activation_code_used_at && <div className="mt-1 text-[10px] text-slate-400">{formatDate(item.activation_code_used_at)}</div>}</td>
                    <td className="p-3"><div className="font-semibold">{item.owner_email || '—'}</div></td>
                    <td className="p-3"><div className="font-semibold">{item.profile_slug ? `/${item.profile_slug}` : 'Sin perfil'}</div>{item.kit_bound && <p className="text-xs text-slate-500">{destinationLabel(item.destination)}</p>}</td>
                    <td className="p-3 text-xs text-slate-500">{formatDate(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loadingInventory && total === 0 && <p className="mt-5 text-sm text-slate-500">No hay productos con estos filtros.</p>}

          {!loadingInventory && total > 0 && (
            <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs font-semibold text-slate-400">Mostrando {shownFrom}–{shownTo} de {total} códigos</p>
              <div className="flex items-center gap-2">
                <button type="button" disabled={safePage <= 1} onClick={() => void loadInventory(safePage - 1)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 disabled:opacity-35">← Anterior</button>
                <span className="min-w-20 text-center text-xs font-black text-slate-600">Página {safePage} de {pageCount}</span>
                <button type="button" disabled={safePage >= pageCount} onClick={() => void loadInventory(safePage + 1)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 disabled:opacity-35">Siguiente →</button>
              </div>
            </div>
          )}
          {loadingInventory && <p className="mt-5 text-sm text-slate-400">Cargando inventario…</p>}
        </section>
      </div>

      {selected && (
        <dialog ref={detailDialog} aria-labelledby="artifact-detail-title" onClose={() => { detailRequest.current++; setSelected(null) }} className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl backdrop:bg-slate-950/45 sm:p-6 md:p-8">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-600">Gestionar producto</p>
                <h2 id="artifact-detail-title" className="mt-1 break-all font-mono text-2xl font-black">{selected.public_code}</h2>
                <p className="mt-1 text-sm text-slate-500">{productLabel(selected.product_type)}{selected.display_code && ` · ${selected.display_code}`} · {MODALITY_LABELS[selected.modality || 'unclassified']}</p>
              </div>
              <button type="button" autoFocus onClick={() => detailDialog.current?.close()} className="rounded-full bg-slate-100 px-3 py-2 text-sm font-bold">Cerrar</button>
            </div>
            {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
            {message && <p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{message}</p>}
            <span role="status" className="sr-only">{copied ? 'Enlace copiado' : ''}</span>

            <CommercialControls key={selected.public_code} product="kawlink" code={selected.public_code} />
            <section className="mt-5 space-y-2" aria-labelledby="artifact-history-title">
              <h3 id="artifact-history-title" className="text-lg font-black">Historial del dispositivo</h3>
              {!historyLoading && !historyError && !history.some(event=>event.action==='delivered') && selected.status!=='revoked' && <button type="button" disabled={saving} onClick={async()=>{
                const id=selected.id
                const recipient=window.prompt('Destinatario de la entrega física confirmada')
                if (!recipient?.trim() || !window.confirm('¿Registrar esta entrega física como realizada?')) return
                setSaving(true);setError('')
                try {
                  await apiPost('/superadmin/artifacts/'+encodeURIComponent(id)+'/delivery',{confirmed:true,recipient:recipient.trim()})
                  await openDetail(id)
                } catch (err) {setError(err instanceof Error?err.message:'No se pudo registrar la entrega.')}
                finally {setSaving(false)}
              }} className="rounded-xl border px-3 py-2 text-sm font-bold disabled:opacity-50">Registrar entrega física</button>}
              {historyError && <p role="alert" className="text-sm text-red-700">{historyError}</p>}
              {historyLoading && <p role="status" className="text-sm">Cargando historial…</p>}
              {!historyLoading && !historyError && history.length === 0 && <p className="text-sm text-slate-500">Aún no hay eventos registrados.</p>}
              <ol className="divide-y rounded-2xl border px-3">
                {history.map(event => <li key={event.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0 break-words">
                    <strong>{HISTORY_LABELS[event.action]}</strong>
                    {event.batch && <p className="text-slate-600">{event.batch}</p>}
                    {(event.previous || event.next) && <p className="break-all text-slate-600">{event.previous ? event.previous+' → ' : ''}{event.next || 'Sin carpeta'}</p>}
                    {event.actor && <p className="break-all text-xs text-slate-500">Operador {event.actor}</p>}
                  </div>
                  <span className="text-xs text-slate-500">{formatDate(event.at)}</span>
                </li>)}
              </ol>
            </section>

            <section className="mt-5 space-y-3" aria-labelledby="artifact-links-title">
              <h3 id="artifact-links-title" className="text-lg font-black">{selected.kit_links ? 'Enlaces del kit' : 'Enlace permanente'}</h3>
              {selectedLinks.map(({ label, code, url }) => url && (
                <div key={code} className="min-w-0 rounded-2xl border border-slate-200 p-3">
                  <p className="text-sm font-bold">{label} <code className="break-all text-slate-600">{code}</code></p>
                  <code className="mt-1 block break-all text-xs text-slate-700">{url}</code>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm font-bold">
                    <button type="button" onClick={() => void copyValue(code, url)} className="rounded-xl bg-slate-100 px-3 py-2">{copied === code ? 'Copiado' : 'Copiar enlace'}</button>
                    <a href={url} target="_blank" rel="noopener noreferrer" className="rounded-xl px-3 py-2 text-emerald-800 underline">Abrir enlace</a>
                    <button type="button" onClick={() => void downloadArtifactQr(code, url, 'png')} className="rounded-xl border border-slate-300 px-3 py-2">QR en PNG</button>
                    <button type="button" onClick={() => void downloadArtifactQr(code, url, 'pdf')} className="rounded-xl bg-slate-900 px-3 py-2 text-white">QR en PDF vectorial</button>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-2 text-sm font-bold">
                <button type="button" onClick={() => downloadCodeExcel(selected)} className="rounded-xl border border-slate-300 px-3 py-2">Descargar Excel de este código</button>
                {selected.kit_bound && <button type="button" disabled={exportingBatch} onClick={() => void downloadBatchExcel(selected.id)} className="rounded-xl bg-violet-700 px-3 py-2 text-white disabled:opacity-50">{exportingBatch && !qrProgress ? 'Preparando Excel…' : 'Descargar Excel del lote completo'}</button>}
                {selected.kit_bound && <button type="button" disabled={exportingBatch} onClick={() => void downloadBatchQr(selected.id)} className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{qrProgress || 'Descargar QR PDF vectoriales del lote (ZIP)'}</button>}
              </div>
            </section>

            <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <InfoBox label="Estado producto" value={STATUS_LABELS[selected.status]} />
              <InfoBox label="Estado código" value={CODE_LABELS[selected.activation_code_status || 'none']} />
              <InfoBox label="Activado" value={formatDate(selected.activated_at)} />
              <InfoBox label="Propietario" value={selected.owner_email || 'Sin propietario'} />
              <InfoBox label="Claim" value={formatDate(selected.claim_at)} />
              <InfoBox label="Destino actual" value={selected.profile_slug ? `/${selected.profile_slug} · ${destinationLabel(selected.destination)}` : 'Sin perfil'} />
            </div>

            <div className="mt-6 rounded-2xl border border-violet-200 bg-violet-50/50 p-4">
              <p className="text-sm font-black text-violet-950">Destino dinámico</p>
              {selected.kit_bound && <p className="mt-2 text-sm font-bold">Producto de kit · {destinationLabel(selected.destination)}. No admite reasignación por esta ruta.</p>}
              <p className="mt-1 text-xs leading-5 text-violet-900/70">Cambiar el perfil no modifica el código público ni la URL programada en el producto.</p>
              <select disabled={selected.kit_bound} value={selectedProfileId} onChange={event => setSelectedProfileId(event.target.value)} className="mt-3 w-full rounded-xl border border-violet-200 bg-white px-3 py-3 text-sm"><option value="">Sin perfil vinculado</option>{profiles.map(profile => <option key={profile.id} value={profile.id}>/{profile.slug} · {profile.name || profile.email || 'Perfil'}</option>)}</select>
              <button disabled={saving || selected.kit_bound || !['activated', 'suspended'].includes(selected.status)} onClick={() => void saveProfile()} className="mt-3 w-full rounded-xl bg-violet-600 px-4 py-3 text-sm font-black text-white disabled:opacity-40">Guardar destino</button>
            </div>

            <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="text-sm font-black text-amber-950">Código de activación</p>
              {['available', 'unassigned'].includes(selected.status) && !selected.owner_user_id ? (
                <>
                  <p className="mt-1 text-xs leading-5 text-amber-900/70">Puedes renovar la credencial interna de un producto que todavía no ha sido reclamado.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row"><input type="datetime-local" value={rotateExpiresAt} onChange={event => setRotateExpiresAt(event.target.value)} className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-3 text-sm" /><button disabled={saving} onClick={() => void rotateActivationCode()} className="rounded-xl bg-amber-600 px-4 py-3 text-sm font-black text-white disabled:opacity-40">Renovar credencial</button></div>
                </>
              ) : (
                <div className="mt-3 rounded-xl bg-white px-4 py-3">
                  <p className="text-sm font-black text-slate-900">Código {CODE_LABELS[selected.activation_code_status || 'none'].toLowerCase()}</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Este producto ya fue reclamado. No se emite otro código de activación sobre el mismo producto porque el código es de un solo uso. Para cambiar el perfil utiliza Destino dinámico; para un producto nuevo genera un nuevo código/producto.</p>
                </div>
              )}
            </div>

            <div className="mt-6 rounded-2xl border border-slate-200 p-4">
              <p className="text-sm font-black">Estado operativo</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {selected.status === 'activated' && <button disabled={saving} onClick={() => void changeStatus('suspended')} className="rounded-xl bg-amber-50 px-4 py-2.5 text-xs font-black text-amber-700">Suspender</button>}
                {selected.status === 'suspended' && <button disabled={saving} onClick={() => void changeStatus('activated')} className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-black text-emerald-700">Reactivar</button>}
                {selected.status !== 'revoked' && <button disabled={saving} onClick={() => { if (window.confirm('Revocar este producto deshabilitará permanentemente su resolución pública.')) void changeStatus('revoked') }} className="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-black text-red-600">Revocar producto</button>}
              </div>
            </div>
        </dialog>
      )}
    </SuperAdminLayout>
  )
}

function ArtifactCode({ code, onOpen }: { code: string; onOpen: () => void }) {
  return <button type="button" aria-label={`Gestionar ${code}`} aria-haspopup="dialog" onClick={onOpen} className="min-h-9 max-w-full break-all text-left font-mono font-black text-emerald-800 underline underline-offset-4">{code}</button>
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p><p className="mt-2 text-2xl font-black">{value}</p></div>
}
function Badge({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-black text-slate-600">{children}</span>
}
function InfoBox({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-slate-50 p-4"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p><p className="mt-2 break-words text-sm font-black text-slate-800">{value}</p></div>
}
function ValueRow({ label, value, actionLabel, onAction, strong = false }: { label: string; value: string; actionLabel: string; onAction: () => void; strong?: boolean }) {
  return <div className="rounded-2xl bg-white p-4"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p><div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><code className={`break-all ${strong ? 'text-lg font-black text-slate-950' : 'text-sm font-bold text-slate-800'}`}>{value}</code><button type="button" onClick={onAction} className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-black text-white">{actionLabel}</button></div></div>
}
