import { apiPost, apiPut } from '../../../lib/api'
import KawvoPublicationActions from '../shared/KawvoPublicationActions'
import type { FreePublicationReadiness } from './FreeFirstRunGuide'

type Props = {
  published: boolean
  canPublish: boolean
  readyIdentity?: string
  onSaved: (next: boolean) => void
  onIncomplete: (readiness: FreePublicationReadiness) => void
}

export default function FreePublicationActions({ published, canPublish, readyIdentity, onSaved, onIncomplete }: Props) {
  async function change(next: boolean) {
    const result: any = await apiPut('/me/profile', { is_published: next })
    if (result?.ok) {
      onSaved(next)
      if (next) void apiPost('/me/notifications/profile-published', {}).catch(() => undefined)
      return
    }
    if (result?.error === 'profile_incomplete') {
      if (result.readiness) onIncomplete(result.readiness)
      throw new Error(result.message || 'Completa los datos mínimos antes de publicar.')
    }
    throw new Error('No pudimos cambiar el estado de publicación.')
  }

  return <KawvoPublicationActions published={published} canPublish={canPublish} readyIdentity={readyIdentity} onChange={change}/>
}
