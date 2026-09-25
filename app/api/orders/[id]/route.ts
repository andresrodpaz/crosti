import { createServerClient } from "@/lib/supabase/server"
import { createPublicClient } from "@/lib/supabase/public"
import { type NextRequest, NextResponse } from "next/server"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/orders/[id] — estado real del pedido para la página de confirmación.
 *
 * El estado del pago proviene SIEMPRE de aquí (lo escribe el webhook de
 * Stripe), nunca de los parámetros de la URL de vuelta de Stripe. El id es un
 * UUID no adivinable y la respuesta se limita a los campos que el cliente ya
 * conoce de su propio pedido; no se exponen ids de Stripe ni datos internos.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    const supabase = createPublicClient()
    const { data, error } = await supabase
      .from("orders")
      .select(
        `id, name, email, whatsapp, address, delivery_date, delivery_time, delivery_type,
         note, status, payment_status, payment_method, total_amount, invoice_url, created_at,
         order_items ( cookie_name, quantity, unit_price, subtotal, pack_cookies )`,
      )
      .eq("id", id)
      .maybeSingle()

    if (error) {
      console.error("[orders] Error consultando el pedido:", error)
      return NextResponse.json({ error: "Error al consultar el pedido" }, { status: 500 })
    }

    if (!data) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 })
    }

    return NextResponse.json(
      { order: data },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    console.error("[orders] Error inesperado consultando el pedido:", error)
    return NextResponse.json({ error: "Error al consultar el pedido" }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createServerClient()
    const { status } = await request.json()
    const { id } = await params

    console.log("[Message] Updating order:", id, "to status:", status)

    const { data, error } = await supabase
      .from("orders")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()

    if (error) {
      console.error("[Message] Order update error:", error)
      throw error
    }

    console.log("[Message] Order updated successfully:", data)
    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error("[Message] Failed to update order:", error)
    return NextResponse.json({ error: "Failed to update order" }, { status: 500 })
  }
}
