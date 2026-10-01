"use client"

/**
 * /tienda/pago — formulario de pago de Crosti.
 *
 * El formulario de tarjeta es el Payment Element de Stripe, montado DENTRO de
 * esta página y tematizado con `lib/stripe-appearance.ts`, de modo que use los
 * colores, la tipografía y los radios de Crosti.
 *
 * Fase actual: SÓLO TARJETA. Apple Pay y Google Pay quedan escritos (Express
 * Checkout Element) pero apagados por `WALLETS_ENABLED` en
 * `lib/feature-flags.ts`; encender ese flag los reactiva sin tocar esta vista.
 *
 * Los datos de tarjeta los captura Stripe.js y viajan directos a Stripe: nunca
 * pasan por este servidor ni se guardan. Aquí sólo se maneja el `client_secret`
 * del pedido, que únicamente sirve para confirmar ese pago.
 *
 * El importe que se cobra es el del PaymentIntent, calculado en el servidor
 * contra la base de datos: lo que se pinta en el resumen es informativo.
 *
 * Con `?cancelado=1` la página muestra la vista de pago no completado (es la
 * vuelta del flujo anterior de Stripe Checkout y el destino de "cancelar").
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { loadStripe } from "@stripe/stripe-js"
import {
  Elements,
  ExpressCheckoutElement,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js"
import { useCartStore } from "@/lib/cart-store"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AlertCircle, CreditCard, Lock, Shield, ShoppingBag, ShoppingCart, Menu, X } from "lucide-react"
import Link from "next/link"
import Image from "next/image"
import { Footer } from "@/components/footer"
import { crostiStripeAppearance } from "@/lib/stripe-appearance"
import { WALLETS_ENABLED } from "@/lib/feature-flags"

// Clave PUBLICABLE (pk_...). La secreta jamás llega al navegador.
const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
const stripePromise = publishableKey ? loadStripe(publishableKey) : null

type SummaryLine = { key: string; name: string; quantity: number; unitPrice: number; subtotal: number }

type IntentData = {
  clientSecret: string
  orderId: string
  totalAmount: number
  deliveryType: string | null
  deliveryDate: string | null
  deliveryTime: string | null
  items: Array<{ name: string; quantity: number; unitPrice: number; subtotal: number }>
}

/* ────────────────────────────── Cabecera Crosti ────────────────────────────── */

function PagoHeader() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const scrollToSection = (sectionId: string) => {
    window.location.href = `/#${sectionId}`
    setMobileMenuOpen(false)
  }

  return (
    <>
      <header className="relative z-20 bg-[#F8E19A] flex items-center justify-between px-4 md:px-8 lg:px-16 py-4 md:py-5 border-b border-[#930021]/10">
        <Link href="/" className="flex items-center">
          <Image
            src="/images/crosti-logo-transparent.png"
            alt="Crosti Cookies Logo"
            width={200}
            height={90}
            className="h-14 md:h-16 lg:h-20 w-auto"
            priority
          />
        </Link>

        <nav className="hidden md:flex items-center gap-8 lg:gap-10">
          <Link href="/" className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium">
            Inicio
          </Link>
          <button
            onClick={() => scrollToSection("nosotros")}
            className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium"
          >
            Nosotros
          </button>
          <button
            onClick={() => scrollToSection("galletas")}
            className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium"
          >
            Galletas
          </button>
          <button
            onClick={() => scrollToSection("contacto")}
            className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium"
          >
            Contacto
          </button>
          <Link
            href="/tienda"
            className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium flex items-center gap-2 font-bold"
          >
            <ShoppingBag className="w-5 h-5" />
            Tienda
          </Link>
        </nav>

        <button
          className="md:hidden text-[#930021] p-2"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Menu"
        >
          {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </header>

      {mobileMenuOpen && (
        <div className="md:hidden absolute top-20 left-0 right-0 bg-[#F8E19A] z-30 px-4 py-4 shadow-lg border-t border-[#930021]/10">
          <nav className="flex flex-col gap-4">
            <Link href="/" className="text-[#930021] text-lg font-medium py-2" onClick={() => setMobileMenuOpen(false)}>
              Inicio
            </Link>
            <button onClick={() => scrollToSection("nosotros")} className="text-[#930021] text-lg font-medium py-2 text-left">
              Nosotros
            </button>
            <button onClick={() => scrollToSection("galletas")} className="text-[#930021] text-lg font-medium py-2 text-left">
              Galletas
            </button>
            <button onClick={() => scrollToSection("contacto")} className="text-[#930021] text-lg font-medium py-2 text-left">
              Contacto
            </button>
            <Link
              href="/tienda"
              className="text-[#930021] text-lg font-bold py-2 flex items-center gap-2"
              onClick={() => setMobileMenuOpen(false)}
            >
              <ShoppingBag className="w-5 h-5" />
              Tienda
            </Link>
          </nav>
        </div>
      )}
    </>
  )
}

