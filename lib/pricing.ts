/**
 * Autoridad de precios del lado servidor.
 *
 * NUNCA se confía en el precio ni en el total que envía el navegador: el
 * frontend sólo manda `{ id, quantity }` (y, para packs, la composición de
 * galletas elegida). Aquí se resuelven los precios reales contra la base de
 * datos y se calculan subtotales y total.
 *
 * Este módulo sólo debe importarse desde código de servidor (route handlers).
 */
import { createPublicClient } from "@/lib/supabase/public"
import { findPackBySize } from "@/lib/packs"

/** Máximo de líneas distintas admitidas en un pedido. */
export const MAX_CART_LINES = 50
/** Máximo de unidades por línea. */
export const MAX_LINE_QUANTITY = 99

export type PackCookie = {
  cookieId: string
  cookieName: string
  quantity: number
}

/** Lo único que el frontend puede enviar sobre un producto. */
export type CartLineInput = {
  id: string
  quantity: number
  packCookies?: PackCookie[] | null
}

export type PricedLine = {
  /** Identificador tal y como viaja en el carrito (`<uuid>`, `box-<uuid>`, `pack-6-…`). */
  id: string
  kind: "cookie" | "box" | "pack"
  name: string
  /** Precio unitario en céntimos, resuelto en el servidor. */
  unitPriceCents: number
  quantity: number
  subtotalCents: number
  imageUrl: string | null
  packCookies: PackCookie[] | null
}

export type PricingResult = {
  lines: PricedLine[]
  subtotalCents: number
  /** Total a cobrar (hoy = subtotal; aquí se aplicarían descuentos o envío). */
  totalCents: number
}

export type PricingErrorCode =
  | "EMPTY_CART"
  | "TOO_MANY_LINES"
  | "INVALID_QUANTITY"
  | "INVALID_PRODUCT"
  | "PRODUCT_NOT_FOUND"
  | "INVALID_PACK"
  | "DB_ERROR"

export class PricingError extends Error {
  code: PricingErrorCode

  constructor(code: PricingErrorCode, message: string) {
    super(message)
    this.name = "PricingError"
    this.code = code
  }
}

export function centsToEuros(cents: number): number {
  return Math.round(cents) / 100
}

function toCents(price: unknown, label: string): number {
  const value = typeof price === "string" ? Number.parseFloat(price) : (price as number)
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new PricingError("INVALID_PRODUCT", `El producto "${label}" no tiene un precio válido`)
  }
  return Math.round(value * 100)
}

function firstImage(row: { image_url?: string | null; image_urls?: unknown }): string | null {
  const urls = Array.isArray(row.image_urls) ? (row.image_urls as string[]) : []
  const candidate = urls.find((u) => typeof u === "string" && u.length > 0) ?? row.image_url ?? null
  if (!candidate || typeof candidate !== "string") return null
  // Las data-URIs no sirven para Stripe ni para los emails.
  return candidate.startsWith("data:") ? null : candidate
}

type Classified =
  | { kind: "cookie"; input: CartLineInput; ref: string }
  | { kind: "box"; input: CartLineInput; ref: string }
  | { kind: "pack"; input: CartLineInput; size: number }

function classify(input: CartLineInput): Classified {
  const id = input.id

  if (id.startsWith("box-")) {
    const ref = id.slice("box-".length)
    if (!ref) throw new PricingError("INVALID_PRODUCT", "Identificador de caja inválido")
    return { kind: "box", input, ref }
  }

  if (id.startsWith("pack-")) {
    // Formato: pack-<size>-<timestamp>
    const size = Number.parseInt(id.split("-")[1] ?? "", 10)
    if (!Number.isInteger(size)) throw new PricingError("INVALID_PACK", "Identificador de pack inválido")
    return { kind: "pack", input, size }
  }

  return { kind: "cookie", input, ref: id }
}

function validateQuantity(input: CartLineInput) {
  const q = input.quantity
  if (!Number.isInteger(q) || q < 1 || q > MAX_LINE_QUANTITY) {
    throw new PricingError(
      "INVALID_QUANTITY",
      `Cantidad inválida para el producto ${input.id} (debe ser un entero entre 1 y ${MAX_LINE_QUANTITY})`,
    )
  }
}

/**
 * Resuelve los precios reales de un carrito contra la base de datos.
 * Lanza `PricingError` ante cualquier producto inexistente, oculto,
 * sin precio válido o con cantidades manipuladas.
 */
