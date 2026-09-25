/**
 * Efectos secundarios posteriores a la creación/confirmación de un pedido:
 * factura en PDF (Vercel Blob) y emails de Resend.
 *
 * Reutilizado por el flujo de WhatsApp (`POST /api/orders`) y por el webhook de
 * Stripe. Ninguna de estas funciones lanza: un fallo de email o de Blob nunca
 * debe tumbar un pedido ya pagado.
 */
import fs from "fs"
import path from "path"
import { put } from "@vercel/blob"
import {
  generateConfirmationEmailHTML,
  generateConfirmationEmailText,
  generateAdminNotificationEmailHTML,
  generateAdminNotificationEmailText,
} from "@/lib/email-templates"
import { getInvoicePDFBlob, type InvoiceData } from "@/lib/invoice-generator"

export type FulfillmentItem = {
  name: string
  quantity: number
  price: number
  subtotal: number
  packCookies?: Array<{ cookieId: string; cookieName: string; quantity: number }> | null
}

export type FulfillmentOrder = {
  id: string
  name?: string | null
  email: string
  whatsapp: string
  address: string
  delivery_date: string
  delivery_time: string
  note?: string | null
  total_amount: number
}

export function orderNumber(orderId: string): string {
  return orderId.slice(0, 8).toUpperCase()
}

async function readLogoBase64(): Promise<string | null> {
  try {
    const logoPath = path.join(process.cwd(), "public", "images", "crosti-logo.png")
    if (!fs.existsSync(logoPath)) return null
    const bitmap = await fs.promises.readFile(logoPath)
    return Buffer.from(bitmap).toString("base64")
  } catch (error) {
    console.error("[fulfillment] No se pudo leer el logo:", error)
    return null
  }
}

/**
 * Genera la factura y la sube a Vercel Blob.
 * Devuelve `null` si algo falla (el pedido sigue siendo válido).
 */
export async function generateAndUploadInvoice(
  order: FulfillmentOrder,
  items: FulfillmentItem[],
): Promise<string | null> {
  try {
    const invoiceData: InvoiceData = {
      orderId: order.id,
      orderNumber: orderNumber(order.id),
      date: new Date().toLocaleDateString("es-ES", { year: "numeric", month: "long", day: "numeric" }),
      customerName: order.name ?? undefined,
      customerEmail: order.email,
      customerPhone: order.whatsapp,
      customerAddress: order.address,
      deliveryDate: order.delivery_date,
      deliveryTime: order.delivery_time,
      items: items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        subtotal: item.subtotal,
        packCookies: item.packCookies ?? undefined,
      })),
      subtotal: order.total_amount,
      total: order.total_amount,
      note: order.note ?? undefined,
    }

    const logoBase64 = await readLogoBase64()
    const pdfBlob = getInvoicePDFBlob(invoiceData, logoBase64)
    const fileName = `invoices/Factura-Crosti-${orderNumber(order.id)}-${Date.now()}.pdf`

    const blob = await put(fileName, pdfBlob, { access: "public", contentType: "application/pdf" })
    console.log("[fulfillment] Factura subida a Blob:", blob.url)
    return blob.url
  } catch (error) {
    console.error("[fulfillment] Fallo generando/subiendo la factura:", error)
    return null
  }
}

function buildEmailData(order: FulfillmentOrder, items: FulfillmentItem[]) {
  return {
    orderId: order.id,
    email: order.email,
    whatsapp: order.whatsapp,
    address: order.address,
    deliveryDate: order.delivery_date,
    deliveryTime: order.delivery_time,
    totalAmount: Number(order.total_amount),
    name: order.name ?? undefined,
    note: order.note ?? undefined,
    items: items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      subtotal: item.subtotal,
      packCookies: item.packCookies ?? null,
    })),
  }
}

async function sendResendEmail(payload: Record<string, unknown>): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) {
    console.warn("[fulfillment] RESEND_API_KEY no configurada; se omite el email.")
    return false
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "Crosti Cookies <pedidos@crosticookies.com>",
        ...payload,
      }),
    })

    if (!response.ok) {
      console.error("[fulfillment] Resend respondió", response.status)
      return false
    }
    return true
  } catch (error) {
    console.error("[fulfillment] Error enviando email:", error)
    return false
  }
}

/** Email de confirmación al cliente (con factura adjunta si existe). */
export async function sendCustomerConfirmationEmail(
  order: FulfillmentOrder,
  items: FulfillmentItem[],
  invoiceUrl: string | null,
): Promise<boolean> {
  const data = buildEmailData(order, items)
  return sendResendEmail({
    to: order.email,
    subject: `Confirmación de Pedido #${orderNumber(order.id)} - Crosti Cookies`,
    html: generateConfirmationEmailHTML(data),
    text: generateConfirmationEmailText(data),
    attachments: invoiceUrl ? [{ filename: `Factura-${orderNumber(order.id)}.pdf`, path: invoiceUrl }] : [],
  })
}

/** Aviso interno de nuevo pedido. */
export async function sendAdminNotificationEmail(
  order: FulfillmentOrder,
  items: FulfillmentItem[],
): Promise<boolean> {
  // Mismo destinatario por defecto que ya usaba `POST /api/orders`.
  const adminEmail = process.env.ADMIN_EMAIL || "andresrodpaz@gmail.com"

  const data = buildEmailData(order, items)
  return sendResendEmail({
    to: adminEmail,
    subject: `🔔 Nuevo Pedido #${orderNumber(order.id)} - ${Number(order.total_amount).toFixed(2)}€`,
    html: generateAdminNotificationEmailHTML(data),
    text: generateAdminNotificationEmailText(data),
  })
}

/**
 * Factura + ambos emails. Nunca lanza.
 * `onInvoiceUrl` permite persistir la URL de la factura en la base de datos.
 */
export async function fulfillOrder(
  order: FulfillmentOrder,
  items: FulfillmentItem[],
  onInvoiceUrl?: (url: string) => Promise<void>,
): Promise<{ invoiceUrl: string | null }> {
  const invoiceUrl = await generateAndUploadInvoice(order, items)

  if (invoiceUrl && onInvoiceUrl) {
    try {
      await onInvoiceUrl(invoiceUrl)
    } catch (error) {
      console.error("[fulfillment] No se pudo guardar la URL de la factura:", error)
    }
  }

  await Promise.allSettled([
    sendCustomerConfirmationEmail(order, items, invoiceUrl),
    sendAdminNotificationEmail(order, items),
  ])

  return { invoiceUrl }
}
