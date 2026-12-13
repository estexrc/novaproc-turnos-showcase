// DEPLOY: esta función DEBE deployarse con --no-verify-jwt (config.toml:
// [functions.health] verify_jwt = false). Es un endpoint PÚBLICO de health check
// pensado para que Better Stack la pingee cada ~3 min y detecte caídas.
//
// QUÉ VERIFICA: que la app responde Y que la DB responde. El check usa la ANON KEY
// (no service_role) — simula "un cliente puede llegar a la DB". El SELECT sobre
// clinics está cubierto por la RLS existente: anon NO ve filas, pero la query
// igual responde { data: [], error: null }. El éxito del health check es "la DB
// respondió, sin importar qué retornó". Solo un error (red/DB caída) lo hace fallar.
//
// CONTRATO: GET → 200 { ok: true, ts, db_ms } | 500 { ok: false, ts, error }.
//
// F07.5 / F07.4 PUNTO 6: el captureBusinessEvent("Health check failed") de acá es
// el punto de negocio que quedó diferido en F07.4. Con esto los 6 puntos quedan
// cubiertos (5 en F07.4 + este).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { initSentry, wrapHandler, captureBusinessEvent } from "../_shared/sentry.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { getCorsHeaders, handleCorsPreflightRequest } from "../_shared/cors.ts"

initSentry("health")

serve(wrapHandler("health", async (req) => {
  // Override local de métodos: el shared declara "POST, OPTIONS" (contrato
  // compartido, no se toca). /health responde a GET, así que las respuestas
  // reales lo declaran. No afecta el preflight de OPTIONS (lo arma el shared).
  const cors = { ...getCorsHeaders(req), "Access-Control-Allow-Methods": "GET, OPTIONS" }

  // Preflight CORS: handleCorsPreflightRequest devuelve Response solo si method
  // es OPTIONS; null en cualquier otro caso.
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse

  if (req.method !== "GET") {
    return new Response(
      JSON.stringify({ ok: false, error: "method_not_allowed" }),
      { status: 405, headers: { ...cors, "Content-Type": "application/json", "Allow": "GET" } }
    )
  }

  const startedAt = performance.now()
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  )

  try {
    // RLS: anon no ve clinics → esperamos { data: [], error: null }. El check pasa
    // mientras la DB RESPONDA. Solo un error (red/DB caída) hace fallar el health.
    const { error } = await supabase
      .from("clinics")
      .select("id")
      .limit(1)
    if (error) throw new Error("db_check_failed: " + error.message)

    const elapsed = Math.round(performance.now() - startedAt)
    return new Response(
      JSON.stringify({ ok: true, ts: new Date().toISOString(), db_ms: elapsed }),
      { status: 200, headers: { ...cors, "Content-Type": "application/json" } }
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    // PUNTO 6 (F07.4): evento de negocio de fallo de health. reason ya viene sin
    // PHI (es un código de error de DB/red, no datos clínicos).
    captureBusinessEvent(
      "Health check failed",
      "error",
      { reason }
    )
    return new Response(
      JSON.stringify({ ok: false, ts: new Date().toISOString(), error: reason }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
    )
  }
}))
