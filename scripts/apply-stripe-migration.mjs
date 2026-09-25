/**
 * Aplica scripts/007_stripe_payments.sql sobre la base de datos de Supabase.
 *
 *   node scripts/apply-stripe-migration.mjs
 *
 * La migración es aditiva e idempotente (sólo ADD COLUMN IF NOT EXISTS e
 * índices), así que puede ejecutarse varias veces sin riesgo. Alternativa
 * manual: pegar el SQL en Supabase → SQL Editor.
 */
import fs from "node:fs"
import path from "node:path"
import "dotenv/config"
import pg from "pg"

const connectionString =
  process.env.SUPABASE_POSTGRES_URL_NON_POOLING ||
  process.env.SUPABASE_POSTGRES_URL ||
  process.env.POSTGRES_URL_NON_POOLING

if (!connectionString) {
  console.error("Falta SUPABASE_POSTGRES_URL_NON_POOLING en el entorno.")
  process.exit(1)
}

const sql = fs.readFileSync(path.join(process.cwd(), "scripts", "007_stripe_payments.sql"), "utf8")

// `sslmode` en la cadena se interpreta como verify-full en pg 8.22 y falla con
// el certificado del pooler de Supabase; lo quitamos y fijamos el SSL aquí.
const cleanedConnectionString = connectionString.replace(/([?&])sslmode=[^&]*(&|$)/, "$1").replace(/[?&]$/, "")

const client = new pg.Client({ connectionString: cleanedConnectionString, ssl: { rejectUnauthorized: false } })

try {
  await client.connect()
  await client.query(sql)
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'orders'
        AND column_name IN ('payment_status','stripe_session_id','stripe_payment_intent_id','payment_method','delivery_type','paid_at')
      ORDER BY column_name`,
  )
  console.log("Columnas presentes:", rows.map((r) => r.column_name).join(", "))
} catch (error) {
  console.error("Error aplicando la migración:", error.message)
  process.exitCode = 1
} finally {
  await client.end()
}
