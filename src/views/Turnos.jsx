import { useState, useEffect, useMemo } from "react";
import { Card, Button, Input, Select, FormField, Dialog, Badge, CommandSearch, PhoneInput, DatePicker, MonthPicker, TimePicker } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { CalendarPlus, Eye, Trash2, Search, CalendarCheck, ChevronLeft, Clock, User, HeartPulse, ExternalLink, History, Zap, Lock, AlertCircle } from "lucide-react";
import { formatDate, formatDateLocal, cn, sanitizeUuidFields, canModifyAppointment, getStatusLabel } from "../lib/utils";
import { generateAvailableSlots } from "../lib/slots";
import { listLocations } from "../lib/locations";
import { supabase } from "../lib/supabase";
import { RescheduleDialog } from "../components/RescheduleDialog.jsx";
import { useAuth } from "../context/AuthContext";
import { useClinicOwner } from "../hooks/useClinicOwner";
import { useNavigate } from "react-router-dom";
import { citaSchema, citaEspontaneaSchema, UUID_FIELDS_APPOINTMENT } from "../schemas";

const PAGE_SIZE = 20;
const MAX_DURATION_MULTIPLES = 4;

// Minutos desde 00:00. Tolera "HH:MM" y "HH:MM:SS" (mismo patrón que
// handleSpontaneousAttention/Calendario.jsx).
function toMinutes(t) {
  const [h, m] = (t || '').slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

function minutesToHHMM(mins) {
  const h = Math.floor(mins / 60).toString().padStart(2, '0');
  const m = (mins % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

// Opciones de duración del wizard (D4): múltiplos del slot_duration de cada
// bloque del día que entran en al menos un bloque, tope 4 (15' → 15/30/45/60),
// unión de las opciones de cada bloque si el día tiene bloques heterogéneos.
function computeDurationOptions(scheduleRows) {
  const options = new Set();
  for (const block of scheduleRows) {
    const slotDuration = block.slot_duration || 30;
    const blockLength = toMinutes(block.end_time) - toMinutes(block.start_time);
    for (let multiple = 1; multiple <= MAX_DURATION_MULTIPLES; multiple++) {
      const candidate = multiple * slotDuration;
      if (candidate > blockLength) break;
      options.add(candidate);
    }
  }
  return [...options].sort((a, b) => a - b);
}

export function Turnos() {
 const { profile } = useAuth();
 const clinicOwner = useClinicOwner();
 const navigate = useNavigate();
 const [turnos, setTurnos] = useState([]);
 const [pacientes, setPacientes] = useState([]);
 const [profesionales, setProfesionales] = useState([]);
 const [servicios, setServicios] = useState([]);
 const [loading, setLoading] = useState(true);

 const [activeTab, setActiveTab] = useState("hoy"); // "hoy" or "historial"
 const [filterDoctorId, setFilterDoctorId] = useState("all");
 const [historialTurnos, setHistorialTurnos] = useState([]);
 const [historialLoading, setHistorialLoading] = useState(false);
 const [historialPage, setHistorialPage] = useState(0);
 const [historialTotal, setHistorialTotal] = useState(0);
 
 // History Filters
 const [historyFilters, setHistoryFilters] = useState({
 professionalId: "all",
 status: "all",
 month: formatDateLocal(new Date()).slice(0, 7) // YYYY-MM
 });

 const [form, setForm] = useState({ patient_id: "", patient_name: "", fecha: "", hora: "", servicio_id: "", profesional_id: "", duration_minutes: null, location_id: null });
 const [step, setStep] = useState(1); // 1: Patient, 2: Service/Date, 3: Slot
 const [availableSlots, setAvailableSlots] = useState([]);
 const [durationOptions, setDurationOptions] = useState([]);
 const [search, setSearch] = useState("");
 const [patientSearch, setPatientSearch] = useState("");
 const [patientResults, setPatientResults] = useState([]);
 const [searchingPatients, setSearchingPatients] = useState(false);
 const [viewDialog, setViewDialog] = useState(null);
 const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
 const [isSubmitting, setIsSubmitting] = useState(false);
 const [cancelId, setCancelId] = useState(null);
 const [cancellationReason, setCancellationReason] = useState("");
 const [rescheduleAppt, setRescheduleAppt] = useState(null);

 // Debounced Patient Search
 useEffect(() => {
 if (!patientSearch || patientSearch.length < 2) {
 setPatientResults([]);
 return;
 }
 const timer = setTimeout(() => {
 searchPatients(patientSearch);
 }, 400);
 return () => clearTimeout(timer);
 }, [patientSearch]);

 useEffect(() => {
 fetchData();
 }, [filterDoctorId]);

 useEffect(() => {
 if (activeTab === "historial") {
 fetchHistorial();
 }
 }, [activeTab, historyFilters, historialPage]);

 useEffect(() => {
 if (isAddDialogOpen && !clinicOwner.loading && clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor) {
 setForm(prev => ({ ...prev, servicio_id: clinicOwner.ownerSpecialty, profesional_id: clinicOwner.ownerDoctorId }));
 }
 }, [isAddDialogOpen, clinicOwner.loading, clinicOwner.ownerDoctorId, clinicOwner.ownerSpecialty]);

 useEffect(() => {
 if (!clinicOwner.loading && clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor) {
 setHistoryFilters(prev => ({ ...prev, professionalId: clinicOwner.ownerDoctorId }));
 setHistorialPage(0);
 }
 }, [clinicOwner.loading, clinicOwner.isUnipersonalClinic, clinicOwner.hasOwnerDoctor, clinicOwner.ownerDoctorId]);

 const fetchData = async () => {
 try {
 setLoading(true);
  const today = formatDateLocal(new Date());
 
     let query = supabase.from('appointments').select(`
       *,
       patient:patient_id(full_name, email, avatar_url, dni)
     `).eq('appointment_date', today).eq('clinic_id', profile?.clinic_id).neq('status', 'BLOCKED');
  if (['MEDICO', 'OWNER'].includes(profile?.role)) {
    const { data: drData, error: drError } = await supabase.from('doctors').select('id').eq('id', profile.id).eq('clinic_id', profile?.clinic_id).maybeSingle();
    // Fail-closed: un error acá no puede tratarse como "sin doctor" (que dejaría
    // la query sin filtro de doctor_id y filtraría turnos de otros médicos).
    if (drError) throw drError;
    if (drData) query = query.eq('doctor_id', drData.id);
  } else if (['ADMIN', 'RECEPCIONISTA'].includes(profile?.role) && filterDoctorId !== 'all') {
    query = query.eq('doctor_id', filterDoctorId);
  }
    const { data: appts, error: apptsError } = await query
      .order('appointment_date', { ascending: true })
      .order('start_time', { ascending: true })
      .order('es_sobreturno', { ascending: true })
      .order('created_at', { ascending: true });
    if (apptsError) throw apptsError;

 const { data: doctors, error: doctorsError } = await supabase.from('doctors').select(`
 id,
 specialty,
 shift_duration,
 profile:profiles!doctors_id_fkey(full_name),
 schedules(day_of_week)
 `).eq('clinic_id', profile?.clinic_id);
 if (doctorsError) throw doctorsError;
 const doctorsMap = (doctors || []).reduce((acc, d) => ({
 ...acc,
 [d.id]: {
 specialty: d.specialty,
 full_name: d.profile?.full_name,
 shift_duration: Number(d.shift_duration) || 30,
 workingDays: d.schedules?.map(s => s.day_of_week) || []
 } 
 }), {});

    const mappedTurnos = (appts || []).map(a => ({
      id: a.id,
      patient_id: a.patient_id,
      doctor_id: a.doctor_id,
      paciente: a.status === 'BLOCKED' ? (a.cancellation_reason || 'BLOQUEADO') : (a.patient?.full_name || a.patient?.email || 'Paciente'),
      dni: a.patient?.dni || '-',
      avatar_url: a.patient?.avatar_url,
      fecha: a.appointment_date,
      hora: a.start_time?.slice(0,5) || '00:00',
      servicio: doctorsMap[a.doctor_id]?.specialty || 'Consulta',
      profesional: doctorsMap[a.doctor_id]?.full_name || 'Médico',
      status: a.status,
      cancellation_reason: a.cancellation_reason,
      shift_duration: doctorsMap[a.doctor_id]?.shift_duration || 30,
      duration_minutes: a.duration_minutes,
      es_sobreturno: a.es_sobreturno,
      tipo: a.tipo,
      created_at: a.created_at
    }));
 setTurnos(mappedTurnos);

 setServicios([{ nombre: "Consulta General", costo: 0, profesionales: [] }]);

 setProfesionales(doctors?.map(d => ({ 
 id: d.id, 
 full_name: d.profile?.full_name,
 specialty: d.specialty,
 workingDays: d.schedules?.map(s => s.day_of_week) || []
 })) || []);

 } catch (err) {
 console.error(err);
 toast("Error al cargar citas", "error");
 } finally {
 setLoading(false);
 }
 };

 const fetchHistorial = async () => {
 try {
 setHistorialLoading(true);
 
 let query = supabase
 .from('appointments')
 .select(`
 *,
 patient:patient_id(full_name, dni),
 doctor:doctor_id(specialty, profile:profiles!doctors_id_fkey(full_name))
 `, { count: 'exact' }).eq('clinic_id', profile?.clinic_id).neq('status', 'BLOCKED');

 if (historyFilters.professionalId !== "all") {
 query = query.eq('doctor_id', historyFilters.professionalId);
 }

 if (historyFilters.status !== "all") {
 query = query.eq('status', historyFilters.status);
 }

 if (historyFilters.month) {
 const [year, month] = historyFilters.month.split('-');
 const startDate = `${year}-${month}-01`;
 const endDate = formatDateLocal(new Date(year, month, 0));
 query = query.gte('appointment_date', startDate).lte('appointment_date', endDate);
 }

 const from = historialPage * PAGE_SIZE;
 const to = from + PAGE_SIZE - 1;
 const { data, count, error } = await query
 .order('appointment_date', { ascending: false })
 .order('start_time', { ascending: false })
 .range(from, to);

 if (error) throw error;

 setHistorialTotal(count || 0);

 const mapped = (data || []).map(a => ({
 id: a.id,
 doctor_id: a.doctor_id,
 fecha: a.appointment_date,
 hora: a.start_time?.slice(0, 5),
 paciente: a.patient?.full_name || 'Paciente',
 dni: a.patient?.dni || '-',
 profesional: a.doctor?.profile?.full_name || 'Médico',
 especialidad: a.doctor?.specialty || 'General',
 servicio: a.doctor?.specialty || 'General',
 status: a.status,
 es_sobreturno: a.es_sobreturno,
 duration_minutes: a.duration_minutes,
 cancellation_reason: a.cancellation_reason
 }));

 setHistorialTurnos(mapped);
 } catch (err) {
 console.error("Error fetching history:", err);
 toast("Error al cargar historial", "error");
 } finally {
 setHistorialLoading(false);
 }
 };

 const searchPatients = async (searchTerm) => {
 if (!searchTerm || searchTerm.length < 2) { setPatientResults([]); return; }
 try {
 setSearchingPatients(true);
 const { data, error } = await supabase
 .from('profiles')
 .select('id, full_name, dni')
 .eq('role', 'PACIENTE')
 .or(`full_name.ilike.%${searchTerm}%,dni.ilike.%${searchTerm}%`)
 .eq('clinic_id', profile?.clinic_id)
 .limit(10);
 
 if (error) throw error;
 
 setPatientResults((data || []).map(p => ({ 
 id: p.id, 
 label: p.full_name, 
 sub: `DNI: ${p.dni || '—'}` 
 })));
 } catch (err) {
 console.error('Error en búsqueda de pacientes:', err);
 } finally {
 setSearchingPatients(false);
 }
 };

 const handleStepChange = async (nextStep) => {
 if (nextStep === 3 && form.fecha && form.profesional_id) {
 if (!profile?.clinic_id) { setStep(nextStep); return; }
 try {
 const dayOfWeek = new Date(form.fecha + "T00:00:00").getDay();
 const { data: dayBlocks, error: schedError } = await supabase
 .from('schedules')
 .select('start_time, end_time, slot_duration, location_id')
 .eq('doctor_id', form.profesional_id)
 .eq('day_of_week', dayOfWeek);
 if (schedError) throw schedError;

 // Duración-primero (D4): opciones del día + default = 1 slot (primera opción).
 const options = computeDurationOptions(dayBlocks || []);
 const defaultDuration = options[0] || 30;
 setDurationOptions(options);

 const slots = await generateAvailableSlots(form.profesional_id, form.fecha, profile.clinic_id, defaultDuration);
 setAvailableSlots(slots);
 setForm(prev => ({ ...prev, duration_minutes: defaultDuration, hora: "" }));
 } catch (err) {
 // Error de red al cargar horarios: feedback y NO avanzar (a diferencia del [] legítimo,
 // que sí avanza). El usuario queda en el paso actual y puede reintentar.
 console.error(err);
 toast("No se pudieron cargar los horarios disponibles. Reintentá.", "error");
 setAvailableSlots([]);
 setDurationOptions([]);
 return;
 }
 }
 setStep(nextStep);
 };

 // Cambiar la duración recalcula la grilla y limpia la hora seleccionada (D4):
 // un inicio válido para la duración anterior puede no serlo para la nueva.
 const handleDurationChange = async (newDuration) => {
 setForm(prev => ({ ...prev, duration_minutes: newDuration, hora: "" }));
 try {
 const slots = await generateAvailableSlots(form.profesional_id, form.fecha, profile.clinic_id, newDuration);
 setAvailableSlots(slots);
 } catch (err) {
 console.error(err);
 toast("No se pudieron cargar los horarios disponibles. Reintentá.", "error");
 setAvailableSlots([]);
 }
 };

 const onUpdateStatus = async (id, newStatus, reason = null) => {
 try {
 const updateData = { 
    status: newStatus,
    clinic_id: profile?.clinic_id
  };
 if (reason !== null) {
 updateData.cancellation_reason = reason;
 }
 const { error } = await supabase.from('appointments').update(updateData).eq('id', id).eq('clinic_id', profile?.clinic_id);
 if (error) {
 console.error('appointments update status:', error);
 toast("No se pudo actualizar el estado del turno", "error");
 return;
 }
 toast(`Turno marcado como ${newStatus}`, "success");
 fetchData();
 if (activeTab === 'historial') fetchHistorial();
 } catch (err) { console.error('appointments update status (catch):', err); }
 };

 const handleSpontaneousAttention = async () => {
 try {
 setIsSubmitting(true);
  const today = formatDateLocal(new Date());

 // Bloques del día — una sola query, reusada por Paso A (duración del slot
 // libre elegido) y Paso B (duración/anclaje del sobreturno). D14: el flujo
 // (incluido el fallback off-grid de Paso B) no cambia; solo se agrega
 // duration_minutes a cada camino.
 const dow = new Date().getDay();
 const { data: dayBlocks, error: dayBlocksError } = await supabase
 .from('schedules')
 .select('start_time, end_time, slot_duration, location_id')
 .eq('doctor_id', form.profesional_id)
 .eq('day_of_week', dow);
 if (dayBlocksError) throw dayBlocksError;
 const toMin = (t) => {
 const [hh, mm] = (t || '').slice(0, 5).split(':').map(Number);
 return hh * 60 + mm;
 };

 // Paso A: Buscar primer slot disponible hoy desde ahora
 const slots = await generateAvailableSlots(form.profesional_id, today, profile?.clinic_id);

 let finalSlot = null;
 let finalLocationId = null;
 let isOverturn = false;
 let duration;

 if (slots && slots.length > 0) {
 const chosen = slots[0];
 finalSlot = chosen.time;
 // D1: Camino A (hay slot libre) hereda el location_id del slot/bloque elegido.
 finalLocationId = chosen.location_id ?? null;
 // D14: duration_minutes = slot_duration del bloque contenedor del slot elegido || 30.
 const slotMins = toMin(finalSlot);
 const containingBlock = (dayBlocks || []).find(
 b => toMin(b.start_time) <= slotMins && slotMins < toMin(b.end_time)
 );
 duration = containingBlock?.slot_duration || 30;
 } else {
 // Paso B: No hay disponibilidad, crear sobreturno
 isOverturn = true;

 // Calculamos el slot más cercano basado en la hora actual
 const now = new Date();
 const currentMins = now.getHours() * 60 + now.getMinutes();

 // Duración derivada del slot_duration del bloque (schedule) vigente al
 // momento — fuente real de duración. Fallback 30 si la hora actual cae
 // fuera de todo bloque o no hay schedules ese día (default histórico).
 const currentBlock = (dayBlocks || []).find(
 b => toMin(b.start_time) <= currentMins && currentMins < toMin(b.end_time)
 );
 duration = currentBlock?.slot_duration || 30;

 // D1: Camino B (sobreturno) hereda el location_id del bloque vigente; sin
 // bloque vigente, cae al lugar PRINCIPAL de la clínica (D14 —
 // locations.is_default, explícito por el ADMIN/OWNER, reemplaza la regla
 // arbitraria "primer lugar activo"), o NULL si no hay ninguno marcado —
 // sin selector nuevo en este flujo.
 if (currentBlock) {
 finalLocationId = currentBlock.location_id ?? null;
 } else {
 try {
 const clinicLocations = await listLocations(profile?.clinic_id);
 finalLocationId = clinicLocations?.find(l => l.is_default)?.id ?? null;
 } catch (err) {
 console.error('Error cargando lugar principal de la clínica:', err);
 finalLocationId = null;
 }
 }

 // Anclar el redondeo al inicio del bloque vigente (alineado con slots.js).
 // Sin bloque: blockStart = 0 → reproduce el anclaje histórico a 00:00.
 const blockStart = currentBlock ? toMin(currentBlock.start_time) : 0;
 const roundedMins = blockStart + Math.floor((currentMins - blockStart) / duration) * duration;

 const h = Math.floor(roundedMins / 60).toString().padStart(2, '0');
 const m = (roundedMins % 60).toString().padStart(2, '0');
 finalSlot = `${h}:${m}`;
 }

 const payload = sanitizeUuidFields({
 patient_id: form.patient_id,
 doctor_id: form.profesional_id,
 clinic_id: profile?.clinic_id,
 appointment_date: today,
 start_time: finalSlot,
 status: 'ASISTIÓ',
 tipo: 'ESPONTANEO',
 es_sobreturno: isOverturn,
 prioridad_orden: isOverturn ? 99 : 0,
 duration_minutes: duration,
 location_id: finalLocationId
 }, UUID_FIELDS_APPOINTMENT);
 // Guard ESTRUCTURAL (antes inexistente en este handler): si patient_id/
 // doctor_id salieran null el schema lo atrapa y no se inserta el turno.
 const parsed = citaEspontaneaSchema.safeParse(payload);
 if (!parsed.success) {
 toast(parsed.error.issues[0].message, "error");
 return;
 }
 const { error } = await supabase.from('appointments').insert([payload]);

 if (error) throw error;

 toast(isOverturn ? "Sobreturno registrado exitosamente" : "Atención espontánea agendada", "success");
 setIsAddDialogOpen(false);
 setStep(1);
 setForm({ patient_id: "", patient_name: "", fecha: "", hora: "", servicio_id: "", profesional_id: "", duration_minutes: null, location_id: null });
 fetchData();
 } catch (err) {
 console.error(err);
 toast("Error al procesar atención espontánea", "error");
 } finally {
 setIsSubmitting(false);
 }
 };

 const sorted = useMemo(() => {
 const filtered = turnos.filter((t) =>
 t.status !== 'BLOCKED' && (
 t.paciente?.toLowerCase().includes(search.toLowerCase()) ||
 t.servicio?.toLowerCase().includes(search.toLowerCase()) ||
 t.dni?.toString().includes(search)
 )
 );
 // MEDICO role: show CONFIRMADO, ASISTIÓ, and ATENDIDO appointments in the card/table view
 const roleFiltered = profile?.role === 'MEDICO'
 ? filtered.filter(t => ['CONFIRMADO', 'ASISTIÓ', 'ATENDIDO'].includes(t.status))
 : filtered;

 return [...roleFiltered].sort((a, b) => {
 // 1. Fecha
 if (a.fecha !== b.fecha) return new Date(a.fecha) - new Date(b.fecha);
 // 2. Hora
 if (a.hora !== b.hora) return a.hora.localeCompare(b.hora);
 // 3. Sobreturno (los normales primero)
 if (a.es_sobreturno !== b.es_sobreturno) return a.es_sobreturno ? 1 : -1;
 // 4. Orden de creación
 return new Date(a.created_at) - new Date(b.created_at);
 });
 }, [turnos, search, profile?.role]);

 const todayStr = formatDateLocal(new Date());

 return (
 <div className="space-y-6">
 {/* Header */}
 <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
 <div>
 <h2 className="text-2xl font-bold text-slate-800">
 {activeTab === "hoy" ? "Agenda del día" : "Archivo Histórico"}
 </h2>
 <p className="text-sm text-slate-500">
 {activeTab === "hoy" 
 ? (profile?.role === 'MEDICO' ? 'Visualiza tus pacientes de hoy y gestiona su HCD.' : 'Administra las citas y el estado de asistencia.')
 : 'Trazabilidad clínica y operativa de turnos pasados.'
 }
 </p>
 </div>
 {profile?.role !== 'MEDICO' && (
 <Button onClick={() => {
   if (clinicOwner.isUnipersonalClinic && !clinicOwner.hasOwnerDoctor) {
     toast("Completá tu ficha médica en Ajustes antes de agendar turnos.", "error");
     return;
   }
   setIsAddDialogOpen(true);
 }} className="px-4 py-2 bg-sky-600 text-white rounded-xl hover:bg-sky-700 transition-colors h-12">
 <CalendarPlus size={18} /> Nueva Cita
 </Button>
 )}
 </div>

 {/* Tabs */}
 <div className="flex gap-1 bg-slate-100 p-1 rounded-2xl w-fit">
 <button
 onClick={() => setActiveTab("hoy")}
 className={cn(
 "px-6 py-2.5 rounded-xl text-xs font-bold transition-all",
 activeTab === "hoy" ? "bg-white text-sky-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
 )}
 >
 Agenda Hoy
 </button>
 <button
 onClick={() => setActiveTab("historial")}
 className={cn(
 "px-6 py-2.5 rounded-xl text-xs font-bold transition-all",
 activeTab === "historial" ? "bg-white text-sky-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
 )}
 >
 Historial Turnos
 </button>
 </div>

 {clinicOwner.isUnipersonalClinic && !clinicOwner.hasOwnerDoctor && (
 <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-100 rounded-2xl">
 <AlertCircle size={16} className="text-amber-500 shrink-0" />
 <p className="type-meta text-amber-700">Completá tu ficha médica en Ajustes para registrar turnos.</p>
 </div>
 )}

 {activeTab === "hoy" ? (
 <Card className="p-6">
 <div className="flex flex-col md:flex-row items-center gap-4 mb-8 p-4 bg-white rounded-2xl border border-slate-200 shadow-sm">
 {(['ADMIN', 'RECEPCIONISTA'].includes(profile?.role)) && (
 <div className="flex-1 w-full">
 <Select 
 value={filterDoctorId}
 onChange={(e) => setFilterDoctorId(e.target.value)}
 placeholder="Todos los profesionales"
 options={[
 { value: "all", label: "Ver clínica general" },
 ...profesionales.map(p => ({ value: p.id, label: p.full_name }))
 ]}
 className="h-11"
 />
 </div>
 )}
 <div className={cn("relative", (['ADMIN', 'RECEPCIONISTA'].includes(profile?.role)) ? "flex-[2] w-full" : "w-full")}>
 <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
 <Input
 className="pl-10 h-11"
 placeholder="Buscar por paciente o DNI..."
 value={search}
 onChange={(e) => setSearch(e.target.value)}
 />
 </div>
 </div>
 {sorted.length === 0 ? (
 <div className="text-center py-12 text-slate-300">
 <CalendarCheck size={40} className="mx-auto mb-3 opacity-50" />
 <p className="text-sm text-slate-400">No hay turnos registrados para hoy.</p>
 </div>
 ) : ['MEDICO', 'OWNER'].includes(profile?.role) ? (
 <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
 {sorted.map((t) => (
 <div key={t.id} className={cn(
 "p-5 rounded-2xl border transition-all group relative overflow-hidden",
 t.status === 'ATENDIDO' 
 ? "border-slate-200 bg-slate-50 opacity-60" 
 : t.status === 'BLOCKED'
 ? "border-slate-300 bg-slate-200 [background-image:repeating-linear-gradient(45deg,rgba(255,255,255,0.4),rgba(255,255,255,0.4)_10px,transparent_10px,transparent_20px)] opacity-90"
 : t.tipo === 'ESPONTANEO'
 ? "border-amber-200 bg-amber-50/30 hover:border-amber-300 hover:shadow-xl hover:shadow-amber-500/5"
 : "border-slate-100 bg-white hover:border-sky-300 hover:shadow-xl hover:shadow-sky-500/5"
 )}>
 {t.status === 'BLOCKED' ? (
 <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4">
 <Lock size={32} className="text-slate-400 mb-2 opacity-50" />
 <h4 className="font-extrabold text-slate-600 text-xl leading-tight uppercase tracking-widest">{t.paciente}</h4>
 <span className="type-meta tabular-nums px-3 py-1 mt-3 rounded-full bg-slate-100 text-slate-500 font-bold border border-slate-300 shadow-sm">{t.hora}</span>
 <div className="absolute top-4 right-4 flex gap-2">
 <Button variant="outline" className="h-9 px-3 bg-white/80 backdrop-blur-sm" onClick={() => setViewDialog(t)}><Eye size={16}/></Button>
 </div>
 </div>
 ) : (
 <>
 {t.tipo === 'ESPONTANEO' && (
 <div className="absolute -top-1 -left-1 w-8 h-8 bg-amber-100 rounded-br-2xl flex items-center justify-center text-amber-600 shadow-sm border-r border-b border-amber-200">
 <Zap size={14} className="fill-amber-500" />
 </div>
 )}
 <div className="absolute top-0 right-0 p-4">
 <Badge className={cn(
 "border",
 t.status === 'ATENDIDO' ? 'bg-slate-100 text-slate-500 border-slate-200' :
 t.status === 'ASISTIÓ' ? 'bg-teal-100 text-teal-700 border-teal-200' :
 t.status === 'CONFIRMADO' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 
 'bg-slate-50 text-slate-500 border-slate-100'
 )}>{t.status.charAt(0).toUpperCase() + t.status.slice(1).toLowerCase()}</Badge>
 </div>
 
 <div className="flex items-center gap-4 mb-4">
 {t.avatar_url ? (
 <img src={t.avatar_url} alt={t.paciente} className="w-14 h-14 rounded-2xl object-cover border border-sky-100 shadow-sm shrink-0" />
 ) : (
 <div className="w-14 h-14 rounded-2xl bg-sky-50 text-sky-600 flex flex-col items-center justify-center border border-sky-100 shadow-sm shrink-0">
 <Clock size={18} className="mb-0.5" />
 <span className="text-sm font-bold tabular-nums">{t.hora}</span>
 </div>
 )}
 <div>
 <h4 className="font-bold text-slate-800 text-lg leading-tight flex items-center gap-2">
 {t.paciente}
 {t.avatar_url && <span className="type-meta tabular-nums px-2 py-0.5 rounded-xl bg-sky-50 text-sky-600 border border-sky-100">{t.hora}</span>}
 </h4>
 <p className="type-meta mt-1 flex items-center gap-1.5">
 <HeartPulse size={12} className="text-sky-400" /> {t.servicio}
 </p>
 </div>
 </div>

 <div className="flex gap-2 pt-4 border-t border-slate-50">
 <Button
 variant={t.status === 'ATENDIDO' ? 'outline' : 'primary'}
 disabled={t.status !== 'ASISTIÓ' && t.status !== 'ATENDIDO'}
 className={cn(
 "flex-1 h-12 px-6 shadow-md text-sm font-semibold gap-2",
 t.status === 'ATENDIDO'
 ? "bg-transparent text-slate-500 border border-slate-300 hover:bg-slate-100 hover:text-slate-700 shadow-none"
 : t.status === 'ASISTIÓ'
 ? "transition-all hover:-translate-y-0.5 border-0"
 : "bg-slate-200 text-slate-500 cursor-not-allowed shadow-none border-0"
 )}
 onClick={() => (t.status === 'ASISTIÓ' || t.status === 'ATENDIDO') && navigate(`/${profile?.role === 'OWNER' ? 'owner' : 'medico'}/hcd/${t.patient_id || 'new'}`, { state: { currentTurno: t } })}
 >
 {t.status === 'CONFIRMADO' ? 'Esperando en recepción' :
 t.status === 'ATENDIDO' ? (
 <>Ver Consulta <ExternalLink size={16} /></>
 ) : t.status === 'ASISTIÓ' ? (
 <>Atender <ExternalLink size={16} /></>
 ) : (
 getStatusLabel(t.status)
 )}
 </Button>
 <Button 
 variant="outline" 
 className="h-11 px-3"
 onClick={() => setViewDialog(t)}
 >
 <Eye size={16} />
 </Button>
 </div>
 </>
 )}
 </div>
 ))}
 </div>
 ) : (
 <div className="overflow-x-auto">
 <table className="w-full text-sm">
 <thead>
 <tr className="border-b border-slate-100">
 {["Paciente","Fecha","Hora","Servicio","Estado","Acciones"].map((h) => (
 <th key={h} className={h === "Acciones" ? "text-right px-3 type-section" : "text-left px-3 type-section"}>{h}</th>
 ))}
 </tr>
 </thead>
 <tbody>
 {sorted.map((t) => (
 <tr key={t.id} className={cn(
 "border-b border-slate-50 hover:bg-slate-50/70 transition-colors",
 t.tipo === 'ESPONTANEO' && "bg-amber-50/30",
 t.status === 'BLOCKED' && "bg-slate-100/50 opacity-80"
 )}>
 <td className="py-3 px-3 font-semibold text-slate-800">
 {t.status === 'BLOCKED' ? <span className="flex items-center gap-2 text-slate-500"><Lock size={14}/> {t.paciente}</span> : t.paciente}
 </td>
 <td className="py-3 px-3 text-slate-500">{formatDate(t.fecha)}</td>
 <td className="py-3 px-3">
 <span className="text-xs text-slate-500 font-semibold">{t.hora} hs</span>
 </td>
 <td className="py-3 px-3 text-slate-600 text-xs max-w-[140px] truncate">
 <div className="flex items-center gap-1.5">
 {t.tipo === 'ESPONTANEO' && <Zap size={12} className="text-amber-500 fill-amber-500" />}
 {t.servicio}
 </div>
 </td>
 <td className="py-3 px-3">
 <Badge className={`border ${
 t.status === 'CONFIRMADO' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 
 t.status === 'ASISTIÓ' ? 'bg-teal-100 text-teal-700 border-teal-200' :
 t.status === 'ATENDIDO' ? 'bg-slate-100 text-slate-500 border-slate-200' :
 t.status === 'FALTÓ' ? 'bg-amber-50 text-amber-600 border-amber-100' :
 t.status === 'CANCELADO' ? 'bg-rose-50 text-rose-600 border-rose-100' :
 t.status === 'BLOCKED' ? 'bg-slate-200 text-slate-600 border-slate-300' :
 'bg-slate-50 text-slate-500 border-slate-100'
 }`}>{t.status.charAt(0).toUpperCase() + t.status.slice(1).toLowerCase()}</Badge>
 </td>
 <td className="py-3 px-3">
 <div className="flex gap-1 justify-end">
 {t.status === 'CONFIRMADO' && (
 <>
 <>
 <button onClick={() => onUpdateStatus(t.id, 'ASISTIÓ')} className="type-meta px-2 py-1 rounded-xl bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition-colors">Asistió</button>
 <button onClick={() => onUpdateStatus(t.id, 'FALTÓ')} className="type-meta px-2 py-1 rounded-xl bg-orange-100 text-orange-700 hover:bg-orange-200 transition-colors">Faltó</button>
 </>
 {profile?.role !== 'MEDICO' && (
 <button onClick={() => setCancelId(t.id)} className="type-meta px-2 py-1 rounded-xl bg-rose-100 text-rose-700 hover:bg-rose-200 transition-colors">Cancelar</button>
 )}
 </>
 )}
 <button onClick={() => setViewDialog(t)} className="p-1.5 rounded-lg text-slate-400 hover:text-sky-500 hover:bg-sky-50 transition-colors ml-1"><Eye size={14} /></button>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 </Card>
 ) : (
 /* Historial Section - NovaProc Style */
 <div className="space-y-6 animate-fade-in">
 <Card className="p-8 border-none shadow-xl shadow-slate-200/50 relative overflow-hidden bg-white/80 backdrop-blur-sm">
 <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-sky-400 via-indigo-500 to-purple-500 opacity-50" />
 
 <div className="flex items-center gap-4 mb-8">
 <div className="w-12 h-12 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
 <History size={20} />
 </div>
 <div>
 <h3 className="text-xl font-bold text-slate-800 tracking-tight">Archivo de Turnos</h3>
 <p className="type-meta mt-1">Trazabilidad operativa y clínica histórica</p>
 </div>
 </div>

 <div className={cn(
 "grid grid-cols-1 gap-6 mb-8 bg-slate-50/50 p-6 rounded-3xl border border-slate-100",
 (clinicOwner.loading || !clinicOwner.isUnipersonalClinic) ? "md:grid-cols-4" : "md:grid-cols-3"
 )}>
 <FormField label="Período / Mes">
 <MonthPicker
 value={historyFilters.month}
 onChange={(e) => { setHistoryFilters({...historyFilters, month: e.target.value}); setHistorialPage(0); }}
 />
 </FormField>
 {clinicOwner.loading ? (
 <FormField label="Profesional / Médico">
 <div className="h-11 bg-slate-100 rounded-xl animate-pulse" />
 </FormField>
 ) : !clinicOwner.isUnipersonalClinic ? (
 <FormField label="Profesional / Médico">
 <Select
 value={historyFilters.professionalId}
 onChange={(e) => { setHistoryFilters({...historyFilters, professionalId: e.target.value}); setHistorialPage(0); }}
 options={[
 { value: "all", label: "Cualquier profesional" },
 ...profesionales.map(p => ({ value: p.id, label: p.full_name }))
 ]}
 />
 </FormField>
 ) : null}
 <FormField label="Estado Operativo">
 <Select
 value={historyFilters.status}
 onChange={(e) => { setHistoryFilters({...historyFilters, status: e.target.value}); setHistorialPage(0); }}
 options={[
 { value: "all", label: "Ver todos los estados" },
 { value: "CONFIRMADO", label: "Confirmado" },
 { value: "ATENDIDO", label: "Atendido" },
 { value: "ASISTIÓ", label: "Asistió" },
 { value: "FALTÓ", label: "Faltó" },
 { value: "CANCELADO", label: "Cancelado" },
 ]}
 />
 </FormField>
 <div className="flex items-end">
 <Button 
 variant="outline" 
 className="w-full h-11 border-slate-200 text-slate-500 gap-2 hover:bg-white hover:text-sky-600 transition-all type-section" 
 onClick={() => { setHistoryFilters({
 professionalId: (clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor) ? clinicOwner.ownerDoctorId : "all",
 status: "all",
 month: formatDateLocal(new Date()).slice(0, 7)
 }); setHistorialPage(0); }}
 >
 Limpiar Filtros
 </Button>
 </div>
 </div>

 <div className="overflow-x-auto rounded-3xl border border-slate-100 shadow-sm bg-white shrink-0">
 <table className="w-full text-sm text-left border-collapse">
 <thead>
 <tr className="bg-slate-50/80 border-b border-slate-100">
 {["Fecha y Horario", "Identidad Paciente", "Médico / Especialidad", "Estado", "Acciones"].map(h => (
 <th key={h} className={h === "Acciones" ? "text-right px-8 py-5 type-section" : "px-8 py-5 type-section"}>{h}</th>
 ))}
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-50">
 {historialLoading ? (
 [1,2,3,4].map(i => (
 <tr key={i} className="animate-pulse">
 <td colSpan={5} className="px-8 py-6"><div className="h-4 bg-slate-100 rounded-full w-full opacity-50"></div></td>
 </tr>
 ))
 ) : historialTurnos.length === 0 ? (
 <tr>
 <td colSpan={5} className="px-8 py-20 text-center">
 <div className="flex flex-col items-center gap-3 opacity-30">
 <CalendarCheck size={48} className="text-slate-300" />
 <p className="type-meta text-slate-500">Sin resultados encontrados</p>
 </div>
 </td>
 </tr>
 ) : historialTurnos.map(t => (
 <tr key={t.id} className="hover:bg-sky-50/30 transition-all group">
 <td className="px-8 py-6">
 <div className="flex flex-col gap-1">
 <span className="font-bold text-slate-700 tracking-tight">{formatDate(t.fecha)}</span>
 <div className="flex items-center gap-1.5">
 <Clock size={12} className="text-sky-400" />
 <span className="type-meta text-sky-600/80 tabular-nums">{t.hora} hs</span>
 </div>
 </div>
 </td>
 <td className="px-8 py-6">
 <div className="flex flex-col gap-0.5">
 <span className="font-bold text-slate-800 text-base tracking-tight group-hover:text-sky-700 transition-colors">{t.paciente}</span>
 <span className="type-meta tabular-nums">DNI: {t.dni}</span>
 </div>
 </td>
 <td className="px-8 py-6">
 <div className="flex flex-col">
 <span className="text-sm font-bold text-slate-700">{t.profesional}</span>
 <span className="type-meta text-sky-500 mt-0.5">{t.especialidad}</span>
 </div>
 </td>
 <td className="px-8 py-6">
 <Badge className={cn(
 "px-4 py-1.5 rounded-2xl border type-meta shadow-sm",
 t.status === 'CONFIRMADO' ? 'bg-emerald-50 text-emerald-600 border-emerald-100/50' :
 t.status === 'ASISTIÓ' ? 'bg-teal-100 text-teal-700 border-teal-200/50' :
 t.status === 'ATENDIDO' ? 'bg-slate-100 text-slate-500 border-slate-200/50' :
 t.status === 'FALTÓ' ? 'bg-amber-50 text-amber-600 border-amber-100/50' :
 t.status === 'BLOCKED' ? 'bg-slate-200 text-slate-600 border-slate-300/50' :
 'bg-rose-50 text-rose-500 border-rose-100/50'
 )}>{t.status.charAt(0).toUpperCase() + t.status.slice(1).toLowerCase()}</Badge>
 </td>
 <td className="px-8 py-6">
 <div className="flex justify-end">
 <button onClick={() => setViewDialog(t)} className="p-1.5 rounded-lg text-slate-400 hover:text-sky-500 hover:bg-sky-50 transition-colors ml-1"><Eye size={14} /></button>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>

 <div className="mt-8 flex items-center justify-between">
 <div className="flex items-baseline gap-2">
 <span className="text-2xl font-bold text-slate-800 tabular-nums">{historialTotal}</span>
 <span className="type-section">Registros Totales</span>
 </div>
 <div className="flex items-center gap-4">
 <span className="type-meta text-slate-500 tabular-nums">
 Página {historialTotal === 0 ? 0 : historialPage + 1} de {Math.max(1, Math.ceil(historialTotal / PAGE_SIZE))}
 </span>
 <div className="flex gap-3">
 <Button
 variant="outline"
 className="h-10 px-6 type-meta"
 disabled={historialPage === 0 || historialLoading}
 onClick={() => setHistorialPage(p => Math.max(0, p - 1))}
 >Anterior</Button>
 <Button
 variant="outline"
 className="h-10 px-6 type-meta"
 disabled={(historialPage + 1) * PAGE_SIZE >= historialTotal || historialLoading}
 onClick={() => setHistorialPage(p => p + 1)}
 >Siguiente</Button>
 </div>
 </div>
 </div>
 </Card>
 </div>
 )}

 {/* View Dialog */}
 <Dialog 
 open={!!viewDialog} 
 onClose={() => setViewDialog(null)} 
 title={viewDialog?.status === 'BLOCKED' ? "Bloqueo de Agenda" : "Detalle del Turno"}
 footer={viewDialog?.status === 'CONFIRMADO' ? (
 <div className="flex gap-2 w-full">
 {profile?.role !== 'MEDICO' && (
 <>
 <Button 
 variant="success"
 onClick={() => { onUpdateStatus(viewDialog.id, 'ASISTIÓ'); setViewDialog(null); }} 
 className="flex-1 h-11"
 >
 Asistió
 </Button>
 <Button 
 variant="warning"
 onClick={() => { onUpdateStatus(viewDialog.id, 'FALTÓ'); setViewDialog(null); }} 
 className="flex-1 h-11"
 >
 Faltó
 </Button>
 </>
 )}
 {profile?.role !== 'MEDICO' && !viewDialog.es_sobreturno && canModifyAppointment({ appointment_date: viewDialog.fecha, start_time: viewDialog.hora }) && (
 <Button
 variant="primary"
 onClick={() => { setRescheduleAppt(viewDialog); setViewDialog(null); }}
 className="flex-1 h-11"
 >
 Reprogramar
 </Button>
 )}
 <Button
 variant="danger"
 onClick={() => { setCancelId(viewDialog.id); setViewDialog(null); }}
 className="flex-1 h-11"
 style={{ display: profile?.role === 'MEDICO' ? 'none' : undefined }}
 >
 Cancelar
 </Button>
 </div>
 ) : viewDialog?.status === 'FALTÓ' && profile?.role !== 'MEDICO' ? (
 <div className="flex gap-2 w-full">
 <Button
 variant="success"
 onClick={() => { onUpdateStatus(viewDialog.id, 'ASISTIÓ'); setViewDialog(null); }}
 className="flex-1 h-11"
 >
 Asistió
 </Button>
 </div>
 ) : null}
 >
 {viewDialog && (
 <div className="space-y-3">
 {[
 ["Paciente", viewDialog.paciente],
 ["Especialidad", viewDialog.servicio],
 ["Profesional", viewDialog.profesional],
 ["Fecha", formatDate(viewDialog.fecha)],
 ["Hora", `${viewDialog.hora} - ${minutesToHHMM(toMinutes(viewDialog.hora) + (viewDialog.duration_minutes || 30))} hs`],
 ["Duración", `${viewDialog.duration_minutes || 30} min`],
 ["Estado", viewDialog.status],
 ].filter(([label]) => !(viewDialog.status === 'BLOCKED' && (label === 'Paciente' || label === 'Especialidad'))).map(([label, val]) => (
 <div key={label} className="flex justify-between py-2.5 border-b border-slate-50">
 <span className="type-label">{label}</span>
 <span className={`text-sm font-semibold ${label === 'Estado' ? (
 val === 'CONFIRMADO' ? 'text-emerald-600' : 
 val === 'ASISTIÓ' ? 'text-teal-700' :
 val === 'FALTÓ' ? 'text-amber-600' :
 val === 'CANCELADO' ? 'text-rose-600' :
 val === 'BLOCKED' ? 'text-slate-600' :
 'text-slate-700'
 ) : 'text-slate-700'}`}>{label === 'Estado' ? val.charAt(0).toUpperCase() + val.slice(1).toLowerCase() : val}</span>
 </div>
 ))}
 {viewDialog.status === 'BLOCKED' && viewDialog.cancellation_reason && (
 <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mt-4">
 <p className="type-meta text-slate-500 mb-1">Motivo del bloqueo</p>
 <p className="text-sm font-bold text-slate-700">{viewDialog.cancellation_reason}</p>
 </div>
 )}
 {viewDialog.status === 'CANCELADO' && viewDialog.cancellation_reason && (
 <div className="bg-rose-50 border border-rose-100 rounded-xl p-4 mt-4">
 <p className="type-meta text-rose-500 mb-1">Motivo de Cancelación</p>
 <p className="text-sm font-medium text-rose-700 leading-relaxed">{viewDialog.cancellation_reason}</p>
 </div>
 )}
 </div>
 )}
 </Dialog>

 <RescheduleDialog
 appointment={rescheduleAppt}
 open={!!rescheduleAppt}
 onClose={() => setRescheduleAppt(null)}
 onSuccess={() => {
 setRescheduleAppt(null);
 fetchData();
 if (activeTab === 'historial') fetchHistorial();
 toast("Turno reprogramado con éxito.", "success");
 }}
 />

 {/* Confirm Cancel Dialog */}
 <Dialog
 open={cancelId !== null} 
 onClose={() => { setCancelId(null); setCancellationReason(""); }} 
 title="¿Confirmar Cancelación?"
 footer={
 <>
 <Button variant="outline" onClick={() => { setCancelId(null); setCancellationReason(""); }}>Volver</Button>
 <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" onClick={() => { onUpdateStatus(cancelId, 'CANCELADO', cancellationReason); setCancelId(null); setCancellationReason(""); }}>Sí, Cancelar</Button>
 </>
 }
 >
 <div className="space-y-4">
 <p className="text-sm text-slate-500">¿Estás seguro que deseas cancelar esta cita? Esta acción liberará el horario inmediatamente para otros pacientes.</p>
 <FormField label="Motivo de Cancelación (Opcional)">
 <textarea
 className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-400 focus:bg-white transition-all resize-none h-24"
 placeholder="Ej. El profesional no asistió, inconveniente del paciente..."
 value={cancellationReason}
 onChange={(e) => setCancellationReason(e.target.value)}
 />
 </FormField>
 </div>
 </Dialog>

 {/* Add Appointment Dialog */}
 <Dialog 
 open={isAddDialogOpen} 
 onClose={() => {
 setIsAddDialogOpen(false);
 setStep(1);
 setForm({ patient_id: "", patient_name: "", fecha: "", hora: "", servicio_id: "", profesional_id: "", duration_minutes: null, location_id: null });
 }} 
 title="Agendar Nueva Cita"
 maxWidth="max-w-4xl"
 >
 <div className="space-y-6 py-2">
 {/* Progress Indicator */}
 <div className="flex items-center justify-between mb-2">
 <div className="flex gap-2">
 {[1, 2, 3].map((s) => (
 <div 
 key={s} 
 className={`h-2 w-12 rounded-full transition-colors ${step >= s ? 'bg-sky-500' : 'bg-slate-100'}`}
 />
 ))}
 </div>
 <span className="type-meta">Paso {step} de 3</span>
 </div>

 {step === 1 && (
 <div className="space-y-4 animate-in fade-in slide-in-from-right-4">
 <FormField label="Buscar Paciente (DNI o Nombre)">
 <CommandSearch 
 placeholder="Escribe el nombre o DNI del paciente..."
 items={patientResults}
 loading={searchingPatients}
 value={form.patient_id}
 onChange={(val) => setPatientSearch(val)}
 onSelect={(p) => setForm({...form, patient_id: p.id, patient_name: p.label})}
 />
 </FormField>
 {form.patient_id && (
 <div className="p-4 bg-sky-50 rounded-2xl border border-sky-100 flex items-center justify-between group">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 rounded-xl gradient-brand text-white flex items-center justify-center font-bold text-sm shadow-sm">{form.patient_name[0]}</div>
 <div>
 <p className="text-sm font-bold text-sky-800">{form.patient_name}</p>
 <p className="type-meta text-sky-600 opacity-80">Paciente Seleccionado</p>
 </div>
 </div>
 <button 
 onClick={() => { setForm({...form, patient_id: "", patient_name: ""}); setPatientResults([]); }}
 className="text-xs font-bold text-sky-600 hover:text-sky-800 bg-white px-3 py-1.5 rounded-lg border border-sky-200 shadow-sm"
 >
 Cambiar
 </button>
 </div>
 )}
 <Button 
 variant="primary" 
 className="w-full h-12 text-sm font-bold" 
 disabled={!form.patient_id} 
 onClick={() => handleStepChange(2)}
 >
 Continuar a Selección de Médico <ChevronLeft className="rotate-180" size={16}/>
 </Button>
 </div>
 )}

 {step === 2 && (
 <div className="space-y-4 animate-in fade-in slide-in-from-right-4 pb-10">
 <FormField label="Especialidad Médica">
 <Select
 placeholder="Elegir especialidad..."
 options={Array.from(new Set(profesionales.map(p => p.specialty))).map(s => ({ value: s, label: s }))}
 value={form.servicio_id}
 onChange={(e) => setForm({...form, servicio_id: e.target.value})}
 disabled={clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor}
 />
 </FormField>

 <FormField label="Médico / Profesional">
 <Select
 placeholder="Elegir profesional..."
 options={profesionales
 .filter(p => !form.servicio_id || p.specialty === form.servicio_id)
 .map(p => ({ value: p.id, label: p.full_name }))}
 value={form.profesional_id}
 onChange={(e) => setForm({...form, profesional_id: e.target.value})}
 disabled={clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor}
 />
 </FormField>

 <FormField label="Fecha del Turno">
 <DatePicker 
 value={form.fecha} 
 onChange={(val) => setForm({...form, fecha: val})} 
 blockPast={true}
 blockWeekends={false} // Working days are handled by workingDays prop
 workingDays={profesionales.find(p => p.id === form.profesional_id)?.workingDays || []}
 placeholder="Seleccionar fecha para la cita"
 />
 </FormField>

 <div className="flex gap-3 pt-4">
 <Button variant="outline" className="flex-1 h-12" onClick={() => setStep(1)}><ChevronLeft size={16}/> Atrás</Button>
 <Button variant="primary" className="flex-[2] h-12 font-bold" onClick={() => handleStepChange(3)} disabled={!form.fecha || !form.servicio_id || !form.profesional_id}>Ver Disponibilidad</Button>
 </div>
 </div>
 )}

 {step === 3 && (
 <div className="space-y-4 animate-in fade-in slide-in-from-right-4">
 <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
 <div>
 <p className="type-meta mb-1">Resumen de Cita</p>
 <p className="text-sm font-bold text-slate-700">{form.patient_name}</p>
 <p className="text-xs text-slate-500 font-medium">{form.servicio_id} — {formatDate(form.fecha)}</p>
 </div>
 <Badge className="bg-sky-100 text-sky-600 border border-sky-200">Disponible</Badge>
 </div>

 <FormField label="Duración del Turno">
 <Select
 options={durationOptions.map(d => ({ value: String(d), label: `${d} min` }))}
 value={String(form.duration_minutes || '')}
 onChange={(e) => handleDurationChange(Number(e.target.value))}
 disabled={durationOptions.length <= 1}
 />
 </FormField>

 <FormField label="Horarios Disponibles para el Profesional">
 <div className="grid grid-cols-4 gap-2 max-h-[200px] overflow-y-auto pr-2 no-scrollbar">
 {(availableSlots || []).length === 0 ? (
 <div className="col-span-4 py-8 text-center bg-amber-50 rounded-2xl border border-dashed border-amber-200">
 <p className="text-xs font-bold text-amber-600">
 {durationOptions.length > 0 ? "No hay lugar para esta duración en la fecha elegida." : "No hay horarios disponibles."}
 </p>
 <p className="type-meta text-amber-500 mt-1">Prueba con otra fecha o profesional.</p>
 </div>
 ) : (
 availableSlots.map(s => (
 <button
 key={s.time}
 className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${form.hora === s.time ? 'gradient-brand text-white border-sky-400 shadow-md transform -translate-y-0.5' : 'bg-white text-slate-600 border-slate-100 hover:border-sky-200'}`}
 onClick={() => setForm({...form, hora: s.time, location_id: s.location_id})}
 >
 {s.time}
 </button>
 ))
 )}
 </div>
  <div className="flex items-center justify-between gap-4 mt-4 p-4 bg-amber-50/50 rounded-2xl border border-amber-100/50">
    <div className="flex gap-3 items-center">
      <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center text-amber-600">
        <Zap size={16} className="fill-amber-500" />
      </div>
      <p className="type-meta text-amber-700 leading-tight max-w-[200px]">Si no hay cupos o es una urgencia, usa la atención espontánea.</p>
    </div>
    {(['ADMIN', 'OWNER', 'RECEPCIONISTA'].includes(profile?.role)) && (
      <div className="flex flex-col items-end gap-1">
        <Button
          variant="outline"
          className="border-amber-500 text-amber-700 hover:bg-amber-400 hover:text-white h-10 px-4 gap-2 text-xs font-bold transition-all shadow-sm"
          disabled={form.fecha !== todayStr}
          onClick={() => handleSpontaneousAttention()}
        >
          <Zap size={14} className="fill-current" /> Atención Espontánea
        </Button>
        {form.fecha !== todayStr && (
          <p className="type-meta text-amber-600">Disponible solo con la fecha de hoy</p>
        )}
      </div>
    )}
  </div>
 </FormField>

 <div className="flex gap-3 pt-4">
 <Button variant="outline" className="flex-1 h-12" onClick={() => setStep(2)}><ChevronLeft size={16}/> Atrás</Button>
 <Button 
 variant="primary" 
 className="flex-[2] h-12 font-bold shadow-lg shadow-sky-500/20" 
 disabled={!form.hora}
 onClick={async () => {
 try {
 setIsSubmitting(true);
 const payload = sanitizeUuidFields({
 patient_id: form.patient_id,
 doctor_id: form.profesional_id,
 clinic_id: profile?.clinic_id,
 appointment_date: form.fecha,
 start_time: form.hora,
 status: 'CONFIRMADO',
 duration_minutes: form.duration_minutes,
 location_id: form.location_id
 }, UUID_FIELDS_APPOINTMENT);
 const parsed = citaSchema.safeParse(payload);
 if (!parsed.success) {
 toast(parsed.error.issues[0].message, "error");
 return;
 }
 const { error } = await supabase.from('appointments').insert([payload]);
 if (error) throw error;
 toast("Turno agendado exitosamente", "success");
 setIsAddDialogOpen(false);
 setStep(1);
 setForm({ patient_id: "", patient_name: "", fecha: "", hora: "", servicio_id: "", profesional_id: "", duration_minutes: null, location_id: null });
 fetchData();
 } catch (err) {
 toast("Error al agendar turno", "error");
 } finally {
 setIsSubmitting(false);
 }
 }}
 >
 {isSubmitting ? "Agendando..." : "Confirmar Cita"}
 </Button>
 </div>
 </div>
 )}
 </div>
 </Dialog>
 </div>
 );
}
