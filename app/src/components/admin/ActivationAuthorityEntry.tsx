import { useParams } from 'react-router-dom'
import ScanActivationEntry from './ScanActivationEntry'
import TeamActivationAuthorityGate from './TeamActivationAuthorityGate'

const TEAM_CODE_KEY = 'kawvo_team_join_code'
const SCAN_PUBLIC_CODE_KEY = 'kawvo_scan_public_code'

/**
 * Single authority gate for physical-product activation.
 * A validated Team context must never fall through to independent scan-to-claim.
 */
export default function ActivationAuthorityEntry() {
  const { publicCode = '' } = useParams()
  const routeCode = publicCode.trim().toUpperCase()
  const productCode = routeCode
  // Keep the product and Team pair in one storage. Never combine two old contexts.
  const teamCode = [sessionStorage,localStorage].map(storage=>{
    const product=String(storage.getItem(SCAN_PUBLIC_CODE_KEY)||'').trim().toUpperCase()
    const team=String(storage.getItem(TEAM_CODE_KEY)||'').trim().toUpperCase()
    return product===productCode&&/^TEAM-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(team)?team:''
  }).find(Boolean)||''
  const hasTeamContext = /^[A-Z2-9]{8,24}$/.test(productCode) && Boolean(teamCode)

  if (hasTeamContext) {
    return <TeamActivationAuthorityGate publicCode={productCode} teamCode={teamCode} />
  }
  return <ScanActivationEntry />
}
