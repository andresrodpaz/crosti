/**
 * Flags de funcionalidad.
 */

/**
 * Tienda online (`/tienda`, carrito, checkout, pago, confirmación y `POST /api/orders`).
 *
 * Activa: catálogo, carrito, checkout (Stripe + WhatsApp), confirmación,
 * `POST /api/orders` y `POST /api/checkout`. Poner a `false` vuelve a ocultar
 * toda la tienda sin borrar nada.
 */
// El tipo explícito `boolean` evita que TS estreche el literal y marque como
// muerto el código de la tienda cuando el flag está apagado.
export const STORE_ENABLED: boolean = true
