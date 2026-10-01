"use client"

/**
 * /tienda/confirmacion — pedido confirmado.
 *
 * Es la `success_url` de Stripe, pero la vuelta de Stripe NO es la fuente de
 * verdad del pago: el estado real se consulta a `GET /api/orders/[id]`, que
 * refleja lo que haya escrito el webhook. Mientras el webhook no haya llegado,
 * la página muestra "confirmando el pago" y reintenta.
 */

import { useSearchParams, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import Link from "next/link"
import Image from "next/image"
import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, Calendar, Clock, Mail, Download, Loader2, AlertCircle } from "lucide-react"
import { useCartStore } from "@/lib/cart-store"

type OrderItem = {
  cookie_name: string
  quantity: number
  unit_price: number
  subtotal: number
  pack_cookies?: Array<{ cookieId: string; cookieName: string; quantity: number }> | null
}

type Order = {
  id: string
  name?: string | null
  email: string
  whatsapp: string
  address: string
  delivery_date: string
  delivery_time: string
  delivery_type?: string | null
  note?: string | null
  status: string
  payment_status: string
  payment_method?: string | null
  total_amount: number
  invoice_url?: string | null
  order_items: OrderItem[]
}

const POLL_INTERVAL_MS = 2500
const MAX_POLLS = 12

function ConfirmacionContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { clearCart } = useCartStore()
  const [order, setOrder] = useState<Order | null>(null)
  const [legacyOrder, setLegacyOrder] = useState<any>(null)
  const [loadError, setLoadError] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const pollsRef = useRef(0)
  const cartClearedRef = useRef(false)

  // `order` es el flujo de Stripe; `orderId` mantiene compatibilidad con
  // enlaces antiguos.
  const orderId = searchParams.get("order") || searchParams.get("orderId")
  const legacyEmail = searchParams.get("email")
  const legacyDate = searchParams.get("date")
  const legacyTime = searchParams.get("time")
  const legacyTotal = searchParams.get("total")

  const isPaid = order?.payment_status === "paid"
  const isPending = Boolean(order) && order?.payment_status === "pending"
  const isFailed = order?.payment_status === "failed" || order?.payment_status === "expired"

  const fetchOrder = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/orders/${id}`, { cache: "no-store" })
      if (!res.ok) {
        setLoadError(true)
        return null
      }
      const data = await res.json()
      setOrder(data.order)
      return data.order as Order
    } catch {
      setLoadError(true)
      return null
    }
  }, [])

  // Estado real del pedido + reintentos mientras el webhook no confirme el pago.
  useEffect(() => {
    if (!orderId) return
    let timer: ReturnType<typeof setTimeout>
    let cancelled = false

    const tick = async () => {
      const fetched = await fetchOrder(orderId)
      if (cancelled) return
      if (fetched && fetched.payment_status === "pending" && pollsRef.current < MAX_POLLS) {
        pollsRef.current += 1
        timer = setTimeout(tick, POLL_INTERVAL_MS)
      }
    }

    tick()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [orderId, fetchOrder])

  // El carrito se vacía sólo cuando el pago está confirmado.
  useEffect(() => {
    if (isPaid && !cartClearedRef.current) {
      cartClearedRef.current = true
      clearCart()
    }
  }, [isPaid, clearCart])

  // Flujo antiguo (WhatsApp): confirmación guardada en localStorage.
  useEffect(() => {
    if (orderId) return

    const storedOrder = localStorage.getItem("crosti-last-order")
    if (storedOrder) {
      const parsed = JSON.parse(storedOrder)
      if (Date.now() - parsed.timestamp < 5 * 60 * 1000) {
        setLegacyOrder(parsed)
        clearCart()
        localStorage.removeItem("crosti-last-order")
        return
      }
    }
    router.push("/tienda")
  }, [orderId, clearCart, router])

  if (!order && !legacyOrder && !loadError) {
    return (
      <div className="min-h-screen bg-[#F8E19A] flex items-center justify-center">
        <p className="text-[#930021] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Verificando pedido...
        </p>
      </div>
    )
  }

  if (loadError && !order && !legacyOrder) {
    return (
      <div className="min-h-screen bg-[#F8E19A] flex items-center justify-center p-4">
        <Card className="max-w-md w-full border-2 border-[#930021]/20 bg-white">
          <CardContent className="pt-6 text-center">
            <h2 className="text-2xl font-bold mb-4 text-[#930021]">No encontramos tu pedido</h2>
            <p className="text-[#930021]/70 mb-6">Revisa el enlace o escríbenos y lo comprobamos contigo.</p>
            <Button asChild className="bg-[#930021] hover:bg-[#930021]/90 text-[#F8E19A]">
              <Link href="/tienda">Ir a la tienda</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const displayId = order?.id ?? legacyOrder?.orderId ?? orderId ?? ""
  const displayEmail = order?.email ?? legacyOrder?.email ?? legacyEmail
  const displayDate = order?.delivery_date ?? legacyOrder?.date ?? legacyDate
  const displayTime = order?.delivery_time ?? legacyOrder?.time ?? legacyTime
  const displayTotal = order ? Number(order.total_amount).toFixed(2) : (legacyOrder?.total ?? legacyTotal)

  const displayItems: Array<{ name: string; quantity: number; subtotal: number }> = order
    ? order.order_items.map((item) => ({
        name: item.cookie_name,
        quantity: item.quantity,
        subtotal: Number(item.subtotal),
      }))
    : (legacyOrder?.items ?? []).map((item: any) => ({
        name: item.name,
        quantity: item.quantity,
        subtotal: item.price * item.quantity,
      }))

  const heading = isPending ? "Confirmando tu pago" : isFailed ? "Pago no completado" : "¡Pedido Confirmado!"

  const handleDownloadInvoice = async () => {
    if (order?.invoice_url) {
      window.open(order.invoice_url, "_blank")
      return
    }

    const source = order
      ? {
          orderId: order.id,
          customerName: order.name ?? undefined,
          customerEmail: order.email,
          customerPhone: order.whatsapp,
          customerAddress: order.address,
          deliveryDate: order.delivery_date,
          deliveryTime: order.delivery_time,
          items: order.order_items.map((item) => ({
            name: item.cookie_name,
            quantity: item.quantity,
            price: Number(item.unit_price),
            subtotal: Number(item.subtotal),
            packCookies: item.pack_cookies ?? undefined,
          })),
          total: Number(order.total_amount),
          note: order.note ?? undefined,
        }
      : legacyOrder
        ? {
            orderId: legacyOrder.orderId,
            customerName: legacyOrder.name,
            customerEmail: legacyOrder.email,
            customerPhone: legacyOrder.whatsapp,
            customerAddress: legacyOrder.address,
            deliveryDate: legacyOrder.date,
            deliveryTime: legacyOrder.time,
            items: (legacyOrder.items ?? []).map((item: any) => ({
              name: item.name,
              quantity: item.quantity,
              price: item.price,
              subtotal: item.price * item.quantity,
              packCookies: item.packCookies || undefined,
            })),
            total: Number(legacyOrder.total),
            note: legacyOrder.note,
          }
        : null

    if (!source) return

    setIsDownloading(true)
    try {
      const response = await fetch("/api/generate-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...source,
          orderNumber: source.orderId.slice(0, 8).toUpperCase(),
          date: new Date().toLocaleDateString("es-ES", { year: "numeric", month: "long", day: "numeric" }),
          subtotal: source.total,
        }),
      })

      if (!response.ok) throw new Error("Error al generar la factura")

      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `Factura-Crosti-${source.orderId.slice(0, 8).toUpperCase()}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
    } catch (error) {
      console.error("Error downloading invoice:", error)
      alert("Error al descargar la factura. Por favor, inténtalo de nuevo.")
    } finally {
      setIsDownloading(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#F8E19A] flex items-center justify-center py-12 px-4">
      <div className="max-w-6xl w-full">
        <Card className="border-none shadow-2xl bg-white overflow-hidden rounded-3xl">
          <CardContent className="p-0">
            <div className="grid md:grid-cols-2 gap-0 min-h-[600px]">
              {/* Left Column: Content */}
              <div className="p-8 md:p-16 flex flex-col justify-center h-full relative">
                {/* Background Pattern */}
                <div className="absolute top-0 left-0 w-full h-full bg-[url('/noise.png')] opacity-5 pointer-events-none"></div>

                <div className="relative z-10">
                  <div className="mb-10">
                    <div
                      className={`inline-flex items-center justify-center w-20 h-20 rounded-full mb-6 shadow-sm ${
                        isPending ? "bg-[#FEF3C7]" : isFailed ? "bg-[#FEE2E2]" : "bg-[#d1fae5]"
                      }`}
                    >
                      {isPending ? (
                        <Loader2 className="w-10 h-10 text-[#B45309] animate-spin" />
                      ) : isFailed ? (
                        <AlertCircle className="w-10 h-10 text-[#B91C1C]" />
                      ) : (
                        <CheckCircle2 className="w-10 h-10 text-[#059669]" />
                      )}
                    </div>
                    <h1 className="text-4xl md:text-5xl font-bold text-[#930021] mb-4 tracking-tight">{heading}</h1>
                    <p className="text-xl text-[#924C14] leading-relaxed">
                      {isPending ? (
                        <>
                          Estamos confirmando el pago con el banco.
                          <br />
                          <span className="text-[#6B5B52] text-base">
                            Esto tarda unos segundos, no cierres esta página.
                          </span>
                        </>
                      ) : isFailed ? (
                        <>
                          No hemos podido cobrar el pedido.
                          <br />
                          <span className="text-[#6B5B52] text-base">
                            No se te ha cobrado nada. Puedes intentarlo de nuevo.
                          </span>
                        </>
                      ) : (
                        <>
                          Tu pedido ha sido recibido con éxito.
                          <br />
                          <span className="text-[#6B5B52] text-base">Hemos enviado los detalles a tu correo.</span>
                        </>
                      )}
                    </p>
                  </div>

                  {displayId && (
                    <div className="space-y-6 mb-10 bg-[#FAF7F2] p-8 rounded-2xl border border-[#F0E5D3]">
                      <div className="flex flex-col gap-1 pb-6 border-b border-[#E5DACE]">
                        <span className="text-xs font-bold text-[#924C14] uppercase tracking-widest">
                          Número de Pedido
                        </span>
                        <span className="font-mono text-3xl font-bold text-[#930021] tracking-wider">
                          #{displayId.slice(0, 8).toUpperCase()}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        {displayEmail && (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 text-[#924C14] mb-1">
                              <Mail className="w-4 h-4" />
                              <span className="text-xs font-bold uppercase tracking-wider">Email</span>
                            </div>
                            <span className="text-[#1F2937] font-medium break-all">{displayEmail}</span>
                          </div>
                        )}

                        {displayDate && (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 text-[#924C14] mb-1">
                              <Calendar className="w-4 h-4" />
                              <span className="text-xs font-bold uppercase tracking-wider">
                                {order?.delivery_type === "pickup" ? "Recogida" : "Entrega"}
                              </span>
                            </div>
                            <span className="text-[#1F2937] font-medium">{displayDate}</span>
                            <span className="text-[#6B5B52] text-sm flex items-center gap-1">
                              <Clock className="w-3 h-3" /> {displayTime}
                            </span>
                          </div>
                        )}
                      </div>

                      {displayItems.length > 0 && (
                        <div className="pt-6 border-t border-[#E5DACE] space-y-2">
                          <span className="text-xs font-bold text-[#924C14] uppercase tracking-widest">Productos</span>
                          {displayItems.map((item, index) => (
                            <div key={`${item.name}-${index}`} className="flex justify-between items-baseline gap-3">
                              <span className="text-[#1F2937] text-sm">
                                {item.name} <span className="font-bold">×{item.quantity}</span>
                              </span>
                              <span className="text-[#6B5B52] text-sm whitespace-nowrap">
                                €{item.subtotal.toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {displayTotal && (
                        <div className="pt-6 border-t border-[#E5DACE] flex justify-between items-end">
                          <span className="text-sm font-medium text-[#6B5B52]">
                            {isPaid ? "Total Pagado" : "Total"}
                          </span>
                          <span className="text-3xl font-bold text-[#930021]">€{displayTotal}</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-4">
                    {isFailed ? (
                      <Button
                        asChild
                        className="w-full h-14 bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] font-bold text-lg rounded-xl shadow-lg hover:shadow-xl transition-all"
                      >
                        {/* Reintentar vuelve al pago del MISMO pedido pendiente;
                            sin id, se rehace desde los datos de entrega. */}
                        <Link href={order?.id ? `/tienda/pago?order=${order.id}` : "/tienda/checkout"}>
                          Reintentar el pago
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        onClick={handleDownloadInvoice}
                        disabled={isDownloading || isPending}
                        className="w-full h-14 bg-[#930021] hover:bg-[#7a001b] text-[#F8E19A] font-bold text-lg rounded-xl shadow-lg hover:shadow-xl transition-all"
                      >
                        <Download className="w-5 h-5 mr-2" />
                        {isDownloading ? "Generando factura..." : "Descargar Factura PDF"}
                      </Button>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                      <Button
                        asChild
                        variant="outline"
                        className="h-12 border-2 border-[#930021] text-[#930021] hover:bg-[#930021] hover:text-[#F8E19A] font-semibold rounded-xl transition-colors"
                      >
                        {/* Tras un fallo el carrito sigue intacto, así que la
                            vuelta a /tienda es literalmente "volver al carrito". */}
                        <Link href="/tienda">{isFailed ? "Volver al carrito" : "Tienda"}</Link>
                      </Button>
                      <Button
                        asChild
                        variant="ghost"
                        className="h-12 text-[#6B5B52] hover:text-[#930021] hover:bg-[#FAF7F2] font-semibold rounded-xl transition-colors"
                      >
                        <Link href="/">Volver al Inicio</Link>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Visual */}
              <div className="hidden md:flex flex-col items-center justify-center bg-[#930021] p-16 h-full relative overflow-hidden">
                {/* Decorative Circles */}
                <div className="absolute top-0 right-0 w-96 h-96 bg-[#F8E19A] rounded-full mix-blend-overlay opacity-10 blur-3xl translate-x-1/2 -translate-y-1/2"></div>
                <div className="absolute bottom-0 left-0 w-80 h-80 bg-[#F8E19A] rounded-full mix-blend-overlay opacity-10 blur-3xl -translate-x-1/2 translate-y-1/2"></div>

                <div className="relative z-10 w-full max-w-md aspect-square flex items-center justify-center">
                  <div className="absolute inset-0 bg-white/5 rounded-full blur-2xl transform scale-90"></div>
                  <Image
                    src="/images/crosti-bag-transparent.png"
                    alt="Crosti Bag"
                    width={500}
                    height={600}
                    className="w-full h-auto object-contain drop-shadow-2xl hover:scale-105 transition-transform duration-700"
                    priority
                  />
                </div>

                <div className="text-center mt-12 relative z-10">
                  <h3 className="text-[#F8E19A] text-3xl font-bold mb-3 tracking-tight">Gracias por elegirnos</h3>
                  <p className="text-[#F8E19A]/80 text-lg">Hacemos cada galleta con amor para ti.</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export default function ConfirmacionPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8E19A] flex items-center justify-center">
          <p className="text-[#930021]">Cargando...</p>
        </div>
      }
    >
      <ConfirmacionContent />
    </Suspense>
  )
}
