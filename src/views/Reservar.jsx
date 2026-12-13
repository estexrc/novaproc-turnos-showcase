import { useState, useEffect, useMemo } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase.js";
import { Card, Button, Input, DatePicker, StateView } from "../components/ui/index.jsx";
import { Calendar, Clock, ChevronLeft, CalendarDays, ShieldAlert, Info, MapPin } from "lucide-react";
import { generateAvailableSlots } from "../lib/slots.js";
import { listLocations } from "../lib/locations.js";
import { listClinicHolidays } from "../lib/holidays.js";
import { fetchDoctorSchedules } from "../lib/schedules.js";
import { toast } from "../components/ui/Toaster.jsx";
import { formatDate, formatDateLocal, sanitizeUuidFields } from "../lib/utils";
import { citaSchema, rescheduleSchema, UUID_FIELDS_APPOINTMENT } from "../schemas";

import { useAuth } from "../context/AuthContext.jsx";
import { Dialog } from "../components/ui/index.jsx";

// Minutos desde 00:00. Tolera "HH:MM" y "HH:MM:SS".
function toMinutes(t) {
  const [h, m] = (t || '').slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

// T-FAC-CLEANUP m5: "hoy" en huso America/Argentina/Buenos_Aires, nunca los
// getters locales de `new Date()` (huso del dispositivo del paciente).
// Devuelve { y, m, d } numéricos para hacer aritmética de días con
// setDate/formatDateLocal (nunca toISOString) — mismo patrón que arWallClock
// de calendar-grid.js.
function todayARParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

export function Reservar() {
 const { profile } = useAuth();
 const { doctor_id } = useParams();
 const navigate = useNavigate();
 const location = useLocation();
 const rescheduleId = new URLSearchParams(location.search).get('reschedule');
 
 const [doctor, setDoctor] = useState(null);
 const [loading, setLoading] = useState(true);
 const [loadError, setLoadError] = useState(false);
 const [agendaError, setAgendaError] = useState(false);
 const [selectedDate, setSelectedDate] = useState("");
 const [slots, setSlots] = useState([]);
 const [loadingSlots, setLoadingSlots] = useState(false);
 const [slotsError, setSlotsError] = useState(false);
 const [bookingSuccess, setBookingSuccess] = useState(null);
 const [reviewSlot, setReviewSlot] = useState(null);
 const [isSubmitting, setIsSubmitting] = useState(false);
 const [hasAgenda, setHasAgenda] = useState(true);
 const [selectedSlot, setSelectedSlot] = useState(null);
 const [workingDays, setWorkingDays] = useState([]);
 const [autoForwardedDate, setAutoForwardedDate] = useState("");
 // D15: duración original del turno a reprogramar. `undefined` = todavía no
 // resuelta (bloquea loadSlots para no ofrecer con el default de 1 slot antes
 // de tiempo); `null`/número = resuelta (null si no hay reschedule en curso).
 const [rescheduleDuration, setRescheduleDuration] = useState(undefined);
 const [patientCoverageName, setPatientCoverageName] = useState(null);
 // F-LOCATIONS FLOC.5 (D3): ids de location_id distintos que aparecen en las
 // schedules del médico (en bruto, sin filtrar por el chip elegido — las chips
 // deben seguir mostrando TODOS los lugares del médico aunque haya uno activo).
 const [doctorLocationIds, setDoctorLocationIds] = useState([]);
 // '' = "Todos" (default, sin filtro). Cualquier otro valor = uuid de un lugar.
 const [selectedLocationId, setSelectedLocationId] = useState('');
 // Lugares de la clínica (id → row, con name/address/is_default) + dirección de la
 // clínica — para resolver nombre/dirección de doctorLocationIds y para la cadena de
 // fallback D14 (turno → lugar principal → clinics.address). 1 fetch por clínica, no
 // por médico/día/slot (mismo patrón que Calendario.jsx).
 const [locationsById, setLocationsById] = useState({});
 const [clinicAddress, setClinicAddress] = useState(null);
 // F-AGENDA-CONTROL D7/FAC.5 — feriados de la clínica (ISO "YYYY-MM-DD").
 // `null` = todavía no se cargaron (gate para la auto-selección, mismo
 // patrón que rescheduleDuration/D15); `[]` = cargados, sin feriados.
 const [clinicHolidayDates, setClinicHolidayDates] = useState(null);

 useEffect(() => {
 fetchDoctor();
 }, [doctor_id]);

 // F-LOCATIONS FLOC.5 (D3/D14): lugares de la clínica + dirección — 1 fetch por
 // clínica (no por médico ni por día/slot). Reusa src/lib/locations.js (listLocations,
 // ya usado por Calendario.jsx para el mismo propósito).
 useEffect(() => {
 if (!profile?.clinic_id) return;
 let mounted = true;
 (async () => {
 try {
 const [locs, { data: clinicRow, error: clinicErr }] = await Promise.all([
 listLocations(profile.clinic_id),
 supabase.from('clinics').select('address').eq('id', profile.clinic_id).maybeSingle(),
 ]);
 if (clinicErr) throw clinicErr;
 if (!mounted) return;
 setLocationsById(Object.fromEntries((locs || []).map(l => [l.id, l])));
 setClinicAddress(clinicRow?.address || null);
 } catch (err) {
 console.error('Error cargando lugares de atención:', err);
 toast('No se pudieron cargar los lugares de atención.', 'warning');
 }
 })();
 return () => { mounted = false; };
 }, [profile?.clinic_id]);

 // F-AGENDA-CONTROL D7/FAC.5 — feriados de la clínica, 1 fetch por clínica
 // (mismo patrón que el fetch de lugares de arriba). Alimenta disabledDates
 // del DatePicker, la defensa en profundidad de generateAvailableSlots y el
 // salteo en la auto-selección de fecha. T-FAC-CLEANUP m3: acotado a
 // "desde hoy AR en adelante" — el portal de reserva nunca necesita
 // feriados pasados.
 useEffect(() => {
 if (!profile?.clinic_id) return;
 let mounted = true;
 (async () => {
 try {
 const { y, m, d } = todayARParts();
 const fromDate = formatDateLocal(new Date(y, m - 1, d));
 const data = await listClinicHolidays(profile.clinic_id, { fromDate });
 if (mounted) setClinicHolidayDates((data || []).map(h => h.holiday_date));
 } catch (err) {
 console.error('Error cargando feriados de la clínica:', err);
 // Defensa: no dejar la auto-selección bloqueada para siempre si falla.
 // La barrera real (trigger server) sigue protegiendo igual.
 if (mounted) setClinicHolidayDates([]);
 }
 })();
 return () => { mounted = false; };
 }, [profile?.clinic_id]);

 // Nombre de la cobertura del paciente logueado, solo para el texto del
 // aviso de F-COBERTURAS.4 — el contexto de auth expone el FK
 // (profile.health_insurance_id) pero no el nombre. 1 solo fetch al montar.
 useEffect(() => {
 // eslint-disable-next-line react-hooks/set-state-in-effect
 if (!profile?.health_insurance_id) { setPatientCoverageName(null); return; }
 let mounted = true;
 (async () => {
 const { data, error } = await supabase
 .from('health_insurances')
 .select('id, name')
 .eq('id', profile.health_insurance_id)
 .maybeSingle();
 if (error) { console.error('Error cargando cobertura del paciente:', error); return; }
 if (mounted) setPatientCoverageName(data?.name || null);
 })();
 return () => { mounted = false; };
 }, [profile?.health_insurance_id]);

 // Semántica del match (F-COBERTURAS §2, D4/D5): el aviso se dispara SOLO
 // si el médico declaró coberturas Y el paciente tiene FK no nulo Y ese FK
 // no está entre las declaradas. Cualquier otro caso → sin aviso, nunca un
 // mensaje negativo.
 const mostrarAvisoCobertura = useMemo(() => {
 const coberturasMedico = doctor?.doctor_health_insurances || [];
 if (coberturasMedico.length === 0) return false;
 if (!profile?.health_insurance_id) return false;
 return !coberturasMedico.some(dhi => dhi.health_insurance_id === profile.health_insurance_id);
 }, [doctor, profile]);

 // F-COBERTURAS §4b/D7: médico sin ninguna cobertura informada. No implica
 // "particular" (puede atender por cobertura y nadie cargó el dato) → aviso
 // neutro, nunca el banner ámbar.
 const medicoSinDeclaracion = useMemo(() => {
 const coberturasMedico = doctor?.doctor_health_insurances || [];
 return coberturasMedico.length === 0;
 }, [doctor]);

 // F-AGENDA-CONTROL D1/D7/FAC.5 — ventana máxima de reserva del médico
 // elegido, resuelta a fecha ISO (hoy AR + reservation_max_days). `null` =
 // médico sin límite (comportamiento actual, sin cambios). T-FAC-CLEANUP m5:
 // "hoy" se resuelve explícito en huso America/Argentina/Buenos_Aires — evita
 // el desfasaje de ±1 día cerca del borde de la ventana para un paciente con
 // el reloj del navegador en otro huso. La aritmética de días y el formateo
 // final siguen vía formatDateLocal, nunca toISOString.
 const maxDate = useMemo(() => {
 if (doctor?.reservation_max_days == null) return null;
 const { y, m, d: day } = todayARParts();
 const d = new Date(y, m - 1, day);
 d.setDate(d.getDate() + doctor.reservation_max_days);
 return formatDateLocal(d);
 }, [doctor]);

 // F-LOCATIONS FLOC.5 (D3): lugares ACTIVOS distintos que el médico ofrece en su
 // agenda — intersección de doctorLocationIds (schedules del médico) con
 // locationsById (todos los de la clínica) + is_active. Determina si mostramos
 // chips (>1) o dirección fija (=1) — casuísticas 1/2 del feature doc.
 const doctorLocations = useMemo(() => {
 return doctorLocationIds
 .map(id => locationsById[id])
 .filter(loc => loc && loc.is_active)
 .sort((a, b) => a.name.localeCompare(b.name, 'es'));
 }, [doctorLocationIds, locationsById]);

 // D14: cadena única de fallback — lugar del turno → lugar principal de la clínica →
 // clinics.address → atenuado. Misma cadena que usa el modal de detalle de
 // Calendario.jsx (viewDialog "Lugar").
 const resolveLocationDisplay = (locationId) => {
 if (locationId && locationsById[locationId]) {
 const loc = locationsById[locationId];
 return loc.address ? `${loc.name} — ${loc.address}` : loc.name;
 }
 const defaultLocation = Object.values(locationsById).find(l => l.is_default);
 if (defaultLocation) {
 return defaultLocation.address ? `${defaultLocation.name} — ${defaultLocation.address}` : defaultLocation.name;
 }
 if (clinicAddress) return clinicAddress;
 return <span className="text-slate-400 font-normal italic">Sin lugar registrado</span>;
 };

 // F-LOCATIONS FLOC.5b: agrupa los horarios por lugar en vez del badge por slot
 // (el badge truncaba al "nombre corto" — primera palabra — y lugares reales con
 // prefijo compartido, ej. "Clínica Norte"/"Clínica Rosario Centro", mostraban el
 // mismo badge en todos los botones, sin distinguir nada). Solo aplica con "Todos"
 // activo y >1 lugar distinto ENTRE LOS SLOTS DEL DÍA mostrado (no el total de
 // lugares del médico — un día con slots de un solo lugar no agrupa, aunque el
 // médico atienda en más de un lugar otros días). `null` = grilla plana (caso
 // mayoritario, sin encabezados).
 const slotGroups = useMemo(() => {
 if (selectedLocationId !== '') return null;
 const distinctIds = [...new Set(slots.map(s => s.location_id).filter(Boolean))];
 if (distinctIds.length <= 1) return null;

 const byLocation = new Map();
 const withoutLocation = [];
 for (const slot of slots) {
 if (slot.location_id) {
 if (!byLocation.has(slot.location_id)) byLocation.set(slot.location_id, []);
 byLocation.get(slot.location_id).push(slot);
 } else {
 withoutLocation.push(slot);
 }
 }

 // Orden por el primer horario de cada grupo — mantiene la lectura cronológica
 // mañana → tarde en vez de ordenar por nombre de lugar.
 const groups = [...byLocation.entries()]
 .map(([locationId, groupSlots]) => ({
 key: locationId,
 label: locationsById[locationId]?.name || 'Otro lugar',
 slots: groupSlots,
 }))
 .sort((a, b) => a.slots[0].time.localeCompare(b.slots[0].time));

 // Slots sin lugar (bloque legacy sin location_id): grupo aparte, siempre al
 // final — nunca mezclado con los de un lugar real ni intercalado por horario.
 if (withoutLocation.length > 0) {
 groups.push({ key: '__sin_lugar__', label: 'Sin lugar registrado', slots: withoutLocation });
 }

 return groups;
 }, [slots, selectedLocationId, locationsById]);

 const renderSlotButton = (slot) => {
 const isSelected = selectedSlot?.time === slot.time;
 return (
 <button
 key={slot.time}
 onClick={() => handleBooking(slot)}
 className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${isSelected ? 'gradient-brand text-white border-sky-400 shadow-md transform -translate-y-0.5' : 'bg-white text-slate-600 border-slate-100 hover:border-sky-200 hover:shadow-sm'}`}
 >
 {slot.time}
 </button>
 );
 };

 // Cuando tengamos el médico, cargamos sus días de atención y elegimos la fecha
 // inicial — también corre cuando cambia el chip de lugar elegido (D3): filtra
 // días habilitados por ese lugar y re-corre la auto-selección con el mismo filtro.
 useEffect(() => {
 // F-AGENDA-CONTROL: espera a que los feriados de la clínica estén
 // resueltos (clinicHolidayDates !== null) antes de correr el sondeo — si
 // no, podría auto-seleccionar un día feriado por no conocerlo todavía
 // (mismo patrón de gate que rescheduleDuration/D15 más abajo).
 if (doctor && clinicHolidayDates !== null) {
 loadWorkingDays(doctor.id, selectedLocationId);
 }
 }, [doctor, selectedLocationId, clinicHolidayDates]);

 // D15: si estamos reprogramando, traemos la duration_minutes original del
 // turno ANTES de generar la grilla — la reprogramación preserva la duración,
 // no vuelve a 1 slot.
 useEffect(() => {
 // eslint-disable-next-line react-hooks/set-state-in-effect
 if (!rescheduleId) { setRescheduleDuration(null); return; }
 setRescheduleDuration(undefined);
 (async () => {
 const { data, error } = await supabase
 .from('appointments')
 .select('duration_minutes')
 .eq('id', rescheduleId)
 .maybeSingle();
 if (error) console.error('Error cargando duración del turno a reprogramar:', error);
 setRescheduleDuration(data?.duration_minutes ?? null);
 })();
 }, [rescheduleId]);

 // Cuando cambie la fecha, el médico o el lugar elegido, cargamos los slots —
 // esperamos a que la duración de reprogramación (si aplica) esté resuelta para no
 // pedir la grilla por defecto de 1 slot y descartarla enseguida.
 useEffect(() => {
 if (doctor && selectedDate && rescheduleDuration !== undefined) {
 loadSlots(selectedDate);
 }
 }, [selectedDate, doctor, rescheduleDuration, selectedLocationId]);

 const fetchDoctor = async () => {
 try {
 setLoading(true);
 setLoadError(false);
 const { data: docData, error } = await supabase
 .from('doctors')
 .select('*, profile:profiles!doctors_id_fkey(full_name, avatar_url), doctor_health_insurances(health_insurance_id)')
 .eq('id', doctor_id)
 .maybeSingle();

 if (error) throw error;
 setDoctor(docData || null);
 } catch (err) {
 console.error("Error fetching doctor:", err);
 setDoctor(null);
 setLoadError(true);
 } finally {
 setLoading(false);
 }
};

 // Carga los días de atención del médico y elige automáticamente el próximo día
 // disponible. `locationId` (D3): si viene, los días habilitados y la auto-selección
 // se acotan a ese lugar — el DatePicker en sí es ciego a lugar (no se toca), el
 // filtro se resuelve acá, antes de derivar `workingDays`.
 const loadWorkingDays = async (doctorId, locationId) => {
 setAgendaError(false);
 let schedules;
 try {
 schedules = await fetchDoctorSchedules(doctorId);
 } catch (err) {
 // La query de schedules falló (red/RLS): estado de error EXPLÍCITO.
 // NO confundir con "médico sin agenda" (empty legítimo, más abajo).
 console.error("Error cargando días de atención:", err);
 setAgendaError(true);
 return;
 }

 if (!schedules || schedules.length === 0) {
 setWorkingDays([]);
 setDoctorLocationIds([]);
 // Sin agenda configurada (empty legítimo), usamos hoy como fallback
 setSelectedDate(formatDateLocal(new Date()));
 return;
 }

 // D3: lugares distintos del médico para las chips — del set COMPLETO de bloques,
 // nunca filtrado por el lugar actualmente elegido (si no, elegir un chip haría
 // desaparecer los demás).
 setDoctorLocationIds([...new Set(schedules.map(s => s.location_id).filter(Boolean))]);

 // Con un lugar elegido, los días habilitados salen SOLO de los bloques de ese
 // lugar. Sin lugar ("Todos"): unión de todos los días, comportamiento idéntico al
 // anterior a F-LOCATIONS.
 const relevantSchedules = locationId
 ? schedules.filter(s => s.location_id === locationId)
 : schedules;
 const days = [...new Set(relevantSchedules.map(s => s.day_of_week))];
 setWorkingDays(days);

 // Selección automática Inteligente: encontrar el próximo día real con slots disponibles
 const todayStr = formatDateLocal(new Date());
 if (!profile?.clinic_id) {
 setSelectedDate(todayStr);
 return;
 }

 // Probar hasta 14 días para encontrar uno con espacios libres
 for (let i = 0; i <= 14; i++) {
 const candidate = new Date();
 candidate.setDate(candidate.getDate() + i);
 const candidateStr = formatDateLocal(candidate);

 // F-AGENDA-CONTROL D7: nunca auto-seleccionar un feriado de la clínica;
 // si la ventana del médico ya quedó atrás, ningún candidato posterior
 // la va a cumplir — cortar el sondeo (no solo saltear este día).
 if (clinicHolidayDates.includes(candidateStr)) continue;
 if (maxDate && candidateStr > maxDate) break;

 if (days.includes(candidate.getDay())) {
 let candidateSlots;
 try {
 // Mismo filtro de lugar que loadSlots (si no, podría auto-seleccionar un día
 // con cupo solo en el lugar NO elegido). maxDate/disabledDates son
 // redundantes acá con los checks de arriba (defensa en profundidad,
 // mismo criterio que generateAvailableSlots aplica siempre).
 candidateSlots = await generateAvailableSlots(doctorId, candidateStr, profile.clinic_id, null, locationId || null, { maxDate, disabledDates: clinicHolidayDates });
 } catch (err) {
 // Red caída durante el sondeo (generateAvailableSlots ahora lanza): no dejar la
 // promesa sin atrapar. Cortamos el sondeo y caemos al fallback (fecha = hoy).
 console.error(err);
 break;
 }
 if (candidateSlots && candidateSlots.length > 0) {
 setSelectedDate(candidateStr);
 if (i > 0 && candidateStr !== todayStr) {
 // Si saltó al futuro porque hoy ya no hay lugares
 setAutoForwardedDate(candidateStr);
 } else {
 setAutoForwardedDate("");
 }
 return;
 }
 }
 }
 // Fallback si no hay día disponible en 2 semanas
 setSelectedDate(todayStr);
 };

 const loadSlots = async (dateStr) => {
 if (!dateStr || !doctor || !profile?.clinic_id) return;
 try {
 setLoadingSlots(true);
 setSlotsError(false);
 setSelectedSlot(null);

 const dateObj = new Date(dateStr + "T00:00:00");
 const numDiaJS = dateObj.getDay();


 // El motor de slots usa la tabla 'schedules' como hace el Admin. D15: en
 // reprogramación, la grilla se genera con la duración ORIGINAL del turno
 // (no el default de 1 slot) — D3: alta nueva sigue sin selector, 1 slot.
 // F-LOCATIONS FLOC.5 (D3): con un chip elegido, el filtro corre DENTRO del motor
 // (slots.js), no acá — nunca client-side post-fetch.
 const durationForSlots = rescheduleId ? (rescheduleDuration ?? null) : null;
 const calculatedSlots = await generateAvailableSlots(doctor.id, dateStr, profile.clinic_id, durationForSlots, selectedLocationId || null, { maxDate, disabledDates: clinicHolidayDates || [] });

 if (calculatedSlots === null) {
 setHasAgenda(false);
 setSlots([]);
 } else {
 setHasAgenda(true);
 // F-LOCATIONS FLOC.5: se preserva el objeto {time, location_id} completo (antes
 // se extraía solo .time) — reviewSlot/selectedSlot/bookingSuccess necesitan el
 // location_id para heredarlo en el payload y para el badge por slot.
 setSlots(calculatedSlots);
 }
 } catch (err) {
 console.error(err);
 setSlots([]);
 setSlotsError(true);
 } finally {
 setLoadingSlots(false);
 }
 };

 const handleBooking = (slot) => {
 setSelectedSlot(slot);
 setReviewSlot(slot);
 };

 const confirmBooking = async () => {
 try {
 setIsSubmitting(true);

 if (rescheduleId) {
 // REPROGRAMACIÓN: Actualizar registro existente. D15: preserva la
 // duration_minutes original. D6: location_id se hereda del slot NUEVO elegido
 // (no del turno original) — puede cambiar de lugar al reprogramar.
 const reschedulePayload = {
 appointment_date: selectedDate,
 start_time: reviewSlot.time,
 status: 'CONFIRMADO',
 duration_minutes: rescheduleDuration ?? 30,
 location_id: reviewSlot.location_id
 };
 // Validacion ESTRUCTURAL del UPDATE parcial (fecha/hora/estado con forma).
 const parsed = rescheduleSchema.safeParse(reschedulePayload);
 if (!parsed.success) {
 toast(parsed.error.issues[0].message, 'error');
 return;
 }
 const { error } = await supabase
 .from('appointments')
 .update(reschedulePayload)
 .eq('id', rescheduleId);
 if (error) throw error;
 toast('Turno reprogramado con éxito.', 'success');
 } else {
 // NUEVA RESERVA: Insertar nuevo registro. D3: portal siempre 1 slot, sin
 // selector — duration_minutes = slot_duration del bloque contenedor || 30.
 const dayOfWeek = new Date(selectedDate + "T00:00:00").getDay();
 const { data: dayBlocks, error: dayBlocksError } = await supabase
 .from('schedules')
 .select('start_time, end_time, slot_duration')
 .eq('doctor_id', doctor.id)
 .eq('day_of_week', dayOfWeek);
 if (dayBlocksError) throw dayBlocksError;
 const slotMins = toMinutes(reviewSlot.time);
 const containingBlock = (dayBlocks || []).find(
 b => toMinutes(b.start_time) <= slotMins && slotMins < toMinutes(b.end_time)
 );
 const duration = containingBlock?.slot_duration || 30;

 // Sin fallback `|| null`: si no hay sesion de paciente el schema atrapa la
 // ausencia (cierra el hueco PA20) y no se inserta un turno sin paciente.
 // location_id (D7): snapshot del lugar del BLOQUE de origen del slot elegido —
 // ya viene resuelto en reviewSlot.location_id (generateAvailableSlots lo
 // propaga desde schedules), sin necesidad de un fetch adicional.
 const payload = sanitizeUuidFields({
 patient_id: profile?.id,
 doctor_id: doctor.id,
 clinic_id: profile?.clinic_id,
 appointment_date: selectedDate,
 start_time: reviewSlot.time,
 status: 'CONFIRMADO',
 duration_minutes: duration,
 location_id: reviewSlot.location_id
 }, UUID_FIELDS_APPOINTMENT);
 const parsed = citaSchema.safeParse(payload);
 if (!parsed.success) {
 toast(parsed.error.issues[0].message, 'error');
 return;
 }
 const { error } = await supabase
 .from('appointments')
 .insert([payload]);
 if (error) throw error;
 }
 
 setBookingSuccess(reviewSlot);
 setReviewSlot(null);
 } catch (err) {
 console.error("Error confirmando reserva:", err);
 // Carrera real: otro paciente ganó el slot entre el render de la grilla y la
 // confirmación. La barrera de DB lo rechaza con el EXCLUDE anti-overlap
 // (23P01, appointments_no_overlap) o el UNIQUE legado (23505,
 // unique_appointment_slot) — ambos significan lo mismo desde la UI: el
 // horario ya no está libre. Mensaje específico + refresco de la grilla en
 // vez del genérico "Reintenta" (D3 del hallazgo smoke S4).
 if (err?.code === '23P01' || err?.code === '23505') {
 toast("Ese horario acaba de ocuparse. Elegí otro horario disponible.", "error");
 setReviewSlot(null);
 loadSlots(selectedDate);
 } else {
 toast("Hubo un error al guardar el turno. Reintenta.", "error");
 }
 } finally {
 setIsSubmitting(false);
 }
 };

 if (loading) return <div className="flex h-screen items-center justify-center"><div className="animate-spin w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full" /></div>;

 if (loadError) {
 return (
 <div className="max-w-4xl mx-auto p-4 sm:p-8">
 <StateView
 variant="error"
 title="No pudimos cargar el profesional"
 description="Hubo un problema al cargar los datos de este profesional. Reintentá."
 action={{ label: "Reintentar", onClick: fetchDoctor }}
 />
 </div>
 );
 }

 if (!doctor) {
 return (
 <div className="max-w-4xl mx-auto p-4 sm:p-8">
 <StateView
 variant="empty"
 title="Profesional no encontrado"
 description="No encontramos la agenda de este profesional. Volvé al portal e intentá nuevamente."
 action={{ label: "Volver al portal", onClick: () => navigate(-1) }}
 />
 </div>
 );
 }

 if (agendaError) {
 return (
 <div className="max-w-4xl mx-auto p-4 sm:p-8">
 <StateView
 variant="error"
 title="No pudimos cargar la agenda"
 description="Hubo un problema al cargar la agenda de este profesional. Reintentá."
 action={{ label: "Reintentar", onClick: () => loadWorkingDays(doctor.id, selectedLocationId) }}
 />
 </div>
 );
 }

 if (bookingSuccess) {
 return (
 <div className="flex flex-col items-center justify-center p-12 text-center animate-in fade-in zoom-in duration-500 min-h-[500px]">
 <div className="w-20 h-20 bg-emerald-50 rounded-full flex items-center justify-center mb-6">
 <CalendarDays className="text-emerald-500" size={40} />
 </div>
 <h2 className="text-2xl font-bold text-slate-800 mb-2">
 {rescheduleId ? '¡Turno Reprogramado!' : '¡Turno Agendado!'}
 </h2>
 <p className="text-slate-500 mb-2">
 {rescheduleId ? 'Tu turno fue reprogramado' : 'Confirmamos tu cita'} para el{' '}
 <span className="font-bold text-slate-800">{formatDate(selectedDate)}</span> a las{' '}
 <span className="font-bold text-slate-800">{bookingSuccess.time} hs</span>.
 </p>
 <p className="text-xs font-medium text-slate-400 mb-8 flex items-center justify-center gap-1.5">
 <MapPin size={12} /> {resolveLocationDisplay(bookingSuccess.location_id)}
 </p>
 <div className="flex gap-4">
 <Button variant="outline" onClick={() => navigate('/paciente/dashboard')}>Ver mis turnos</Button>
 <Button variant="primary" onClick={() => navigate('/paciente/inicio')}>Volver al inicio</Button>
 </div>
 </div>
 );
 }

 return (
 <div className="max-w-4xl mx-auto p-4 sm:p-8">
 <button onClick={() => navigate(-1)} className="flex items-center text-slate-500 hover:text-slate-800 transition mb-6 px-2">
 <ChevronLeft size={20} />
 <span className="font-medium ml-1">Volver</span>
 </button>

 <div className="grid grid-cols-1 md:grid-cols-[1fr_360px] gap-8 items-start">
 
 {/* Lado izquierdo: Info y Selección de Fecha */}
 <div className="space-y-6">
 <Card className="p-6">
 <div className="flex items-center gap-5">
 {doctor.profile?.avatar_url ? (
 <img src={doctor.profile.avatar_url} alt="Doctor" className="w-20 h-20 rounded-2xl object-cover shadow-sm" />
 ) : (
 <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-sky-400 to-sky-600 flex items-center justify-center shadow-lg">
 <span className="text-white text-2xl font-bold">
 {doctor.profile?.full_name?.substring(0,2)?.toUpperCase() || "DR"}
 </span>
 </div>
 )}
 <div>
 <h1 className="text-xl sm:text-2xl font-bold text-slate-800">{doctor.profile?.full_name}</h1>
 <p className="text-emerald-600 font-semibold mb-2">{doctor.specialty}</p>
 <div className="flex gap-4 text-xs font-medium text-slate-500">
 <span className="flex items-center gap-1.5"><CalendarDays size={14}/> MN {doctor.license_number || '—'}</span>
 </div>
 {/* F-LOCATIONS FLOC.5 (D3, casuística 1): médico con 0 o 1 lugar distinto →
 sin chips. Con 1, la dirección se muestra fija; con 0, nada (no hay lugar
 propio del médico que mostrar acá — la cadena D14 aplica al turno, no a esto). */}
 {doctorLocations.length === 1 && (
 <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 mt-2">
 <MapPin size={14} className="text-slate-400 shrink-0" />
 <span>{doctorLocations[0].name}{doctorLocations[0].address ? ` — ${doctorLocations[0].address}` : ''}</span>
 </div>
 )}
 </div>
 </div>
 </Card>

 <Card className="p-6">
 <div className="flex flex-col gap-2 mb-4">
 <div className="flex items-center gap-2">
 <Calendar size={18} className="text-slate-500" />
 <h3 className="font-bold text-slate-800">Elige una fecha</h3>
 </div>
 {autoForwardedDate && selectedDate === autoForwardedDate && (
 <div className="bg-amber-50 border border-amber-200 text-amber-600 px-4 py-3 rounded-xl flex items-start gap-3 mt-1 animate-in fade-in slide-in-from-top-2">
 <ShieldAlert size={18} className="mt-0.5 shrink-0" />
 <p className="text-xs font-semibold leading-relaxed">Horario de hoy finalizado. Disponibilidad para el <span className="font-bold">{formatDate(autoForwardedDate)}</span>.</p>
 </div>
 )}
 </div>
 {/* F-LOCATIONS FLOC.5 (D3, casuística 2): chips solo si el médico tiene >1
 lugar activo distinto. "Todos" por defecto — sin filtro, comportamiento
 idéntico al actual. */}
 {doctorLocations.length > 1 && (
 <div className="flex flex-wrap gap-2 mb-4">
 <button
 type="button"
 onClick={() => setSelectedLocationId('')}
 className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${selectedLocationId === '' ? 'gradient-brand text-white border-transparent shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:border-sky-200'}`}
 >
 Todos
 </button>
 {doctorLocations.map(loc => (
 <button
 type="button"
 key={loc.id}
 onClick={() => setSelectedLocationId(loc.id)}
 className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${selectedLocationId === loc.id ? 'gradient-brand text-white border-transparent shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:border-sky-200'}`}
 >
 {loc.name}
 </button>
 ))}
 </div>
 )}
 <DatePicker
 value={selectedDate}
 onChange={(val) => setSelectedDate(val)}
 blockPast={true}
 workingDays={workingDays}
 maxDate={maxDate}
 disabledDates={clinicHolidayDates || []}
 className="w-full"
 />
 </Card>
 </div>

 {/* Lado derecho: Slots disponibles */}
 <Card className="p-6 sticky top-8">
 <div className="flex items-center gap-2 mb-5 pb-4 border-b border-slate-100">
 <Clock size={18} className="text-emerald-500" />
 <h3 className="font-bold text-slate-800">Horarios disponibles</h3>
 </div>

 <div className="min-h-[220px]">
 {loadingSlots ? (
 <div className="text-center py-12 text-slate-400 flex flex-col items-center">
 <div className="animate-spin w-6 h-6 border-2 border-sky-500 border-t-transparent rounded-full mb-3" />
 <span className="text-xs font-bold tracking-wider">Buscando horarios...</span>
 </div>
 ) : slotsError ? (
 <StateView
 variant="error"
 title="No pudimos cargar los horarios"
 description="Hubo un problema al cargar los horarios disponibles. Reintentá."
 action={{ label: "Reintentar", onClick: () => loadSlots(selectedDate) }}
 className="min-h-0 py-8"
 />
 ) : !hasAgenda ? (
 <div className="text-center py-10 px-6 bg-rose-50 rounded-2xl border border-rose-100 animate-in fade-in slide-in-from-top-4">
 <ShieldAlert size={32} className="mx-auto text-rose-400 mb-3" />
 <p className="text-sm font-bold text-rose-800">Agenda no disponible</p>
 <p className="type-meta text-rose-600 mt-1 leading-relaxed">
 Este profesional aún no ha configurado su agenda de reservas online. Por favor, contacte a la clínica para agendar de forma manual.
 </p>
 </div>
 ) : slots.length === 0 ? (
 <div className="text-center py-12 text-slate-400 bg-slate-50 rounded-2xl px-6 border border-slate-100 flex flex-col items-center gap-3">
 <CalendarDays size={24} className="text-slate-300" />
 <p className="text-xs font-medium leading-relaxed">No hay turnos libres para esta fecha o el día no es laborable. Prueba con otro día.</p>
 </div>
 ) : slotGroups ? (
 // F-LOCATIONS FLOC.5b: agrupado por lugar — encabezado con nombre completo
 // (nunca solo color, por accesibilidad) + sub-grilla propia por grupo. Cada
 // sub-grilla reusa el mismo grid-cols-4 de la grilla plana, así el layout en
 // mobile no cambia — el encabezado es un bloque aparte, fuera del grid.
 <div className="max-h-[400px] overflow-y-auto pr-2 no-scrollbar space-y-4">
 {slotGroups.map(group => (
 <div key={group.key}>
 <div className="flex items-center gap-1.5 mb-2">
 <MapPin size={12} className="text-slate-400 shrink-0" />
 <h4 className="type-section truncate">{group.label}</h4>
 </div>
 <div className="grid grid-cols-4 gap-2">
 {group.slots.map(renderSlotButton)}
 </div>
 </div>
 ))}
 </div>
 ) : (
 <div className="grid grid-cols-4 gap-2 max-h-[400px] overflow-y-auto pr-2 no-scrollbar">
 {slots.map(renderSlotButton)}
 </div>
 )}
 </div>
 </Card>
 </div>

 {/* Modal de Pre-Confirmación */}
 <Dialog 
 open={!!reviewSlot} 
 onClose={() => setReviewSlot(null)}
 title="Revisión de Reserva"
 footer={
 <>
 <Button variant="outline" onClick={() => setReviewSlot(null)} disabled={isSubmitting}>
 Cancelar
 </Button>
 <Button variant="primary" onClick={confirmBooking} disabled={isSubmitting} className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-xl shadow-emerald-500/20">
 {isSubmitting ? "Agendando..." : "Confirmar Reserva"}
 </Button>
 </>
 }
 >
 <div className="space-y-4 py-2 rounded-2xl overflow-hidden shadow-inner bg-white">
 <p className="type-value text-center px-1">Por favor, revisa los datos de tu turno antes de confirmar</p>
 {mostrarAvisoCobertura && (
 <div className="bg-amber-50 border border-amber-200 text-amber-600 px-4 py-3 rounded-xl flex items-center justify-center gap-3 mx-1 animate-in fade-in slide-in-from-top-2">
 <ShieldAlert size={18} className="shrink-0" />
 <p className="text-xs font-semibold leading-relaxed text-center">Este profesional no atiende por tu cobertura ({patientCoverageName}). El turno se abonará como particular.</p>
 </div>
 )}
 {medicoSinDeclaracion && (
 <div className="bg-indigo-50 border border-indigo-100 px-4 py-3 rounded-xl flex items-center justify-center gap-3 mx-1 animate-in fade-in slide-in-from-top-2">
 <Info size={18} className="text-indigo-500 shrink-0" />
 <p className="type-meta text-indigo-700 text-center leading-relaxed">Este profesional no tiene coberturas informadas. Para mas información consultá en la clínica.</p>
 </div>
 )}
 <div className="bg-slate-50 p-5 rounded-2xl border-none shadow-sm flex flex-col gap-4">
 <div className="flex justify-between border-b border-slate-200 pb-3">
 <span className="type-label">Profesional</span>
 <span className="font-bold text-slate-800">{doctor?.profile?.full_name}</span>
 </div>
 <div className="flex justify-between border-b border-slate-200 pb-3">
 <span className="type-label">Especialidad</span>
 <span className="font-bold text-sky-600">{doctor?.specialty}</span>
 </div>
 <div className="flex justify-between border-b border-slate-200 pb-3 gap-4">
 <span className="type-label shrink-0">Lugar</span>
 <span className="font-bold text-slate-700 text-right">{reviewSlot && resolveLocationDisplay(reviewSlot.location_id)}</span>
 </div>
 <div className="flex justify-between border-b border-slate-200 pb-3">
 <span className="type-label">Fecha</span>
 <span className="font-bold text-emerald-600">{formatDate(selectedDate)}</span>
 </div>
 <div className="flex justify-between">
 <span className="type-label">Horario</span>
 <span className="font-bold text-emerald-600">{reviewSlot?.time} hs</span>
 </div>
 </div>
 </div>
 </Dialog>
 </div>
 );
}
