/**
 * Tamaños y precios de los packs personalizados.
 *
 * Fuente única de verdad: la usan tanto el modal del cliente
 * (`components/pack-builder-modal.tsx`) como el cálculo de precios del
 * servidor (`lib/pricing.ts`), de modo que el precio nunca puede diferir
 * entre lo que ve el cliente y lo que cobra Stripe.
 */
export const PACK_SIZES = [
  { size: 6, price: 18, discount: "10% de ahorro" },
  { size: 12, price: 33, discount: "17% de ahorro" },
  { size: 24, price: 60, discount: "23% de ahorro" },
] as const

export type PackSize = (typeof PACK_SIZES)[number]

export function findPackBySize(size: number): PackSize | undefined {
  return PACK_SIZES.find((p) => p.size === size)
}
