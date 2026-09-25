/**
 * Cliente de Stripe — SÓLO SERVIDOR.
 *
 * `STRIPE_SECRET_KEY` jamás debe importarse desde un Client Component: este
 * módulo no lleva "use client" y sólo se importa desde route handlers
 * (`app/api/**`). La clave pública (`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`) no
 * se usa aquí porque el pago se hace con Stripe Checkout alojado (redirección),
 * no con Elements.
 */
import Stripe from "stripe"

let cached: Stripe | null = null

/** Devuelve el cliente de Stripe o lanza si falta la configuración. */
export function getStripe(): Stripe {
  if (cached) return cached

  const secretKey = process.env.STRIPE_SECRET_KEY
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY no está configurada")
  }

  cached = new Stripe(secretKey, {
    // Fijamos la versión para que un cambio en el dashboard no rompa el flujo.
    apiVersion: "2025-08-27.basil",
    appInfo: { name: "Crosti Cookies", url: "https://crosti.es" },
  })

  return cached
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY)
}

/** URL base absoluta para construir success_url / cancel_url. */
export function getAppUrl(): string {
  const url =
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "http://localhost:3000"
  return url.replace(/\/$/, "")
}