/* ──────────────────────────── Resumen del pedido ──────────────────────────── */

function OrderSummaryCard({
  lines,
  total,
  deliveryDate,
  deliveryTime,
  deliveryType,
}: {
  lines: SummaryLine[]
  total: number
  deliveryDate?: string | null
  deliveryTime?: string | null
  deliveryType?: string | null
}) {
  if (lines.length === 0) return null

  return (
    <Card className="border-2 border-[#930021]/20 bg-white lg:sticky lg:top-8">
      <CardHeader className="pb-4">
        <CardTitle className="text-lg md:text-xl text-[#930021]">Resumen del Pedido</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {lines.map((line) => (
          <div key={line.key} className="flex gap-3 text-sm">
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm text-[#930021] leading-snug">{line.name}</p>
              <p className="text-xs text-[#930021]/60">
                {line.quantity}× €{line.unitPrice.toFixed(2)}
              </p>
            </div>
            <div className="font-semibold text-sm text-[#930021] whitespace-nowrap">€{line.subtotal.toFixed(2)}</div>
          </div>
        ))}

        <div className="border-t border-[#930021]/10 pt-4 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-[#930021]/60">Subtotal</span>
            <span className="text-[#930021]">€{total.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-[#930021]/60">Envío</span>
            <span className="text-[#930021] font-semibold">Gratis</span>
          </div>
          <div className="flex justify-between text-lg font-bold pt-2 border-t border-[#930021]/10">
            <span className="text-[#930021]">Total</span>
            <span className="text-[#930021]">€{total.toFixed(2)}</span>
          </div>
        </div>

        {deliveryDate && (
          <div className="pt-4 border-t border-[#930021]/10">
            <p className="text-xs font-medium mb-2 text-[#930021]">
              {deliveryType === "pickup" ? "Recogida:" : "Entrega programada:"}
            </p>
            <p className="text-xs text-[#930021]/70">{deliveryDate}</p>
            <p className="text-xs text-[#930021]/70">{deliveryTime}</p>
          </div>
        )}

        <div className="pt-4 border-t border-[#930021]/10 space-y-2">
          <div className="flex items-center gap-2 text-xs text-[#930021]/60">
            <Shield className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Pago cifrado y procesado por Stripe</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-[#930021]/60">
            <Lock className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Crosti nunca almacena los datos de tu tarjeta</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/* ────────────────────────── Formulario (Stripe Elements) ───────────────────── */

function PaymentForm({ orderId, total }: { orderId: string; total: number }) {
  const stripe = useStripe()
  const elements = useElements()
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  // Apple Pay / Google Pay sólo se anuncian si el dispositivo los ofrece.
  const [hasWallets, setHasWallets] = useState(false)

  const returnUrl = useMemo(
    () => (typeof window === "undefined" ? "" : `${window.location.origin}/tienda/confirmacion?order=${orderId}`),
    [orderId],
  )

  /**
   * Confirma el pago. Si Stripe necesita 3D Secure redirige solo; si no, vuelve
   * aquí con un error que mostramos al cliente en lenguaje comprensible.
   *
   * No marcamos nada como pagado desde el navegador: el estado real lo escribe
   * el webhook y lo comprueba `/tienda/confirmacion`.
   */
  const confirm = useCallback(async () => {
    if (!stripe || !elements) return
    setSubmitting(true)
    setErrorMessage(null)

    const { error } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: returnUrl },
    })

    // Sólo se llega aquí si la confirmación falló (si no, hubo redirección).
    if (error) {
      if (error.type === "card_error" || error.type === "validation_error") {
        setErrorMessage(error.message ?? "No hemos podido procesar tu tarjeta.")
      } else {
        // Nada técnico para el cliente; el detalle queda en la consola.
        console.error("[pago] Error confirmando el pago:", error)
        setErrorMessage("No hemos podido completar el pago. Inténtalo de nuevo.")
      }
    }
    setSubmitting(false)
  }, [stripe, elements, returnUrl])

  // `elements.submit()` pertenece al flujo diferido (sin client_secret). Aquí
  // el PaymentIntent ya existe, así que se confirma directamente: Stripe valida
  // el formulario como parte de `confirmPayment`.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    await confirm()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Apple Pay / Google Pay — apagados en esta fase (WALLETS_ENABLED).
          El bloque queda íntegro y probado: encender el flag lo reactiva. */}
      {WALLETS_ENABLED && (
        <div className={hasWallets ? "space-y-4" : "hidden"}>
          <ExpressCheckoutElement
            options={{
              buttonHeight: 48,
              paymentMethods: {
                applePay: "auto",
                googlePay: "auto",
                amazonPay: "never",
                paypal: "never",
                link: "never",
                klarna: "never",
              },
            }}
            // `availablePaymentMethods` es un objeto de banderas: sin comprobar
            // cada una, un objeto vacío contaría como monedero disponible y
            // dejaría el separador "o paga con tarjeta" suelto sobre la nada.
            onReady={({ availablePaymentMethods }) =>
              setHasWallets(Boolean(availablePaymentMethods?.applePay || availablePaymentMethods?.googlePay))
            }
            onConfirm={confirm}
          />
          <div className="flex items-center gap-3">
            <span className="h-px flex-1 bg-[#930021]/10" />
            <span className="text-xs font-semibold text-[#930021]/50 uppercase tracking-wider">o paga con tarjeta</span>
            <span className="h-px flex-1 bg-[#930021]/10" />
          </div>
        </div>
      )}

      {/* Tarjeta, con los estilos de Crosti (lib/stripe-appearance.ts).
          `link: "never"` quita el bloque de Link ("guardar mi información") que
          Stripe añade por defecto a los pagos con tarjeta. Apple/Google Pay
          siguen al flag, de modo que ahora sólo se ofrece tarjeta. */}
      <PaymentElement
        options={{
          layout: "tabs",
          wallets: {
            applePay: WALLETS_ENABLED ? "auto" : "never",
            googlePay: WALLETS_ENABLED ? "auto" : "never",
            link: "never",
          },
        }}
      />

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <Button
        type="submit"
        disabled={!stripe || submitting}
        className="bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] w-full h-12 text-base font-bold flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {submitting ? (
          <>
            <div className="w-5 h-5 border-2 border-[#F8E19A] border-t-transparent rounded-full animate-spin" />
            Procesando el pago...
          </>
        ) : (
          <>
            <CreditCard className="w-5 h-5" />
            Pagar €{total.toFixed(2)}
          </>
        )}
      </Button>

      <p className="flex items-center justify-center gap-1.5 text-xs text-[#930021]/60">
        <Lock className="w-3 h-3" />
        Pago seguro con tarjeta procesado por Stripe
      </p>

      <Button
        asChild
        variant="outline"
        className="w-full h-11 border-2 border-[#930021] text-[#930021] hover:bg-[#930021] hover:text-[#F8E19A] font-semibold"
      >
        <Link href="/tienda/checkout">Volver a los datos de entrega</Link>
      </Button>

      {/* Cancelar: no se cobra nada, el pedido sigue pendiente y el carrito
          intacto. Lleva a la vista de "pago no completado" de esta misma ruta. */}
      <Link
        href={`/tienda/pago?order=${orderId}&cancelado=1`}
        className="block text-center text-xs font-medium text-[#930021]/60 hover:text-[#930021] transition-colors"
      >
        Cancelar el pago
      </Link>
    </form>
  )
}

