/**
 * Flags de funcionalidad.
 */

/**
 * Tienda online (`/tienda`, carrito, checkout, pago, confirmación y `POST /api/orders`).
 *
 * Deshabilitada temporalmente: nada se ha borrado, sólo queda oculto detrás de
 * este flag (catálogo, carrito, checkout Stripe + WhatsApp, confirmación,
 * `POST /api/orders`, `POST /api/checkout` y `POST /api/checkout/intent`).
 * Para volver a activar la tienda, pon esta constante a `true`.
 */
// El tipo explícito `boolean` evita que TS estreche el literal y marque como
// muerto el código de la tienda cuando el flag está apagado.
export const STORE_ENABLED: boolean = false

/**
 * Monederos digitales (Apple Pay / Google Pay) en `/tienda/pago`.
 *
 * Fase actual: SÓLO tarjeta. El código del Express Checkout Element queda
 * escrito y probado en `app/tienda/pago/page.tsx`, pero apagado desde aquí:
 *
 *  - `false` → no se monta el Express Checkout y el Payment Element declara
 *    `applePay/googlePay: "never"`, así que sólo se ofrece tarjeta.
 *  - `true`  → se ofrecen los monederos donde el dispositivo los admita.
 *
 * Para activarlos basta poner esto a `true`, pero antes hay que completar en
 * Stripe: Dashboard → Payments → Payment methods (activar Apple/Google Pay) y
 * la verificación del dominio de Apple Pay. Ver `docs/STRIPE_SETUP.md §6`.
 *
 * El backend no depende de este flag: el PaymentIntent ya se crea con
 * `payment_method_types: ["card"]`, que es lo que cubre tarjeta y monederos.
 */
export const WALLETS_ENABLED: boolean = false
