import { activatorAccessPath } from '../../../../shared/commercial-activator-access'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import ArtifactLinkResolver from '../ArtifactLinkResolver'

function appOrigin(){
  const host=window.location.hostname.toLowerCase()
  if(host==='preview.intaprd.com')return 'https://app.preview.intaprd.com'
  if(host==='intaprd.com'||host==='www.intaprd.com'||host==='link.intaprd.com')return 'https://app.intaprd.com'
  const configured=String(import.meta.env.VITE_APP_URL||'').replace(/\/$/,'')
  return configured||'https://app.intaprd.com'
}

type Status='loading'|'normal'|'sponsored'

export default function SponsoredAwareArtifactResolver(){
  const {publicCode=''}=useParams();const code=publicCode.trim().toUpperCase()
  const [status,setStatus]=useState<Status>('loading');const [payload,setPayload]=useState<any>(null);const [error,setError]=useState('')

  const [canEnable,setCanEnable]=useState(false)
  const [commercialPending,setCommercialPending]=useState(false)
  const [enabled,setEnabled]=useState(false)
  const [busy,setBusy]=useState(false)
  const [actionError,setActionError]=useState('')

  useEffect(() => {
    const controller = new AbortController()
    const request = { credentials: 'include' as const, cache: 'no-store' as const, signal: controller.signal }
    setStatus('loading')
    setError('')
    setPayload(null)
    setCanEnable(false)
    setCommercialPending(false)
    setEnabled(false)
    setActionError('')
    async function inspect() {
      try {
        if (!code) throw new Error('Producto no válido.')
        const response = await fetch(appOrigin() + '/api/v1/public/artifacts/scan/status', {
          ...request, method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_code: code }),
        })
        const result = await response.json()
        if (controller.signal.aborted) return
        if (result.code === 'commercial_enablement_required') {
          setCommercialPending(true)
          const query = new URLSearchParams({ product: 'kawlink', code })
          const authority = await fetch(appOrigin() + '/api/v1/me/commercial-enablement/status?' + query, request)
            .then(res => res.ok ? res.json() : null)
            .catch(() => null)
          if (controller.signal.aborted) return
          setCanEnable(authority?.data?.can_enable === true)
        }
        if (!response.ok || !result.ok) {
          setError(result.error || 'No pudimos comprobar este producto.')
          setStatus('sponsored')
          return
        }
        if (!String(result.state || '').startsWith('sponsored_')) {
          setStatus('normal')
          return
        }
        setPayload(result)
        setStatus('sponsored')
      } catch (cause) {
        if (controller.signal.aborted) return
        setError(cause instanceof Error && !code ? cause.message : 'No pudimos conectar con Kawvo.')
        setStatus('sponsored')
      }
    }
    void inspect()
    return () => controller.abort()
  }, [code])

  async function enable() {
    if (!window.confirm('¿Habilitar este dispositivo para venta?')) return
    setBusy(true)
    setActionError('')
    try {
      const response = await fetch(appOrigin() + '/api/v1/me/commercial-enablement/enable', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: 'kawlink', code }),
      })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || 'No se pudo habilitar el dispositivo.')
      setEnabled(true)
      setCanEnable(false)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'No se pudo habilitar el dispositivo.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(()=>{
    if(status!=='sponsored'||!payload)return
    if(payload.state==='sponsored_master_public'&&payload.next_url){window.location.replace(payload.next_url);return}
    if(payload.state==='sponsored_draft_owner'&&payload.next_url){/* owner chooses button below */}
  },[status,payload])

  if(status==='loading'||(status==='sponsored'&&payload?.state==='sponsored_master_public'))return <main style={{minHeight:'100vh',background:'#fff'}}/>
  if(status==='normal')return <ArtifactLinkResolver/>

  const sponsor=payload?.sponsor||{}
  const card:React.CSSProperties={width:'100%',maxWidth:430,background:'#fff',border:'1px solid #e2e8f0',borderRadius:28,padding:28,textAlign:'center',boxShadow:'0 18px 55px rgba(15,23,42,.08)'}
  const primary:React.CSSProperties={width:'100%',border:0,borderRadius:16,padding:'15px 18px',background:'#0f172a',color:'#fff',fontSize:14,fontWeight:800,cursor:'pointer'}
  const secondary:React.CSSProperties={...primary,marginTop:10,background:'#fff',color:'#475569',border:'1px solid #e2e8f0'}

  const go=(url?:string)=>{if(url)window.location.assign(url)}
  return <main style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24,background:'#f7f9fc',fontFamily:'Inter,system-ui,sans-serif'}}><section style={card}>
    {sponsor.logo_url?<img src={sponsor.logo_url} alt={sponsor.name||'Patrocinador'} style={{display:'block',maxWidth:180,maxHeight:70,objectFit:'contain',margin:'0 auto 18px'}}/>:<div style={{fontSize:12,fontWeight:900,letterSpacing:2,color:'#0891b2'}}>KAWVO LINK</div>}
    {enabled ? <p role="status">Dispositivo habilitado para venta. El comprador ya puede usar este mismo enlace.</p> :
    canEnable ? <><h1 style={{fontSize:25}}>Habilitar para venta</h1><p>Código <strong>{code}</strong></p>
      <button type="button" disabled={busy} onClick={()=>void enable()} style={primary}>{busy?'Habilitando…':'Habilitar para venta'}</button>
      {actionError && <p role="alert">{actionError}</p>}</> :
    error?<><h1 style={{fontSize:25,margin:'14px 0 8px'}}>{commercialPending ? 'Dispositivo pendiente' : 'No pudimos continuar'}</h1><p style={{color:'#64748b',lineHeight:1.6}}>{error}</p>{commercialPending && activatorAccessPath('kawlink', code) &&
      <a href={appOrigin() + activatorAccessPath('kawlink', code)} style={{fontSize:12,color:'#475569',textDecoration:'underline'}}>Activar</a>}</>:
    payload?.state==='sponsored_pending_activation'?<><div style={{width:52,height:52,borderRadius:'50%',background:'#ecfeff',color:'#0891b2',display:'grid',placeItems:'center',margin:'4px auto 16px',fontSize:24,fontWeight:900}}>✓</div><h1 style={{fontSize:27,margin:'0 0 8px'}}>Impulsamos tu crecimiento digital</h1><p style={{color:'#64748b',lineHeight:1.6,margin:'0 0 20px'}}>{payload.message||`${sponsor.name||'Nuestro patrocinador'} te invita a activar tu presentación digital.`}</p><div style={{margin:'0 0 18px',padding:14,borderRadius:16,background:'#f8fafc',textAlign:'left'}}><div style={{fontSize:11,fontWeight:800,color:'#64748b',textTransform:'uppercase'}}>Número físico del producto</div><div style={{marginTop:5,fontSize:18,fontWeight:900,color:'#0f172a'}}>{payload.artifact?.display_code||'No disponible en el registro'}</div></div><button type="button" onClick={()=>go(payload.next_url)} style={primary}>Activar ahora mi llavero</button><p style={{margin:'14px 0 0',fontSize:12,color:'#94a3b8'}}>Tu presentación patrocinada será permanente y podrás personalizar tus datos.</p></>:
    payload?.state==='sponsored_sponsor_inspection'?<><div style={{width:52,height:52,borderRadius:'50%',background:'#ecfeff',color:'#0891b2',display:'grid',placeItems:'center',margin:'4px auto 16px',fontSize:22,fontWeight:900}}>i</div><h1 style={{fontSize:26,margin:'0 0 8px'}}>Este producto es de tu patrocinio</h1><p style={{color:'#64748b',lineHeight:1.6}}>{payload.message}</p><div style={{margin:'16px 0',padding:14,borderRadius:16,background:'#f8fafc',fontWeight:900}}>Código {code}</div><button type="button" onClick={()=>go(payload.manage_url)} style={primary}>Ver en mi panel</button><p style={{margin:'12px 0 0',fontSize:12,color:'#94a3b8'}}>Esta consulta es solo informativa. El producto no ha sido activado ni reclamado.</p></>:
    payload?.state==='sponsored_master'?<><h1 style={{fontSize:26,margin:'8px 0'}}>Llavero Master</h1><p style={{color:'#64748b',lineHeight:1.6}}>{payload.message}</p><div style={{margin:'16px 0',padding:14,borderRadius:16,background:'#f8fafc',fontWeight:900}}>Código {code}</div><button type="button" onClick={()=>go(payload.manage_url)} style={primary}>Abrir panel de patrocinio</button></>:
    payload?.state==='sponsored_master_login'?<><h1 style={{fontSize:26,margin:'8px 0'}}>Llavero Master</h1><p style={{color:'#64748b',lineHeight:1.6}}>{payload.message}</p><div style={{margin:'16px 0',padding:14,borderRadius:16,background:'#f8fafc',fontWeight:900}}>Código {code}</div><button type="button" onClick={()=>go(payload.login_url)} style={primary}>Iniciar sesión como patrocinador</button></>:
    payload?.state==='sponsored_draft_owner'?<><h1 style={{fontSize:26,margin:'8px 0'}}>Tu presentación está en construcción</h1><p style={{color:'#64748b',lineHeight:1.6}}>Personaliza tu presentación y coloca tus datos reales antes de publicarla.</p><button type="button" onClick={()=>go(payload.next_url)} style={primary}>Seguir configurando</button></>:
    payload?.state==='sponsored_draft'?<><h1 style={{fontSize:26,margin:'8px 0'}}>Presentación en construcción</h1><p style={{color:'#64748b',lineHeight:1.6}}>Este perfil todavía no está publicado.</p><button type="button" onClick={()=>go(payload.login_url)} style={primary}>Soy dueño de este perfil</button></>:
    <><h1 style={{fontSize:25,margin:'8px 0'}}>Producto patrocinado</h1><p style={{color:'#64748b',lineHeight:1.6}}>{payload?.message||'Este producto no está disponible en este momento.'}</p>{payload?.login_url&&<button type="button" onClick={()=>go(payload.login_url)} style={secondary}>Iniciar sesión</button>}</>}
    <div style={{marginTop:24,fontSize:11,color:'#94a3b8'}}>Desarrollado por <strong style={{color:'#0891b2'}}>KawLink</strong></div>
  </section></main>
}
