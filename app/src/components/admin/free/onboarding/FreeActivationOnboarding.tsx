import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiGet, apiPost, apiPut, apiPatch, apiUpload } from '../../../../lib/api'
import { optimizeImageBlobForUpload } from '../../../../lib/imageUploadOptimization'
import { FREE_PROFILE_CATEGORIES } from '../../../../../../shared/free-profile-starter-content'
import { resolveFreeSubcategories } from '../../../../../../shared/free-profile-subcategories'

type SocialLink = { id?: string; label: string; url: string }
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

function normalizePhone(value: string): string | null {
  const digits = value.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10 && /^(809|829|849)/.test(digits)) return '+1' + digits
  if (digits.length === 11 && digits.startsWith('1') && /^(809|829|849)/.test(digits.slice(1))) return '+' + digits
  if (value.trim().startsWith('+') && digits.length >= 7 && digits.length <= 15) return '+' + digits
  if (digits.length >= 7 && digits.length <= 15) return digits
  return null
}

function normalizeUrl(value: string): string | null {
  const raw = value.trim()
  if (!raw) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch { return null }
}

function socialLabel(value: string): boolean {
  return /instagram|facebook|tiktok|linkedin|youtube|twitter|\bx\b|red social/i.test(value)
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
  const [templateData, setTemplateData] = useState<Record<string, any>>({})
  const [socials, setSocials] = useState<SocialLink[]>([])
  const [existingServiceId, setExistingServiceId] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [phone, setPhone] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [address, setAddress] = useState('')
  const [mapUrl, setMapUrl] = useState('')
  const [palette, setPalette] = useState('intap')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [heroFile, setHeroFile] = useState<File | null>(null)
  const [category, setCategory] = useState('')
  const [subcategory, setSubcategory] = useState('')
  const [serviceTitle, setServiceTitle] = useState('')
  const [serviceDescription, setServiceDescription] = useState('')
  const [portfolioFile, setPortfolioFile] = useState<File | null>(null)

  const subcategories = useMemo(() => resolveFreeSubcategories(category), [category])

  useEffect(() => {
    let active = true
    Promise.all([
      apiGet('/me').catch(() => ({ ok: false })),
      apiGet('/me/contact').catch(() => ({ ok: false })),
      apiGet('/me/links').catch(() => ({ ok: false })),
      apiGet('/me/products').catch(() => ({ ok: false })),
    ]).then(([me, contactResult, linksResult, productsResult]: any[]) => {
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
      setTemplateData(td)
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
        setAddress(String(contactResult.data.address || ''))
        setMapUrl(String(contactResult.data.map_url || ''))
      }
      if (linksResult?.ok && Array.isArray(linksResult.data)) {
        const rows = linksResult.data.filter((item: any) => socialLabel(String(item.label || '')))
        setSocials(rows.map((item: any) => ({ id: String(item.id), label: String(item.label || ''), url: String(item.url || '') })))
      }
      if (productsResult?.ok && Array.isArray(productsResult.data)) {
        const rows = productsResult.data as ProfileRow[]
        if (rows[0]) {
          setExistingServiceId(String(rows[0].id || ''))
          setServiceTitle(String(rows[0].title || ''))
          setServiceDescription(String(rows[0].description || ''))
        }
      }
    }).catch(() => {
      if (active) setError('No pudimos cargar tu borrador. Intenta nuevamente.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [navigate])

  const saveProgress = async (nextStep: number, status = 'in_progress') => {
    const flow = { version: 1, step: nextStep, status, updated_at: new Date().toISOString() }
    const nextTemplate = { ...templateData, role: role.trim(), physical_activation_onboarding: flow }
    const result: any = await apiPut('/me/profile', { template_data: nextTemplate })
    if (!result?.ok) throw new Error(result?.message || result?.error || 'No pudimos guardar el avance.')
    setTemplateData(nextTemplate)
  }

  const saveStepOne = async () => {
    if (busy) return
    const cleanName = name.trim()
    if (!cleanName) { setError('Escribe tu nombre o el nombre de tu negocio.'); return }
    const cleanPhone = normalizePhone(phone)
    const cleanWhatsapp = normalizePhone(whatsapp)
    if (phone.trim() && cleanPhone === null) { setError('Revisa el número de teléfono.'); return }
    if (whatsapp.trim() && cleanWhatsapp === null) { setError('Revisa el número de WhatsApp.'); return }
    const checkedSocials = socials.map(item => ({ ...item, url: normalizeUrl(item.url) }))
    if (checkedSocials.some(item => item.url === null)) { setError('Revisa los enlaces de tus redes: usa una dirección web válida.'); return }
    setBusy(true); setError('')
    try {
      const nextTemplate = { ...templateData, role: role.trim(), physical_activation_onboarding: { version: 1, step: 1, status: 'in_progress', updated_at: new Date().toISOString() } }
      const profileResult: any = await apiPut('/me/profile', { name: cleanName, template_data: nextTemplate })
      if (!profileResult?.ok) throw new Error(profileResult?.error || 'No pudimos guardar el nombre del perfil.')
      setProfile((current: ProfileRow) => ({ ...current, name: cleanName }))
      setTemplateData(nextTemplate)
      const contactBody: ProfileRow = {}
      if (cleanPhone) contactBody.phone = cleanPhone
      if (cleanWhatsapp) contactBody.whatsapp_number = cleanWhatsapp
      if (address.trim()) contactBody.address = address.trim()
      if (mapUrl.trim()) {
        const normalizedMap = normalizeUrl(mapUrl)
        if (!normalizedMap) throw new Error('Revisa el enlace del mapa.')
        contactBody.map_url = normalizedMap
      }
      if (Object.keys(contactBody).length) {
        const contactResult: any = await apiPut('/me/contact', contactBody)
        if (!contactResult?.ok) throw new Error(contactResult?.error || 'No pudimos guardar tus datos de contacto.')
      }
      const currentLinks: any = await apiGet('/me/links')
      if (!currentLinks?.ok || !Array.isArray(currentLinks.data)) throw new Error('No pudimos verificar las redes guardadas.')
      for (const item of checkedSocials) {
        const cleanUrl = String(item.url || '')
        const label = item.label.trim() || 'Red social'
        if (!cleanUrl) continue
        const match = item.id
          ? currentLinks.data.find((row: any) => String(row.id) === item.id)
          : currentLinks.data.find((row: any) => String(row.label || '').trim().toLowerCase() === label.toLowerCase())
        if (match) {
          if (String(match.url || '') !== cleanUrl || String(match.label || '') !== label) {
            const updated: any = await apiPut('/me/links/' + encodeURIComponent(String(match.id)), { label, url: cleanUrl })
            if (!updated?.ok) throw new Error(updated?.error || 'No pudimos actualizar una red social.')
          }
        } else {
          const created: any = await apiPost('/me/links', { label, url: cleanUrl })
          if (!created?.ok) throw new Error(created?.error || 'No pudimos guardar una red social.')
        }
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
      const nextTemplate = { ...templateData, role: role.trim(), physical_activation_onboarding: { version: 1, step: 3, status: 'in_progress', updated_at: new Date().toISOString() } }
      const profileResult: any = await apiPut('/me/profile', { category, subcategory: subcategory || '', template_data: nextTemplate })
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
      if (portfolioFile) {
        const upload: any = await uploadImage('/profile/gallery/upload', portfolioFile, 1600, 'portfolio')
        if (!upload?.ok) throw new Error(upload?.error || 'No pudimos guardar la foto de tu trabajo.')
        setPortfolioFile(null)
      }
      const doneTemplate = { ...nextTemplate, physical_activation_onboarding: { version: 1, step: 3, status: 'complete', updated_at: new Date().toISOString() } }
      const done: any = await apiPut('/me/profile', { template_data: doneTemplate })
      if (!done?.ok) throw new Error(done?.error || 'Guardamos tu perfil, pero no pudimos cerrar el onboarding. Puedes continuar desde aquí.')
      setTemplateData(doneTemplate)
      navigate('/admin/free', { replace: true })
    } catch (cause: any) {
      setError(cause?.message || 'No pudimos terminar el onboarding. Los datos guardados se conservan.')
    } finally { setBusy(false) }
  }

  const addSocial = () => setSocials(items => [...items, { label: '', url: '' }])
  const updateSocial = (index: number, field: 'label' | 'url', value: string) => setSocials(items => items.map((item, i) => i === index ? { ...item, [field]: value } : item))
  const removeSocial = (index: number) => setSocials(items => items.filter((_, i) => i !== index))

  if (loading) return <main className="min-h-screen bg-[#f7f9fc] flex items-center justify-center"><div className="loading-spinner" /></main>

  const field = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100'
  const label = 'block text-sm font-bold text-slate-800'
  const subheading = step === 1 ? 'Tus datos' : step === 2 ? 'Tu apariencia' : 'Tu actividad'
  const progress = (
    <div className="mb-6 flex gap-2" aria-label={'Paso ' + step + ' de 3'}>
      {[1, 2, 3].map(value => <span key={value} className={'h-1.5 flex-1 rounded-full ' + (step >= value ? 'bg-cyan-500' : 'bg-slate-200')} />)}
    </div>
  )

  return (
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
          <label className={label}>Ubicación <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={address} maxLength={180} onChange={event => setAddress(event.target.value)} placeholder="Sector, ciudad o dirección" /></label>
          <label className={label}>Enlace de ubicación <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={mapUrl} inputMode="url" onChange={event => setMapUrl(event.target.value)} placeholder="maps.google.com/…" /></label>
          <div>
            <p className={label}>Redes sociales <span className="font-medium text-slate-500">(opcional)</span></p>
            <div className="mt-2 space-y-3">
              {socials.map((item, index) => <div key={item.id || index} className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)_auto] gap-2">
                <input aria-label="Red social" className={field + ' mt-0 min-w-0'} value={item.label} onChange={event => updateSocial(index, 'label', event.target.value)} placeholder="Instagram" />
                <input aria-label="Enlace de red social" className={field + ' mt-0'} value={item.url} inputMode="url" onChange={event => updateSocial(index, 'url', event.target.value)} placeholder="instagram.com/usuario" />
                <button type="button" onClick={() => removeSocial(index)} aria-label="Quitar red social" className="rounded-xl border border-slate-200 px-3 text-slate-500">×</button>
              </div>)}
              <button type="button" onClick={addSocial} className="rounded-xl border border-dashed border-slate-300 px-3 py-2 text-sm font-bold text-slate-700">+ Agregar red</button>
            </div>
          </div>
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
          <label className={label}>Foto o logo de perfil<input className={field} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={event => setAvatarFile(event.target.files?.[0] || null)} /><span className="mt-1 block text-xs font-medium text-slate-500">{avatarFile?.name || (profile.avatar_url ? 'Ya tienes una imagen; puedes reemplazarla.' : 'Puedes agregarla después.')}</span></label>
          <label className={label}>Portada<input className={field} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setHeroFile(event.target.files?.[0] || null)} /><span className="mt-1 block text-xs font-medium text-slate-500">{heroFile?.name || (profile.hero_url ? 'Ya tienes una portada; puedes reemplazarla.' : 'Puedes agregarla después.')}</span></label>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(1)} disabled={busy} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-extrabold text-slate-700">Volver</button>
            <button type="button" onClick={saveStepTwo} disabled={busy} className="rounded-2xl bg-slate-950 px-4 py-4 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Guardando…' : 'Continuar'}</button>
          </div>
        </div>}

        {step === 3 && <div className="mt-6 space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className={label}>Actividad principal
            <select className={field} value={category} onChange={event => { setCategory(event.target.value); setSubcategory('') }}>
              <option value="">Selecciona una categoría</option>
              {FREE_PROFILE_CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          {subcategories.length > 0 && <label className={label}>¿Qué opción te describe mejor?
            <select className={field} value={subcategory} onChange={event => setSubcategory(event.target.value)}>
              <option value="">Selecciona una opción</option>
              {subcategories.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>}
          <label className={label}>Servicio o trabajo destacado <span className="font-medium text-slate-500">(opcional)</span><input className={field} value={serviceTitle} maxLength={120} onChange={event => setServiceTitle(event.target.value)} placeholder="Ej.: Consultoría personalizada" /></label>
          <label className={label}>Descripción breve <span className="font-medium text-slate-500">(opcional)</span><textarea className={field + ' min-h-24'} value={serviceDescription} maxLength={500} onChange={event => setServiceDescription(event.target.value)} placeholder="Explica en una frase qué ofreces." /></label>
          <label className={label}>Foto de trabajo o servicio <span className="font-medium text-slate-500">(opcional)</span><input className={field} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={event => setPortfolioFile(event.target.files?.[0] || null)} /><span className="mt-1 block text-xs font-medium text-slate-500">{portfolioFile?.name || 'La foto se agregará a tu portafolio.'}</span></label>
          <p className="rounded-xl bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">Tu perfil se conservará como borrador privado. Lo revisarás y publicarás desde el panel cuando esté listo.</p>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(2)} disabled={busy} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm font-extrabold text-slate-700">Volver</button>
            <button type="button" onClick={finishOnboarding} disabled={busy} className="rounded-2xl bg-slate-950 px-4 py-4 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Guardando…' : 'Terminar y revisar'}</button>
          </div>
        </div>}

        <p className="mt-5 text-center text-xs leading-5 text-slate-500">No se publicará nada automáticamente. Puedes completar o cambiar estos datos desde el panel.</p>
      </section>
    </main>
  )
}
