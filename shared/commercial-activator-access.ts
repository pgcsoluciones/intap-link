const codePatterns = {
  kawlink: /^[A-Z2-9]{8,24}$/,
  kawmed: /^MED-[A-Z2-9]{3}-[A-Z2-9]{3}$/,
  kawmed_master: /^MEDM-[A-Z2-9]{3}-[A-Z2-9]{3}$/,
}

export type CommercialProduct = keyof typeof codePatterns

export function activatorTarget(product: unknown, code: unknown) {
  if (typeof product !== 'string' || !Object.hasOwn(codePatterns, product) || typeof code !== 'string') return null
  const kind = product as CommercialProduct
  const normalized = code.trim().toUpperCase()
  if (!codePatterns[kind].test(normalized)) return null
  return { product: kind, code: normalized }
}

export function activatorAccessPath(product: unknown, code: unknown) {
  const target = activatorTarget(product, code)
  return target ? '/activadores?' + new URLSearchParams(target).toString() : ''
}
