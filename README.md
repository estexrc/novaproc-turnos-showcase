# NovaProc Turnos

Plataforma SaaS **multi-tenant** de gestión de turnos médicos, agendas, portal de pacientes y solicitudes de estudios, pensada para clínicas privadas pequeñas de Argentina.

> **Versión de muestra.** Este repositorio es una copia del código sin historial de git, preparada para procesos de selección. El repositorio de producción es privado por tratarse de una plataforma con datos de salud. Se excluyeron auditorías de seguridad, runbooks operativos, documentación legal interna y workflows de CI/backups. Las credenciales e identificadores de proyecto fueron reemplazados por placeholders.

## Origen

Nació de la necesidad concreta de un centro médico. El enfoque fue empezar con un MVP y escalar de forma incremental, guiado por los requerimientos reales de los usuarios. El autor definió la arquitectura, los procesos y los requerimientos, y dirigió la implementación con desarrollo asistido por IA.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | React 19 + Vite, Tailwind CSS, shadcn/ui |
| Backend | Supabase: PostgreSQL, Auth, Edge Functions (Deno) |
| Seguridad de datos | Row-Level Security con aislamiento por clínica (`clinic_id`) |
| Email transaccional | Resend |
| Anti-bots | Cloudflare Turnstile |
| Hosting | Vercel |
| Observabilidad | Sentry (con limpieza de datos sensibles) + monitoreo de uptime |
| Testing | Vitest + Playwright (E2E) |

## Decisiones de arquitectura

- **Multi-tenancy en la base de datos:** cada clínica está aislada por políticas RLS en PostgreSQL, no solo por la lógica del frontend.
- **Defensa en profundidad:** las reglas de negocio críticas (por ejemplo, no agendar turnos en fechas pasadas) se validan en constraints de PostgreSQL, en esquemas Zod y en la UI, con manejo explícito de zona horaria (UTC-3).
- **Migraciones como única fuente de verdad:** todo cambio de esquema se versiona en `supabase/migrations`, y un `db reset` reproduce el proyecto completo.
- **Cambios destructivos con el patrón expand-contract:** primero se despliega el código y después se aplica la migración destructiva.
- **Cumplimiento normativo:** se diseñó bajo la Ley 26.529 (derechos del paciente e historia clínica) y la Ley 25.326 (protección de datos personales).

## Entornos

- **Local:** stack de Supabase en Docker
- **Staging:** deploy automático desde `main`
- **Producción:** deploy desde la rama `prod`, con promoción manual
- Backups diarios cifrados y monitoreo continuo

## Estructura

```
src/                 Frontend React
supabase/migrations  Esquema, RLS, funciones y triggers
supabase/functions   Edge Functions (Deno)
emails/              Plantillas de email transaccional
tests/               Tests unitarios y E2E
docs/                Guías del producto
```

## Correr en local

```bash
npm install
supabase start          # requiere Docker
# crear .env con VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY (los imprime `supabase start`)
npm run dev
```
