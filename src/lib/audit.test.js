import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock de Supabase ──────────────────────────────────────────────────────────
// Aislamos el módulo para que ningún test toque la base de datos real.
vi.mock('./supabase', () => ({
  supabase: {
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

// Importar DESPUÉS del mock para que el módulo reciba el mock
import { logAuditEvent } from './audit';
import { supabase } from './supabase';

describe('logAuditEvent', () => {

  beforeEach(() => {
    vi.clearAllMocks();   // resetear call counts entre tests
  });

  // ── Smoke test ──────────────────────────────────────────────────────────
  it('smoke: la función existe y es callable', () => {
    expect(typeof logAuditEvent).toBe('function');
  });

  // ── Llamada correcta a la RPC ──────────────────────────────────────────
  it('llama a supabase.rpc con los parámetros correctos para una acción VIEW', async () => {
    const params = {
      clinic_id:    'clinic-uuid-123',
      action:       'VIEW',
      target_table: 'consultations',
      target_id:    'consultation-uuid-456',
      metadata:     { appointment_id: 'appt-uuid-789' },
    };

    await logAuditEvent(params);

    expect(supabase.rpc).toHaveBeenCalledOnce();
    expect(supabase.rpc).toHaveBeenCalledWith('insert_audit_log', {
      p_clinic_id:    params.clinic_id,
      p_action:       params.action,
      p_target_table: params.target_table,
      p_target_id:    params.target_id,
      p_metadata:     params.metadata,
    });
  });

  // ── Guards de seguridad ─────────────────────────────────────────────────
  it('NO llama a rpc si clinic_id es null', async () => {
    await logAuditEvent({
      clinic_id:    null,
      action:       'VIEW',
      target_table: 'consultations',
      target_id:    'some-uuid',
    });

    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('NO llama a rpc si target_id es undefined', async () => {
    await logAuditEvent({
      clinic_id:    'clinic-uuid-123',
      action:       'VIEW',
      target_table: 'consultations',
      target_id:    undefined,
    });

    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  // ── Fire-and-forget: no debe lanzar aunque rpc falle ───────────────────
  it('no lanza error aunque supabase.rpc falle (fire-and-forget)', async () => {
    supabase.rpc.mockRejectedValueOnce(new Error('Network error'));

    await expect(
      logAuditEvent({
        clinic_id:    'clinic-uuid-123',
        action:       'VIEW',
        target_table: 'consultations',
        target_id:    'some-uuid',
      })
    ).resolves.not.toThrow();
  });

  // ── Metadata por defecto ────────────────────────────────────────────────
  it('usa metadata vacía por defecto cuando no se provee', async () => {
    await logAuditEvent({
      clinic_id:    'clinic-uuid-123',
      action:       'VIEW',
      target_table: 'consultations',
      target_id:    'some-uuid',
      // metadata omitido
    });

    expect(supabase.rpc).toHaveBeenCalledWith('insert_audit_log', expect.objectContaining({
      p_metadata: {},
    }));
  });

});
