/**
 * POST /api/checkout — crea el pedido en estado `pending` y su PaymentIntent.
 *
 * El cobro se completa con el Payment Element de Stripe incrustado en
 * `/tienda/pago`, de modo que el formulario de tarjeta vive dentro de Crosti y
 * sigue sus estilos. Los datos de tarjeta los captura Stripe.js: nunca tocan
 * este servidor ni la base de datos.
 *
 * Contrato con el frontend: sólo envía `{ id, quantity }` por producto (más la
 * composición del pack, si lo es). Los precios, subtotales y el total SIEMPRE
 * se calculan aquí contra la base de datos (`lib/pricing.ts`). Cualquier precio
 * o total que llegue en el body se ignora.
 *
 * Responde únicamente con `{ orderId }`. El `client_secret` se pide aparte a
 * `POST /api/checkout/intent`, así la página de pago sobrevive a un refresco.
 */
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { createAdminClient } from "@/lib/supabase/admin"
import { centsToEuros, PricingError, resolveCartPricing } from "@/lib/pricing"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import { STORE_ENABLED } from "@/lib/feature-flags"

export const runtime = "nodejs"

const cartItemSchema = z.object({
  id: z.string().min(1),
  quantity: z.number().int().min(1).max(99),
  packCookies: z
    .array(
      z.object({
        cookieId: z.string().min(1),
        cookieName: z.string().min(1),
        quantity: z.number().int().min(1),
      }),
    )
    .nullish(),
})

const checkoutSchema = z
  .object({
    name: z.string().trim().min(2, "El nombre es obligatorio").max(120),
    email: z.string().trim().email("Email inválido").max(200),
    whatsapp: z.string().trim().min(6, "Teléfono inválido").max(30),
    delivery_type: z.enum(["delivery", "pickup"]),
    address: z.string().trim().max(500).optional().default(""),
    delivery_date: z.string().trim().max(40).optional().default(""),
    delivery_time: z.string().trim().max(80).optional().default(""),
    note: z.string().trim().max(1000).optional().default(""),
    items: z.array(cartItemSchema).min(1, "El carrito está vacío").max(50),
  })
  .superRefine((data, ctx) => {
    if (data.delivery_type !== "delivery") return

    if (!data.address) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["address"], message: "La dirección es obligatoria" })
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.delivery_date)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["delivery_date"], message: "Fecha de entrega inválida" })
    }
    if (!data.delivery_time) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["delivery_time"], message: "Franja horaria obligatoria" })
    }
  })

export async function POST(request: NextRequest) {
  if (!STORE_ENABLED) {
    return NextResponse.json({ error: "La tienda online está temporalmente deshabilitada" }, { status: 503 })
  }

  if (!isStripeConfigured()) {
    return NextResponse.json(
      { error: "El pago con tarjeta no está disponible en este momento. Puedes pedir por WhatsApp." },
      { status: 503 },
    )
  }

  let orderId: string | null = null

  try {
    const parsed = checkoutSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Datos del pedido inválidos" },
        { status: 400 },
      )
    }
    const data = parsed.data

    // ── 1. Precios reales desde la base de datos ────────────────────────────
    const pricing = await resolveCartPricing(data.items)
    const totalAmount = centsToEuros(pricing.totalCents)

    // Para recogida en tienda mantenemos los mismos valores que ya usaba el
    // checkout por WhatsApp (las columnas son NOT NULL).
    const isPickup = data.delivery_type === "pickup"
    const address = isPickup ? "Recogida en tienda" : data.address
    const deliveryDate = isPickup ? new Date().toISOString().split("T")[0] : data.delivery_date
    const deliveryTime = isPickup ? "Recogida en tienda" : data.delivery_time

    const supabase = createAdminClient()

    // ── 2. Pedido en estado pending ─────────────────────────────────────────
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .insert({
        name: data.name,
        email: data.email,
        whatsapp: data.whatsapp,
        address,
        delivery_date: deliveryDate,
        delivery_time: deliveryTime,
        delivery_type: data.delivery_type,
        note: data.note || null,
        total_amount: totalAmount,
        status: "pending",
        payment_status: "pending",
        payment_method: "stripe",
      })
      .select()
      .single()

    if (orderError || !order) {
      console.error("[checkout] Error creando el pedido:", orderError)
      return NextResponse.json({ error: "Error al crear el pedido" }, { status: 500 })
    }
    orderId = order.id

    const { error: itemsError } = await supabase.from("order_items").insert(
      pricing.lines.map((line) => ({
        order_id: order.id,
        cookie_id: line.id,
        cookie_name: line.name,
        quantity: line.quantity,
        unit_price: centsToEuros(line.unitPriceCents),
        subtotal: centsToEuros(line.subtotalCents),
        pack_cookies: line.packCookies,
      })),
    )

    if (itemsError) {
      console.error("[checkout] Error creando las líneas del pedido:", itemsError)
      await supabase.from("orders").delete().eq("id", order.id)
      return NextResponse.json({ error: "Error al crear los items del pedido" }, { status: 500 })
    }

    // ── 3. PaymentIntent de Stripe ──────────────────────────────────────────
    const stripe = getStripe()

    const intent = await stripe.paymentIntents.create({
      // El importe es el calculado arriba contra la base de datos, en céntimos.
      amount: pricing.totalCents,
      currency: "eur",
      // Sólo tarjeta. Fijarlo explícitamente desactiva los métodos automáticos
      // (Klarna, Bancontact, MB WAY, Bizum…) que el dashboard activaba por
      // defecto: ningún otro método puede cobrar este pedido.
      //
      // `card` es también el tipo que cubriría Apple Pay y Google Pay, pero en
      // esta fase están apagados en el frontend (`WALLETS_ENABLED` en
      // `lib/feature-flags.ts`), así que sólo se ofrece tarjeta.
      payment_method_types: ["card"],
      receipt_email: data.email,
      description: `Pedido Crosti #${order.id.slice(0, 8).toUpperCase()}`,
      // El webhook identifica el pedido por aquí.
      metadata: { orderId: order.id },
    })

    if (!intent.client_secret) {
      throw new Error("Stripe no devolvió un client_secret")
    }

    await supabase.from("orders").update({ stripe_payment_intent_id: intent.id }).eq("id", order.id)

    // Nunca devolvemos el client_secret aquí: lo pide `/api/checkout/intent`.
    return NextResponse.json({ orderId: order.id })
  } catch (error) {
    if (error instanceof PricingError) {
      console.warn("[checkout] Carrito rechazado:", error.code, error.message)
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }

    console.error("[checkout] Error inesperado:", error)

    // Si el pedido llegó a crearse pero Stripe falló, no dejamos basura.
    if (orderId) {
      try {
        await createAdminClient().from("orders").delete().eq("id", orderId)
      } catch (cleanupError) {
        console.error("[checkout] No se pudo limpiar el pedido huérfano:", cleanupError)
      }
    }

    return NextResponse.json({ error: "No se pudo iniciar el pago. Inténtalo de nuevo." }, { status: 500 })
  }
}
