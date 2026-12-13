import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { getCorsHeaders, handleCorsPreflightRequest } from '../_shared/cors.ts'
import { assertCaller } from '../_shared/auth.ts'
import { sendEmail } from '../_shared/resend.ts'
import { renderTemplate } from '../_shared/templates.ts'
import { emailHtml } from './email-template.ts'
import { initSentry, wrapHandler, captureBusinessEvent } from '../_shared/sentry.ts'

initSentry("invite-patient")

serve(wrapHandler("invite-patient", async (req) => {
  const cors = getCorsHeaders(req)
  try {
    const corsResponse = handleCorsPreflightRequest(req)
    if (corsResponse) return corsResponse

    const auth = await assertCaller(req, {
      mode: 'staff',
      allowedRoles: ['superadmin', 'ADMIN', 'OWNER', 'RECEPCIONISTA'],
    })

    if (!auth.allowed) {
      return new Response(
        JSON.stringify({ error: auth.reason }),
        { status: auth.httpStatus, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    // [invite-patient] Token fingerprint logging removido en Fase 4 — assertCaller maneja auth internamente.
    // [invite-patient] Token length logging removido en Fase 4 — assertCaller maneja auth internamente.
    // [invite-patient] getUser result logging removido en Fase 4 — assertCaller maneja auth internamente.

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

    if (!supabaseUrl || !serviceKey) {
      throw new Error('Variables de entorno de Supabase no configuradas.')
    }

    // 1. Parsear body
    let body;
    try {
      body = await req.json()
    } catch {
      throw new Error('Cuerpo de la petición JSON inválido.')
    }

    const email = body.email
    const fullName = body.fullName || body.full_name || ''
    const patientId = body.patientId || body.id

    if (!email) throw new Error('El campo email es requerido.')
    if (!patientId) throw new Error('El campo patientId (o id) es requerido.')

    const adminClient = createClient(supabaseUrl, serviceKey)

    // MAJ-1: el paciente debe pertenecer a la clínica del caller (derivada del JWT).
    // Se verifica ANTES de generateLink para no crear el auth user de un paciente ajeno.
    // superadmin queda exento (mismo criterio de derivación de clínica de la función).
    if (auth.role !== 'superadmin') {
      const { data: patientRow, error: patientLookupError } = await adminClient
        .from('patients')
        .select('clinic_id')
        .eq('id', patientId)
        .maybeSingle()

      if (patientLookupError) {
        console.error('[invite-patient] Error verificando clínica del paciente:', patientLookupError.message)
        return new Response(
          JSON.stringify({ error: 'No se pudo verificar el paciente.' }),
          { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
        )
      }

      if (!patientRow || patientRow.clinic_id !== auth.clinicId) {
        return new Response(
          JSON.stringify({ error: 'El paciente no pertenece a tu clínica' }),
          { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } }
        )
      }
    }

    // 2. Generar link de invitación. Si el usuario ya existe, generar magic link.
    let message = ''
    let authUserId: string | null = null
    let actionLink: string

    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'invite',
      email,
      options: {
        redirectTo: `${Deno.env.get('PUBLIC_SITE_URL') ?? 'http://localhost:5173'}/paciente/dashboard`,
        data: { full_name: fullName, role: 'PACIENTE' },
      },
    })

    if (linkError) {
      const isAlreadyRegistered =
        linkError.message.toLowerCase().includes('already registered') ||
        linkError.message.toLowerCase().includes('already been registered') ||
        linkError.message.toLowerCase().includes('user already registered')

      if (!isAlreadyRegistered) {
        // F07.4 P2 — la invitación falló por una causa que NO es "ya registrado".
        // Señal de error para detectar patrones (cuota Auth, config, etc.). Solo
        // códigos + ID de paciente, nunca email/nombre. Se propaga igual que hoy.
        captureBusinessEvent(
          'inviteUserByEmail failed unexpectedly',
          'error',
          { errorCode: linkError.code, errorStatus: linkError.status, patientId }
        )
        throw new Error(`Error al invitar: ${linkError.message}`)
      }

      // Usuario ya existe → Buscar su user_id via REST Admin API
      const searchRes = await fetch(
        `${supabaseUrl}/auth/v1/admin/users?email=${encodeURIComponent(email)}&page=1&per_page=1`,
        {
          headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
          }
        }
      )

      if (!searchRes.ok) {
        throw new Error(`No se pudo buscar el usuario existente: ${searchRes.status}`)
      }

      const searchData = await searchRes.json()
      const existingUser = searchData.users?.[0]

      if (!existingUser?.id) {
        throw new Error(`Usuario '${email}' reportado como existente pero no encontrado en Auth.`)
      }

      authUserId = existingUser.id

      const { data: magicData, error: magicError } = await adminClient.auth.admin.generateLink({
        type: 'magiclink',
        email,
        options: {
          redirectTo: `${Deno.env.get('PUBLIC_SITE_URL') ?? 'http://localhost:5173'}/paciente/dashboard`,
        },
      })

      if (magicError || !magicData?.properties?.action_link) {
        // F07.4 P3 — generateLink (magic link) falló para un usuario ya existente.
        // Señal de error con flow + código; sin datos del paciente.
        captureBusinessEvent(
          'generateLink failed',
          'error',
          { flow: 'invite-patient', errorCode: magicError?.code }
        )
        return new Response(
          JSON.stringify({ error: `Usuario ya registrado pero no se pudo generar magic link: ${magicError?.message ?? 'sin link'}` }),
          { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
        )
      }

      actionLink = magicData.properties.action_link
      message = 'Invitación reenviada (usuario ya existente)'
    } else {
      actionLink = linkData.properties.action_link
      authUserId = linkData.user.id
      message = `Invitación enviada con éxito a ${email}`
    }

    // 3. Obtener nombre de la clínica para el email
    const { data: clinicData, error: clinicError } = await adminClient
      .from('clinics')
      .select('name')
      .eq('id', auth.clinicId)
      .maybeSingle()

    const clinicName = clinicData?.name ?? 'la clínica'
    if (clinicError) {
      console.warn('[invite-patient] No se pudo obtener nombre de clínica:', clinicError.message)
    }

    // 4. Renderizar template HTML
    const html = renderTemplate(emailHtml, {
      patientName: fullName || 'paciente',
      clinicName,
      inviteLink: actionLink,
    })

    // 5. Enviar email
    const emailResult = await sendEmail({
      to: email,
      subject: 'Te invitaron al portal de la clínica',
      html,
      tags: [
        { name: 'flow', value: 'invite-patient' },
        { name: 'profile_id', value: patientId },
      ],
    })

    if (!emailResult.success) {
      console.error('[invite-patient] sendEmail falló:', emailResult.code, emailResult.error)
      return new Response(
        JSON.stringify({
          error: 'El usuario se creó pero no pudo enviarse el email — reintentá en unos minutos',
        }),
        { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
      )
    }

    // 6. Actualizar tracking de invitación en el perfil del paciente.
    //
    // SEGURIDAD: user_id NO se setea aquí intencionalmente.
    // El vínculo entre auth.uid() y profiles.user_id es responsabilidad EXCLUSIVA
    // de la RPC verificar_identidad_paciente(), que exige que el paciente ingrese
    // su DNI y verifica que email + DNI coincidan con la ficha médica.
    //
    // Setear user_id desde la Edge Function bypasearía el VerificationGate y
    // permitiría acceso al portal sin verificación de identidad.
    const updatePayload: Record<string, string | null> = {
      invitation_sent_at: new Date().toISOString(),
      invitation_status: 'sent',
      updated_at: new Date().toISOString(),
    }

    const { error: updateError } = await adminClient
      .from('patients')
      .update(updatePayload)
      .eq('id', patientId)

    if (updateError) {
      console.error('[invite-patient] Failed to update invitation_status:', updateError)
    }

    return new Response(
      JSON.stringify({ message, patientId }),
      { headers: { ...cors, 'Content-Type': 'application/json' }, status: 200 }
    )

  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return new Response(
      JSON.stringify({ error: message }),
      { headers: { ...cors, 'Content-Type': 'application/json' }, status: 400 }
    )
  }
}))
