/**
 * Tema de Crosti para los Elements de Stripe.
 *
 * Reproduce con la Appearance API los mismos tokens que ya usa la aplicación,
 * de modo que el formulario de tarjeta no parezca incrustado de fuera:
 *
 *   #930021  granate de marca (botones, textos, bordes)
 *   #F8E19A  amarillo de fondo
 *   Work Sans tipografía (`--font-work-sans` en `app/layout.tsx`)
 *   rounded-xl / border-2 border-[#930021]/20  igual que `components/ui/input`
 *     tal y como se usa en `/tienda/checkout`
 *
 * Es sólo presentación: no contiene ninguna clave ni dato sensible, por eso
 * puede importarse desde un Client Component.
 */
import type { Appearance } from "@stripe/stripe-js"

export const CROSTI_BURGUNDY = "#930021"
export const CROSTI_BURGUNDY_DARK = "#7a001b"
export const CROSTI_YELLOW = "#F8E19A"

export const crostiStripeAppearance: Appearance = {
  theme: "stripe",
  variables: {
    colorPrimary: CROSTI_BURGUNDY,
    colorBackground: "#ffffff",
    colorText: CROSTI_BURGUNDY,
    colorTextSecondary: "rgba(147, 0, 33, 0.7)",
    colorTextPlaceholder: "rgba(147, 0, 33, 0.4)",
    colorDanger: "#B91C1C",
    colorIcon: CROSTI_BURGUNDY,
    // Work Sans es la fuente de la app; se carga vía next/font en el layout.
    fontFamily: '"Work Sans", ui-sans-serif, system-ui, sans-serif',
    fontSizeBase: "16px",
    // `--radius: 1rem` en app/globals.css → rounded-xl.
    borderRadius: "12px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": {
      border: "1px solid rgba(147, 0, 33, 0.2)",
      boxShadow: "none",
      padding: "12px",
      fontSize: "16px",
    },
    ".Input:focus": {
      border: `1px solid ${CROSTI_BURGUNDY}`,
      boxShadow: "0 0 0 3px rgba(147, 0, 33, 0.12)",
      outline: "none",
    },
    ".Input--invalid": {
      border: "1px solid #B91C1C",
      boxShadow: "none",
    },
    ".Label": {
      fontWeight: "500",
      fontSize: "14px",
      color: CROSTI_BURGUNDY,
      marginBottom: "6px",
    },
    ".Tab": {
      border: "1px solid rgba(147, 0, 33, 0.2)",
      boxShadow: "none",
    },
    ".Tab--selected": {
      border: `2px solid ${CROSTI_BURGUNDY}`,
      backgroundColor: "rgba(248, 225, 154, 0.35)",
      boxShadow: "none",
    },
    ".TabLabel": { color: CROSTI_BURGUNDY },
    ".TabIcon": { fill: CROSTI_BURGUNDY },
    ".Error": {
      color: "#B91C1C",
      fontSize: "13px",
      marginTop: "6px",
    },
  },
}
