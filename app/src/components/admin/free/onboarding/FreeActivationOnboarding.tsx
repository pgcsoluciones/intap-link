import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiGet, apiPost, apiPut, apiPatch, apiUpload } from '../../../../lib/api'
import { optimizeImageBlobForUpload } from '../../../../lib/imageUploadOptimization'
import ImageCropModal from '../../ImageCropModal'
import FreeLocation from '../FreeLocation'
import { normalizeInstagram } from '../FreeQuickActions'
import { normalizePhone } from './FreeOnboardingContact'
import { FREE_PROFILE_CATEGORIES } from '../../../../../../shared/free-profile-starter-content'
import { resolveFreeSubcategories } from '../../../../../../shared/free-profile-subcategories'

type ProfileRow = Record<string, any>
type Palette = { id: string; label: string; color: string }

const PALETTES: Palette[] = [
  { id: 'intap', label: 'Azul Kawvo', color: '#13A9C2' },
  { id: 'oceano', label: 'Océano', color: '#2563EB' },
  { id: 'esmeralda', label: 'Esmeralda', color: '#059669' },
  { id: 'violeta', label: 'Violeta', color: '#7C3AED' },
  { id: 'coral', label: 'Coral', color: '#F97360' },
  { id: 'grafito', label: 'Grafito', color: '#475569' },
  { id: 'arena', label: 'Arena', color: '#B7791F' },
]

function ImageThumbnail({file, url, remove}: {file?:File|null;url?:string;remove?:()=>void}) {
  const [preview,setPreview]=useState('')
  useEffect(()=>{if(!file){setPreview('');return}const src=URL.createObjectURL(file);setPreview(src);return()=>URL.revokeObjectURL(src)},[file])
  return preview||url ? <div className="mt-2"><img src={preview||url} alt="Imagen seleccionada" className="h-24 max-w-full rounded-xl object-contain"/>{file&&remove&&<button type="button" onClick={remove} className="text-sm text-slate-600">Eliminar selección</button>}</div>:null
}

function asObject(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, any>
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { return {} }
  }
  return {}
}

async function uploadImage(path: string, file: File, maxDimension: number, baseName: string) {
  const optimized = await optimizeImageBlobForUpload(file, { maxDimension, quality: 0.82, baseName })
  const form = new FormData()
  form.append('file', optimized, (optimized as File).name || file.name)
  return apiUpload(path, form)
}