/* ─────────────────────── Vista de pago no completado ───────────────────────── */

function PaymentNotCompleted({
  lines,
  total,
  orderId,
}: {
  lines: SummaryLine[]
  total: number
  orderId?: string | null
}) {
  const { getTotalItems } = useCartStore()
  // Si conservamos el pedido, reintentar vuelve a su mismo pago pendiente; si
  // no, se rehace desde los datos de entrega.
  const retryHref = orderId ? `/tienda/pago?order=${orderId}` : "/tienda/checkout"

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6 md:mb-8 bg-[#930021]/5 border border-[#930021]/20 rounded-xl p-3 md:p-4 flex items-center gap-2 md:gap-3">
        <AlertCircle className="w-5 h-5 md:w-6 md:h-6 text-[#930021] flex-shrink-0" />
        <div className="flex-1">
          <p className="text-xs md:text-sm font-medium text-[#930021]">No se ha realizado ningún cargo</p>
          <p className="text-[10px] md:text-xs text-[#930021]/70">
            Tu pedido sigue guardado y tu carrito conserva todos los productos
          </p>
        </div>
      </div>

      <div className="animate-slide-up">
        <Card className="border-2 border-[#930021]/20 bg-white">
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg md:text-xl text-[#930021]">
              <ShoppingCart className="w-5 h-5" />
              Pago no completado
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <p className="text-sm md:text-base text-[#930021]/70 leading-relaxed">
              Has salido del pago sin completarlo. Puedes retomarlo cuando quieras: tus galletas te esperan en el
              carrito.
            </p>

            <div className="space-y-3">
              <Button
                asChild
                className="w-full h-12 md:h-11 bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] font-bold text-base md:text-sm"
                size="lg"
              >
                <Link href={retryHref}>Reintentar el pago</Link>
              </Button>

              <Button
                asChild
                variant="outline"
                className="w-full h-12 md:h-11 border-2 border-[#930021] text-[#930021] hover:bg-[#930021] hover:text-[#F8E19A] font-semibold"
              >
                <Link href="/tienda">
                  Volver al carrito
                  {getTotalItems() > 0 && ` (${getTotalItems()})`}
                </Link>
              </Button>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2 text-xs text-[#930021]/60">
              <Lock className="w-3 h-3" />
              <span>Los pagos con tarjeta los procesa Stripe de forma segura</span>
            </div>
          </CardContent>
        </Card>

        {lines.length > 0 && (
          <div className="mt-6">
            <OrderSummaryCard lines={lines} total={total} />
          </div>
        )}
      </div>
    </div>
  )
}

/* ───────────────────────────────── Página ──────────────────────────────────── */

function PagoContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { items, getTotalPrice } = useCartStore()

  const orderId = searchParams.get("order")
  const cancelled = searchParams.get("cancelado") === "1"

  const [intent, setIntent] = useState<IntentData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!orderId || cancelled) return
    let aborted = false

    fetch("/api/checkout/intent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId }),
    })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}))
        if (aborted) return
        if (res.status === 409 && payload.alreadyPaid) {
          // Ya estaba cobrado: su sitio es la confirmación, no el formulario.
          router.replace(`/tienda/confirmacion?order=${orderId}`)
          return
        }
        if (!res.ok || !payload.clientSecret) {
          setLoadError(payload.error ?? "No se pudo preparar el pago. Inténtalo de nuevo.")
          return
        }
        setIntent(payload as IntentData)
      })
      .catch((error) => {
        console.error("[pago] Error pidiendo el client_secret:", error)
        if (!aborted) setLoadError("No se pudo preparar el pago. Inténtalo de nuevo.")
      })

    return () => {
      aborted = true
    }
  }, [orderId, cancelled, router])

  // Resumen: el del pedido si lo tenemos; si no, el carrito (que se conserva).
  const lines: SummaryLine[] = intent?.items.length
    ? intent.items.map((item, index) => ({
        key: `${item.name}-${index}`,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        subtotal: item.subtotal,
      }))
    : items.map((item) => ({
        key: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.price,
        subtotal: item.price * item.quantity,
      }))

  const total = intent ? intent.totalAmount : getTotalPrice()

  const elementsOptions = intent
    ? { clientSecret: intent.clientSecret, appearance: crostiStripeAppearance, locale: "es" as const }
    : null

  return (
    <div className="min-h-screen bg-[#F8E19A] flex flex-col animate-fade-in">
      <PagoHeader />

      <div className="container mx-auto px-4 py-8 lg:py-12 flex-1">
        {cancelled || !orderId ? (
          <PaymentNotCompleted lines={lines} total={total} orderId={orderId} />
        ) : (
          <div className="max-w-4xl mx-auto">
            <h1 className="text-2xl md:text-3xl font-bold mb-6 md:mb-8 text-[#930021]">Finalizar Pago</h1>

            <div className="grid lg:grid-cols-2 gap-6 md:gap-8">
              <div>
                <Card className="border-2 border-[#930021]/20 bg-white">
                  <CardHeader className="pb-4">
                    <CardTitle className="flex items-center gap-2 text-lg md:text-xl text-[#930021]">
                      <CreditCard className="w-5 h-5" />
                      Información de Pago
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {loadError ? (
                      <div className="space-y-4">
                        <div
                          role="alert"
                          className="rounded-xl bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-sm font-medium flex items-start gap-2"
                        >
                          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                          <span>{loadError}</span>
                        </div>
                        <Button
                          asChild
                          className="w-full h-12 bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] font-bold"
                        >
                          <Link href="/tienda/checkout">Volver al checkout</Link>
                        </Button>
                        <Button
                          asChild
                          variant="outline"
                          className="w-full h-11 border-2 border-[#930021] text-[#930021] hover:bg-[#930021] hover:text-[#F8E19A] font-semibold"
                        >
                          <Link href="/tienda">Volver al carrito</Link>
                        </Button>
                      </div>
                    ) : !stripePromise ? (
                      <p className="text-sm text-[#930021]/70">
                        El pago con tarjeta no está disponible en este momento. Puedes finalizar tu pedido por WhatsApp
                        desde el checkout.
                      </p>
                    ) : !elementsOptions ? (
                      <div className="flex items-center gap-2 py-10 justify-center text-[#930021]">
                        <div className="w-5 h-5 border-2 border-[#930021] border-t-transparent rounded-full animate-spin" />
                        <span className="text-sm font-medium">Preparando el pago seguro...</span>
                      </div>
                    ) : (
                      <Elements stripe={stripePromise} options={elementsOptions}>
                        <PaymentForm orderId={orderId} total={total} />
                      </Elements>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div>
                <OrderSummaryCard
                  lines={lines}
                  total={total}
                  deliveryDate={intent?.deliveryDate}
                  deliveryTime={intent?.deliveryTime}
                  deliveryType={intent?.deliveryType}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      <Footer />
    </div>
  )
}

export default function PaymentPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8E19A] flex items-center justify-center">
          <p className="text-[#930021]">Cargando...</p>
        </div>
      }
    >
      <PagoContent />
    </Suspense>
  )
}
