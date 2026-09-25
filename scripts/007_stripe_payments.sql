-- ============================================
-- 007 — Pagos con Stripe
-- ============================================
-- Migración aditiva: sólo añade columnas nullables e índices, no borra ni
-- modifica datos existentes. Es idempotente (se puede ejecutar varias veces).
--
-- Ejecutar en Supabase → SQL Editor.

-- Estado del pago, independiente del estado logístico del pedido (`status`).
-- Valores: pending | paid | failed | expired | refunded
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';

-- Referencias de Stripe. NUNCA se guardan datos de tarjeta: sólo estos ids.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS stripe_session_id TEXT;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT;

-- Método de pago usado para crear el pedido: whatsapp | stripe
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'whatsapp';

-- Entrega a domicilio o recogida en tienda (el checkout ya lo enviaba).
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_type TEXT NOT NULL DEFAULT 'delivery';

-- Marca temporal del momento en que el webhook confirmó el cobro.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP WITH TIME ZONE;

-- Un session id de Stripe no puede corresponder a dos pedidos (idempotencia).
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_stripe_session_id
  ON public.orders (stripe_session_id)
  WHERE stripe_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_payment_status
  ON public.orders (payment_status);

COMMENT ON COLUMN public.orders.payment_status IS 'pending | paid | failed | expired | refunded — lo escribe el webhook de Stripe, nunca el navegador';
COMMENT ON COLUMN public.orders.stripe_session_id IS 'Stripe Checkout Session id (cs_...)';
COMMENT ON COLUMN public.orders.stripe_payment_intent_id IS 'Stripe PaymentIntent id (pi_...)';
COMMENT ON COLUMN public.orders.payment_method IS 'whatsapp | stripe';
COMMENT ON COLUMN public.orders.delivery_type IS 'delivery | pickup';
