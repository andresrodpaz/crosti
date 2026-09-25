/**
 * POST /api/orders — alta de pedido del flujo de WhatsApp (sin pago online).
 *
 * El pago con tarjeta va por `POST /api/checkout` (Stripe). Aquí el pedido
 * queda en `pending` y se confirma manualmente por WhatsApp, igual que antes.
 *
 * Los precios se recalculan SIEMPRE en el servidor (`lib/pricing.ts`): lo que
 * llegue en `total_amount` o en `item.price` se ignora por completo.
 */
import { type NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { centsToEuros, PricingError, resolveCartPricing } from "@/lib/pricing"
import { fulfillOrder, type FulfillmentItem } from "@/lib/order-fulfillment"
import { STORE_ENABLED } from "@/lib/feature-flags"

export const runtime = "nodejs"

export async function POST(request: NextRequest) {
  if (!STORE_ENABLED) {
    return NextResponse.json(
      { error: "La tienda online está temporalmente deshabilitada" },
      { status: 503 },
    )
  }

  try {
    const body = await request.json()
    const { name, email, whatsapp, address, delivery_date, delivery_time, delivery_type, note, items } = body

    // Validate required fields
    if (!email || !whatsapp || !address || !delivery_date || !delivery_time || !items) {
      return NextResponse.json({ error: "Todos los campos son obligatorios" }, { status: 400 })
    }

    // ── Precios reales desde la base de datos ────────────────────────────────
    const pricing = await resolveCartPricing(items)
    const totalAmount = centsToEuros(pricing.totalCents)

    const supabase = await createClient()

    const { data: orderData, error: orderError } = await supabase
      .from("orders")
      .insert({
        name,
        email,
        whatsapp,
        address,
        delivery_date,
        delivery_time,
        delivery_type: delivery_type === "pickup" ? "pickup" : "delivery",
        note,
        total_amount: totalAmount,
        status: "pending",
        payment_status: "pending",
        payment_method: "whatsapp",
      })
      .select()
      .single()

    if (orderError || !orderData) {
      console.error("[orders] Error creando el pedido:", orderError)
      return NextResponse.json({ error: "Error al crear el pedido" }, { status: 500 })
    }

    const { error: itemsError } = await supabase.from("order_items").insert(
      pricing.lines.map((line) => ({
        order_id: orderData.id,
        cookie_id: line.id,
        cookie_name: line.name,
        quantity: line.quantity,
        unit_price: centsToEuros(line.unitPriceCents),
        subtotal: centsToEuros(line.subtotalCents),
        pack_cookies: line.packCookies,
      })),
    )

    if (itemsError) {
      console.error("[orders] Error creando los items del pedido:", itemsError)
      await supabase.from("orders").delete().eq("id", orderData.id)
      return NextResponse.json({ error: "Error al crear los items del pedido" }, { status: 500 })
    }

    const fulfillmentItems: FulfillmentItem[] = pricing.lines.map((line) => ({
      name: line.name,
      quantity: line.quantity,
      price: centsToEuros(line.unitPriceCents),
      subtotal: centsToEuros(line.subtotalCents),
      packCookies: line.packCookies,
    }))

    // Factura + emails: nunca tumban el pedido si fallan.
    const { invoiceUrl } = await fulfillOrder(
      {
        id: orderData.id,
        name: orderData.name,
        email: orderData.email,
        whatsapp: orderData.whatsapp,
        address: orderData.address,
        delivery_date: orderData.delivery_date,
        delivery_time: orderData.delivery_time,
        note: orderData.note,
        total_amount: totalAmount,
      },
      fulfillmentItems,
      async (url) => {
        await supabase.from("orders").update({ invoice_url: url }).eq("id", orderData.id)
      },
    )

    return NextResponse.json({
      orderId: orderData.id,
      invoiceUrl,
      total_amount: totalAmount,
      message: "Pedido creado exitosamente",
    })
  } catch (error) {
    if (error instanceof PricingError) {
      console.warn("[orders] Carrito rechazado:", error.code, error.message)
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }

    console.error("[orders] Error inesperado:", error)
    return NextResponse.json({ error: "Error inesperado al procesar el pedido" }, { status: 500 })
  }
}
