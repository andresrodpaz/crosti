# Stripe — configuración de la tienda Crosti

Guía para dejar operativo el cobro con tarjeta. El código ya está implementado;
sólo faltan las claves y el alta del webhook.

El cobro usa el **Payment Element** de Stripe incrustado en `/tienda/pago`, con
los estilos de Crosti (`lib/stripe-appearance.ts`). El cliente no sale del sitio
en ningún momento. Métodos admitidos: **tarjeta, Apple Pay y Google Pay**.

## 1. Variables de entorno

Se declaran en `.env` (local) y en **Vercel → Project → Settings → Environment
Variables** (producción). `.env` está en `.gitignore`: ninguna clave debe
acabar en git.

| Variable | Dónde se obtiene | Ámbito |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Dashboard → Desarrolladores → Claves de API → **Clave secreta** (`sk_test_…` / `sk_live_…`) | **Sólo servidor.** La leen `lib/stripe.ts`, `/api/checkout`, `/api/checkout/intent` y `/api/webhooks/stripe`. Nunca un Client Component. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Dashboard → Desarrolladores → Claves de API → **Clave publicable** (`pk_test_…` / `pk_live_…`) | Pública. La usa `/tienda/pago` para cargar Stripe.js y montar el Payment Element. |
| `STRIPE_WEBHOOK_SECRET` | Ver paso 2 (`whsec_…`) | Sólo servidor. Sin ella el webhook responde 500 y **ningún pedido se marca como pagado**. |
| `NEXT_PUBLIC_APP_URL` | URL pública del sitio | Base para las URLs de vuelta. |
| `ADMIN_EMAIL` *(opcional)* | Correo del equipo | Destinatario del aviso "Nuevo pedido". |

Tras cambiar variables en Vercel hay que **volver a desplegar**.

## 2. Alta del webhook

**Producción**

1. Dashboard → Desarrolladores → **Webhooks** → *Añadir endpoint*.
2. URL: `https://TU-DOMINIO/api/webhooks/stripe`
3. Eventos a escuchar:
   - `payment_intent.succeeded`  ← confirma el cobro
   - `payment_intent.payment_failed`
   - `checkout.session.completed` *(flujo anterior, por compatibilidad)*
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
4. Copiar el *Signing secret* (`whsec_…`) en `STRIPE_WEBHOOK_SECRET`.

**Local** (Stripe CLI)

```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
# imprime un whsec_… → ponlo en .env y reinicia `npm run dev`
```

Sin `stripe login`, pasando la clave directamente:

```bash
stripe listen --api-key "$STRIPE_SECRET_KEY" --forward-to localhost:3000/api/webhooks/stripe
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
   │        · crea el PaymentIntent (sólo `card`) y guarda su id
   │        └─ responde { orderId }  →  redirige a /tienda/pago?order=<id>
   │
   │     /tienda/pago
   │        · POST /api/checkout/intent  →  client_secret del pedido
   │        · monta Payment Element + Express Checkout (Apple/Google Pay)
   │        · stripe.confirmPayment()
   │              ├─ éxito    → /tienda/confirmacion?order=<id>
   │              ├─ rechazo  → error en la propia página, se puede reintentar
   │              └─ cancelar → /tienda/pago?order=<id>&cancelado=1
   │
   └── "Pedir por WhatsApp"  →  POST /api/orders (flujo de siempre, sin cobro)

Stripe → POST /api/webhooks/stripe (firma verificada)
            · payment_intent.succeeded      → payment_status = paid, paid_at
            · payment_intent.payment_failed → payment_status = failed
            · genera la factura y envía los emails
            └─ el pedido aparece en Admin → Pedidos
```

La página de confirmación **no** deduce el pago de la URL de vuelta: consulta
`GET /api/orders/[id]` y reintenta mientras el webhook no haya escrito `paid`.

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

Crea un pedido de prueba, firma un `payment_intent.succeeded` con
`STRIPE_WEBHOOK_SECRET`, lo envía dos veces y borra el pedido al terminar.

## 6. Apple Pay y Google Pay — APAGADOS en esta fase

La fase actual es **sólo tarjeta**. Los monederos están desactivados con el
flag `WALLETS_ENABLED` de `lib/feature-flags.ts`:

```ts
export const WALLETS_ENABLED: boolean = false
```

Con `false`, `/tienda/pago` no monta el Express Checkout Element y declara
`applePay/googlePay: "never"` en el Payment Element, así que sólo se ofrece
tarjeta. El código de los monederos queda escrito y probado: **encender el flag
es todo lo que hace falta en el frontend**.

Antes de ponerlo a `true` hay que completar en Stripe:

1. Dashboard → Settings → **Payments → Payment methods**: activar Apple Pay y
   Google Pay.
2. Apple Pay exige además **verificar el dominio**: Dashboard → Settings →
   Payments → Apple Pay → *Add new domain*, y servir el fichero de verificación
   en `/.well-known/apple-developer-merchantid-domain-association`.
3. Servir el sitio por **HTTPS**: sobre `http://localhost` Stripe.js no muestra
   los monederos en ningún caso.

El backend no cambia: el PaymentIntent ya se crea con
`payment_method_types: ["card"]`, que es el tipo que cubre tarjeta y monederos.

**Bizum y otros métodos** quedan fuera por el mismo `payment_method_types`:
aunque se activen en el Dashboard, no pueden cobrar estos pedidos mientras la
lista siga siendo `["card"]`.

## 7. Seguridad

- `STRIPE_SECRET_KEY` no se importa desde ningún Client Component ni aparece en
  respuestas, logs o bundle del navegador.
- Los datos de tarjeta los captura **Stripe.js** dentro de sus propios iframes y
  viajan directos a Stripe: no pasan por este servidor. En la base de datos sólo
  quedan los ids `pi_…` / `cs_…`.
- El backend ignora cualquier precio o total que envíe el navegador: el
  frontend sólo manda `{ id, quantity }`.
- `POST /api/checkout/intent` sólo entrega el `client_secret` de pedidos
  `pending` creados con Stripe, y reajusta el importe al de la base de datos
  antes de devolverlo.
- El webhook verifica la firma HMAC y es idempotente (compare-and-set sobre
  `payment_status`), así que un evento repetido no duplica pedidos ni emails.
