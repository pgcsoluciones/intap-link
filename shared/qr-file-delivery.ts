/** Shared browser QR file delivery. No data: navigation and no implicit sharing. */
export function qrPngBlob(png:string):Blob {
  const prefix='data:image/png;base64,'
  if(!png.startsWith(prefix))throw new Error('Invalid PNG data')
  const binary=atob(png.slice(prefix.length))
  const bytes=new Uint8Array(binary.length)
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
  return new Blob([bytes],{type:'image/png'})
}
export function downloadQrPng(png:string,filename:string):void {
  downloadObjectUrl(URL.createObjectURL(qrPngBlob(png)),filename)
}
export function downloadQrFile(file:Blob,filename:string):void {
  downloadObjectUrl(URL.createObjectURL(file),filename)
}
function downloadObjectUrl(url:string,filename:string):void {
  const link=document.createElement('a')
  try {
    link.href=url
    link.download=filename
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    // Safari may consume the object URL after the click returns.
    setTimeout(()=>URL.revokeObjectURL(url),60000)
  }
}
export async function shareQrPng(png:string,filename:string,title:string):Promise<void> {
  const file=new File([qrPngBlob(png)],filename,{type:'image/png'})
  if(navigator.share&&navigator.canShare?.({files:[file]})){
    try {await navigator.share({files:[file],title});return}
    catch(error){if(error instanceof Error&&error.name==='AbortError')return;throw error}
  }
  downloadQrPng(png,filename)
}
