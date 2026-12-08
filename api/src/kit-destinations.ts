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
