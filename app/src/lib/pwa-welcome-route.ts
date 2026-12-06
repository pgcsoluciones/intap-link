// UI routing only: the authenticated home-route response remains authoritative.
// Unknown plans, selectors, onboarding and medical/legacy Pro stay on their existing path.
export type PwaWelcomeRoute = {
  route: string
  public_route: string | null
  agenda_route: string | null
}
export function resolvePwaWelcomeRoute(home: any): PwaWelcomeRoute | null {
  if (!home || home.multiple_profiles || home.choices) return null
  const {kind, route, plan_id, profile_id} = home
  const free = kind === 'free' && route === '/admin/free' && plan_id === 'free'
  const plus = kind === 'paid' && route === '/admin' && plan_id === 'basic'
  const sponsored = kind === 'sponsored' && route === '/admin/sponsored' && home.role === 'beneficiary' && Boolean(profile_id)
  const sponsor = kind === 'sponsor' && route === '/admin/sponsor' && Boolean(profile_id)
  if (!free && !plus && !sponsored && !sponsor) return null
  // Only accept the relative path shape of this server-resolved presentation.
  const publicRoute = typeof home.public_route === 'string' ? home.public_route : ''
  const publicPattern = free || plus ? /^\/[a-zA-Z0-9_-]+$/ : /^\/p\/[a-zA-Z0-9_-]+$/
  const expectedAgenda = free ? '/admin/free/agenda' : sponsored ? '/admin/sponsored/agenda' : sponsor ? '/admin/sponsored/agenda?scope=master' : null
  return {
    route,
    public_route: publicPattern.test(publicRoute) ? publicRoute : null,
    agenda_route: expectedAgenda && home.agenda_route === expectedAgenda ? expectedAgenda : null,
  }
}