export default function FreeActivationOnboarding() {
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [profile, setProfile] = useState<ProfileRow>({})
  const [instagram, setInstagram] = useState('')
  const [location, setLocation] = useState({ address: '', mapUrl: '', selected: false })
  const onLocationChange = useCallback((value: { address: string; mapUrl: string; selected: boolean }) => setLocation(value), [])
  const [crop, setCrop] = useState<{ file: File; kind: 'avatar' | 'hero' | 'portfolio' } | null>(null)
  const [existingServiceId, setExistingServiceId] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [phone, setPhone] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [palette, setPalette] = useState('intap')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [heroFile, setHeroFile] = useState<File | null>(null)
  const [category, setCategory] = useState('')
  const [subcategory, setSubcategory] = useState('')
  const [serviceTitle, setServiceTitle] = useState('')
  const [serviceDescription, setServiceDescription] = useState('')
  const [portfolioFiles, setPortfolioFiles] = useState<File[]>([])

  const subcategories = useMemo(() => resolveFreeSubcategories(category), [category])

  useEffect(() => {
    let active = true
    Promise.all([
      apiGet('/me').catch(() => ({ ok: false })),
      apiGet('/me/contact').catch(() => ({ ok: false })),
      apiGet('/me/products').catch(() => ({ ok: false })),
      apiGet('/me/free/quick-actions').catch(() => ({ ok: false })),
    ]).then(([me, contactResult, productsResult, actionsResult]: any[]) => {
      if (!active) return
      if (!me?.ok || !me.data?.profile_id) {
        setError('No encontramos un perfil independiente para continuar. Vuelve a escanear tu producto o inicia sesión con la cuenta vinculada.')
        return
      }
      const data = me.data
      if (Number(data.is_published) === 1) {
        navigate('/admin/free', { replace: true })
        return
      }
      const td = asObject(data.templateData)
      const flow = asObject(td.physical_activation_onboarding)
      setProfile(data)
      if (actionsResult?.ok) {
        const actions = actionsResult.data || {}
        const stored = actions.values?.instagram ||
          actions.selected?.find((item: any) => item.type === 'instagram')?.url || ''
        if (stored && !/instagram[.]com[/]intaprd[/]?$/i.test(stored)) {
          setInstagram(String(stored))
        }
      }
      setServiceDescription(String(data.bio || ''))
      setName(String(data.name || ''))
      setRole(String(td.role || td.title || ''))
      setCategory(String(data.category || ''))
      setSubcategory(String(data.subcategory || ''))
      setPalette(String(data.free_palette_id || 'intap'))
      if (flow.step >= 1 && flow.step <= 3) setStep(Number(flow.step))
      if (flow.status === 'complete') {
        navigate('/admin/free', { replace: true })
        return
      }
      if (contactResult?.ok && contactResult.data) {
        setPhone(String(contactResult.data.phone || ''))
        setWhatsapp(String(contactResult.data.whatsapp || ''))
      }
      if (productsResult?.ok && Array.isArray(productsResult.data)) {
        const rows = productsResult.data as ProfileRow[]
        if (rows[0]) {
          setExistingServiceId(String(rows[0].id || ''))
          setServiceTitle(String(rows[0].title || ''))
        }
      }
    }).catch(() => {
      if (active) setError('No pudimos cargar tu borrador. Intenta nuevamente.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [navigate])

  const currentTemplate = async () => {
    const current: any = await apiGet('/me')
    if (!current?.ok || current.data?.profile_id !== profile.profile_id) throw new Error('No pudimos verificar la cuenta activa. Vuelve a intentarlo.')
    return asObject(current.data.templateData)
  }

  const saveProgress = async (nextStep: number, status = 'in_progress') => {
    const flow = { version: 1, step: nextStep, status, updated_at: new Date().toISOString() }
    const nextTemplate = { ...await currentTemplate(), role: role.trim(), physical_activation_onboarding: flow }
    const result: any = await apiPut('/me/profile', { template_data: nextTemplate })
    if (!result?.ok) throw new Error(result?.message || result?.error || 'No pudimos guardar el avance.')
  }

  const saveStepOne = async () => {
    if (busy) return
    const cleanName = name.trim()
    const cleanInstagram = instagram.trim() ? normalizeInstagram(instagram) : ''
    if (instagram.trim() && !cleanInstagram) {
      setError('Revisa tu usuario de Instagram.')
      return
    }
    if (!cleanName) { setError('Escribe tu nombre o el nombre de tu negocio.'); return }
    const cleanPhone = phone.trim() ? normalizePhone(phone) : ''
    const cleanWhatsapp = whatsapp.trim() ? normalizePhone(whatsapp) : ''
    if (phone.trim() && cleanPhone === null) { setError('Revisa el número de teléfono.'); return }
    if (whatsapp.trim() && cleanWhatsapp === null) { setError('Revisa el número de WhatsApp.'); return }
    if (location.address.trim() && !location.selected) { setError('Busca y confirma tu ubicación antes de continuar.'); return }
    setBusy(true); setError('')
    try {
      const nextTemplate = { ...await currentTemplate(), role: role.trim(), free_identity_confirmed: Boolean(role.trim()), physical_activation_onboarding: { version: 1, step: 1, status: 'in_progress', updated_at: new Date().toISOString() } }
      const profileResult: any = await apiPut('/me/profile', { name: cleanName, template_data: nextTemplate })
      if (!profileResult?.ok) throw new Error(profileResult?.error || 'No pudimos guardar el nombre del perfil.')
      setProfile((current: ProfileRow) => ({ ...current, name: cleanName }))
      const contactBody: ProfileRow = {}
      if (cleanPhone) contactBody.phone = cleanPhone
      if (cleanWhatsapp) contactBody.whatsapp_number = cleanWhatsapp
      if (location.selected) {
        contactBody.address = location.address.trim()
        contactBody.map_url = location.mapUrl
      }
      if (Object.keys(contactBody).length) {
        const contactResult: any = await apiPut('/me/contact', contactBody)
        if (!contactResult?.ok) throw new Error(contactResult?.error || 'No pudimos guardar tus datos de contacto.')
      }
      const items = [
        ...(cleanPhone ? [{ type: 'call', url: 'tel:' + cleanPhone }] : []),
        ...(cleanInstagram ? [{ type: 'instagram', url: cleanInstagram }] : []),
        ...(location.selected && location.mapUrl ? [{ type: 'location', url: location.mapUrl }] : []),
      ]
      if (items.length) {
        const current: any = await apiGet('/me/free/quick-actions')
        if (!current?.ok) throw new Error('No pudimos verificar tus accesos de contacto.')
        const existing: Array<{ type: string; url: string }> =
          current.data?.confirmed === true
            ? (current.data?.selected || [])
            : []
        const merged = existing.map(item =>
          items.find(next => next.type === item.type) || item
        )
        for (const item of items) {
          if (merged.length < 3 && !merged.some(saved => saved.type === item.type)) {
            merged.push(item)
          }
        }
        const actionsResult: any = await apiPut('/me/free/quick-actions', { items: merged })
        if (!actionsResult?.ok) throw new Error(actionsResult?.error || 'No pudimos guardar los accesos de contacto.')
      }
      await saveProgress(2)
      setStep(2)
    } catch (cause: any) {
      setError(cause?.message || 'No pudimos guardar el primer paso. Tus datos guardados se conservan.')
    } finally { setBusy(false) }
  }

  const saveStepTwo = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const appearance: any = await apiPatch('/me/profile/free-appearance', { palette_id: palette })
      if (!appearance?.ok) throw new Error(appearance?.error || 'No pudimos guardar los colores.')
      if (avatarFile) {
        const uploaded: any = await uploadImage('/me/profile/avatar', avatarFile, 400, 'avatar')
        if (!uploaded?.ok || !uploaded?.avatar_url) throw new Error(uploaded?.error || 'No pudimos guardar la foto o el logo.')
        setProfile((current: ProfileRow) => ({ ...current, avatar_url: uploaded.avatar_url }))
        setAvatarFile(null)
      }
      if (heroFile) {
        const uploaded: any = await uploadImage('/me/profile/hero', heroFile, 1200, 'hero')
        if (!uploaded?.ok || !uploaded?.hero_url) throw new Error(uploaded?.error || 'No pudimos guardar la portada.')
        setProfile((current: ProfileRow) => ({ ...current, hero_url: uploaded.hero_url }))
        setHeroFile(null)
      }
      await saveProgress(3)
      setStep(3)
    } catch (cause: any) {
      setError(cause?.message || 'No pudimos guardar la apariencia. Tus cambios guardados se conservan.')
    } finally { setBusy(false) }
  }

  const finishOnboarding = async () => {
    if (busy) return
    if (!category) { setError('Elige la actividad principal de tu perfil.'); return }
    if (subcategories.length && !subcategory) { setError('Elige la opción que mejor describe lo que haces.'); return }
    setBusy(true); setError('')
    try {
      const nextTemplate = { ...await currentTemplate(), role: role.trim(), physical_activation_onboarding: { version: 1, step: 3, status: 'in_progress', updated_at: new Date().toISOString() } }
      const profileResult: any = await apiPut('/me/profile', { category, subcategory: subcategory || '', layout_id: 'impacto', ...(serviceDescription.trim() ? {bio:serviceDescription.trim()} : {}), template_data: nextTemplate })
      if (!profileResult?.ok) throw new Error(profileResult?.error || 'No pudimos guardar tu actividad.')
      if (serviceTitle.trim()) {
        const currentProducts: any = await apiGet('/me/products')
        if (!currentProducts?.ok || !Array.isArray(currentProducts.data)) throw new Error('No pudimos revisar los servicios ya guardados.')
        const found = existingServiceId
          ? currentProducts.data.find((row: any) => String(row.id) === existingServiceId)
          : currentProducts.data.find((row: any) => String(row.title || '').trim().toLowerCase() === serviceTitle.trim().toLowerCase())
        const serviceResult: any = found
          ? await apiPut('/me/products/' + encodeURIComponent(String(found.id)), { title: serviceTitle.trim(), description: serviceDescription.trim() })
          : await apiPost('/me/products', { title: serviceTitle.trim(), description: serviceDescription.trim() })
        if (!serviceResult?.ok) throw new Error(serviceResult?.error || 'No pudimos guardar el servicio. Puedes continuar y agregarlo después desde el panel.')
      }
      for (const portfolioFile of portfolioFiles) {
        const upload: any = await uploadImage('/profile/gallery/upload', portfolioFile, 1600, 'portfolio')
        if (!upload?.ok) throw new Error(upload?.error || 'No pudimos guardar la foto de tu trabajo.')
        setPortfolioFiles(current=>current.filter(file=>file!==portfolioFile))
      }
      const starter: any = await apiPost('/me/free/starter/apply', {category, subcategory:subcategory || category, variant:1, fill_missing:true})
      if (!starter?.ok) throw new Error(starter?.error || 'No pudimos preparar el contenido inicial.')
      const doneTemplate = { ...await currentTemplate(), role: role.trim() || subcategory || category, physical_activation_onboarding: { version: 1, step: 3, status: 'complete', updated_at: new Date().toISOString() } }
      const done: any = await apiPut('/me/profile', { template_data: doneTemplate })
      if (!done?.ok) throw new Error(done?.error || 'Guardamos tu perfil, pero no pudimos cerrar el onboarding. Puedes continuar desde aquí.')
      navigate('/admin/free', { replace: true })
    } catch (cause: any) {
      setError(cause?.message || 'No pudimos terminar el onboarding. Los datos guardados se conservan.')
    } finally { setBusy(false) }
  }

  if (loading) return <main className="min-h-screen bg-[#f7f9fc] flex items-center justify-center"><div className="loading-spinner" /></main>

  const field = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100'
  const label = 'block text-sm font-bold text-slate-800'
  const subheading = step === 1 ? 'Cuéntanos sobre ti' : step === 2 ? 'Personaliza tu presentación' : 'Muestra tus trabajos'
  const progress = (
    <div className="mb-6 flex gap-2" aria-label={'Paso ' + step + ' de 3'}>
      {[1, 2, 3].map(value => <span key={value} className={'h-1.5 flex-1 rounded-full ' + (step >= value ? 'bg-cyan-500' : 'bg-slate-200')} />)}
    </div>
  )

  return <>
    {crop && <ImageCropModal file={crop.file} aspectRatio={crop.kind === 'hero' ? 16 / 9 : 1} outputWidth={crop.kind === 'avatar' ? 400 : 1200} onCancel={() => setCrop(null)} onSave={async blob => {
      const image = new File([blob], crop.file.name, { type: blob.type })
      if (crop.kind === 'avatar') setAvatarFile(image)
      else if (crop.kind === 'hero') setHeroFile(image)
      else setPortfolioFiles(current=>[...current,image].slice(0,5))
      setCrop(null)
    }} />}
    <main className="min-h-screen bg-[#f7f9fc] px-4 py-7 font-['Inter'] text-slate-950 sm:px-5">
      <section className="mx-auto w-full max-w-[460px]">
        {progress}
        <p className="mb-2 text-xs font-black uppercase tracking-[0.16em] text-cyan-700">KAWVO LINK · configuración inicial</p>
        <h1 className="text-[30px] font-black leading-tight tracking-[-0.03em]">{subheading}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">Paso {step} de 3. Puedes guardar ahora y seguir después desde el código de tu producto.</p>
        {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{error}</p>}

        {step === 1 && <div className="mt-6 space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className={label}>Nombre o nombre del negocio<input className={field} value={name} maxLength={120} onChange={event => setName(event.target.value)} autoComplete="name" /></label>
          <label className={label}>Cargo o a qué te dedicas <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={role} maxLength={100} onChange={event => setRole(event.target.value)} placeholder="Ej.: Asesora inmobiliaria" /></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={label}>Teléfono <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={phone} inputMode="tel" autoComplete="tel" onChange={event => setPhone(event.target.value)} placeholder="809 000 0000" /></label>
            <label className={label}>WhatsApp <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={whatsapp} inputMode="tel" onChange={event => setWhatsapp(event.target.value)} placeholder="809 000 0000" /></label>
          </div>
          <label className={label}>Instagram <span className="font-medium text-slate-500">(opcional)</span>
            <input className={field} value={instagram} onChange={event => setInstagram(event.target.value)} placeholder="@usuario" />
          </label>
          <FreeLocation embedded onSelectionChange={onLocationChange} />
          <button type="button" onClick={saveStepOne} disabled={busy} className="w-full rounded-2xl bg-slate-950 px-4 py-4 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Guardando…' : 'Continuar'}</button>
        </div>}

        {step === 2 && <div className="mt-6 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <fieldset>
            <legend className={label}>Elige los colores de tu presentación</legend>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PALETTES.map(item => <button key={item.id} type="button" aria-pressed={palette === item.id} onClick={() => setPalette(item.id)} className={'flex items-center gap-2 rounded-xl border px-3 py-3 text-left text-xs font-bold ' + (palette === item.id ? 'border-cyan-500 bg-cyan-50 text-slate-900' : 'border-slate-200 bg-white text-slate-700')}>
                <span className="h-5 w-5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />{item.label}
              </button>)}
            </div>
          </fieldset>
          <label className={label}>Foto o logo de perfil<input className={field} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) setCrop({ file, kind: 'avatar' }) }} /><span className="mt-1 block text-xs font-medium text-slate-500">{avatarFile?.name || (profile.avatar_url ? 'Ya tienes una imagen; puedes reemplazarla.' : 'Puedes agregarla después.')}</span></label>
          <label className={label}>Portada<input className={field} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) setCrop({ file, kind: 'hero' }) }} /><span className="mt-1 block text-xs font-medium text-slate-500">{heroFile?.name || (profile.hero_url ? 'Ya tienes una portada; puedes reemplazarla.' : 'Puedes agregarla después.')}</span></label>
          <ImageThumbnail file={avatarFile} url={profile.avatar_url} remove={()=>setAvatarFile(null)}/><ImageThumbnail file={heroFile} url={profile.hero_url} remove={()=>setHeroFile(null)}/>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(1)} disabled={busy} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-extrabold text-slate-700">Volver</button>
            <button type="button" onClick={saveStepTwo} disabled={busy} className="rounded-2xl bg-slate-950 px-4 py-4 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Guardando…' : 'Continuar'}</button>
          </div>
        </div>}

        {step === 3 && <div className="mt-6 space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className={label}>¿A qué te dedicas?
            <select className={field} value={category} onChange={event => { setCategory(event.target.value); setSubcategory('') }}>
              <option value="">Selecciona una categoría</option>
              {FREE_PROFILE_CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          {subcategories.length > 0 && <label className={label}>¿En qué te especializas?
            <select className={field} value={subcategory} onChange={event => setSubcategory(event.target.value)}>
              <option value="">Selecciona una opción</option>
              {subcategories.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>}
          <label className={label}>¿Qué servicios o productos ofreces? <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={serviceTitle} maxLength={120} onChange={event => setServiceTitle(event.target.value)} placeholder="Ej.: Consultoría personalizada" /></label>
          <label className={label}>Cuenta un poco sobre ti o tu trabajo <span className="font-medium text-slate-500">(opcional)</span><textarea className={field + ' min-h-24'} value={serviceDescription} maxLength={500} onChange={event => setServiceDescription(event.target.value)} placeholder="Explica en una frase qué ofreces." /></label>
          <label className={label}>Agrega fotos de tus trabajos o productos <span className="font-medium text-slate-500">(opcional)</span><input className={field} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && portfolioFiles.length<5) setCrop({ file, kind: 'portfolio' }) }} /><span className="mt-1 block text-xs font-medium text-slate-500">{portfolioFiles.length}/5 fotos seleccionadas</span></label>
          <div className="grid grid-cols-2 gap-2">{portfolioFiles.map((file,i)=><ImageThumbnail key={i} file={file} remove={()=>setPortfolioFiles(current=>current.filter(item=>item!==file))}/>)}</div>
          <p className="rounded-xl bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">Si te falta contenido, prepararemos imágenes y textos de ejemplo según tu actividad. Tu perfil seguirá como borrador privado hasta que lo publiques.</p>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(2)} disabled={busy} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-extrabold text-slate-700">Volver</button>
            <button type="button" onClick={finishOnboarding} disabled={busy} className="rounded-2xl bg-slate-950 px-4 py-4 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Guardando…' : 'Ir a mi panel'}</button>
          </div>
        </div>}

        <p className="mt-5 text-center text-xs leading-5 text-slate-500">No se publicará nada automáticamente. Puedes completar o cambiar estos datos desde el panel.</p>
      </section>
    </main>
  </>
}
