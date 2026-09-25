/**
 * POST /api/webhooks/stripe — única fuente de verdad del estado del pago.
 *
 * La página de éxito de Stripe NO marca nada como pagado: sólo este webhook,
 * tras verificar la firma, escribe `payment_status = paid`.
 *
 * Idempotente: el UPDATE lleva `.neq("payment_status", "paid")`, de modo que un
 * reenvío del mismo evento (o un evento duplicado) no vuelve a actualizar ni
 * reenvía emails, y nunca crea un segundo pedido — el pedido ya existía en
 * estado `pending` desde `POST /api/checkout`.
 */
import { type NextRequest, NextResponse } from "next/server"
import type Stripe from "stripe"
import { createAdminClient } from "@/lib/supabase/admin"
import { getStripe } from "@/lib/stripe"
import { fulfillOrder, type FulfillmentItem } from "@/lib/order-fulfillment"

export const runtime = "nodejs"
// El cuerpo debe leerse en crudo para poder verificar la firma.
export const dynamic = "force-dynamic"

function getOrderId(session: Stripe.Checkout.Session): string | null {
  return session.metadata?.orderId ?? session.client_reference_id ?? null
}

function paymentIntentId(session: Stripe.Checkout.Session): string | null {
  const pi = session.payment_intent
  if (!pi) return null
  return typeof pi === "string" ? pi : pi.id
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  const orderId = getOrderId(session)
  if (!orderId) {
    console.error("[stripe-webhook] Sesión sin orderId:", session.id)
    return
  }

  // Con métodos de pago asíncronos la sesión puede completarse sin estar pagada.
  if (session.payment_status !== "paid") {
    console.log("[stripe-webhook] Sesión completada pendiente de pago:", session.id)
    return
  }

  const supabase = createAdminClient()

  // Compare-and-set: sólo actualiza si aún no estaba pagado → idempotencia.
  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      status: "paid",
      payment_status: "paid",
      stripe_session_id: session.id,
      stripe_payment_intent_id: paymentIntentId(session),
      paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId)
    .neq("payment_status", "paid")
    .select("*, order_items (cookie_name, quantity, unit_price, subtotal, pack_cookies)")

  if (error) {
    console.error("[stripe-webhook] Error actualizando el pedido:", error)
    // Devolvemos error para que Stripe reintente el evento.
    throw error
  }

  if (!updated || updated.length === 0) {
    console.log("[stripe-webhook] Evento duplicado ignorado para el pedido", orderId)
    return
  }

  const order = updated[0] as any
  console.log("[stripe-webhook] Pedido pagado:", orderId)

  const items: FulfillmentItem[] = (order.order_items ?? []).map((item: any) => ({
    name: item.cookie_name,
    quantity: item.quantity,
    price: Number(item.unit_price),
    subtotal: Number(item.subtotal),
    packCookies: item.pack_cookies ?? null,
  }))

  // Factura + emails. Nunca lanza: un fallo aquí no debe revertir el cobro.
  await fulfillOrder(
    {
      id: order.id,
      name: order.name,
      email: order.email,
      whatsapp: order.whatsapp,
      address: order.address,
      delivery_date: order.delivery_date,
      delivery_time: order.delivery_time,
      note: order.note,
      total_amount: Number(order.total_amount),
    },
    items,
    async (invoiceUrl) => {
      await supabase.from("orders").update({ invoice_url: invoiceUrl }).eq("id", order.id)
    },
  )
}

async function markPaymentStatus(session: Stripe.Checkout.Session, paymentStatus: string, orderStatus?: string) {
  const orderId = getOrderId(session)
  if (!orderId) return

  const supabase = createAdminClient()
  const { error } = await supabase
    .from("orders")
    .update({
      payment_status: paymentStatus,
      ...(orderStatus ? { status: orderStatus } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId)
    // Un pedido ya cobrado nunca se degrada por un evento posterior.
    .neq("payment_status", "paid")

  if (error) console.error("[stripe-webhook] Error actualizando el estado del pago:", error)
}

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!webhookSecret) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET no configurada")
    return NextResponse.json({ error: "Webhook no configurado" }, { status: 500 })
  }

  const signature = request.headers.get("stripe-signature")
  if (!signature) {
    return NextResponse.json({ error: "Falta la cabecera stripe-signature" }, { status: 400 })
  }

  let event: Stripe.Event
  try {
    const rawBody = await request.text()
    event = getStripe().webhooks.constructEvent(rawBody, signature, webhookSecret)
  } catch (error) {
    // Firma inválida: petición no verificada, nunca se procesa.
    console.error("[stripe-webhook] Firma inválida:", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "Firma inválida" }, { status: 400 })
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session)
        break

      case "checkout.session.async_payment_succeeded":
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session)
        break

      case "checkout.session.async_payment_failed":
        await markPaymentStatus(event.data.object as Stripe.Checkout.Session, "failed")
        break

      case "checkout.session.expired":
        await markPaymentStatus(event.data.object as Stripe.Checkout.Session, "expired", "cancelled")
        break

      default:
        // Resto de eventos: aceptados y descartados.
        break
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("[stripe-webhook] Error procesando el evento", event.type, error)
    // 500 → Stripe reintenta. El handler es idempotente, reintentar es seguro.
    return NextResponse.json({ error: "Error procesando el evento" }, { status: 500 })
  }
}
