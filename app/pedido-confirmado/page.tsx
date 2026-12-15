import { redirect } from "next/navigation"
import { STORE_ENABLED } from "@/lib/feature-flags"

/**
 * Alias de `/tienda/confirmacion`.
 *
 * La vista de pedido confirmado ya existía en `/tienda/confirmacion`; esta ruta
 * sólo reenvía (conservando los parámetros) para que `/pedido-confirmado`
 * también funcione, sin duplicar la página ni su diseño.
 */
export default async function PedidoConfirmadoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (!STORE_ENABLED) {
    redirect("/")
  }

  const params = await searchParams
  const query = new URLSearchParams()

  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.set(key, value)
    else if (Array.isArray(value) && value[0]) query.set(key, value[0])
  }

  const qs = query.toString()
  redirect(`/tienda/confirmacion${qs ? `?${qs}` : ""}`)
}
