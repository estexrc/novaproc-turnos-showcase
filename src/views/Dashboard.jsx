import { useState, useEffect } from "react";
import { TrendingUp, Users, Activity, Calendar } from "lucide-react";
import { Card, Skeleton, StateView } from "../components/ui/index.jsx";
import { formatDate, formatDateLocal, getAppointmentLabel, getStatusLabel } from "../lib/utils";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { MedicoMetricsPanel } from "../components/dashboard/MedicoMetricsPanel.jsx";
import { EvolucionTurnosCard } from "../components/dashboard/EvolucionTurnosCard.jsx";
import { OcupacionAgendaCard } from "../components/dashboard/OcupacionAgendaCard.jsx";
import { fetchDashboardKpis, computeAsistencia } from "../lib/dashboardMetrics";

function currentMonthRange() {
 const now = new Date();
 return {
 from: formatDateLocal(new Date(now.getFullYear(), now.getMonth(), 1)),
 to: formatDateLocal(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
 };
}

function StatCard({ title, value, icon: Icon, gradient, loading }) {
 return (
 <Card className={`p-5 flex items-start gap-4 ${loading ? "" : "hover:-translate-y-1 transition-transform duration-300"}`}>
 <div className={`w-12 h-12 rounded-2xl ${gradient} flex items-center justify-center shrink-0 shadow-lg`}>
 <Icon size={20} className="text-white" />
 </div>
 <div className="flex-1 min-w-0">
 <p className="type-section mb-1">{title}</p>
 {loading
 ? <Skeleton className="h-8 w-24 mt-1" />
 : <p className="text-3xl font-bold text-slate-950 tracking-tight">{value}</p>
 }
 </div>
 </Card>
 );
}

export function Dashboard() {
 const { profile } = useAuth();
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState(false);
 const [stats, setStats] = useState({
 turnosMes: 0,
 totalPacientes: 0,
 turnosHoy: 0,
 recientes: [],
 });
 const [medicoRange, setMedicoRange] = useState(currentMonthRange);
 const [medicoKpis, setMedicoKpis] = useState(null);
 const [medicoKpisLoading, setMedicoKpisLoading] = useState(true);
 const [medicoKpisError, setMedicoKpisError] = useState(false);
 const [medicoReloadTick, setMedicoReloadTick] = useState(0);

 useEffect(() => {
 async function fetchDashboardData() {
 if (!profile?.clinic_id) return;
 try {
 setLoading(true);
 setError(false);
 let doctorId = null;

 // Si es médico, primero obtenemos su ID de la tabla doctors
 if (profile?.role === 'MEDICO') {
 doctorId = profile.id;
 }
 
 // 1. Turnos del Mes (Appointments in current month)
 // Columna appointment_date es DATE (no timestamptz): borde de fecha con
 // formatDateLocal, nunca toISOString (T-TZ-DATEWRITE, corre el día entre
 // 21:00-23:59 AR). BLOCKED excluido junto con CANCELADO (bug vivo, F13.2).
 const date = new Date();
 const startOfMonth = formatDateLocal(new Date(date.getFullYear(), date.getMonth(), 1));
 const endOfMonth = formatDateLocal(new Date(date.getFullYear(), date.getMonth() + 1, 0));

 let queryMes = supabase
 .from('appointments')
 .select('id', { count: 'exact', head: true })
 .gte('appointment_date', startOfMonth)
 .lte('appointment_date', endOfMonth)
 .neq('status', 'CANCELADO')
 .neq('status', 'BLOCKED')
 .eq('clinic_id', profile?.clinic_id);
 
 if (doctorId) queryMes = queryMes.eq('doctor_id', doctorId);
 
 const { count: turnosMesCount, error: errMes } = await queryMes;
 if (errMes) throw errMes;

 // 2. Total Pacientes (Profiles with role 'PACIENTE')
 // ADMIN/OWNER/RECEPCIONISTA ven el total de la clínica. El MEDICO ya no
 // se calcula acá: "Pacientes atendidos" sale de get_dashboard_kpis vía
 // MedicoMetricsPanel (medicoKpis.pacientesUnicosAtendido, F13.2) —
 // reemplaza el fetch unbounded + Set() en el navegador.
 let pacientesCount = 0;
 if (['ADMIN', 'OWNER', 'RECEPCIONISTA'].includes(profile?.role)) {
 const { count, error: errPac } = await supabase
 .from('profiles')
 .select('id', { count: 'exact', head: true })
 .eq('role', 'PACIENTE')
 .eq('clinic_id', profile?.clinic_id);
 if (errPac) throw errPac;
 pacientesCount = count || 0;
 }

 // 4. Actividad Reciente (Ultimos turnos creados/actualizados)
 // BLOCKED excluido (bug vivo, F13.2) — mismo criterio que Turnos.jsx.
 let latestQuery = supabase
 .from('appointments')
 .select('*, patient:patient_id(full_name)')
 .order('created_at', { ascending: false })
 .limit(6)
 .eq('clinic_id', profile?.clinic_id)
 .neq('status', 'BLOCKED');

 if (doctorId) latestQuery = latestQuery.eq('doctor_id', doctorId);
 const { data: latestAppts, error: errLatest } = await latestQuery;
 if (errLatest) throw errLatest;

 // 5. Ocupación Hoy (Turnos para hoy)
 const todayDate = new Date();
 const startOfToday = formatDateLocal(todayDate);

 let queryHoy = supabase
 .from('appointments')
 .select('id', { count: 'exact', head: true })
 .eq('appointment_date', startOfToday)
 .neq('status', 'CANCELADO')
 .neq('status', 'BLOCKED')
 .eq('clinic_id', profile?.clinic_id);
 
 if (doctorId) queryHoy = queryHoy.eq('doctor_id', doctorId);
 const { count: turnosHoyCount, error: errHoy } = await queryHoy;
 if (errHoy) throw errHoy;
 
 const latest = (latestAppts || []).map(a => ({
 ...a,
 patient: { full_name: a.patient?.full_name || "Paciente" }
 }));
 
 setStats({
 turnosMes: turnosMesCount || 0,
 totalPacientes: pacientesCount || 0,
 turnosHoy: turnosHoyCount || 0,
 recientes: latest || [],
 });
 } catch (error) {
 console.error("Error loading dashboard stats:", error);
 setError(true);
 } finally {
 setLoading(false);
 }
 }
 fetchDashboardData();
 }, [profile?.clinic_id]);

 // Métricas del médico (F13): fetch propio, independiente del efecto de
 // arriba — corre para MEDICO y OWNER (F13.5: el owner también es médico,
 // fila propia en doctors con PK compartida) y reacciona al selector de
 // rango libre. medicoReloadTick fuerza un refetch manual desde "Reintentar".
 useEffect(() => {
 async function loadMedicoKpis() {
 if (!['MEDICO', 'OWNER'].includes(profile?.role) || !profile?.id) return;
 try {
 setMedicoKpisLoading(true);
 setMedicoKpisError(false);
 const data = await fetchDashboardKpis({ from: medicoRange.from, to: medicoRange.to, doctorId: profile.id });
 setMedicoKpis(data);
 } catch (err) {
 console.error("Error cargando métricas del médico:", err);
 setMedicoKpisError(true);
 } finally {
 setMedicoKpisLoading(false);
 }
 }
 loadMedicoKpis();
 }, [profile?.role, profile?.id, medicoRange.from, medicoRange.to, medicoReloadTick]);

 const recent = stats.recientes;
 const { presencialidad: medicoPresencialidad } = medicoKpis ? computeAsistencia(medicoKpis) : { presencialidad: null };
 // F13.5: el owner tiene fila propia en doctors (PK compartida con profiles)
 // y también debe ver el panel de métricas de médico completo.
 const showMetricasMedico = ['MEDICO', 'OWNER'].includes(profile?.role);

 return (
 <div className="space-y-6">
 {/* Bento stats */}
 <div className={`grid ${showMetricasMedico ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-3"} gap-4`}>
 <StatCard
 title="Turnos del mes"
 value={stats.turnosMes}
 icon={Activity}
 gradient="gradient-brand"
 loading={loading}
 />
 <StatCard
 title={profile?.role === 'MEDICO' ? "Pacientes atendidos" : "Total pacientes"}
 value={profile?.role === 'MEDICO' ? (medicoKpis?.pacientesUnicosAtendido ?? 0) : stats.totalPacientes}
 icon={Users}
 gradient="gradient-success"
 loading={profile?.role === 'MEDICO' ? medicoKpisLoading : loading}
 />
 {/* TD-#46 cerrado: presencialidad real derivada de get_dashboard_kpis (F13.1),
   ya no un mock hardcodeado. Ver computeAsistencia en lib/dashboardMetrics.js.
   F13.5: gate extendido a OWNER (mismo criterio que showMetricasMedico) —
   medicoKpis/medicoPresencialidad ya se calculan para OWNER, así que es el
   mismo valor real, no un mock nuevo. */}
 {showMetricasMedico && <StatCard
 title="Presencialidad"
 value={medicoPresencialidad === null ? "—" : `${medicoPresencialidad}%`}
 icon={TrendingUp}
 gradient="gradient-amber"
 loading={medicoKpisLoading}
 />}
 <StatCard
 title="Turnos hoy"
 value={stats.turnosHoy}
 icon={Calendar}
 gradient="gradient-purple"
 loading={loading}
 />
 </div>

 {/* Métricas del médico — F13: rango libre + turnos por estado + ausentismo.
   F13.5: gate extendido a OWNER (también es médico, ver showMetricasMedico). */}
 {showMetricasMedico && (
 <MedicoMetricsPanel
 range={medicoRange}
 onRangeChange={setMedicoRange}
 kpis={medicoKpis}
 loading={medicoKpisLoading}
 error={medicoKpisError}
 onRetry={() => setMedicoReloadTick(t => t + 1)}
 />
 )}

 {/* Evolución de turnos — F13.3, mismo rango libre de arriba */}
 {showMetricasMedico && (
 <EvolucionTurnosCard doctorId={profile.id} from={medicoRange.from} to={medicoRange.to} />
 )}

 {/* Ocupación de agenda — F13.4, período corriente, independiente del rango libre */}
 {showMetricasMedico && (
 <OcupacionAgendaCard doctorId={profile.id} />
 )}

 {/* Recent activity — al final del layout (F13.5) */}
 <Card className="p-6">
 <div className="flex items-center justify-between mb-5">
 <h3 className="font-bold text-slate-800 text-base">Actividad reciente</h3>
 <span className="text-xs text-slate-400 bg-slate-50 px-2.5 py-1 rounded-full font-medium">Últimas {recent.length} citas</span>
 </div>
 {loading ? (
 <div className="space-y-3">
 {[...Array(4)].map((_, i) => (
 <div key={i} className="flex gap-4 p-3">
 <Skeleton className="h-10 w-1 rounded-full" />
 <div className="flex-1 space-y-2">
 <Skeleton className="h-4 w-1/2" />
 <Skeleton className="h-3 w-1/3" />
 </div>
 <Skeleton className="h-6 w-14" />
 </div>
 ))}
 </div>
 ) : error ? (
 <StateView
 variant="error"
 title="No pudimos cargar la actividad"
 description="Hubo un problema al cargar la actividad reciente. Reintentá."
 className="min-h-0 py-10"
 />
 ) : recent.length === 0 ? (
 <div className="text-center py-12 text-slate-300">
 <Activity size={40} className="mx-auto mb-3 opacity-50" />
 <p className="text-sm text-slate-400">No hay actividad aún.</p>
 </div>
 ) : (
 <div className="space-y-1">
 {recent.map((t, i) => (
 <div
 key={i}
 className="flex items-center gap-4 p-4 rounded-2xl hover:bg-slate-50 transition-all border border-transparent hover:border-slate-200 shadow-sm hover:shadow-md"
 >
 <div className="w-1.5 h-10 rounded-full shrink-0" style={{ background: "#0ea5e9" }} />
 <div className="flex-1 min-w-0">
 <p className="text-sm font-bold text-slate-900 truncate">{getAppointmentLabel(t, t.patient?.full_name)}</p>
 <p className="text-xs font-medium text-slate-500 truncate lowercase">{getStatusLabel(t.status)}</p>
 </div>
 <div className="text-right shrink-0">
 <p className="text-xs font-bold text-slate-700">{(t.start_time || "").slice(0,5)} hs</p>
 <p className="type-meta">{formatDate(t.appointment_date)}</p>
 </div>
 </div>
 ))}
 </div>
 )}
 </Card>
 </div>
 );
}
