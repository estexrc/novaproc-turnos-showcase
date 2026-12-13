import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Mock del SDK de Sentry ────────────────────────────────────────────────────
// Aislamos @sentry/react: ningún test debe abrir una conexión real ni inicializar
// el cliente. Las funciones scrubPHI/scrubBreadcrumb son puras y no dependen del SDK,
// pero set/clear/captureBusinessEvent/initSentry sí lo invocan.
vi.mock('@sentry/react', () => ({
  init: vi.fn(),
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
  setUser: vi.fn(),
  setTag: vi.fn(),
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));

import * as Sentry from '@sentry/react';
import {
  scrubPHI,
  scrubBreadcrumb,
  setSentryUser,
  clearSentryUser,
  captureBusinessEvent,
  initSentry,
} from './sentry';
import { scrubObject as scrubObjectEdge, scrubUrl as scrubUrlEdge } from '../../supabase/functions/_shared/scrub.ts';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// ════════════════════════════════════════════════════════════════════════════
// scrubPHI — sanitización del evento antes del envío
// ════════════════════════════════════════════════════════════════════════════
describe('scrubPHI', () => {
  it('reemplaza valores de keys en denylist por [scrubbed] manteniendo la key', () => {
    const event = { request: { data: { dni: '20123456', notes: 'dolor abdominal', clinic_id: 'c1' } } };
    scrubPHI(event);
    expect(event.request.data).toHaveProperty('dni');
    expect(event.request.data.dni).toBe('[scrubbed]');
    expect(event.request.data.notes).toBe('[scrubbed]');
    // clinic_id NO está en la denylist — se conserva (lo necesitamos para tags)
    expect(event.request.data.clinic_id).toBe('c1');
  });

  it('matchea keys case-insensitive', () => {
    const event = { extra: { DNI: 'x', Email: 'a@b.com', Full_Name: 'Juan' } };
    scrubPHI(event);
    expect(event.extra.DNI).toBe('[scrubbed]');
    expect(event.extra.Email).toBe('[scrubbed]');
    expect(event.extra.Full_Name).toBe('[scrubbed]');
  });

  it('hace scrub recursivo en objetos anidados (contexts.state)', () => {
    const event = { contexts: { state: { form: { patient: { dni: '12345678', city: 'Rosario' } } } } };
    scrubPHI(event);
    expect(event.contexts.state.form.patient.dni).toBe('[scrubbed]');
    expect(event.contexts.state.form.patient.city).toBe('Rosario');
  });

  it('fuerza event.user a {id, clinic_id, role, ip_address: null}, borrando email/username/ip_address original', () => {
    const event = {
      user: { id: 'u1', clinic_id: 'c1', role: 'MEDICO', email: 'a@b.com', username: 'juan', ip_address: '1.2.3.4' },
    };
    scrubPHI(event);
    expect(event.user).toEqual({ id: 'u1', clinic_id: 'c1', role: 'MEDICO', ip_address: null });
  });

  it('event.user existe SIN ip_address → sale con ip_address: null (opt-out geoip explícito)', () => {
    const event = { user: { id: 'u1', clinic_id: 'c1', role: 'MEDICO' } };
    scrubPHI(event);
    expect(event.user).toEqual({ id: 'u1', clinic_id: 'c1', role: 'MEDICO', ip_address: null });
  });

  it('event.user NO existe → se crea con ip_address: null (paridad con edge, dispara opt-out geoip)', () => {
    const event = { extra: { foo: 'bar' } };
    scrubPHI(event);
    expect(event.user).toEqual({ ip_address: null });
  });

  it('quita query params sensibles de request.url (dni, email, token, patient_id) y conserva el resto', () => {
    const event = {
      request: {
        url: 'https://app.novaproc.com/pacientes?dni=20123456&email=a@b.com&token=abc&patient_id=99&page=2',
      },
    };
    scrubPHI(event);
    const { url } = event.request;
    expect(url).toContain('dni=[scrubbed]');
    expect(url).toContain('email=[scrubbed]');
    expect(url).toContain('token=[scrubbed]');
    expect(url).toContain('patient_id=[scrubbed]');
    expect(url).toContain('page=2');
  });

  it('hace scrub de request.headers (authorization, cookie) case-insensitive', () => {
    const event = {
      request: {
        headers: { Authorization: 'Bearer xyz', Cookie: 'sb=1', 'Content-Type': 'application/json' },
      },
    };
    scrubPHI(event);
    expect(event.request.headers.Authorization).toBe('[scrubbed]');
    expect(event.request.headers.Cookie).toBe('[scrubbed]');
    expect(event.request.headers['Content-Type']).toBe('application/json');
  });

  it('hace scrub recursivo en breadcrumbs[].data', () => {
    const event = { breadcrumbs: [{ category: 'fetch', data: { email: 'a@b.com', status: 200 } }] };
    scrubPHI(event);
    expect(event.breadcrumbs[0].data.email).toBe('[scrubbed]');
    expect(event.breadcrumbs[0].data.status).toBe(200);
  });

  it('reemplaza por [scrubbed] una key de denylist cuyo valor es un objeto (no recursa dentro)', () => {
    const event = { extra: { emergency_contact: { name: 'x', phone: '123' } } };
    scrubPHI(event);
    expect(event.extra.emergency_contact).toBe('[scrubbed]');
  });

  it('no lanza con event vacío y devuelve null para null', () => {
    expect(() => scrubPHI({})).not.toThrow();
    expect(scrubPHI(null)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════════
// scrubBreadcrumb — sanitización de cada breadcrumb
// ════════════════════════════════════════════════════════════════════════════
describe('scrubBreadcrumb', () => {
  it('fetch: hace scrub de url y body', () => {
    const bc = {
      category: 'fetch',
      data: { url: 'https://x/y?dni=20111222', body: JSON.stringify({ full_name: 'Juan', ok: true }) },
    };
    scrubBreadcrumb(bc);
    expect(bc.data.url).toContain('dni=[scrubbed]');
    expect(bc.data.body).toContain('[scrubbed]');
    expect(bc.data.body).not.toContain('Juan');
  });

  it('xhr: aplica la misma lógica que fetch', () => {
    const bc = { category: 'xhr', data: { url: 'https://x?token=abc' } };
    scrubBreadcrumb(bc);
    expect(bc.data.url).toContain('token=[scrubbed]');
  });

  it('console: redacta mensaje que contiene un email', () => {
    const bc = { category: 'console', message: 'login de usuario a@b.com' };
    scrubBreadcrumb(bc);
    expect(bc.message).toBe('[scrubbed log]');
  });

  it('console: redacta mensaje que contiene un DNI (7-8 dígitos)', () => {
    const bc = { category: 'console', message: 'paciente 20123456 actualizado' };
    scrubBreadcrumb(bc);
    expect(bc.message).toBe('[scrubbed log]');
  });

  it('console: NO redacta un mensaje sin PHI', () => {
    const bc = { category: 'console', message: 'render Dashboard ok' };
    scrubBreadcrumb(bc);
    expect(bc.message).toBe('render Dashboard ok');
  });

  it('no toca breadcrumbs de otras categorías (navigation)', () => {
    const bc = { category: 'navigation', data: { from: '/a', to: '/b' } };
    const result = scrubBreadcrumb(bc);
    expect(result.data).toEqual({ from: '/a', to: '/b' });
  });
});

// ════════════════════════════════════════════════════════════════════════════
// setSentryUser / clearSentryUser
// ════════════════════════════════════════════════════════════════════════════
describe('setSentryUser', () => {
  it('setea user con SOLO id/clinic_id/role', () => {
    setSentryUser({ id: 'u1', clinic_id: 'c1', role: 'OWNER' });
    expect(Sentry.setUser).toHaveBeenCalledWith({ id: 'u1', clinic_id: 'c1', role: 'OWNER' });
  });

  it('descarta campos extra en origen (no propaga email ni full_name)', () => {
    setSentryUser({ id: 'u1', clinic_id: 'c1', role: 'OWNER', email: 'a@b.com', full_name: 'Juan' });
    expect(Sentry.setUser).toHaveBeenCalledWith({ id: 'u1', clinic_id: 'c1', role: 'OWNER' });
  });

  it('setea tags role y clinic_id', () => {
    setSentryUser({ id: 'u1', clinic_id: 'c1', role: 'OWNER' });
    expect(Sentry.setTag).toHaveBeenCalledWith('role', 'OWNER');
    expect(Sentry.setTag).toHaveBeenCalledWith('clinic_id', 'c1');
  });
});

describe('clearSentryUser', () => {
  it('limpia el user (setUser(null))', () => {
    clearSentryUser();
    expect(Sentry.setUser).toHaveBeenCalledWith(null);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// captureBusinessEvent
// ════════════════════════════════════════════════════════════════════════════
describe('captureBusinessEvent', () => {
  it('llama captureMessage con message y level', () => {
    captureBusinessEvent('turno_creado', 'info', { appointment_id: '1' });
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'turno_creado',
      expect.objectContaining({ level: 'info' }),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
// initSentry — guard de DSN y configuración
// ════════════════════════════════════════════════════════════════════════════
describe('initSentry', () => {
  it('NO inicializa si falta el DSN (retorna false, app sigue viva)', () => {
    vi.stubEnv('VITE_SENTRY_DSN', '');
    expect(initSentry()).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('inicializa con DSN presente (environment/release/beforeSend/beforeBreadcrumb) y usa tracesSampleRate 0 en production — muestreo desactivado (T-SENTRY-TRACING-OFF)', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@o1.ingest.sentry.io/1');
    vi.stubEnv('VITE_SENTRY_ENVIRONMENT', 'production');
    vi.stubEnv('VITE_APP_VERSION', '1.2.3');
    expect(initSentry()).toBe(true);
    expect(Sentry.init).toHaveBeenCalledOnce();
    const cfg = Sentry.init.mock.calls[0][0];
    expect(cfg.dsn).toBe('https://abc@o1.ingest.sentry.io/1');
    expect(cfg.environment).toBe('production');
    expect(cfg.release).toBe('1.2.3');
    expect(cfg.tracesSampleRate).toBe(0);
    expect(typeof cfg.beforeSend).toBe('function');
    expect(typeof cfg.beforeBreadcrumb).toBe('function');
  });

  it('usa tracesSampleRate 0 también en preview — ningún entorno reactiva el muestreo (T-SENTRY-TRACING-OFF)', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@o1.ingest.sentry.io/1');
    vi.stubEnv('VITE_SENTRY_ENVIRONMENT', 'preview');
    initSentry();
    const cfg = Sentry.init.mock.calls[0][0];
    expect(cfg.tracesSampleRate).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// AUDIT-T-SENTRY-DENYLIST §5(a) — campos nuevos + paridad frontend/edge
// ════════════════════════════════════════════════════════════════════════════
describe('denylist — campos nuevos AUDIT-T-SENTRY-DENYLIST §5(a)', () => {
  it('redacta un campo nuevo de consultations (is_private, notas) — frontend', () => {
    const event = { extra: { is_private: true, notas: 'paciente ansioso', clinic_id: 'c1' } };
    scrubPHI(event);
    expect(event.extra.is_private).toBe('[scrubbed]');
    expect(event.extra.notas).toBe('[scrubbed]');
    expect(event.extra.clinic_id).toBe('c1');
  });

  it('redacta un campo nuevo de medications (start_date, end_date) — frontend', () => {
    const event = { extra: { start_date: '2026-07-01', end_date: '2026-07-31' } };
    scrubPHI(event);
    expect(event.extra.start_date).toBe('[scrubbed]');
    expect(event.extra.end_date).toBe('[scrubbed]');
  });

  it('redacta un campo nuevo de lab_orders (origen_tipo, laboratorio_origen, completada_el, completada_por) — frontend', () => {
    const event = {
      extra: {
        origen_tipo: 'manual',
        laboratorio_origen: 'Lab Rosario',
        completada_el: '2026-07-20',
        completada_por: 'u1',
      },
    };
    scrubPHI(event);
    expect(event.extra.origen_tipo).toBe('[scrubbed]');
    expect(event.extra.laboratorio_origen).toBe('[scrubbed]');
    expect(event.extra.completada_el).toBe('[scrubbed]');
    expect(event.extra.completada_por).toBe('[scrubbed]');
  });

  it('redacta un campo nuevo de lab_order_items (unidad, valor, nombre_libre) — frontend', () => {
    const event = { extra: { unidad: 'mg/dL', valor: '95', nombre_libre: 'Colesterol total' } };
    scrubPHI(event);
    expect(event.extra.unidad).toBe('[scrubbed]');
    expect(event.extra.valor).toBe('[scrubbed]');
    expect(event.extra.nombre_libre).toBe('[scrubbed]');
  });

  it('redacta un campo nuevo de nutrition_measurements (peso_kg, imc, circ_cintura_cm) — frontend', () => {
    const event = { extra: { peso_kg: 78.5, imc: 24.1, circ_cintura_cm: 90 } };
    scrubPHI(event);
    expect(event.extra.peso_kg).toBe('[scrubbed]');
    expect(event.extra.imc).toBe('[scrubbed]');
    expect(event.extra.circ_cintura_cm).toBe('[scrubbed]');
  });

  it('redacta "route" (campo estructural sin colisión, §5(a)) — frontend', () => {
    const event = { extra: { route: '/interno/x' } };
    scrubPHI(event);
    expect(event.extra.route).toBe('[scrubbed]');
  });

  it('espejo edge: scrubObject de scrub.ts redacta los mismos campos nuevos que el frontend', () => {
    const obj = {
      is_private: true,
      notas: 'x',
      start_date: '2026-07-01',
      end_date: '2026-07-31',
      unidad: 'mg/dL',
      valor: '95',
      peso_kg: 78.5,
      talla_cm: 170,
      imc: 24.1,
      masa_muscular_kg: 35,
      masa_grasa_kg: 18,
      grasa_corporal_pct: 22.5,
      circ_cintura_cm: 90,
      circ_cadera_cm: 100,
      circ_brazo_cm: 30,
      origen_tipo: 'manual',
      laboratorio_origen: 'Lab Rosario',
      completada_el: '2026-07-20',
      completada_por: 'u1',
      nombre_libre: 'Colesterol total',
      route: '/interno/x',
      clinic_id: 'c1',
    };
    scrubObjectEdge(obj);
    for (const key of Object.keys(obj)) {
      if (key === 'clinic_id') continue;
      expect(obj[key]).toBe('[scrubbed]');
    }
    expect(obj.clinic_id).toBe('c1');
  });

  it('NO redacta "nombre" ni "estado" (categoría b, colisión — decisión del Arquitecto)', () => {
    const event = { extra: { nombre: 'Dr. Pérez', estado: 'confirmado' } };
    scrubPHI(event);
    expect(event.extra.nombre).toBe('Dr. Pérez');
    expect(event.extra.estado).toBe('confirmado');

    const edgeObj = { nombre: 'Dr. Pérez', estado: 'confirmado' };
    scrubObjectEdge(edgeObj);
    expect(edgeObj.nombre).toBe('Dr. Pérez');
    expect(edgeObj.estado).toBe('confirmado');
  });
});

// ════════════════════════════════════════════════════════════════════════════
// AUDIT-T-SENTRY-DENYLIST §3/§6.A — scrubObject de scrub.ts (edge): sin límite
// de profundidad + guard de referencias circulares (alineado a sentry.js)
// ════════════════════════════════════════════════════════════════════════════
describe('scrub.ts (edge) — scrubObject sin límite de profundidad + guard de ciclos', () => {
  it('redacta una key en denylist anidada a profundidad mayor que el viejo MAX_DEPTH=6 del lado edge', () => {
    // 8 niveles de anidamiento — por encima del límite que tenía scrub.ts antes de este fix.
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: { dni: '20123456' } } } } } } } } };
    scrubObjectEdge(deep);
    expect(deep.a.b.c.d.e.f.g.h.dni).toBe('[scrubbed]');
  });

  it('corta sin loop infinito ante una referencia circular', () => {
    const node = { dni: '20123456', child: null };
    node.child = node; // ciclo directo
    expect(() => scrubObjectEdge(node)).not.toThrow();
    expect(node.dni).toBe('[scrubbed]');
  });

  it('corta sin loop infinito ante un ciclo indirecto (A → B → A)', () => {
    const a = { dni: '20123456' };
    const b = { email: 'x@y.com', a };
    a.b = b; // A → B → A
    expect(() => scrubObjectEdge(a)).not.toThrow();
    expect(a.dni).toBe('[scrubbed]');
    expect(a.b.email).toBe('[scrubbed]');
  });

  it('caso de control: un campo NO clínico permanece intacto tras el scrub edge', () => {
    const obj = { clinic_id: 'c1', appointment_status: 'confirmed', dni: '20123456' };
    scrubObjectEdge(obj);
    expect(obj.clinic_id).toBe('c1');
    expect(obj.appointment_status).toBe('confirmed');
    expect(obj.dni).toBe('[scrubbed]');
  });

  it('scrubUrl de scrub.ts sigue redactando query params sensibles (sin cambios de comportamiento)', () => {
    const url = scrubUrlEdge('https://api/x?dni=20123456&page=2');
    expect(url).toContain('dni=[scrubbed]');
    expect(url).toContain('page=2');
  });
});

// ════════════════════════════════════════════════════════════════════════════
// T-SENTRY-URL-SCRUB.1 — scrubUrl: redacción por FORMA/contenido del valor
// (D1 valor por forma, D2 filtro compuesto PostgREST, D3 segmentos de ruta),
// sin cortar tempranamente por ausencia de '?' (AUDIT-T-SENTRY-URL-SCRUB §3)
// ════════════════════════════════════════════════════════════════════════════
describe('scrubUrl — redacción por forma (T-SENTRY-URL-SCRUB.1)', () => {
  it('caso 1 (D2): or=(full_name.ilike.%x%,dni.ilike.%x%) — redacta el valor, deja columna y operador visibles', () => {
    const event = {
      request: {
        url: 'https://x.supabase.co/rest/v1/profiles?or=(full_name.ilike.%laur%,dni.ilike.%laur%)',
      },
    };
    scrubPHI(event);
    const { url } = event.request;
    expect(url).toContain('full_name.ilike.[scrubbed]');
    expect(url).toContain('dni.ilike.[scrubbed]');
    expect(url).not.toContain('laur');
  });

  it('caso 2 (D3): UUID en segmento de ruta — redacta el segmento, el resto de la ruta queda intacto', () => {
    const event = {
      request: {
        url: 'https://app.novaproc.com/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6',
      },
    };
    scrubPHI(event);
    expect(event.request.url).toBe('https://app.novaproc.com/owner/hcd/[scrubbed]');
  });

  it('caso 2b (D3): UUID en el path CON query string — path y query se procesan juntos', () => {
    const event = {
      request: {
        url: 'https://app.novaproc.com/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6?tab=consultas',
      },
    };
    scrubPHI(event);
    expect(event.request.url).toBe('https://app.novaproc.com/owner/hcd/[scrubbed]?tab=consultas');
  });

  it('caso 3 (D1): consultation_id=in.(UUID) — redacta el UUID sin agregar consultation_id a ninguna lista', () => {
    const event = {
      request: {
        url: 'https://x.supabase.co/rest/v1/consultations?consultation_id=in.(3fa85f64-5717-4562-b3fc-2c963f66afa6)',
      },
    };
    scrubPHI(event);
    expect(event.request.url).toContain('consultation_id=in.([scrubbed])');
    expect(event.request.url).not.toContain('3fa85f64');
  });

  it('regresión: query param no sensible sale intacto', () => {
    const event = { request: { url: 'https://x.supabase.co/rest/v1/appointments?page=2&sort=asc' } };
    scrubPHI(event);
    expect(event.request.url).toBe('https://x.supabase.co/rest/v1/appointments?page=2&sort=asc');
  });

  it('regresión: URL sin "?" ya no se retorna intacta — sigue redactando el path', () => {
    const event = { request: { url: 'https://app.novaproc.com/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6' } };
    scrubPHI(event);
    expect(event.request.url).not.toContain('3fa85f64');
  });

  it('patient_id explícito en URL_SENSITIVE sigue funcionando (compat, valor no-UUID)', () => {
    const event = { request: { url: 'https://x.supabase.co/rest/v1/appointments?patient_id=99&page=2' } };
    scrubPHI(event);
    expect(event.request.url).toContain('patient_id=[scrubbed]');
    expect(event.request.url).toContain('page=2');
  });

  it('espejo frontend/edge: el mismo input produce el mismo output en scrubUrl', () => {
    const url =
      'https://app.novaproc.com/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6?or=(full_name.ilike.%laur%,dni.ilike.%laur%)&consultation_id=in.(0f9619e2-89b8-4b1c-9a90-123456789abc)&page=2';
    const event = { request: { url } };
    scrubPHI(event);
    expect(event.request.url).toBe(scrubUrlEdge(url));
  });
});

// ════════════════════════════════════════════════════════════════════════════
// T-SENTRY-URL-SCRUB.2 (D4a) — canales de URL que NO pasan por scrubUrl y quedaban
// con el UUID de paciente en claro: event.transaction y breadcrumbs 'navigation'
// (data.from / data.to). Misma redacción por forma de segmento que el path de scrubUrl.
// ════════════════════════════════════════════════════════════════════════════
describe('scrubPHI — event.transaction (T-SENTRY-URL-SCRUB.2)', () => {
  it('redacta el segmento con forma UUID de event.transaction, dejando el resto de la ruta intacto', () => {
    const event = { transaction: '/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6' };
    scrubPHI(event);
    expect(event.transaction).toBe('/owner/hcd/[scrubbed]');
  });

  it('deja intacta una transaction sin UUID', () => {
    const event = { transaction: '/owner/turnos' };
    scrubPHI(event);
    expect(event.transaction).toBe('/owner/turnos');
  });

  it('no lanza si transaction no es string (undefined / número)', () => {
    const event = { transaction: undefined };
    expect(() => scrubPHI(event)).not.toThrow();
    expect(event.transaction).toBeUndefined();
  });
});

describe('scrubBreadcrumb — navigation (T-SENTRY-URL-SCRUB.2)', () => {
  it('redacta data.to con forma UUID y deja data.from (sin UUID) intacto', () => {
    const bc = {
      category: 'navigation',
      data: { from: '/owner/pacientes', to: '/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6' },
    };
    scrubBreadcrumb(bc);
    expect(bc.data.to).toBe('/owner/hcd/[scrubbed]');
    expect(bc.data.from).toBe('/owner/pacientes');
  });

  it('redacta data.from cuando es la que trae el UUID', () => {
    const bc = {
      category: 'navigation',
      data: { from: '/owner/hcd/3fa85f64-5717-4562-b3fc-2c963f66afa6', to: '/owner/pacientes' },
    };
    scrubBreadcrumb(bc);
    expect(bc.data.from).toBe('/owner/hcd/[scrubbed]');
    expect(bc.data.to).toBe('/owner/pacientes');
  });

  it('navigation sin data no lanza', () => {
    const bc = { category: 'navigation' };
    expect(() => scrubBreadcrumb(bc)).not.toThrow();
  });
});
