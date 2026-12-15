type CommercialProduct = 'kawlink' | 'kawmed' | 'kawmed_master'
type GateEnv = { DB: D1Database; COMMERCIAL_GATE_ENFORCED?: string }

const inventory = {
  kawlink: 'kawlink_commercial_inventory',
  kawmed: 'kawmed_code_commercial_inventory',
  kawmed_master: 'kawmed_master_commercial_inventory',
}

export const commercialBlock = {
  ok: false,
  code: 'commercial_enablement_required',
  error: 'Este dispositivo aún no está habilitado para entrega. Contacta a quien te lo proporcionó.',
}

export async function commerciallyBlocked(
  env: GateEnv, product: CommercialProduct, value: string, field: 'id' | 'code', allowLinked = false,
) {
  if (env.COMMERCIAL_GATE_ENFORCED !== '1') return false
  const row = await env.DB.prepare(
    `SELECT commercial_state FROM ${inventory[product]} WHERE ${field}=?`,
  ).bind(value).first<{ commercial_state: string }>()
  const state = row?.commercial_state
  return state !== 'legacy' && state !== 'enabled' && !(allowLinked && state === 'linked')
}

// Run before any association writes within the existing atomic batch.
export function commercialClaimGuard(env: GateEnv, product: CommercialProduct, id: string, allowLinked = false) {
  if (env.COMMERCIAL_GATE_ENFORCED !== '1') return []
  return [env.DB.prepare(`SELECT CASE WHEN EXISTS (
    SELECT 1 FROM ${inventory[product]} WHERE id=?
      AND (commercial_state IN ('legacy','enabled') OR (?=1 AND commercial_state='linked'))
  ) THEN 1 ELSE json('COMMERCIAL_ENABLEMENT_REQUIRED') END`).bind(id, Number(allowLinked))]
}
