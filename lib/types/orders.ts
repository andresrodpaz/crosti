export type CartItem = {
  id: string
  name: string
  price: number
  quantity: number
  imageUrl?: string
  isPack?: boolean
  packCookies?: Array<{
    cookieId: string
    cookieName: string
    quantity: number
  }>
  type?: string
  image?: string
  boxId?: string
  boxCookies?: Array<{
    cookieId: string
    cookieName: string
    quantity: number
  }>
}

/** Estado logístico del pedido (columna `orders.status`). */
export type OrderStatus =
  | "pending"
  | "paid"
  | "confirmed"
  | "preparing"
  | "shipped"
  | "delivered"
  | "cancelled"

/** Estado del cobro (columna `orders.payment_status`). Lo escribe el webhook. */
export type PaymentStatus = "pending" | "paid" | "failed" | "expired" | "refunded"

export type Order = {
  id?: string
  name?: string | null
  email: string
  whatsapp: string
  address: string
  delivery_date: string
  delivery_time: string
  /** "delivery" | "pickup" — preparado para añadir envío en el futuro. */
  delivery_type?: string
  note?: string | null
  status?: OrderStatus | string
  payment_status?: PaymentStatus | string
  /** "whatsapp" | "stripe" */
  payment_method?: string
  /** Referencias de Stripe. Nunca se guardan datos de tarjeta. */
  stripe_session_id?: string | null
  stripe_payment_intent_id?: string | null
  paid_at?: string | null
  total_amount: number
  invoice_url?: string | null
  created_at?: string
  updated_at?: string
}

export type OrderItem = {
  id?: string
  order_id: string
  cookie_id: string
  cookie_name: string
  quantity: number
  unit_price: number
  subtotal: number
  pack_cookies?: Array<{
    cookieId: string
    cookieName: string
    quantity: number
  }> | null
  created_at?: string
}
