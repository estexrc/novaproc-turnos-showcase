import { supabase } from './supabase';

/**
 * Registra una acción en audit_logs via RPC (SECURITY DEFINER).
 * Diseñado como fire-and-forget: nunca bloquea la UI ni lanza errores al caller.
 * IMPORTANTE: no incluir datos PHI en el campo metadata.
 *
 * @param {object} params
 * @param {string} params.clinic_id     - UUID de la clínica (aislamiento multi-tenant)
 * @param {string} params.action        - 'VIEW' | 'EXPORT' | 'PRINT' (mutaciones las manejan triggers de DB)
 * @param {string} params.target_table  - Nombre de la tabla afectada
 * @param {string} params.target_id     - UUID del registro accedido/modificado
 * @param {object} [params.metadata]    - Contexto adicional (IDs relacionados, no PHI)
 */
export async function logAuditEvent({ clinic_id, action, target_table, target_id, metadata = {} }) {
  if (!clinic_id || !target_id) return; // Guardia: no loguear sin contexto suficiente

  try {
    await supabase.rpc('insert_audit_log', {
      p_clinic_id:    clinic_id,
      p_action:       action,
      p_target_table: target_table,
      p_target_id:    target_id,
      p_metadata:     metadata,
    });
  } catch {
    // Silencioso por diseño: los errores de auditoría no deben interrumpir flujos clínicos
  }
}
