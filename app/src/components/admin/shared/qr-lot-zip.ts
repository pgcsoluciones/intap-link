import { qrVectorPdf } from './qr-vector-pdf'

type LotItem = {
  public_code: string
  display_code?: string | null
  destination?: string
  public_url?: string
  kit_links?: { principal:string;banks:string;reviews:string } | null
}

export function lotQrEntries(items: LotItem[]) {
  const entries: {name:string;url:string}[] = []
  const names = new Set<string>()
  for (const item of items) {
    const publicCode = item.public_code
    const physical = item.display_code || 'sin-codigo-fisico'
    if (!/^[A-Za-z0-9_-]+$/.test(physical) || !/^[A-Za-z0-9_-]+$/.test(publicCode)) throw new Error('Código de lote inválido.')
    const links = item.kit_links ? [
      ['presentacion', item.kit_links.principal],
      ['BK', item.kit_links.banks],
      ['RS', item.kit_links.reviews],
    ] : [[item.destination === 'banks' ? 'BK' : item.destination === 'reviews' ? 'RS' : 'presentacion', item.public_url]]
    for (const [destination, url] of links) {
      const name = `${physical}-${publicCode}-${destination}.pdf`
      if (!url || !/^https:\/\//.test(url) || names.has(name)) throw new Error('El lote contiene enlaces incompletos o duplicados.')
      names.add(name)
      entries.push({name,url})
    }
  }
  if (!entries.length || entries.length > 300) throw new Error('Cantidad de QR del lote inválida.')
  return entries
}

// ZIP STORE (no compression), ASCII names, CRC-32, central directory; no new dependency.
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}
export function zipStored(files: {name:string;data:ArrayBuffer}[]): Blob {
  const parts: BlobPart[] = []
  const directory: ArrayBuffer[] = []
  let offset = 0, directorySize = 0
  for (const file of files) {
    const name = new TextEncoder().encode(file.name)
    const data = new Uint8Array(file.data)
    const crc = crc32(data)
    const local = new ArrayBuffer(30 + name.length)
    const l = new DataView(local)
    l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(12,33,true)
    l.setUint32(14,crc,true); l.setUint32(18,data.length,true); l.setUint32(22,data.length,true)
    l.setUint16(26,name.length,true)
    new Uint8Array(local).set(name,30)
    const central = new ArrayBuffer(46 + name.length)
    const c = new DataView(central)
    c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(14,33,true)
    c.setUint32(16,crc,true); c.setUint32(20,data.length,true); c.setUint32(24,data.length,true)
    c.setUint16(28,name.length,true); c.setUint32(42,offset,true)
    new Uint8Array(central).set(name,46)
    parts.push(local,file.data); directory.push(central)
    offset += local.byteLength + file.data.byteLength
    directorySize += central.byteLength
  }
  const end = new ArrayBuffer(22)
  const e = new DataView(end)
  e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true)
  e.setUint32(12,directorySize,true); e.setUint32(16,offset,true)
  return new Blob([...parts,...directory,end],{type:'application/zip'})
}

export async function buildLotQrZip(items: LotItem[], progress: (done:number,total:number)=>void): Promise<Blob> {
  const entries = lotQrEntries(items)
  const files: {name:string;data:ArrayBuffer}[] = []
  progress(0,entries.length)
  for (const entry of entries) {
    const pdf = await qrVectorPdf(entry.url)
    files.push({name:entry.name,data:await pdf.arrayBuffer()})
    progress(files.length,entries.length)
    // Allow progress to paint even after qrcode is cached.
    if (files.length % 5 === 0) await new Promise<void>(resolve=>setTimeout(resolve,0))
  }
  return zipStored(files)
}
