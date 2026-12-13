import { supabase } from './supabase';

export const consultationsService = {
  /**
   * Activa o desactiva la restricción de visibilidad de una consulta.
   * Solo el médico autor puede ejecutarlo (RLS lo garantiza).
   */
  async toggleRestriction({ consultationId, restrict, reason, restrictedBy }) {
    if (!consultationId || typeof restrict !== 'boolean' || !restrictedBy) {
      throw new Error('Parámetros inválidos para toggleRestriction');
    }

    const updateData = restrict
      ? {
        is_private: true,
        restriction_reason: reason || null,
        restricted_at: new Date().toISOString(),
        restricted_by: restrictedBy,
      }
      : {
        is_private: false,
        restriction_reason: null,
        restricted_at: null,
        restricted_by: null,
      };

    const { data, error } = await supabase
      .from('consultations')
      .update(updateData)
      .eq('id', consultationId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    // RLS bloqueó el UPDATE (no soy el médico autor) o la consulta no existe.
    if (!data) throw new Error('No se pudo actualizar la consulta');

    return data;
  },

  /**
   * Determina si una consulta es accesible en su contenido completo.
   * Solo para UX — la fuente de verdad de seguridad es RLS server-side.
   */
  isAccessible(consultation, currentUser, currentDoctorId) {
    if (!consultation) return false;

    return (
      consultation.is_private === false                      // Caso 1: no restringida
      || consultation.doctor_id === currentDoctorId          // Caso 2: médico autor
      || consultation.patient_id === currentUser?.profile?.id // Caso 3a: paciente (id de profile)
      || consultation.patient_id === currentUser?.id          // Caso 3b: paciente (auth.uid dualidad)
      || currentUser?.profile?.role === 'superadmin'         // Caso 5: superadmin
    );
  },

  /**
   * Construye el objeto mínimo para mostrar el placeholder de UI
   * cuando la consulta está restringida y el usuario no tiene acceso.
   * No expone campos clínicos.
   */
  buildPlaceholder(consultation, doctorMeta) {
    return {
      id: consultation.id,
      appointment_date: consultation.created_at,
      doctor_id: consultation.doctor_id,
      doctor_name: doctorMeta?.full_name || 'Profesional no disponible',
      specialty: doctorMeta?.specialty || null,
      is_restricted: true,
    };
  },

  /**
   * Registra un intento de acceso bloqueado a una consulta restringida.
   * Fire-and-forget: nunca bloquea la UI ni propaga errores.
   * Usa appointment_id porque el consultations.id real está oculto por RLS.
   */
  async logRestrictionBlocked({ clinicId, appointmentId }) {
    if (!clinicId || !appointmentId) return;

    try {
      await supabase.rpc('insert_audit_log', {
        p_clinic_id: clinicId,
        p_action: 'RESTRICTION_BLOCKED',
        p_target_table: 'consultations',
        p_target_id: appointmentId,
        p_metadata: { source: 'patient_history_view' },
      });
    } catch (err) {
      console.error('[Audit] Error logging RESTRICTION_BLOCKED:', err.message);
    }
  },
};
