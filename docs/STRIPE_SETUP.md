# Stripe — configuración de la tienda Crosti

Guía para dejar operativo el cobro con tarjeta. El código ya está implementado;
sólo faltan las claves y el alta del webhook.

## 1. Variables de entorno

Se declaran en `.env` (local) y en **Vercel → Project → Settings → Environment
Variables** (producción). `.env` está en `.gitignore`: ninguna clave debe
acabar en git.

| Variable | Dónde se obtiene | Ámbito |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Dashboard → Desarrolladores → Claves de API → **Clave secreta** (`sk_test_…` / `sk_live_…`) | **Sólo servidor.** La leen `lib/stripe.ts`, `/api/checkout` y `/api/webhooks/stripe`. Nunca un Client Component. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Dashboard → Desarrolladores → Claves de API → **Clave publicable** (`pk_test_…` / `pk_live_…`) | Pública. Hoy no es necesaria (usamos Stripe Checkout alojado); queda declarada por si se migra a Elements. |
| `STRIPE_WEBHOOK_SECRET` | Ver paso 2 (`whsec_…`) | Sólo servidor. Sin ella el webhook responde 500 y **ningún pedido se marca como pagado**. |
| `ADMIN_EMAIL` *(opcional)* | Correo del equipo | Destinatario del aviso "Nuevo pedido". |

Tras cambiar variables en Vercel hay que **volver a desplegar**.

## 2. Alta del webhook

**Producción**

1. Dashboard → Desarrolladores → **Webhooks** → *Añadir endpoint*.
2. URL: `https://TU-DOMINIO/api/webhooks/stripe`
3. Eventos a escuchar:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
4. Copiar el *Signing secret* (`whsec_…`) en `STRIPE_WEBHOOK_SECRET`.

**Local** (Stripe CLI)

```bash
stripe login
stripe listen --forward-to localhost:3000/api/webhooks/stripe
# imprime un whsec_… temporal → ponlo en .env
stripe trigger checkout.session.completed
```

## 3. Migración de base de datos

`scripts/007_stripe_payments.sql` añade a `orders`: `payment_status`,
`stripe_session_id`, `stripe_payment_intent_id`, `payment_method`,
`delivery_type` y `paid_at`. Es aditiva e idempotente.

- Desde el proyecto: `node scripts/apply-stripe-migration.mjs`
- O pegando el SQL en Supabase → SQL Editor.

**Ya aplicada** en el proyecto Supabase `exgqehauvjwwnitzcmms`.

## 4. Cómo funciona el flujo

```
/tienda  →  carrito (zustand + localStorage)  →  /tienda/checkout
   │
   ├── "Finalizar compra"  →  POST /api/checkout
   │        · valida cliente y entrega (zod)
   │        · RECALCULA precios contra la BD (lib/pricing.ts)
   │        · crea el pedido en `pending` + sus líneas
   │        · crea la Stripe Checkout Session y guarda su id
   │        └─ redirige a Stripe  →  pago
   │              ├─ éxito    → /tienda/confirmacion?order=<id>
   │              └─ cancela  → /tienda/pago?order=<id>&cancelado=1
   │
   └── "Pedir por WhatsApp"  →  POST /api/orders (flujo de siempre, sin cobro)

Stripe → POST /api/webhooks/stripe (firma verificada)
            · payment_status = paid, status = paid, paid_at
            · guarda stripe_session_id y stripe_payment_intent_id
            · genera la factura y envía los emails
            └─ el pedido aparece en Admin → Pedidos
```

La página de confirmación **no** deduce el pago de la URL de vuelta de Stripe:
consulta `GET /api/orders/[id]` y reintenta mientras el webhook no haya escrito
`paid`.

## 5. Pruebas

Tarjetas de prueba de Stripe (modo test):

| Caso | Número |
| --- | --- |
| Pago correcto | `4242 4242 4242 4242` |
| Rechazada | `4000 0000 0000 0002` |
| Requiere 3D Secure | `4000 0025 0000 3155` |

Fecha futura cualquiera, CVC cualquiera.

Comprobación del webhook y su idempotencia sin tocar Stripe:

```bash
node scripts/webhook-idempotency-check.mjs
```

Crea un pedido de prueba, firma el evento con `STRIPE_WEBHOOK_SECRET`, lo envía
dos veces y borra el pedido al terminar.

## 6. Seguridad

- `STRIPE_SECRET_KEY` no se importa desde ningún Client Component ni aparece en
  respuestas, logs o bundle del navegador.
- Los datos de tarjeta los captura **Stripe**, nunca esta aplicación; en la base
  de datos sólo quedan los ids `cs_…` / `pi_…`.
- El backend ignora cualquier precio o total que envíe el navegador: el
  frontend sólo manda `{ id, quantity }`.
- El webhook verifica la firma HMAC y es idempotente (compare-and-set sobre
  `payment_status`), así que un evento repetido no duplica pedidos ni emails.
