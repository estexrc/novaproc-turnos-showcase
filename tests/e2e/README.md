# Tests E2E — Setup

Tests E2E con Playwright para los flujos críticos de NovaProc.

## Setup inicial (one-time)

1. Copiar el template de variables de entorno:
```bash
cp .env.test.example .env.test
```

2. Llenar `.env.test` con los valores reales:
   - `TEST_ADMIN_PASSWORD`: password del usuario admin-test@novaproc.com
   - `TEST_SUPABASE_ANON_KEY`: de Supabase Dashboard → Project Settings → API
   - `TEST_RESEND_WEBHOOK_SECRET`: de Resend Dashboard → Webhooks → Signing Secret
   - `TEST_BASE_URL`: URL de producción en Vercel (ej: https://novaproc.vercel.app)

3. Verificar que `.env.test` está en `.gitignore`. **Nunca commitear ese archivo.**

4. Instalar dependencias si svix o dotenv no están:
```bash
npm install --save-dev svix dotenv
```

## Pre-requisitos en producción

- Usuario `admin-test@novaproc.com` debe existir en `auth.users` con role=ADMIN en su profile.
- Si el usuario fue borrado, recrearlo siguiendo CONTEXT.md §0.5.

## Correr los tests

```bash
# Todos los tests E2E
npm run test:e2e

# Solo email flows
npx playwright test tests/e2e/email-flows.spec.js

# Con UI visible (debug)
npx playwright test tests/e2e/email-flows.spec.js --headed
```

## Casos de uso de simulator addresses de Resend

| Address | Comportamiento |
|---|---|
| `delivered@resend.dev` | Simula entrega exitosa |
| `bounced@resend.dev` | Simula hard bounce |
| `complained@resend.dev` | Simula complaint (spam) |

Usar variantes con `+` para emails únicos: `delivered+TIMESTAMP@resend.dev`.

## Tests existentes marcados con TODO

Los tests viejos que tocaban `resetPasswordForEmail` directamente fueron marcados con `// TODO: actualizar tras migración Resend` pero NO modificados. Revisar manualmente antes de la próxima iteración.
