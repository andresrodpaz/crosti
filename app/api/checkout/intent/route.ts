/**
 * POST /api/checkout/intent — entrega el `client_secret` del pago de un pedido.
 *
 * `/tienda/pago` lo necesita para montar el Payment Element. Se pide por id de
 * pedido (y no se devuelve en la respuesta de `/api/checkout`) para que la
 * página sobreviva a un refresco o a volver atrás en el navegador.
 *
 * Controles:
 *  - el id es un UUID v4 no adivinable, igual que en la página de confirmación;
 *  - sólo se sirve el secret de pedidos que siguen `pending` y son de Stripe:
 *    un pedido ya cobrado, cancelado o de WhatsApp nunca devuelve nada;
 *  - el `client_secret` sólo permite confirmar ESE pago, no leer la cuenta;
 *  - si el importe del pedido cambió, se reajusta el PaymentIntent para que
 *    nunca se cobre un importe distinto al que figura en la base de datos.
 */
import { type NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getStripe, isStripeConfigured } from "@/lib/stripe"
import { STORE_ENABLED } from "@/lib/feature-flags"

export const runtime = "nodejs"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Mensaje único hacia el cliente: nunca se detalla el motivo interno. */
const NOT_PAYABLE = "Este pedido ya no se puede pagar. Vuelve al carrito para empezar de nuevo."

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

  try {
    const body = await request.json().catch(() => ({}))
    const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : ""

    if (!UUID_RE.test(orderId)) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    const supabase = createAdminClient()
    const { data: order, error } = await supabase
      .from("orders")
      .select(
        `id, total_amount, payment_status, payment_method, delivery_type, delivery_date, delivery_time,
         stripe_payment_intent_id,
         order_items ( cookie_name, quantity, unit_price, subtotal )`,
      )
      .eq("id", orderId)
      .maybeSingle()

    if (error) {
      console.error("[checkout/intent] Error consultando el pedido:", error)
      return NextResponse.json({ error: "No se pudo preparar el pago" }, { status: 500 })
    }

    if (!order) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    // Un pedido ya cobrado jamás vuelve a exponer su secret.
    if (order.payment_status === "paid") {
      return NextResponse.json({ error: NOT_PAYABLE, alreadyPaid: true }, { status: 409 })
    }
    if (order.payment_method !== "stripe" || !order.stripe_payment_intent_id) {
      console.warn("[checkout/intent] Pedido sin PaymentIntent de Stripe:", orderId)
      return NextResponse.json({ error: NOT_PAYABLE }, { status: 409 })
    }

    const stripe = getStripe()
    let intent = await stripe.paymentIntents.retrieve(order.stripe_payment_intent_id)

    if (intent.status === "succeeded") {
      return NextResponse.json({ error: NOT_PAYABLE, alreadyPaid: true }, { status: 409 })
    }
    if (intent.status === "canceled") {
      return NextResponse.json({ error: NOT_PAYABLE }, { status: 409 })
    }

    // La base de datos manda sobre el importe, nunca el navegador.
    const expectedCents = Math.round(Number(order.total_amount) * 100)
    if (intent.amount !== expectedCents) {
      console.warn("[checkout/intent] Reajustando importe del PaymentIntent", intent.id, intent.amount, "→", expectedCents)
      intent = await stripe.paymentIntents.update(intent.id, { amount: expectedCents })
    }

    if (!intent.client_secret) {
      throw new Error("PaymentIntent sin client_secret")
    }

    return NextResponse.json(
      {
        clientSecret: intent.client_secret,
        orderId: order.id,
        // Resumen para pintar la columna derecha sin volver a consultar nada.
        totalAmount: Number(order.total_amount),
        deliveryType: order.delivery_type,
        deliveryDate: order.delivery_date,
        deliveryTime: order.delivery_time,
        items: (order.order_items ?? []).map((item: any) => ({
          name: item.cookie_name,
          quantity: item.quantity,
          unitPrice: Number(item.unit_price),
          subtotal: Number(item.subtotal),
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    console.error("[checkout/intent] Error inesperado:", error)
    return NextResponse.json({ error: "No se pudo preparar el pago. Inténtalo de nuevo." }, { status: 500 })
  }
}
