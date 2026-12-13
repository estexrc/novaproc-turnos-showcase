// DEPLOY: esta función DEBE deployarse con --no-verify-jwt porque acepta
// llamadas anónimas desde el flujo "Olvidé mi contraseña" (sin sesión).
// La auth opcional la maneja assertCaller({ mode: 'optional' }) internamente.
//
// FLUJO: Esta función responde 200 genérico apenas hace el lookup en DB.
// El envío del email (Resend) corre en background via EdgeRuntime.waitUntil
// para evitar timing-based user enumeration — el cliente no espera a que
// Resend responda, por lo que existe-vs-no-existe tardan lo mismo.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { getCorsHeaders, handleCorsPreflightRequest } from '../_shared/cors.ts'
import { assertCaller } from '../_shared/auth.ts'
import { sendEmail } from '../_shared/resend.ts'
import { renderTemplate } from '../_shared/templates.ts'
import { emailHtml } from './email-template.ts'
import { maskEmail } from '../_shared/utils.ts'
import { initSentry, wrapHandler, captureBusinessEvent } from '../_shared/sentry.ts'
// F07.4 P7 — captura explícita dentro de EdgeRuntime.waitUntil(): tras filtrar
// DenoServe/GlobalHandlers en F07.3, los errores en background NO se auto-capturan.
import * as Sentry from "npm:@sentry/deno@^10"

initSentry("send-recovery-email")

// ============================================================================
// Rate limit en memoria — primera capa, NO bulletproof.
// Limitaciones conocidas:
// - Por instancia de Edge Function. Supabase puede correr múltiples instancias.
// - Sin persistencia entre cold starts.
// - Por email solo, no por IP.
// Fase 7: migrar a tabla en DB con TTL para defensa real contra abuso.
// ============================================================================
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const RATE_LIMIT_CLEANUP_MS = 60 * 60 * 1000
const rateLimitMap = new Map<string, number>()

function checkAndUpdateRateLimit(email: string): boolean {
  const now = Date.now()
  // Cleanup entries >1h
  for (const [key, ts] of rateLimitMap.entries()) {
    if (now - ts > RATE_LIMIT_CLEANUP_MS) rateLimitMap.delete(key)
  }
  const last = rateLimitMap.get(email)
  if (last && (now - last) < RATE_LIMIT_WINDOW_MS) return false
  rateLimitMap.set(email, now)
  return true
}

// ============================================================================
// Constant-time guard — previene timing-based user enumeration.
// Ambos paths (email existe / no existe) tardan al menos TARGET_MS.
// ============================================================================
const TARGET_RESPONSE_MS = 1500

async function constantTimeGuard(startTime: number): Promise<void> {
  const elapsed = performance.now() - startTime
  if (elapsed < TARGET_RESPONSE_MS) {
    await new Promise(r => setTimeout(r, TARGET_RESPONSE_MS - elapsed))
  }
}

const GENERIC_SUCCESS_RESPONSE = {
  message: 'Si el email está registrado, recibirás un link de recuperación en breve.',
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// ============================================================================
// Turnstile siteverify — protege el camino PÚBLICO (anónimo) contra abuso
// (email-bombing, quema de cuota Resend, enumeración). Verificación propia de
// la función, independiente del toggle global de Supabase Auth.
// fail-closed: token vacío, secret ausente, o error de red → false (bloquea).
// El secret se lee de env (TURNSTILE_SECRET_KEY), NUNCA hardcodeado.
// ============================================================================
async function verifyTurnstile(token: string, req: Request): Promise<boolean> {
  if (!token) return false
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY') ?? ''
  if (!secret) {
    console.error('[send-recovery-email] TURNSTILE_SECRET_KEY no configurada — bloqueando (fail-closed)')
    return false
  }
  try {
    const form = new URLSearchParams()
    form.set('secret', secret)
    form.set('response', token)
    const ip = req.headers.get('CF-Connecting-IP')
    if (ip) form.set('remoteip', ip)
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    })
    const result = await resp.json()
    return result?.success === true
  } catch (e) {
    console.error('[send-recovery-email] Error en siteverify:', e instanceof Error ? e.message : String(e))
    return false
  }
}


