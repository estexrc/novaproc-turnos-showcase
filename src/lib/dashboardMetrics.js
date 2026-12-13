import { supabase } from './supabase';

const ZERO_KPIS = {
  confirmado: 0,
  pendiente: 0,
  asistio: 0,
  atendido: 0,
  falto: 0,
  cancelado: 0,
  completado: 0,
  pacientesUnicosAtendido: 0,
};

/**
 * Counts crudos de turnos por estado + pacientes únicos atendidos en
 * [from, to], vía RPC get_dashboard_kpis (F13.1). clinic_id se deriva
 * server-side; doctorId es un filtro de agregación opcional.
 */
export async function fetchDashboardKpis({ from, to, doctorId }) {
  const { data, error } = await supabase.rpc('get_dashboard_kpis', {
    p_from: from,
    p_to: to,
    p_doctor_id: doctorId || null,
  });
  if (error) throw error;
  const row = (data || [])[0];
  if (!row) return { ...ZERO_KPIS };
  return {
    confirmado: Number(row.turnos_confirmado) || 0,
    pendiente: Number(row.turnos_pendiente) || 0,
    asistio: Number(row.turnos_asistio) || 0,
    atendido: Number(row.turnos_atendido) || 0,
    falto: Number(row.turnos_falto) || 0,
    cancelado: Number(row.turnos_cancelado) || 0,
    completado: Number(row.turnos_completado) || 0,
    pacientesUnicosAtendido: Number(row.pacientes_unicos_atendido) || 0,
  };
}

/**
 * Serie de turnos por estado (status, default 'ATENDIDO') por bucket
 * (semana|mes) vía RPC get_turnos_series (F13.1/F13.5). Buckets vacíos
 * vienen rellenados a 0 desde la RPC.
 */
export async function fetchTurnosSeries({ from, to, bucket, status = 'ATENDIDO', doctorId }) {
  const { data, error } = await supabase.rpc('get_turnos_series', {
    p_from: from,
    p_to: to,
    p_bucket: bucket,
    p_status: status,
    p_doctor_id: doctorId || null,
  });
  if (error) throw error;
  return (data || []).map((row) => ({
    bucket: row.bucket,
    cantidad: Number(row.cantidad) || 0,
  }));
}

/**
 * Presencialidad = (atendido+asistio) / (atendido+asistio+falto)
 * Ausentismo = falto / (atendido+asistio+falto)
 * CANCELADO queda fuera del denominador (D-F13.2). Ventana sin turnos
 * relevantes -> null (nunca mostrar 0% inventado).
 */
export function computeAsistencia({ atendido = 0, asistio = 0, falto = 0 } = {}) {
  const denom = atendido + asistio + falto;
  if (!denom) return { presencialidad: null, ausentismo: null };
  return {
    presencialidad: Math.round(((atendido + asistio) / denom) * 100),
    ausentismo: Math.round((falto / denom) * 100),
  };
}

/**
 * Minutos ofertados (agenda) vs. ocupados (turnos on-grid activos) vs.
 * bloqueados en [from, to], vía RPC get_ocupacion_agenda (F13.1).
 */
export async function fetchOcupacionAgenda({ from, to, doctorId }) {
  const { data, error } = await supabase.rpc('get_ocupacion_agenda', {
    p_from: from,
    p_to: to,
    p_doctor_id: doctorId || null,
  });
  if (error) throw error;
  const row = (data || [])[0];
  return {
    minutosOfertados: Number(row?.minutos_ofertados) || 0,
    minutosOcupados: Number(row?.minutos_ocupados) || 0,
    minutosBloqueados: Number(row?.minutos_bloqueados) || 0,
  };
}

/**
 * % de ocupación = ocupados / (ofertados - bloqueados). Denominador <= 0
 * (sin agenda ofertada en el período, o toda bloqueada) -> null, nunca 0%
 * ni división por cero.
 */
export function computeOcupacion({ minutosOfertados = 0, minutosOcupados = 0, minutosBloqueados = 0 } = {}) {
  const denom = minutosOfertados - minutosBloqueados;
  if (denom <= 0) return null;
  return Math.round((minutosOcupados / denom) * 100);
}
