/**
 * Tienda — autoridad de precios del servidor (lib/pricing.ts).
 *
 * Verifica que el backend nunca confía en lo que envía el navegador: precios,
 * subtotales y total se resuelven siempre contra la base de datos, y las
 * cantidades y productos inválidos se rechazan antes de llegar a Stripe.
 */

const cookiesTable = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Choco Crosti", price: 3.5, image_url: null, image_urls: [], is_visible: true },
  { id: "22222222-2222-2222-2222-222222222222", name: "Red Velvet", price: 4, image_url: null, image_urls: [], is_visible: true },
  { id: "33333333-3333-3333-3333-333333333333", name: "Oculta", price: 9, image_url: null, image_urls: [], is_visible: false },
]

const boxesTable = [
  { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Caja 6", price: 18.9, image_url: null, is_visible: true },
]

jest.mock("@/lib/supabase/public", () => ({
  createPublicClient: () => ({
    from: (table: string) => ({
      select: () => ({
        in: (_column: string, ids: string[]) => {
          const rows = table === "cookies" ? cookiesTable : boxesTable
          return Promise.resolve({ data: rows.filter((row) => ids.includes(row.id)), error: null })
        },
      }),
    }),
  }),
}))

import { resolveCartPricing, PricingError, centsToEuros } from "@/lib/pricing"

const COOKIE_A = cookiesTable[0].id
const COOKIE_B = cookiesTable[1].id
const HIDDEN = cookiesTable[2].id
const BOX = `box-${boxesTable[0].id}`

describe("resolveCartPricing — precios reales desde la base de datos", () => {
  it("calcula subtotales y total con el precio de la base de datos", async () => {
    const result = await resolveCartPricing([
      { id: COOKIE_A, quantity: 2 },
      { id: COOKIE_B, quantity: 1 },
    ])

    expect(result.lines).toHaveLength(2)
    expect(result.lines[0].unitPriceCents).toBe(350)
    expect(result.lines[0].subtotalCents).toBe(700)
    expect(result.totalCents).toBe(1100)
    expect(centsToEuros(result.totalCents)).toBe(11)
  })

  it("ignora por completo el precio enviado desde el frontend", async () => {
    const manipulated = await resolveCartPricing([
      { id: COOKIE_A, quantity: 1, price: 0.01, name: "Gratis total", total_amount: 0.01 } as any,
    ])

    expect(manipulated.lines[0].unitPriceCents).toBe(350)
    expect(manipulated.lines[0].name).toBe("Choco Crosti")
    expect(manipulated.totalCents).toBe(350)
  })

  it("resuelve el precio de las cajas desde cookie_boxes", async () => {
    const result = await resolveCartPricing([{ id: BOX, quantity: 2 }])

    expect(result.lines[0].kind).toBe("box")
    expect(result.lines[0].unitPriceCents).toBe(1890)
    expect(result.totalCents).toBe(3780)
  })

  it("aplica el precio del pack según su tamaño y valida su composición", async () => {
    const result = await resolveCartPricing([
      {
        id: "pack-6-1730000000000",
        quantity: 1,
        packCookies: [
          { cookieId: COOKIE_A, cookieName: "Choco Crosti", quantity: 4 },
          { cookieId: COOKIE_B, cookieName: "Red Velvet", quantity: 2 },
        ],
      },
    ])

    expect(result.lines[0].kind).toBe("pack")
    expect(result.lines[0].unitPriceCents).toBe(1800)
  })
})

describe("resolveCartPricing — rechazos", () => {
  const expectCode = async (items: unknown, code: string) => {
    await expect(resolveCartPricing(items)).rejects.toMatchObject({ code })
  }

  it("rechaza un carrito vacío", () => expectCode([], "EMPTY_CART"))

  it("rechaza cantidades no enteras", () =>
    expectCode([{ id: COOKIE_A, quantity: 1.5 }], "INVALID_QUANTITY"))

  it("rechaza cantidades negativas o cero", async () => {
    await expectCode([{ id: COOKIE_A, quantity: 0 }], "INVALID_QUANTITY")
    await expectCode([{ id: COOKIE_A, quantity: -3 }], "INVALID_QUANTITY")
  })

  it("rechaza cantidades desorbitadas", () =>
    expectCode([{ id: COOKIE_A, quantity: 10_000 }], "INVALID_QUANTITY"))

  it("rechaza productos inexistentes", () =>
    expectCode([{ id: "99999999-9999-9999-9999-999999999999", quantity: 1 }], "PRODUCT_NOT_FOUND"))

  it("rechaza productos ocultos en la tienda", () =>
    expectCode([{ id: HIDDEN, quantity: 1 }], "PRODUCT_NOT_FOUND"))

  it("rechaza un pack cuya composición no suma el tamaño", () =>
    expectCode(
      [
        {
          id: "pack-6-1730000000000",
          quantity: 1,
          packCookies: [{ cookieId: COOKIE_A, cookieName: "Choco Crosti", quantity: 2 }],
        },
      ],
      "INVALID_PACK",
    ))

  it("rechaza un tamaño de pack inexistente", () =>
    expectCode([{ id: "pack-7-1730000000000", quantity: 1, packCookies: [] }], "INVALID_PACK"))

  it("rechaza carritos con demasiadas líneas", () =>
    expectCode(
      Array.from({ length: 51 }, () => ({ id: COOKIE_A, quantity: 1 })),
      "TOO_MANY_LINES",
    ))

  it("lanza PricingError, no un error genérico", async () => {
    await expect(resolveCartPricing([])).rejects.toBeInstanceOf(PricingError)
  })
})