serve(wrapHandler("send-recovery-email", async (req) => {
  const startTime = performance.now()
  const cors = getCorsHeaders(req)

  try {
    const corsResponse = handleCorsPreflightRequest(req)
    if (corsResponse) return corsResponse

    // Auth opcional — funciona con o sin sesión
    const auth = await assertCaller(req, { mode: 'optional' })
    if (!auth.allowed) {
      return new Response(
        JSON.stringify({ error: auth.reason }),
        { status: auth.httpStatus, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    // Log del caller (si vino autenticado, queda registro para auditoría)
    if (auth.userId) {
      console.log('[send-recovery-email] Caller autenticado:', auth.userId, '| rol:', auth.role)
    } else {
      console.log('[send-recovery-email] Caller anónimo')
    }

    // Parse body — default {} para no romper el flujo si viene vacío/mal formado.
    let body: Record<string, unknown> = {}
    try {
      body = await req.json()
    } catch {
      // body queda {} → más abajo cae en el path genérico (email vacío).
    }

    // ── Turnstile: lo exige TODO caller que NO sea admin ─────────────────────
    // Solo saltean los roles que legítimamente disparan adminResetPassword (=
    // canResetOtherUsersPassword en el front). assertCaller(optional) ya devuelve
    // el rol (de profiles), con el JWT verificado vía getUser → no se puede spoofear.
    // fail-closed: sin rol de admin confirmado (anónimo, JWT inválido, o
    // autenticado no-admin como un PACIENTE logueado) → se exige captcha.
    // El 403 por captcha NO depende del email → no introduce enumeración.
    const ADMIN_ROLES: string[] = ['superadmin', 'ADMIN', 'OWNER']
    const isAdminCaller = !!auth.userId && !!auth.role && ADMIN_ROLES.includes(auth.role)

    if (!isAdminCaller) {
      const captchaToken = String(body.captchaToken ?? '')
      const captchaOk = await verifyTurnstile(captchaToken, req)
      if (!captchaOk) {
        console.warn('[send-recovery-email] Turnstile inválido o ausente (caller no-admin) → 403')
        return new Response(
          JSON.stringify({ error: 'Verificación de seguridad fallida.' }),
          { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } }
        )
      }
    }

    const email = String(body.email ?? '').trim().toLowerCase()

    if (!email || !EMAIL_REGEX.test(email)) {
      console.log('[send-recovery-email] Email inválido o ausente')
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    console.log('[send-recovery-email] Solicitud para email:', maskEmail(email))

    // Rate limit aplicado ANTES del lookup — mismo treatment exista o no el email
    if (!checkAndUpdateRateLimit(email)) {
      console.log('[send-recovery-email] Rate limit activado para:', maskEmail(email))
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const publicSiteUrl = Deno.env.get('PUBLIC_SITE_URL') ?? 'http://localhost:5173'

    if (!supabaseUrl || !serviceKey) {
      console.error('[send-recovery-email] Server misconfigured')
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    const adminClient = createClient(supabaseUrl, serviceKey)

    // Lookup del email en profiles (SECURITY DEFINER via service role salta RLS)
    const { data: profile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, full_name, email')
      .eq('email', email)
      .maybeSingle()

    if (profileError) {
      console.error('[send-recovery-email] Error en lookup de profile:', profileError.message)
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    if (!profile) {
      console.log('[send-recovery-email] Email no registrado en DB:', maskEmail(email))
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    console.log('[send-recovery-email] Email existe, generando recovery link')

    // Generar recovery link
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: {
        redirectTo: `${publicSiteUrl}/reset-password`,
      },
    })

    if (linkError || !linkData?.properties?.action_link) {
      console.error('[send-recovery-email] generateLink falló:', linkError?.message ?? 'sin link')
      // F07.4 P3 — generateLink (recovery) falló. Señal de error con flow + código;
      // sin email ni datos del usuario. Mantiene la respuesta genérica de abajo.
      captureBusinessEvent(
        'generateLink failed',
        'error',
        { flow: 'recovery', errorCode: linkError?.code }
      )
      await constantTimeGuard(startTime)
      return new Response(
        JSON.stringify(GENERIC_SUCCESS_RESPONSE),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    const recoveryLink = linkData.properties.action_link
    const userName = profile.full_name || 'usuario'

    // Fire-and-forget: renderizar y enviar en background — el cliente ya recibió 200
    EdgeRuntime.waitUntil(
      (async () => {
        // F07.4 P7 — try/catch explícito: tras filtrar DenoServe/GlobalHandlers en
        // F07.3, un error acá NO se auto-captura y quedaría silencioso. NO cambia el
        // contrato de respuesta (ya se respondió 200 antes del waitUntil).
        try {
          const html = renderTemplate(emailHtml, { userName, recoveryLink })
          const result = await sendEmail({
            to: email,
            subject: 'Recuperá tu contraseña en NovaProc Turnos',
            html,
          })
          if (!result.success) {
            console.error('[send-recovery-email] sendEmail falló:', result.code, result.error)
          } else {
            console.log('[send-recovery-email] Email enviado, messageId:', result.messageId)
          }
        } catch (err) {
          // ANTES de cualquier otra cosa: captura explícita del error background.
          Sentry.captureException(err)
          // En edge el isolate puede congelarse: forzamos el envío del evento.
          // waitUntil mantiene vivo el isolate hasta que esta promesa resuelva.
          try { await Sentry.flush(2000) } catch { /* nunca romper por telemetría */ }
          console.error('[send-recovery-email] Excepción en envío background (waitUntil)')
        }
      })()
    )

    await constantTimeGuard(startTime)
    return new Response(
      JSON.stringify(GENERIC_SUCCESS_RESPONSE),
      { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error('[send-recovery-email] Excepción inesperada:', errMsg)
    await constantTimeGuard(startTime)
    return new Response(
      JSON.stringify(GENERIC_SUCCESS_RESPONSE),
      { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
    )
  }
}))
