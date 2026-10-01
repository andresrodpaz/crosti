/**
 * Comprobación manual del webhook de Stripe (firma + idempotencia).
 *
 * Crea un pedido de prueba, firma un evento `payment_intent.succeeded` con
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
import crypto from "node:crypto"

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

// Evento del flujo actual: Payment Element → payment_intent.succeeded.
const payload = JSON.stringify({
  id: "evt_test_idempotency",
  object: "event",
  type: "payment_intent.succeeded",
  data: {
    object: {
      id: "pi_test_idempotency_check",
      object: "payment_intent",
      amount: 820,
      currency: "eur",
      status: "succeeded",
      metadata: { orderId },
    },
  },
})

/** Cabecera `stripe-signature` tal y como la firma Stripe (HMAC-SHA256). */
function signature(body, timestamp) {
  const mac = crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")
  return `t=${timestamp},v1=${mac}`
}

const post = (body, sig) =>
  fetch(`${BASE}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": sig },
    body,
  })

const orderState = async () => {
  const { rows } = await db.query(
    "SELECT status, payment_status, stripe_payment_intent_id, paid_at, updated_at FROM orders WHERE id=$1",
    [orderId],
  )
  return rows[0]
}

const timestamp = Math.floor(Date.now() / 1000)
const validSig = signature(payload, timestamp)

// 1) Firma inválida → debe rechazarse sin tocar nada.
const bad = await post(payload, `t=${timestamp},v1=${"0".repeat(64)}`)
console.log("1) Firma inválida →", bad.status, await bad.text())

// 2) Evento válido → pedido pagado.
const first = await post(payload, validSig)
console.log("2) Evento válido →", first.status, await first.text())
const afterFirst = await orderState()
console.log("   Estado tras el primer evento:", afterFirst)

// 3) Mismo evento repetido → sin efecto.
const second = await post(payload, validSig)
console.log("3) Evento duplicado →", second.status, await second.text())
const afterSecond = await orderState()
console.log("   Estado tras el duplicado:", afterSecond)

const { rows: count } = await db.query("SELECT count(*)::int AS n FROM orders WHERE id=$1", [orderId])

console.log("\nRESULTADO")
console.log("  firma inválida rechazada:", bad.status === 400)
console.log("  pagado:", afterFirst.payment_status === "paid")
console.log("  payment_intent guardado:", afterFirst.stripe_payment_intent_id === "pi_test_idempotency_check")
console.log("  sin duplicar el pedido:", count[0].n === 1)
console.log(
  "  duplicado sin efecto:",
  afterFirst.paid_at?.toISOString?.() === afterSecond.paid_at?.toISOString?.() &&
    afterFirst.updated_at?.toISOString?.() === afterSecond.updated_at?.toISOString?.(),
)

await db.query("DELETE FROM order_items WHERE order_id=$1", [orderId])
await db.query("DELETE FROM orders WHERE id=$1", [orderId])
console.log("\nPedido de prueba eliminado.")
await db.end()
