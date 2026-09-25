"use client"

/**
 * /tienda/pago — vista de pago no completado.
 *
 * Es la `cancel_url` de Stripe Checkout: si el cliente cierra o cancela el
 * pago, vuelve aquí con `?order=<id>&cancelado=1`. El carrito NO se vacía
 * hasta que el pago se confirma, así que los productos siguen intactos.
 *
 * Ya no existe formulario de tarjeta: los datos de tarjeta los procesa Stripe
 * íntegramente y nunca pasan por esta aplicación.
 */

import { Suspense, useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useCartStore } from "@/lib/cart-store"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AlertCircle, Lock, ShoppingBag, ShoppingCart, Menu, X } from "lucide-react"
import Link from "next/link"
import Image from "next/image"
import { Footer } from "@/components/footer"

type OrderSummary = {
  id: string
  total_amount: number
  delivery_date: string
  delivery_time: string
  payment_status: string
  order_items: Array<{ cookie_name: string; quantity: number; unit_price: number; subtotal: number }>
}

function PagoContent() {
  const searchParams = useSearchParams()
  const { items, getTotalPrice, getTotalItems } = useCartStore()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [order, setOrder] = useState<OrderSummary | null>(null)

  const orderId = searchParams.get("order")

  useEffect(() => {
    if (!orderId) return
    let cancelled = false

    fetch(`/api/orders/${orderId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.order) setOrder(data.order)
      })
      .catch(() => {
        /* El resumen del carrito basta si la consulta falla. */
      })

    return () => {
      cancelled = true
    }
  }, [orderId])

  const scrollToSection = (sectionId: string) => {
    window.location.href = `/#${sectionId}`
    setMobileMenuOpen(false)
  }

  // Preferimos las líneas del pedido; si no hay, el carrito (que se conserva).
  const summaryLines = order?.order_items?.length
    ? order.order_items.map((item) => ({
        key: item.cookie_name,
        name: item.cookie_name,
        quantity: item.quantity,
        unitPrice: Number(item.unit_price),
        subtotal: Number(item.subtotal),
      }))
    : items.map((item) => ({
        key: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.price,
        subtotal: item.price * item.quantity,
      }))

  const summaryTotal = order ? Number(order.total_amount) : getTotalPrice()

  return (
    <div className="min-h-screen bg-[#F8E19A] flex flex-col animate-fade-in">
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
          <Link
            href="/"
            className="text-[#930021] hover:opacity-80 transition-opacity text-base lg:text-lg font-medium"
          >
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
            <button
              onClick={() => scrollToSection("nosotros")}
              className="text-[#930021] text-lg font-medium py-2 text-left"
            >
              Nosotros
            </button>
            <button
              onClick={() => scrollToSection("galletas")}
              className="text-[#930021] text-lg font-medium py-2 text-left"
            >
              Galletas
            </button>
            <button
              onClick={() => scrollToSection("contacto")}
              className="text-[#930021] text-lg font-medium py-2 text-left"
            >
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

      <div className="container mx-auto px-4 py-8 lg:py-12 flex-1">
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
                  Has salido del pago sin completarlo. Puedes retomarlo cuando quieras: tus galletas te esperan en
                  el carrito.
                </p>

                <div className="space-y-3">
                  <Button
                    asChild
                    className="w-full h-12 md:h-11 bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] font-bold text-base md:text-sm"
                    size="lg"
                  >
                    <Link href="/tienda/checkout">Reintentar el pago</Link>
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

            {summaryLines.length > 0 && (
              <Card className="border-2 border-[#930021]/20 bg-white mt-6">
                <CardHeader>
                  <CardTitle className="text-base text-[#930021]">Resumen del Pedido</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {summaryLines.map((line) => (
                    <div key={line.key} className="flex gap-3 text-sm">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-xs text-[#930021]">{line.name}</p>
                        <p className="text-xs text-[#930021]/60">
                          {line.quantity}x €{line.unitPrice.toFixed(2)}
                        </p>
                      </div>
                      <div className="font-semibold text-sm text-[#930021]">€{line.subtotal.toFixed(2)}</div>
                    </div>
                  ))}

                  <div className="border-t border-[#930021]/10 pt-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-[#930021]/60">Subtotal</span>
                      <span className="text-[#930021]">€{summaryTotal.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-[#930021]/60">Envío</span>
                      <span className="text-[#930021] font-semibold">Gratis</span>
                    </div>
                    <div className="flex justify-between text-lg font-bold pt-2 border-t border-[#930021]/10">
                      <span className="text-[#930021]">Total</span>
                      <span className="text-[#930021]">€{summaryTotal.toFixed(2)}</span>
                    </div>
                  </div>

                  {order && (
                    <div className="pt-4 border-t border-[#930021]/10">
                      <p className="text-xs font-medium mb-2 text-[#930021]">Entrega programada:</p>
                      <p className="text-xs text-[#930021]/70">{order.delivery_date}</p>
                      <p className="text-xs text-[#930021]/70">{order.delivery_time}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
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
