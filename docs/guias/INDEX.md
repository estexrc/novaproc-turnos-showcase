# INDEX — Documentación de onboarding (`docs/guias/`)

> Índice maestro de piezas y guías de rol. Versionado `MAJOR.MINOR` + anclaje FXX.
> v1.0 = estado del producto al lanzar el piloto.
> Estado: 🟡 borrador (sin redactar) · 🟢 al día · ⚠️ desactualizada.
> Actualizado: 2026-07-24 · **Cierre doble F-LEGAL-PAGES / T-NAMING-TURNOS**: T-NAMING-TURNOS unificó
> el nombre de producto a "NovaProc Turnos" en sidebar/login — las 7 piezas cuyas capturas muestran
> el sidebar o la pantalla de login pasan a ⚠️ desactualizada (`acceso`, `inicio-dashboard`,
> `agenda-turnos`, `pacientes`, `historia-clinica`, `config-clinica`, `staff`); no se recapturan
> ahora, se acumulan con **T-SEED-COSMETICO**/**F10.8**. `portal-paciente` queda sin cambios (su
> navbar no muestra el nombre de producto). Detalle: `docs/guias/CHANGELOG.md`.
> 2026-07-23 · F-AGENDA-CONTROL: `config-clinica` pasa a ⚠️ desactualizada — nuevo campo "Anticipación máxima de reserva (días)" en la ficha médica (AJ3/PR2/PR3) y card nueva "Días no laborables" en Ajustes, sin ID ni contenido todavía.
> 2026-07-07 · F-HCD-VERT.2c: agregada la pieza `historia-clinica-nutricion` (v1.0, capturas pendientes) y su fila de cobertura.
> 2026-06-30 · Scaffold F10.1 (esqueletos sembrados, sin contenido de guías).

## 1. Tabla maestra

| Artefacto | Tipo (pieza/guía) | Versión | Cubre hasta (FXX) | Estado |
|---|---|---|---|---|
| [piezas/acceso.md](piezas/acceso.md) | pieza | v1.1 | F-HOTFIX-RECOVERY | ⚠️ pendiente (AU5–AU8; naming desactualizado) |
| [piezas/inicio-dashboard.md](piezas/inicio-dashboard.md) | pieza | v1.1 | F— | ⚠️ desactualizada (naming sidebar) |
| [piezas/portal-paciente.md](piezas/portal-paciente.md) | pieza | v1.1 | F09 | ⚠️ pendiente (slot fecha) |
| [piezas/agenda-turnos.md](piezas/agenda-turnos.md) | pieza | v1.1 | F09 | ⚠️ desactualizada (naming sidebar) |
| [piezas/pacientes.md](piezas/pacientes.md) | pieza | v1.1 | F-PSVC | ⚠️ desactualizada (naming sidebar) |
| [piezas/historia-clinica.md](piezas/historia-clinica.md) | pieza | v1.1 | F-RLS-PATIENT-SCOPING | ⚠️ desactualizada (naming sidebar) |
| [piezas/historia-clinica-nutricion.md](piezas/historia-clinica-nutricion.md) | pieza | v1.0 | F-HCD-VERT | ⚠️ pendiente (capturas NU1–NU5) |
| [piezas/config-clinica.md](piezas/config-clinica.md) | pieza | v1.1 | F-SHIFT-DUR-CLEANUP | ⚠️ desactualizada (F-AGENDA-CONTROL; naming sidebar) |
| [piezas/staff.md](piezas/staff.md) | pieza | v1.1 | F-HOTFIX-AUTHZ | ⚠️ desactualizada (naming sidebar) |
| [roles/paciente.md](roles/paciente.md) | guía | v1.0 | F09 | ✅ al día |
| [roles/recepcionista.md](roles/recepcionista.md) | guía | v1.0 | F09 | ✅ al día |
| [roles/medico.md](roles/medico.md) | guía | v1.0 | F09 | ✅ al día |
| [roles/owner.md](roles/owner.md) | guía | v1.0 | F09 | ✅ al día |
| [roles/admin.md](roles/admin.md) | guía | v1.0 | F09 | ✅ al día |
| [puesta-en-marcha](<flujos/Puesta en marcha de la clínica.md>) | flujo | v0.5 | F-SHIFT-DUR-CLEANUP | 🟡 borrador |
| [ciclo-turno](<flujos/Ciclo completo de un turno.md>) | flujo | v0.5 | F09 | 🟡 borrador |
| [autogestion-paciente](<flujos/El paciente se autogestiona.md>) | flujo | v0.5 | F09 | 🟡 borrador |

## 2. Tabla de cobertura — Feature FXX → piezas

> Semilla: §5 del audit `docs/audits/AUDIT-F10-CANALES-as-is.md`. Cada FXX se mapea a las
> piezas dueñas de sus funcionalidades (vía el mapeo ID→pieza de F10.1). Al cerrar una
> feature, revisar las piezas listadas. Ninguna fila queda sin mapear.

| Feature FXX | Estado | Piezas que toca |
|---|---|---|
| **F01** Refactor profiles/doctors/staff | ✅ | historia-clinica, config-clinica, inicio-dashboard |
| **F02** Multi-tenant tablas | ✅ | staff, config-clinica, agenda-turnos |
| **F03** Owner sin selector | ✅ | agenda-turnos |
| **F-BUG2** Validar agenda antes de agendar | ✅ | agenda-turnos |
| **F-BUG3** Agenda multi-bloque | ✅ | config-clinica |
| **F-BUG4** OWNER sin fila en doctors | ✅ | config-clinica |
| **F-BUG5** Perfil paciente | ✅ | portal-paciente |
| **F-BUG7** Estados de turno / cancelados | ✅ | portal-paciente, agenda-turnos |
| **F-BUG8** Espontáneos visibles | ✅ | agenda-turnos |
| **F-BUG9** Perfiles no-paciente email NULL | ✅ | staff, config-clinica |
| **F-BUG10-zod** Zod 4.x `.issues` | ✅ | config-clinica, staff |
| **F-BUG11** Bajas reversibles (soft-delete) | ✅ | pacientes, staff, config-clinica |
| **F-CAL-SLOTS** Grilla proporcional | ✅ | agenda-turnos, portal-paciente |
| **F-CAL-WEEKDAYS** Lun-Vie | ✅ | agenda-turnos, config-clinica, portal-paciente |
| **F-CAL-UI** Legibilidad grilla Semana | ✅ | agenda-turnos |
| **F-WIZARD-OFFGRID-GUARD** Hora fijada al slot | ✅ | agenda-turnos |
| **F-CAL-BLOCK** Bloqueos de agenda | ✅ (audit) | agenda-turnos |
| **F-HOTFIX-AUTHZ** Escalada cross-tenant | ✅ | staff, pacientes, acceso |
| **F-HOTFIX-RECOVERY** Recovery aterriza en panel | ✅ | acceso, pacientes, staff |
| **F-HOTFIX-CARTILLA** Cartilla RLS | ✅ | portal-paciente |
| **F-SIGNUP-LIFECYCLE** Auto-registro + confirmación + Turnstile | ✅ | acceso, pacientes |
| **F-PSVC / Patient Service** Capa canónica | ✅ | pacientes, historia-clinica, portal-paciente |
| **F-RLS-PATIENT-SCOPING** Scoping pacientes | ✅ | historia-clinica |
| **F-DROP-PRESCRIPTIONS** Eliminación de Recetas | ✅ | historia-clinica |
| **F-HCD-VERT** Verticales de especialidad en HCD (Nutrición) | ✅ | historia-clinica-nutricion |
| **F-AVATAR-OWNERSHIP** Storage avatars | ✅ | portal-paciente |
| **F-MVP-SIN-DINERO** Dinero fuera del MVP | ✅ | portal-paciente, agenda-turnos, inicio-dashboard |
| **F-SHIFT-DUR-CLEANUP** `slot_duration` única fuente | ✅ | config-clinica, agenda-turnos |
| **F05.3c-iii-C** Botón recuperar contraseña | ✅ | staff |
| **F07** Monitoreo/observabilidad | ✅ | pacientes |
| **F09** Notificaciones por email | 🔒/activa | portal-paciente, agenda-turnos |
| **F-LEGAL-TYC / F06** Cumplimiento legal | 🚧 | portal-paciente, acceso |
| **F12** Estudios y Resultados (HCD) | 🔒 | historia-clinica (Próximamente) |
| **F13** Métricas para médicos | 🔒 | inicio-dashboard |
| **F-EMAIL-MULTITENANT** Email per-clínica | 📋 | acceso |
| **F-AGENDA-CONTROL** Anticipación máxima de reserva + feriados de clínica | ✅ (⚠️ pieza pendiente) | config-clinica |
| **F-LEGAL-PAGES** Rutas legales públicas + pie legal en Auth + footer real en emails | ✅ (infra; sin pieza propia — rutas nuevas sin capturar) | acceso, portal-paciente |
| **T-NAMING-TURNOS** Naming de producto → "NovaProc Turnos" | ✅ (⚠️ 7 piezas con captura de sidebar/login desactualizadas) | acceso, inicio-dashboard, agenda-turnos, pacientes, historia-clinica, config-clinica, staff |
| **sin anclar** | — | acceso, pacientes, historia-clinica, config-clinica, portal-paciente, agenda-turnos |
