import type { Plugin } from 'vite'

// Isolated build variant. No new host is accepted by a normal Preview or Production build.
export const QA_HOST = 'kawvo-p0-qa.fliaprince.workers.dev'
export const QA_ORIGIN = 'https://' + QA_HOST
export function qaPreviewOrigin(mode: string, configured?: string): string | null {
  if (!configured) return null
  if (mode !== 'preview' || configured !== QA_ORIGIN) throw new Error('Invalid isolated QA build target')
  return QA_ORIGIN
}
export function qaPreviewPlugin(): Plugin {
  return {
    name: 'kawvo-isolated-qa-origin',
    enforce: 'pre',
    transform(code, rawId) {
      const id = rawId.split('?')[0].replace(/\\/g, '/')
      if (id.includes('/node_modules/') || !/\.[cm]?[jt]sx?$/.test(id) ||
          !/(?:\/app\/src\/|\/web\/src\/|\/shared\/)/.test(id)) return null
      // Only this QA build substitutes canonical Kawvo endpoints. No runtime alias or DNS spoofing.
      let next = code.replace(/https:\/\/(?:[a-z0-9-]+\.)*intaprd\.com(?![a-z0-9.-])/gi, QA_ORIGIN)
        .replace(/https:\/\/link\.avanxy\.com(?![a-z0-9.-])/gi, QA_ORIGIN)
        .replace(/https:\/\/intap-api(?:-preview)?\.fliaprince\.workers\.dev(?![a-z0-9.-])/gi, QA_ORIGIN)
        .replace(/(['"])app\.preview\.intaprd\.com\1/g, '$1' + QA_HOST + '$1')
        .replace(/(['"])preview\.intaprd\.com\1/g, '$1' + QA_HOST + '$1')
      // The dedicated QA frontdoor serves App and Web at one HTTPS origin.
      // Preserve both activation path shapes without changing the real parser source.
      if (id.endsWith('/app/src/lib/activation-link.ts')) {
        const before = "const physicalPath=physicalWeb?u.pathname.match(/^\\/l\\/([A-Z2-9]{8,24})\\/?$/i):isApp?u.pathname.match(/^\\/activate-product\\/([A-Z2-9]{8,24})\\/?$/i):null"
        const after = "const physicalPath=(physicalWeb?u.pathname.match(/^\\/l\\/([A-Z2-9]{8,24})\\/?$/i):null)||(isApp?u.pathname.match(/^\\/activate-product\\/([A-Z2-9]{8,24})\\/?$/i):null)"
        if (!next.includes(before)) throw new Error('QA activation parser anchor changed')
        next = next.replace(before, after)
      }
      return next === code ? null : { code: next, map: null }
    }
  }
}
export function qaDefines(origin: string) {
  return Object.fromEntries(['VITE_API_URL','VITE_API_BASE_URL','VITE_APP_URL','VITE_WEB_URL','VITE_PUBLIC_ORIGIN']
    .map(key => ['import.meta.env.' + key, JSON.stringify(origin)]))
}
