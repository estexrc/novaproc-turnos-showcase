import { render } from 'react-email'
import InvitePatient from './templates/InvitePatient.jsx'
import RecoverPassword from './templates/RecoverPassword.jsx'
import ConfirmSignup from './templates/ConfirmSignup.jsx'
import AppointmentConfirmation from './templates/AppointmentConfirmation.jsx'
import AppointmentCancellation from './templates/AppointmentCancellation.jsx'
import AppointmentReminder from './templates/AppointmentReminder.jsx'
import { writeFileSync, mkdirSync, copyFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { createElement } from 'react'

const __dir = dirname(fileURLToPath(import.meta.url))
const distDir = join(__dir, 'dist')
const start = Date.now()

// Deriva el identificador del export del .ts generado a partir de funcFile.
// Base estable 'emailHtml' + PascalCase de los segmentos que siguen a
// 'email-template'. Garantiza unicidad cuando varios templates comparten una
// edge function (dispatch-notifications) y retrocompat para el default:
//   'email-template'              -> 'emailHtml'              (callers actuales)
//   'email-template-confirmation' -> 'emailHtmlConfirmation'
//   'email-template-cancellation' -> 'emailHtmlCancellation'
//   'email-template-reminder'     -> 'emailHtmlReminder'
function exportNameFromFuncFile(funcFile) {
  const suffix = (funcFile ?? 'email-template').replace(/^email-template/, '')
  const pascal = suffix
    .split('-')
    .filter(Boolean)
    .map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1))
    .join('')
  return `emailHtml${pascal}`
}

console.log('[build:emails] Starting compilation...')

try {
  const templates = [
    {
      element: createElement(InvitePatient, {
        patientName: '{{patientName}}',
        clinicName: '{{clinicName}}',
        inviteLink: '{{inviteLink}}',
      }),
      name: 'InvitePatient',
      distFile: 'invite-patient.html',
      funcDir: join(__dir, '..', 'supabase', 'functions', 'invite-patient'),
    },
    {
      element: createElement(RecoverPassword, {
        userName: '{{userName}}',
        recoveryLink: '{{recoveryLink}}',
      }),
      name: 'RecoverPassword',
      distFile: 'recover-password.html',
      funcDir: join(__dir, '..', 'supabase', 'functions', 'send-recovery-email'),
    },
    {
      // NATIVA de Supabase Auth (Confirm signup). El link es Go template literal
      // {{ .ConfirmationURL }}, NO un placeholder {{variable}} de renderTemplate.
      // Por eso NO lleva funcDir: no la consume ninguna edge function, no se copia
      // a supabase/functions/ ni se genera email-template.ts. Solo emails/dist/,
      // referenciada desde config.toml [auth.email.template.confirmation].content_path.
      element: createElement(ConfirmSignup, {
        userName: '{{ .Data.full_name }}',
        confirmationUrl: '{{ .ConfirmationURL }}',
      }),
      name: 'ConfirmSignup',
      distFile: 'confirm-signup.html',
      // funcDir intencionalmente ausente (entrada dist-only).
    },
    // F09.3 — Notificaciones al paciente. Las 3 comparten funcDir
    // (dispatch-notifications, edge function de F09.5) → cada una declara su
    // funcFile propio para no pisar los archivos de salida.
    {
      element: createElement(AppointmentConfirmation, {
        patientName: '{{patientName}}',
        clinicName: '{{clinicName}}',
        clinicAddress: '{{clinicAddress}}',
        clinicPhone: '{{clinicPhone}}',
        doctorName: '{{doctorName}}',
        specialty: '{{specialty}}',
        appointmentDate: '{{appointmentDate}}',
        appointmentTime: '{{appointmentTime}}',
      }),
      name: 'AppointmentConfirmation',
      distFile: 'appointment-confirmation.html',
      funcDir: join(__dir, '..', 'supabase', 'functions', 'dispatch-notifications'),
      funcFile: 'email-template-confirmation',
    },
    {
      element: createElement(AppointmentCancellation, {
        patientName: '{{patientName}}',
        clinicName: '{{clinicName}}',
        doctorName: '{{doctorName}}',
        specialty: '{{specialty}}',
        appointmentDate: '{{appointmentDate}}',
        appointmentTime: '{{appointmentTime}}',
        clinicPhone: '{{clinicPhone}}',
      }),
      name: 'AppointmentCancellation',
      distFile: 'appointment-cancellation.html',
      funcDir: join(__dir, '..', 'supabase', 'functions', 'dispatch-notifications'),
      funcFile: 'email-template-cancellation',
    },
    {
      element: createElement(AppointmentReminder, {
        patientName: '{{patientName}}',
        clinicName: '{{clinicName}}',
        clinicAddress: '{{clinicAddress}}',
        clinicPhone: '{{clinicPhone}}',
        doctorName: '{{doctorName}}',
        specialty: '{{specialty}}',
        appointmentDate: '{{appointmentDate}}',
        appointmentTime: '{{appointmentTime}}',
      }),
      name: 'AppointmentReminder',
      distFile: 'appointment-reminder.html',
      funcDir: join(__dir, '..', 'supabase', 'functions', 'dispatch-notifications'),
      funcFile: 'email-template-reminder',
    },
  ]

  mkdirSync(distDir, { recursive: true })

  for (const { element, name, distFile, funcDir, funcFile } of templates) {
    const html = await render(element)
    const distPath = join(distDir, distFile)
    writeFileSync(distPath, html, 'utf8')

    // Entrada dist-only (sin funcDir): plantilla nativa de Supabase Auth servida
    // vía config.toml content_path. No se copia a supabase/functions/ ni se
    // genera email-template.ts (no pasa por renderTemplate de ninguna edge fn).
    if (!funcDir) {
      console.log(`  ✓  ${distFile} → emails/dist/ (dist-only, nativa Supabase Auth)`)
      continue
    }

    // Ajuste 1 — nombre de archivo: derivado de funcFile (default
    // 'email-template' = retrocompat). Ajuste 2 — nombre de export: derivado
    // del mismo funcFile vía exportNameFromFuncFile().
    const base = funcFile ?? 'email-template'
    const exportName = exportNameFromFuncFile(base)

    mkdirSync(funcDir, { recursive: true })
    const funcPath = join(funcDir, `${base}.html`)
    copyFileSync(distPath, funcPath)

    const escaped = html.replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
    const tsContent =
      `// AUTO-GENERATED FILE — do not edit by hand\n` +
      `// Generated by emails/build.mjs from emails/templates/${name}.jsx\n` +
      `// Run \`npm run build:emails\` to regenerate\n` +
      `\nexport const ${exportName} = \`${escaped}\`\n`
    const tsPath = join(funcDir, `${base}.ts`)
    writeFileSync(tsPath, tsContent, 'utf8')

    const funcLabel = funcDir.split(/[\\/]/).pop()
    console.log(`  ✓  ${distFile} → supabase/functions/${funcLabel}/${base}.{html,ts} (export ${exportName})`)
  }

  const elapsed = Date.now() - start
  console.log(`[build:emails] Done. ${templates.length} templates compiled in ${elapsed}ms`)
} catch (err) {
  console.error('[build:emails] ERROR:', err.stack ?? err.message)
  process.exit(1)
}
