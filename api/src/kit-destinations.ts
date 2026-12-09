// KAW-KIT-001: physical identity is independent of destination.
export const KIT_DESTINATIONS = ['profile', 'banks', 'reviews'] as const
export type KitDestination = typeof KIT_DESTINATIONS[number]

export function isKitDestination(value: unknown): value is KitDestination {
  return typeof value === 'string' && KIT_DESTINATIONS.some(destination => destination === value)
}

export function kitRedirectPath(slug: string, destination: KitDestination): string {
  if (!slug.trim()) throw new Error('Missing profile slug')
  const path = '/' + encodeURIComponent(slug)
  switch (destination) {
    case 'profile': return path
    case 'banks': return path + '?share=bancos#bancos'
    case 'reviews': return path + '?src=reviews-qr#resenas'
    default: throw new Error('Invalid kit destination')
  }
}


// KIT-R01: los enlaces complementarios comparten la identidad
// del producto principal. No son credenciales de activacion.
export function parseKitPublicCode(value: string): {
  publicCode: string
  destination: 'banks' | 'reviews' | null
} | null {
  const normalized = value.trim().toUpperCase()
  const match = /^(?:(BK|RS)-)?([A-Z2-9]{8,24})$/.exec(normalized)
  if (!match) return null
  return {
    publicCode: match[2],
    destination: match[1] === 'BK'
      ? 'banks'
      : match[1] === 'RS'
        ? 'reviews'
        : null,
  }
}

export function kitBaseLinks(publicUrl: string) {
  const url = new URL(publicUrl)
  const code = url.pathname.split('/').pop() || ''
  if (!/^[A-Z2-9]{8,24}$/.test(code)) {
    throw new Error('Invalid principal artifact code')
  }
  const base = url.origin + '/l/'
  return {
    principal: base + code,
    banks: base + 'bk-' + code,
    reviews: base + 'rs-' + code,
  }
}