export async function resolveCartPricing(rawItems: unknown): Promise<PricingResult> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new PricingError("EMPTY_CART", "El carrito está vacío")
  }
  if (rawItems.length > MAX_CART_LINES) {
    throw new PricingError("TOO_MANY_LINES", "Demasiados productos en el pedido")
  }

  const items: CartLineInput[] = rawItems.map((item: any) => {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) {
      throw new PricingError("INVALID_PRODUCT", "Producto inválido en el carrito")
    }
    return {
      id: item.id.trim(),
      quantity: typeof item.quantity === "number" ? item.quantity : Number.NaN,
      packCookies: Array.isArray(item.packCookies) ? item.packCookies : null,
    }
  })

  items.forEach(validateQuantity)

  const classified = items.map(classify)

  const cookieIds = [...new Set(classified.filter((c) => c.kind === "cookie").map((c) => (c as any).ref))]
  const boxIds = [...new Set(classified.filter((c) => c.kind === "box").map((c) => (c as any).ref))]

  const supabase = createPublicClient()

  const [cookiesRes, boxesRes] = await Promise.all([
    cookieIds.length
      ? supabase.from("cookies").select("id, name, price, image_url, image_urls, is_visible").in("id", cookieIds)
      : Promise.resolve({ data: [], error: null } as any),
    boxIds.length
      ? supabase.from("cookie_boxes").select("id, name, price, image_url, is_visible").in("id", boxIds)
      : Promise.resolve({ data: [], error: null } as any),
  ])

  if (cookiesRes.error || boxesRes.error) {
    console.error("[pricing] Error consultando productos:", cookiesRes.error ?? boxesRes.error)
    throw new PricingError("DB_ERROR", "No se pudieron consultar los productos")
  }

  const cookieById = new Map<string, any>((cookiesRes.data ?? []).map((c: any) => [String(c.id), c]))
  const boxById = new Map<string, any>((boxesRes.data ?? []).map((b: any) => [String(b.id), b]))

  const lines: PricedLine[] = classified.map((entry) => {
    const { input } = entry

    if (entry.kind === "cookie") {
      const cookie = cookieById.get(entry.ref)
      if (!cookie || cookie.is_visible === false) {
        throw new PricingError("PRODUCT_NOT_FOUND", `El producto ${input.id} ya no está disponible`)
      }
      const unitPriceCents = toCents(cookie.price, cookie.name)
      return {
        id: input.id,
        kind: "cookie",
        name: cookie.name,
        unitPriceCents,
        quantity: input.quantity,
        subtotalCents: unitPriceCents * input.quantity,
        imageUrl: firstImage(cookie),
        packCookies: null,
      }
    }

    if (entry.kind === "box") {
      const box = boxById.get(entry.ref)
      if (!box || box.is_visible === false) {
        throw new PricingError("PRODUCT_NOT_FOUND", `La caja ${input.id} ya no está disponible`)
      }
      const unitPriceCents = toCents(box.price, box.name)
      return {
        id: input.id,
        kind: "box",
        name: box.name,
        unitPriceCents,
        quantity: input.quantity,
        subtotalCents: unitPriceCents * input.quantity,
        imageUrl: firstImage(box),
        packCookies: null,
      }
    }

    // Pack personalizado: el precio lo fija el tamaño, no el navegador.
    const pack = findPackBySize(entry.size)
    if (!pack) {
      throw new PricingError("INVALID_PACK", `No existe un pack de ${entry.size} galletas`)
    }

    const packCookies = (input.packCookies ?? []).filter(
      (pc) => pc && typeof pc.cookieId === "string" && Number.isInteger(pc.quantity) && pc.quantity > 0,
    )
    const selected = packCookies.reduce((sum, pc) => sum + pc.quantity, 0)
    if (selected !== pack.size) {
      throw new PricingError("INVALID_PACK", `El pack debe contener exactamente ${pack.size} galletas`)
    }

    const unitPriceCents = toCents(pack.price, `Pack de ${pack.size}`)
    return {
      id: input.id,
      kind: "pack",
      name: `Pack Personalizado (${pack.size} galletas)`,
      unitPriceCents,
      quantity: input.quantity,
      subtotalCents: unitPriceCents * input.quantity,
      imageUrl: null,
      packCookies,
    }
  })

  const subtotalCents = lines.reduce((sum, line) => sum + line.subtotalCents, 0)

  // Punto único donde aplicar descuentos o gastos de envío en el futuro.
  const totalCents = subtotalCents

  if (totalCents <= 0) {
    throw new PricingError("INVALID_PRODUCT", "El total del pedido no es válido")
  }

  return { lines, subtotalCents, totalCents }
}
