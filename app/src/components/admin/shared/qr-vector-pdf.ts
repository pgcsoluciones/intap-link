/** A 50 mm print page, with four white modules around the QR matrix. */
export async function qrVectorPdf(url: string): Promise<Blob> {
  const { create } = await import('qrcode')
  const { modules } = create(url, { errorCorrectionLevel: 'H' })
  const margin = 4
  const side = modules.size + 2 * margin
  const pageSize = 141.7323 // 50 mm in PDF points.
  const scale = (pageSize / side).toFixed(9)
  const commands = [`q\n${scale} 0 0 ${scale} 0 0 cm`, `1 g\n0 0 ${side} ${side} re f`, '0 g']

  for (let row = 0; row < modules.size; row++) {
    let col = 0
    while (col < modules.size) {
      if (!modules.get(row, col)) {
        col++
        continue
      }
      const start = col
      while (col < modules.size && modules.get(row, col)) col++
      commands.push(`${margin + start} ${side - margin - row - 1} ${col - start} 1 re`)
    }
  }
  const stream = [...commands, 'f', 'Q', ''].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageSize} ${pageSize}] /Resources << >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ]

  // The PDF serialization is ASCII, so character offsets are byte offsets.
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Blob([pdf], { type: 'application/pdf' })
}
