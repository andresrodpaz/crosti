/**
 * Comprobación manual del webhook de Stripe (firma + idempotencia).
 *
 * Crea un pedido de prueba, firma un evento `checkout.session.completed` con
 * `STRIPE_WEBHOOK_SECRET` y lo envía DOS veces al endpoint local. Verifica que:
 *   1. una firma inválida se rechaza con 400,
 *   2. el primer evento marca el pedido como pagado,
 *   3. el evento duplicado no vuelve a modificar nada.
 * Al terminar borra el pedido de prueba.
 *
 * Uso: node scripts/webhook-idempotency-check.mjs
 */
import "dotenv/config"
import pg from "pg"
import Stripe from "stripe"

const BASE = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
const secret = process.env.STRIPE_WEBHOOK_SECRET
if (!secret) {
  console.error("Falta STRIPE_WEBHOOK_SECRET")
  process.exit(1)
}

const connectionString = (process.env.SUPABASE_POSTGRES_URL_NON_POOLING || "")
  .replace(/([?&])sslmode=[^&]*(&|$)/, "$1")
  .replace(/[?&]$/, "")
const db = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } })
const stripe = new Stripe("sk_test_placeholder_not_used_for_signing")

await db.connect()

const { rows } = await db.query(
  `INSERT INTO orders (name, email, whatsapp, address, delivery_date, delivery_time,
                       delivery_type, total_amount, status, payment_status, payment_method)
   VALUES ('Webhook Test', 'webhook-test@example.com', '600000000', 'Recogida en tienda',
           CURRENT_DATE, 'Recogida en tienda', 'pickup', 8.20, 'pending', 'pending', 'stripe')
   RETURNING id`,
)
const orderId = rows[0].id
await db.query(
  `INSERT INTO order_items (order_id, cookie_id, cookie_name, quantity, unit_price, subtotal)
   VALUES ($1, 'test-cookie', 'Galleta de prueba', 2, 4.10, 8.20)`,
  [orderId],
)
console.log("Pedido de prueba creado:", orderId)

const payload = JSON.stringify({
  id: "evt_test_idempotency",
  object: "event",
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_test_idempotency_check",
      object: "checkout.session",
      payment_status: "paid",
      payment_intent: "pi_test_idempotency_check",
      client_reference_id: orderId,
      metadata: { orderId },
    },
  },
})

const send = (headers) =>
  fetch(`${BASE}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: payload,
  })

const readState = async () => {
  const res = await db.query(
    "SELECT status, payment_status, stripe_session_id, stripe_payment_intent_id, paid_at, updated_at FROM orders WHERE id = $1",
    [orderId],
  )
  return res.rows[0]
}

try {
  // 1. Firma inválida
  const bad = await send({ "stripe-signature": "t=1,v1=firmafalsa" })
  console.log("1) Firma inválida →", bad.status, await bad.text())

  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret })

  // 2. Evento legítimo
  const first = await send({ "stripe-signature": signature })
  console.log("2) Evento válido →", first.status, await first.text())
  const afterFirst = await readState()
  console.log("   Estado tras el primer evento:", afterFirst)

  // 3. Mismo evento otra vez
  const second = await send({ "stripe-signature": signature })
  console.log("3) Evento duplicado →", second.status, await second.text())
  const afterSecond = await readState()
  console.log("   Estado tras el duplicado:", afterSecond)

  const { rowCount } = await db.query("SELECT 1 FROM orders WHERE id = $1", [orderId])
  console.log("\nRESULTADO")
  console.log("  pagado:", afterFirst.payment_status === "paid" && afterFirst.status === "paid")
  console.log("  payment_intent guardado:", afterFirst.stripe_payment_intent_id === "pi_test_idempotency_check")
  console.log("  sin duplicar el pedido:", rowCount === 1)
  console.log(
    "  duplicado sin efecto:",
    afterFirst.updated_at.getTime() === afterSecond.updated_at.getTime(),
  )
} finally {
  await db.query("DELETE FROM orders WHERE id = $1", [orderId])
  console.log("\nPedido de prueba eliminado.")
  await db.end()
}
