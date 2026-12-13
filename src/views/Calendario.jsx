import { useState, useEffect, useMemo, useRef } from "react";
import { formatDateLocal, formatDate, cn, sanitizeUuidFields, getAppointmentLabel, getStatusLabel, canModifyAppointment } from "../lib/utils";
import { buildDayBlocks, buildWeekDates, buildWeekHoursUnion, matchTurnosToBlocks, countCoveredRows } from "../lib/calendar-grid";
import { Button, Skeleton, StateView } from "../components/ui/index.jsx";
import { useAuth } from "../context/AuthContext";
import { useClinicOwner } from "../hooks/useClinicOwner";
import { ChevronLeft, ChevronRight, ChevronDown, Plus, Calendar as CalendarIcon, LayoutGrid, List, Users, Lock, HelpCircle, AlertTriangle } from "lucide-react";
import { Dialog, FormField, Input, Select, CommandSearch, DatePicker, TimePicker } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { supabase } from "../lib/supabase";
import { listLocations } from "../lib/locations";
import { citaSchema, bloqueoSchema, rangeBlockFormSchema, UUID_FIELDS_APPOINTMENT } from "../schemas";
import { RescheduleDialog } from "../components/RescheduleDialog.jsx";

// Mapa de colores por estado para el bloque de turno en la grilla. Compartido por
// CalendarEventDot (Semana+Mes) y renderTurnoCard (vista Día, unificada en F-CAL-UI
// follow-up / tech-debt #38). Alto contraste: fondo -600 + texto blanco.
// CANCELADO/BLOCKED quedan atenuados a propósito (estado preservado vía dimming).
const SOLID_STATUS_COLORS = {
  "CONFIRMADO": { bg: "bg-sky-600", text: "text-white", border: "border-sky-700", dot: "bg-white" },
  "ASISTIÓ": { bg: "bg-emerald-600", text: "text-white", border: "border-emerald-700", dot: "bg-white" },
  "ATENDIDO": { bg: "bg-[#F56416]", text: "text-white", border: "border-[#D84E0A]", dot: "bg-white" },
  "FALTÓ": { bg: "bg-[#EAB308]", text: "text-[#713F12]", border: "border-[#CA8A04]", dot: "bg-[#713F12]" },
  "CANCELADO": { bg: "bg-slate-400", text: "text-white line-through", border: "border-slate-500", dot: "bg-white", opacity: "opacity-60" },
  "BLOCKED": { bg: "bg-slate-200", text: "text-slate-600", border: "border-slate-300", dot: "bg-slate-500", opacity: "opacity-90" },
};

// Leyenda de estados (#27): orden y etiquetas de presentación. Los swatches se derivan
// de SOLID_STATUS_COLORS en el render — no hardcodear colores acá, así leyenda y grilla
// nunca se desincronizan. No incluye PENDIENTE (no se pinta en el calendario).
const LEGEND_ITEMS = [
  { status: "CONFIRMADO", label: "Confirmado" },
  { status: "ASISTIÓ", label: "Presente" },
  { status: "ATENDIDO", label: "Atendido" },
  { status: "FALTÓ", label: "Ausente" },
  { status: "CANCELADO", label: "Cancelado" },
  { status: "BLOCKED", label: "Bloqueado" },
];

const NO_AGENDA_CELL_CLASSES = 'bg-slate-100 cursor-not-allowed';
const MAX_DURATION_MULTIPLES = 4;

// Minutos desde 00:00. Tolera "HH:MM" y "HH:MM:SS".
function toMinutes(t) {
  const [h, m] = (t || '').slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

function minutesToHHMM(mins) {
  const h = Math.floor(mins / 60).toString().padStart(2, '0');
  const m = (mins % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

function findContainingBlock(blocks, mins) {
  return (blocks || []).find(b => toMinutes(b.start_time) <= mins && mins < toMinutes(b.end_time));
}

// Opciones de duración que entran desde un inicio FIJO (modal cita normal, D4
// "orden invertido"): múltiplos del slot_duration del bloque contenedor tales que
// [S, S+D) ⊆ bloque y no solapa ningún ocupado activo (semiabierto). Al ser
// crecientes en S+D, el primer múltiplo que desborda o solapa corta el resto.
function computeFittingDurations(startMins, slotDuration, blockEndMins, occupied, maxMultiples = MAX_DURATION_MULTIPLES) {
  const options = [];
  for (let multiple = 1; multiple <= maxMultiples; multiple++) {
    const candidate = multiple * slotDuration;
    if (startMins + candidate > blockEndMins) break;
    const overlaps = occupied.some(occ => startMins < occ.end && occ.start < startMins + candidate);
    if (overlaps) break;
    options.push(candidate);
  }
  return options;
}

function CalendarEventDot({ turno, onClick, detailed = false, outOfHours = false }) {
  const isBlocked = turno.status === 'BLOCKED';
  const colors = SOLID_STATUS_COLORS[turno.status] || { bg: "bg-slate-500", text: "text-white", border: "border-slate-600", dot: "bg-white" };

  return (
    <div
      onClick={(e) => { e.stopPropagation(); onClick && onClick(); }}
      className={cn(
        "px-2.5 py-1.5 rounded-xl font-semibold truncate cursor-pointer hover:scale-[1.02] active:scale-95 transition-all border shadow-sm flex items-center gap-1.5 text-[11px]",
        colors.bg, colors.text, colors.border, colors.opacity,
        detailed && "py-2 text-xs shadow-md flex-1",
        isBlocked && "justify-center"
      )}
    >
      {!isBlocked && <div className={cn("w-1.5 h-1.5 rounded-full shrink-0", colors.dot)} />}
      {!isBlocked && <span className="tabular-nums shrink-0 font-bold opacity-90">{turno.hora}</span>}
      <span className={cn(
        "truncate font-semibold",
        isBlocked && "text-center w-full text-[10px] tracking-widest font-bold opacity-60"
      )}>
        {getAppointmentLabel(turno, turno.paciente)}
        {outOfHours && turno.es_sobreturno && ' · Sobreturno'}
      </span>
    </div>
  );
}

export function Calendario() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState("semana"); // 'mes', 'semana', 'dia'
  const [turnos, setTurnos] = useState([]);
  const [loading, setLoading] = useState(true);
  const { profile } = useAuth();
  const clinicOwner = useClinicOwner();

  const [addDialog, setAddDialog] = useState(null); // { date, time }
  const [addForm, setAddForm] = useState({ paciente: "", servicio: "", profesional: "", hora: "09:00", patient_id: null, doctor_id: null, isBlock: false, blockReason: "", duration_minutes: null, location_id: null });
  const [citaDurationOptions, setCitaDurationOptions] = useState([]);
  const [rangeBlockDialog, setRangeBlockDialog] = useState(false);
  const [rangeBlockForm, setRangeBlockForm] = useState({ startDate: "", endDate: "", startTime: "09:00", endTime: "18:00", days: [], reason: "", doctor_id: "" });
  const [viewDialog, setViewDialog] = useState(null);
  const [overlapWarning, setOverlapWarning] = useState(null);

  const [patientSearch, setPatientSearch] = useState("");
  const [patientResults, setPatientResults] = useState([]);
  const [searchingPatients, setSearchingPatients] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const [confirmingUnblock, setConfirmingUnblock] = useState(null);
  const [rescheduleAppt, setRescheduleAppt] = useState(null);
  const [profesionales, setProfesionales] = useState([]);
  const [filterDoctorId, setFilterDoctorId] = useState('');
  const [workingDays, setWorkingDays] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scheduleRanges, setScheduleRanges] = useState([]);
  const [scheduleRangesError, setScheduleRangesError] = useState(null);
  const [scheduleReloadKey, setScheduleReloadKey] = useState(0);
  // F-LOCATIONS FLOC.4 — modal "Detalle de Cita": lugares de la clínica (id → row)
  // y dirección de la clínica (fallback cuando el turno no tiene location_id).
  // 1 solo fetch al montar/cambiar de clínica, no por turno.
  const [locationsById, setLocationsById] = useState({});
  const [clinicAddress, setClinicAddress] = useState(null);
  const [dayOutOfHoursOpen, setDayOutOfHoursOpen] = useState(false);
  const [weekOutOfHoursOpen, setWeekOutOfHoursOpen] = useState(false);
  // F-AGENDA-CONTROL D7/FAC.6 — feriados de la clínica visibles en el rango
  // actual: { 'YYYY-MM-DD': reason }. Solo lectura acá (gestión en Ajustes,
  // FAC.4); no bloquea nada para staff (D7), es puramente informativo.
  const [holidaysByDate, setHolidaysByDate] = useState({});
  const [legendOpen, setLegendOpen] = useState(false);
  const legendRef = useRef(null);

  // Leyenda de estados (#27): cerrar al hacer click afuera (mismo patrón que
  // PatientNavbar) y con Esc. Los listeners solo viven mientras el popover está abierto.
  useEffect(() => {
    if (!legendOpen) return;
    const handleClickOutside = (e) => {
      if (legendRef.current && !legendRef.current.contains(e.target)) setLegendOpen(false);
    };
    const handleKey = (e) => { if (e.key === 'Escape') setLegendOpen(false); };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [legendOpen]);

  useEffect(() => {
    fetchTurnos();
    fetchProfesionales();
  }, [currentDate.getFullYear(), currentDate.getMonth(), filterDoctorId]);

  // F-AGENDA-CONTROL D8/FAC.6 — efecto propio (no depende de filterDoctorId,
  // a diferencia del de arriba): 1 query por ventana visible, sin refetch
  // redundante cuando solo cambia el profesional filtrado.
  useEffect(() => {
    fetchHolidays();
  }, [currentDate.getFullYear(), currentDate.getMonth(), profile?.clinic_id]);

  useEffect(() => {
    const fetchWorkingDays = async (docId) => {
      const { data: schedules, error } = await supabase
        .from('schedules')
        .select('id, day_of_week, start_time, end_time, slot_duration, is_active, location_id')
        .eq('doctor_id', docId);

      // Error real de query (red/RLS): visible, no colapsar en [] — eso lo
      // disfraza de "sin horarios configurados" (mismo criterio que FLOC.2).
      if (error) {
        console.error('Error cargando horarios del profesional:', error);
        setScheduleRangesError('No pudimos cargar los horarios del profesional.');
        setWorkingDays([]);
        setScheduleRanges([]);
        return;
      }
      setScheduleRangesError(null);

      if (!schedules || schedules.length === 0) {
        setWorkingDays([]);
        setScheduleRanges([]);
      } else {
        setWorkingDays([...new Set(schedules.map(s => s.day_of_week))]);
        // F-LOCATIONS FLOC.4: id/location_id alimentan buildDayBlocks (calendar-grid.js),
        // fuente única para las vistas Día Y Semana (comparten scheduleRanges).
        setScheduleRanges(schedules.map(s => ({
          id: s.id,
          day_of_week: s.day_of_week,
          start_time: s.start_time,
          end_time: s.end_time,
          slot_duration: s.slot_duration,
          is_active: s.is_active,
          location_id: s.location_id
        })));
      }
    };

    let targetDoctorId = null;
    if (profile?.role === 'MEDICO') {
      const doc = profesionales.find(p => p.id === profile.id);
      if (doc) targetDoctorId = doc.id;
    } else if (filterDoctorId) {
      targetDoctorId = filterDoctorId;
    }

    if (targetDoctorId) {
      fetchWorkingDays(targetDoctorId);
    } else {
      setScheduleRangesError(null);
      setWorkingDays([]);
      setScheduleRanges([]);
    }
  }, [filterDoctorId, profesionales, profile, scheduleReloadKey]);

  // Modal cita normal — hora fija (D4 "orden invertido"): opciones de duración que
  // entran desde addForm.hora, recalculadas si cambia el profesional del modal
  // (el Select de Profesional queda editable cuando no hay filterDoctorId).
  useEffect(() => {
    if (!addDialog || addForm.isBlock || !addForm.doctor_id || !addForm.hora) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCitaDurationOptions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const dayOfWeek = new Date(addDialog + "T00:00:00").getDay();
        const [{ data: dayBlocks, error: dayBlocksError }, { data: booked, error: bookedError }] = await Promise.all([
          supabase.from('schedules')
            .select('start_time, end_time, slot_duration')
            .eq('doctor_id', addForm.doctor_id)
            .eq('day_of_week', dayOfWeek),
          supabase.from('appointments')
            .select('start_time, duration_minutes')
            .eq('clinic_id', profile?.clinic_id)
            .eq('doctor_id', addForm.doctor_id)
            .eq('appointment_date', addDialog)
            .neq('status', 'CANCELADO'),
        ]);
        if (dayBlocksError) throw dayBlocksError;
        if (bookedError) throw bookedError;
        if (cancelled) return;

        const startMins = toMinutes(addForm.hora);
        const containingBlock = findContainingBlock(dayBlocks, startMins);
        if (!containingBlock) { setCitaDurationOptions([]); return; }

        const slotDuration = containingBlock.slot_duration || 30;
        const blockEndMins = toMinutes(containingBlock.end_time);
        const occupied = (booked || []).map(b => {
          const s = toMinutes(b.start_time);
          const fallbackBlock = findContainingBlock(dayBlocks, s);
          const dur = b.duration_minutes ?? (fallbackBlock?.slot_duration || 30);
          return { start: s, end: s + dur };
        });

        const options = computeFittingDurations(startMins, slotDuration, blockEndMins, occupied);
        setCitaDurationOptions(options);
        setAddForm(prev => ({ ...prev, duration_minutes: options[0] || slotDuration }));
      } catch (err) {
        if (cancelled) return;
        console.error('Error calculando opciones de duración:', err);
        toast('No se pudieron calcular las duraciones disponibles. Reintentá.', 'error');
        setCitaDurationOptions([]);
      }
    })();
    return () => { cancelled = true; };
  }, [addDialog, addForm.isBlock, addForm.doctor_id, addForm.hora, profile?.clinic_id]);

  const fetchProfesionales = async () => {
    try {
      const { data, error } = await supabase.from('doctors').select(`
        id,
        specialty,
        hourly_rate,
        shift_duration,
        profile:profiles!doctors_id_fkey(full_name)
      `).eq('clinic_id', profile?.clinic_id);
      if (error) throw error;
      if (data) {
        setProfesionales(data.map(d => ({
          id: d.id,
          specialty: d.specialty,
          full_name: d.profile?.full_name,
          hourly_rate: d.hourly_rate,
          shift_duration: d.shift_duration
        })));
      }
    } catch (e) {
      console.error(e);
      toast("No se pudieron cargar los profesionales", "error");
    }
  };

  // F-LOCATIONS FLOC.4: lugares de la clínica + dirección, para resolver el
  // nombre de "Lugar" en el modal "Detalle de Cita" sin fetch por turno.
  useEffect(() => {
    if (!profile?.clinic_id) return;
    (async () => {
      try {
        const [locs, { data: clinicRow, error: clinicErr }] = await Promise.all([
          listLocations(profile.clinic_id),
          supabase.from('clinics').select('address').eq('id', profile.clinic_id).maybeSingle(),
        ]);
        if (clinicErr) throw clinicErr;
        setLocationsById(Object.fromEntries((locs || []).map(l => [l.id, l])));
        setClinicAddress(clinicRow?.address || null);
      } catch (err) {
        console.error('Error cargando lugares de atención:', err);
        toast('No se pudieron cargar los lugares de atención.', 'warning');
      }
    })();
  }, [profile?.clinic_id]);

  useEffect(() => {
    if (!clinicOwner.loading && clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor) {
      setFilterDoctorId(clinicOwner.ownerDoctorId);
    }
  }, [clinicOwner.ownerDoctorId, clinicOwner.loading]);

  useEffect(() => {
    if (!patientSearch || patientSearch.length < 3) {
      setPatientResults([]);
      return;
    }
    const timer = setTimeout(() => {
      searchPatients(patientSearch);
    }, 400);
    return () => clearTimeout(timer);
  }, [patientSearch]);

  const searchPatients = async (searchTerm) => {
    if (!searchTerm || searchTerm.length < 3) { setPatientResults([]); return; }
    try {
      setSearchingPatients(true);
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, dni')
        .eq('role', 'PACIENTE')
        .eq('clinic_id', profile?.clinic_id)
        .or(`full_name.ilike.%${searchTerm}%,dni.ilike.%${searchTerm}%`)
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

  const fetchTurnos = async () => {
    try {
      setLoading(true);
      setTurnos([]);

      if (profile?.role !== 'MEDICO' && !filterDoctorId) {
        setLoading(false);
        return;
      }

      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();

      const startOfMonth = new Date(year, month, 1);
      startOfMonth.setDate(startOfMonth.getDate() - 7);
      const endOfMonth = new Date(year, month + 1, 0);
      endOfMonth.setDate(endOfMonth.getDate() + 7);

      const startStr = startOfMonth.toISOString().split('T')[0];
      const endStr = endOfMonth.toISOString().split('T')[0];

      let query = supabase
        .from('appointments')
        .select(`
          id,
          patient_id,
          doctor_id,
          appointment_date,
          start_time,
          duration_minutes,
          status,
          cancellation_reason,
          es_sobreturno,
          location_id,
          doctors:doctor_id (
            specialty,
            shift_duration,
            profile:profiles!doctors_id_fkey (full_name)
          )
        `)
        .gte('appointment_date', startStr)
        .lte('appointment_date', endStr)
        .eq('clinic_id', profile?.clinic_id);

      if (profile?.role === 'MEDICO') {
        const { data: dr, error: drError } = await supabase.from('doctors').select('id').eq('id', profile.id).eq('clinic_id', profile?.clinic_id).maybeSingle();
        // Fail-closed: un error acá no puede tratarse como "sin doctor" (que dejaría
        // la query sin filtro de doctor_id y filtraría turnos de otros médicos).
        if (drError) throw drError;
        if (dr) query = query.eq('doctor_id', dr.id);
      } else if (filterDoctorId) {
        query = query.eq('doctor_id', filterDoctorId);
      }

      const { data: allAppts, error: errAll } = await query;
      if (errAll) throw errAll;

      const patientIds = [...new Set((allAppts || []).map(a => a.patient_id).filter(Boolean))];
      let patientMap = {};
      if (patientIds.length > 0) {
        const { data: patProfiles, error: patProfilesError } = await supabase
          .from('profiles')
          .select('id, full_name, email')
          .in('id', patientIds);
        if (patProfilesError) throw patProfilesError;
        patientMap = (patProfiles || []).reduce((acc, p) => ({
          ...acc,
          [p.id]: p.full_name || p.email || 'Paciente'
        }), {});
      }

      const mapped = (allAppts || []).map(a => ({
        id: a.id,
        paciente: patientMap[a.patient_id] || 'Paciente',
        patient_id: a.patient_id,
        doctor_id: a.doctor_id,
        fecha: a.appointment_date,
        hora: a.start_time?.slice(0, 5),
        duration_minutes: a.duration_minutes,
        servicio: a.doctors?.specialty || 'General',
        profesional: a.doctors?.profile?.full_name || 'Médico',
        status: a.status,
        cancellation_reason: a.cancellation_reason,
        es_sobreturno: a.es_sobreturno,
        location_id: a.location_id,
        shift_duration: Number(a.doctors?.shift_duration) || 30
      }));
      // F-TURNO-DUR/FTD.5: CANCELADO nunca se muestra en el Calendario (ninguna
      // vista) — decisión del Arquitecto tras smoke S4. Antes solo se filtraba
      // para MEDICO; para el resto de roles convivía con el activo y, desde que
      // matchTurnosToBlocks calcula spanCells por duración (FTD.4), su duración
      // podía inflar el span de la celda y desplazar visualmente al turno nuevo
      // creado en el mismo horario. El historial de Turnos.jsx no usa este estado.
      setTurnos(mapped.filter(t => t.status !== 'CANCELADO'));
    } catch (err) {
      console.error(err);
      toast("No se pudieron cargar los turnos", "error");
    } finally {
      setLoading(false);
    }
  };

  // F-AGENDA-CONTROL D8/FAC.6 — feriados del rango visible (mismo patrón de
  // ventana que fetchTurnos: mes ± 7 días, 1 query). A diferencia de
  // fetchTurnos, SIN el gate de rol/filterDoctorId — un feriado es de la
  // clínica, no de un médico (audit §6.4: debe verse aunque no haya
  // profesional elegido). formatDateLocal para los bordes del rango, nunca
  // toISOString (regla de negocio de fechas del repo).
  const fetchHolidays = async () => {
    if (!profile?.clinic_id) return;
    try {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      const startOfMonth = new Date(year, month, 1);
      startOfMonth.setDate(startOfMonth.getDate() - 7);
      const endOfMonth = new Date(year, month + 1, 0);
      endOfMonth.setDate(endOfMonth.getDate() + 7);
      const startStr = formatDateLocal(startOfMonth);
      const endStr = formatDateLocal(endOfMonth);

      const { data, error } = await supabase
        .from('clinic_holidays')
        .select('holiday_date, reason')
        .eq('clinic_id', profile.clinic_id)
        .gte('holiday_date', startStr)
        .lte('holiday_date', endStr);
      if (error) throw error;
      setHolidaysByDate(Object.fromEntries((data || []).map(h => [h.holiday_date, h.reason])));
    } catch (err) {
      // Defensa: un feriado es informativo para staff (D7, no bloqueante) —
      // un fallo acá no debe romper el calendario. La barrera real (trigger
      // server) sigue protegiendo a PACIENTE igual.
      console.error('Error cargando feriados:', err);
    }
  };

  const handleNavigate = (dir) => {
    const newDate = new Date(currentDate);
    if (viewMode === 'mes') {
      newDate.setMonth(currentDate.getMonth() + dir);
    } else if (viewMode === 'semana') {
      newDate.setDate(currentDate.getDate() + (dir * 7));
    } else {
      newDate.setDate(currentDate.getDate() + dir);
    }
    setCurrentDate(newDate);
  };

  const todayStr = formatDateLocal(new Date());

  const openAdd = (dateStr, horaObj = "09:00", locationId = null) => {
    if (dateStr < todayStr) {
      toast('No se pueden agendar turnos en fechas pasadas', 'error');
      return;
    }
    if (profile?.role === 'MEDICO') {
      toast("No tienes permisos para agendar nuevos turnos.", "error");
      return;
    }
    if (clinicOwner.isUnipersonalClinic && !clinicOwner.hasOwnerDoctor) {
      toast("Completá tu ficha médica en Ajustes antes de agendar.", "error");
      return;
    }
    if (profile?.role !== 'MEDICO' && !filterDoctorId) {
      toast("Debes seleccionar un profesional antes de agendar un turno.", "warning");
      return;
    }
    const day = new Date(dateStr + "T00:00:00").getDay();
    if (workingDays.length > 0 && !workingDays.includes(day)) {
      toast("El profesional no atiende en este día de la semana.", "warning");
      return;
    } else if (workingDays.length === 0 && (day === 0 || day === 6)) {
      toast("Los fines de semana no están habilitados.", "info");
      return;
    }
    // F-AGENDA-CONTROL D7: staff sin límite — el feriado se muestra pero NO
    // bloquea el agendamiento, solo advierte (a diferencia del trigger
    // server, que sí rechaza esto si el caller fuera PACIENTE).
    if (holidaysByDate[dateStr]) {
      toast(`${formatDate(dateStr)} es un feriado de la clínica (${holidaysByDate[dateStr]}). Podés agendar igual.`, "warning");
    }
    setAddDialog(dateStr);
    let initialDoctorId = null;
    let initialServicio = "";

    if (filterDoctorId) {
      const selectedDoc = profesionales.find(p => p.id === filterDoctorId);
      if (selectedDoc) {
        initialDoctorId = selectedDoc.id;
        initialServicio = selectedDoc.specialty;
      }
    }

    setAddForm({
      paciente: "",
      servicio: initialServicio || "",
      profesional: initialDoctorId ? profesionales.find(p => p.id === initialDoctorId)?.full_name : "",
      hora: horaObj,
      patient_id: null,
      doctor_id: initialDoctorId,
      isBlock: false,
      blockReason: "",
      duration_minutes: null,
      location_id: locationId
    });
    setPatientSearch("");
  };

  const handleAddTurno = async () => {
    if (addForm.isBlock) {
      try {
        setIsSubmitting(true);

        // D16: duration_minutes = slot_duration del bloque contenedor de addForm.hora || 30.
        const dayOfWeek = new Date(addDialog + "T00:00:00").getDay();
        const { data: dayBlocks, error: dayBlocksError } = await supabase
          .from('schedules')
          .select('start_time, end_time, slot_duration')
          .eq('doctor_id', addForm.doctor_id)
          .eq('day_of_week', dayOfWeek);
        if (dayBlocksError) throw dayBlocksError;

        const startMins = toMinutes(addForm.hora);
        const containingBlock = findContainingBlock(dayBlocks, startMins);
        const duration = containingBlock?.slot_duration || 30;

        // D2: un bloqueo es agenda del médico, no de un lugar — location_id
        // NO se incluye en el payload (columna nullable, queda NULL).
        const payload = sanitizeUuidFields({
          doctor_id: addForm.doctor_id,
          clinic_id: profile?.clinic_id,
          appointment_date: addDialog,
          start_time: addForm.hora,
          status: 'BLOCKED',
          cancellation_reason: addForm.blockReason || 'Bloqueado',
          price: 0,
          duration_minutes: duration
        }, UUID_FIELDS_APPOINTMENT);
        // Validación ESTRUCTURAL del bloqueo (reemplaza el guard 3-campos).
        const parsed = bloqueoSchema.safeParse(payload);
        if (!parsed.success) {
          toast(parsed.error.issues[0].message, "error");
          return;
        }

        // Overlap-check por intersección de intervalos (D16): pasa de exact-match
        // a [start, start+duración) contra activos (semiabierto).
        const { data: activeAppts, error: activeApptsError } = await supabase.from('appointments')
          .select('id, patient_id, start_time, duration_minutes, appointment_date, status, profiles:patient_id(full_name)')
          .eq('clinic_id', profile?.clinic_id)
          .eq('doctor_id', addForm.doctor_id)
          .eq('appointment_date', addDialog)
          .neq('status', 'CANCELADO')
          .neq('status', 'BLOCKED')
          .neq('status', 'FALTÓ');
        // Fail-closed: un error acá no puede tratarse como "sin conflicto" —
        // aborta el bloqueo en vez de arriesgar un overlap no detectado.
        if (activeApptsError) throw activeApptsError;

        const blockEndMins = startMins + duration;
        const overlapping = (activeAppts || []).filter(a => {
          const aStart = toMinutes(a.start_time);
          const aEnd = aStart + (a.duration_minutes ?? 30);
          return startMins < aEnd && aStart < blockEndMins;
        });

        if (overlapping.length > 0) {
          setOverlapWarning(overlapping.map(o => ({
            paciente: o.profiles?.full_name || 'Paciente',
            fecha: o.appointment_date,
            hora: o.start_time?.slice(0, 5)
          })));
          return;
        }

        const { error } = await supabase.from('appointments').insert([payload]);
        if (error) throw error;
        toast("Horario bloqueado exitosamente", "success");
        setAddDialog(null);
        fetchTurnos();
      } catch (err) {
        console.error(err);
        toast("Error al bloquear", "error");
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const payload = sanitizeUuidFields({
      patient_id: addForm.patient_id,
      doctor_id: addForm.doctor_id,
      clinic_id: profile?.clinic_id,
      appointment_date: addDialog,
      start_time: addForm.hora,
      status: 'CONFIRMADO',
      duration_minutes: addForm.duration_minutes,
      location_id: addForm.location_id
    }, UUID_FIELDS_APPOINTMENT);
    // Validación ESTRUCTURAL de la cita (reemplaza el guard 4-campos).
    const parsed = citaSchema.safeParse(payload);
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }

    try {
      setIsSubmitting(true);
      const { error } = await supabase.from('appointments').insert([payload]);

      if (error) throw error;

      toast("Turno agendado exitosamente", "success");
      setAddDialog(null);
      fetchTurnos();
    } catch (err) {
      console.error(err);
      toast("Error al agendar el turno", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const onUpdateStatus = async (id, status, reason = null) => {
    try {
      const updateData = { status };
      if (reason !== null) {
        updateData.cancellation_reason = reason;
      }
      const { error } = await supabase.from('appointments').update(updateData).eq('id', id).eq('clinic_id', profile?.clinic_id);
      if (error) {
        console.error('appointments update status:', error);
        toast("Error al actualizar estado", "error");
        return;
      }
      toast(`Turno marcado como ${status}`, "success");
      setViewDialog(null);
      fetchTurnos();
    } catch (err) {
      console.error('appointments update status (catch):', err);
      toast("Error al actualizar estado", "error");
    }
  };

  const handleUnblock = async (id) => {
    try {
      await supabase.from('appointments').delete().eq('id', id).eq('clinic_id', profile?.clinic_id);
      toast("Horario liberado exitosamente", "success");
      setViewDialog(null);
      fetchTurnos();
    } catch (err) {
      toast("Error al liberar horario", "error");
    }
  };

  const handleRangeBlock = async () => {
    if (profile?.role === 'MEDICO') {
      toast("No tienes permisos para agendar nuevos turnos.", "error");
      return;
    }
    // Validación ESTRUCTURAL del formulario de rango (reemplaza el guard 6-campos).
    // NO deriva bloques: eso lo hace el negocio más abajo (slots del schedule).
    const parsedForm = rangeBlockFormSchema.safeParse({
      doctor_id: rangeBlockForm.doctor_id,
      startDate: rangeBlockForm.startDate,
      endDate: rangeBlockForm.endDate,
      startTime: rangeBlockForm.startTime,
      endTime: rangeBlockForm.endTime,
      days: rangeBlockForm.days,
      reason: rangeBlockForm.reason
    });
    if (!parsedForm.success) {
      toast(parsedForm.error.issues[0].message, "error");
      return;
    }
    try {
      setIsSubmitting(true);

      // Granularidad REAL por bloque: usamos el schedule del médico ELEGIDO en el
      // modal (rangeBlockForm.doctor_id), que puede no ser el visualizado — por eso
      // no sirve scheduleRanges del estado. RLS scopea por clínica.
      const { data: schedules, error: schedErr } = await supabase
        .from('schedules')
        .select('day_of_week, is_active, start_time, end_time, slot_duration')
        .eq('doctor_id', rangeBlockForm.doctor_id);
      if (schedErr) throw schedErr;

      const startD = new Date(rangeBlockForm.startDate + "T00:00:00");
      const endD = new Date(rangeBlockForm.endDate + "T00:00:00");
      const blocks = [];
      const segmentsByDate = {}; // fecha → [{start, end}] en minutos, para el overlap-check

      // Ventana [Hora Desde, Hora Hasta) — borde superior exclusivo (igual que el
      // getSlots viejo: while cur < endMins).
      const winStart = toMinutes(rangeBlockForm.startTime);
      const winEnd = toMinutes(rangeBlockForm.endTime);

      const seen = new Set(); // dedupe defensivo por (fecha|hora) ante tramos solapados

      // D16: 1 fila por día POR SEGMENTO CONTIGUO cubierto (intersección de la
      // ventana con cada bloque del schedule del día) — reemplaza la generación
      // N-filas-1-por-slot. duration_minutes = largo del segmento en minutos.
      for (let d = new Date(startD); d <= endD; d.setDate(d.getDate() + 1)) {
        const dayOfWeek = d.getDay();
        if (!rangeBlockForm.days.includes(dayOfWeek.toString())) continue;
        const dateStr = d.toISOString().split('T')[0];

        const dayBlocks = (schedules || []).filter(s => s.day_of_week === dayOfWeek && s.is_active === true);
        for (const block of dayBlocks) {
          const segStart = Math.max(toMinutes(block.start_time), winStart);
          const segEnd = Math.min(toMinutes(block.end_time), winEnd);
          if (segEnd <= segStart) continue; // sin intersección con la ventana

          const startTime = minutesToHHMM(segStart);
          const key = `${dateStr}|${startTime}`;
          if (seen.has(key)) continue;
          seen.add(key);

          // D2: bloqueo por rango es agenda del médico, no de un lugar —
          // location_id NO se incluye en el payload (columna nullable, queda NULL).
          blocks.push({
            doctor_id: rangeBlockForm.doctor_id,
            clinic_id: profile?.clinic_id,
            appointment_date: dateStr,
            start_time: startTime,
            status: 'BLOCKED',
            cancellation_reason: rangeBlockForm.reason || 'Bloqueado',
            price: 0,
            duration_minutes: segEnd - segStart
          });
          (segmentsByDate[dateStr] ||= []).push({ start: segStart, end: segEnd });
        }
      }

      if (blocks.length === 0) {
        toast("El rango seleccionado no contiene horarios de agenda aplicables", "warning");
        return;
      }

      const targetDates = [...new Set(blocks.map(b => b.appointment_date))];
      const { data: overlapping, error: overlappingError } = await supabase.from('appointments')
        .select('id, patient_id, start_time, duration_minutes, appointment_date, status, profiles:patient_id(full_name)')
        .eq('clinic_id', profile?.clinic_id)
        .eq('doctor_id', rangeBlockForm.doctor_id)
        .in('appointment_date', targetDates)
        .neq('status', 'CANCELADO')
        .neq('status', 'BLOCKED')
        .neq('status', 'FALTÓ');
      // Fail-closed: un error acá no puede tratarse como "sin conflicto" —
      // aborta el bloqueo por rango en vez de arriesgar un overlap no detectado.
      if (overlappingError) throw overlappingError;

      if (overlapping && overlapping.length > 0) {
        // Intersección de intervalos (D16, ya no contención de start_time): un
        // turno activo es conflicto si su rango [start, start+duración) pisa
        // alguno de los segmentos derivados para esa fecha.
        const actualOverlaps = overlapping.filter(appt => {
          if (!appt.start_time) return false;
          const aStart = toMinutes(appt.start_time);
          const aEnd = aStart + (appt.duration_minutes ?? 30);
          const daySegments = segmentsByDate[appt.appointment_date] || [];
          return daySegments.some(seg => aStart < seg.end && seg.start < aEnd);
        });

        if (actualOverlaps.length > 0) {
          setOverlapWarning(actualOverlaps.map(o => ({
            paciente: o.profiles?.full_name || 'Paciente',
            fecha: o.appointment_date,
            hora: o.start_time?.slice(0, 5)
          })));
          setIsSubmitting(false);
          return;
        }
      }

      // Validación ESTRUCTURAL de cada bloque derivado; si alguno no valida se
      // aborta el bulk completo (no se inserta nada parcial).
      const sanitizedBlocks = blocks.map(b => sanitizeUuidFields(b, UUID_FIELDS_APPOINTMENT));
      for (const b of sanitizedBlocks) {
        const parsedBlock = bloqueoSchema.safeParse(b);
        if (!parsedBlock.success) {
          toast(parsedBlock.error.issues[0].message, "error");
          return;
        }
      }
      const { error } = await supabase.from('appointments').insert(sanitizedBlocks);
      if (error) throw error;
      toast(`Se han bloqueado ${blocks.length} horarios exitosamente`, "success");
      setRangeBlockDialog(false);
      fetchTurnos();
    } catch (err) {
      console.error(err);
      toast("Error al aplicar bloqueo por rango", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthName = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(currentDate);
  const displayTurnos = turnos;

  // MEDIO-3: agrupar+ordenar turnos por fecha UNA vez (no por cada celda del mes en el render).
  const turnosByDate = useMemo(() => {
    const map = {};
    for (const t of displayTurnos) {
      (map[t.fecha] ||= []).push(t);
    }
    for (const key in map) {
      map[key].sort((a, b) => a.hora.localeCompare(b.hora));
    }
    return map;
  }, [displayTurnos]);

  // Señal real de "hay un profesional para mostrar": MEDICO ve su propia agenda;
  // el resto necesita uno seleccionado (OWNER unipersonal lo auto-resuelve en filterDoctorId).
  // Misma condición que el early-return de fetchTurnos.
  const hasSelectedDoctor = profile?.role === 'MEDICO' || !!filterDoctorId;
  const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  // Estado vacío: ningún profesional seleccionado (distinto de "sin horarios").
  const renderSelectDoctorState = () => (
    <div className="rounded-2xl overflow-hidden border border-slate-100 bg-white">
      <div className="py-16 flex flex-col items-center justify-center text-center gap-2">
        <Users size={32} className="text-slate-200" />
        <p className="type-section text-slate-400">Seleccione un profesional para ver su agenda</p>
        {profile?.role !== 'MEDICO' && (
          <p className="type-meta text-slate-300">Elegí un profesional en el selector de arriba.</p>
        )}
      </div>
    </div>
  );

  // ── Vista Día: grilla proporcional por bloque (F-CAL-SLOTS) ──
  // dateStr y dayOfWeek se derivan igual que el render histórico de Día
  // (dayOfWeek desde dateStr, no desde currentDate.getDay(), para mantener la
  // consistencia fecha↔día que ya tenía el archivo). Los hooks viven a nivel de
  // componente (no dentro de renderDayView, que se invoca condicionalmente).
  const dayDateStr = formatDateLocal(currentDate);
  const dayOfWeekForDay = new Date(dayDateStr + "T00:00:00").getDay();
  const dayBlocks = useMemo(
    () => buildDayBlocks(scheduleRanges, dayOfWeekForDay, dayDateStr),
    [scheduleRanges, dayOfWeekForDay, dayDateStr]
  );
  const { blocks: dayMatchedBlocks, huerfanos: dayHuerfanos } = useMemo(
    () => matchTurnosToBlocks(dayBlocks, displayTurnos, dayDateStr),
    [dayBlocks, displayTurnos, dayDateStr]
  );

  // ── Vista Semana: unión de horas + celdas fuera-de-schedule (F-CAL-SLOTS) ──
  // Mismos criterios que Día: dayOfWeek derivado del dateStr (no del Date crudo).
  // Hooks a nivel de componente (renderWeekView se invoca condicionalmente).
  const weekDates = useMemo(() => buildWeekDates(currentDate), [currentDate]);

  const weekBlocks = useMemo(
    () => weekDates.map(ds => buildDayBlocks(scheduleRanges, new Date(ds + "T00:00:00").getDay(), ds)),
    [scheduleRanges, weekDates]
  );
  const weekHours = useMemo(() => buildWeekHoursUnion(weekBlocks), [weekBlocks]);
  const weekMatched = useMemo(
    () => weekBlocks.map((blocks, i) => matchTurnosToBlocks(blocks, displayTurnos, weekDates[i])),
    [weekBlocks, displayTurnos, weekDates]
  );
  // Map time→slot por día: lookup O(1) de existencia y del slot (turnos/isPast).
  const daySlotMaps = useMemo(
    () => weekMatched.map(m => {
      const map = new Map();
      m.blocks.forEach(b => b.slots.forEach(s => map.set(s.time, s)));
      return map;
    }),
    [weekMatched]
  );
  // Horas de la UNIÓN semanal absorbidas por el span de un turno largo, por día
  // (FTD.4). `slot.covered` de calendar-grid.js es local al bloque del propio
  // día; acá hace falta el eje de la unión semanal completo, que puede intercalar
  // horas más finas de OTRO día dentro del rango del turno (ej. un bloque de 20'
  // vs. un bloque de 30' en el mismo horario) — esas horas no son un slot propio
  // de este día (`daySlotMaps[i].get(hora)` da `undefined`) y sin este cálculo
  // se renderizaría ahí una celda "Fuera de agenda" que pisa visualmente el
  // bloque que las cubre.
  const daySpanCoveredHours = useMemo(
    () => weekMatched.map(m => {
      const covered = new Set();
      m.blocks.forEach(b => b.slots.forEach(s => {
        if (s.turnos.length === 0) return;
        const span = countCoveredRows(weekHours, s.time, s.endMin);
        const startIdx = weekHours.indexOf(s.time);
        for (let j = startIdx + 1; j < startIdx + span && j < weekHours.length; j++) {
          covered.add(weekHours[j]);
        }
      }));
      return covered;
    }),
    [weekMatched, weekHours]
  );
  const weekHuerfanos = useMemo(
    () => weekMatched.flatMap((m, i) => m.huerfanos.map(t => ({ ...t, dayIdx: i }))),
    [weekMatched]
  );

  const renderMonthView = () => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    // Grilla Lun-Vie (5 col): el 1er día hábil del mes cae en su columna (Lun=0…Vie=4).
    // Si el 1° es sáb/dom, el primer panel es el lunes siguiente → offset 0.
    const startOffset = (firstDay === 0 || firstDay === 6) ? 0 : firstDay - 1;

    return (
      <div className="rounded-2xl overflow-hidden border border-slate-100">
        <div className="grid grid-cols-5 bg-slate-50/80 border-b border-slate-100">
          {["Lun", "Mar", "Mié", "Jue", "Vie"].map((d) => (
            <div key={d} className="py-4 text-center type-label text-slate-400">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-5">
          {[...Array(startOffset)].map((_, i) => (
            <div key={`e${i}`} className="min-h-[140px] bg-slate-50/40 border-r border-b border-slate-100/60" />
          ))}
          {[...Array(daysInMonth)].map((_, idx) => {
            const day = idx + 1;
            const dateStr = `${year}-${(month + 1).toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
            const dayOfWeek = new Date(dateStr + "T00:00:00").getDay();
            if (dayOfWeek === 0 || dayOfWeek === 6) return null; // F-CAL-WEEKDAYS: solo Lun-Vie
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
            const isNotWorkingDay = workingDays.length > 0 && !workingDays.includes(dayOfWeek);
            const holidayReason = holidaysByDate[dateStr];
            const isBlockedDay = isNotWorkingDay || !!holidayReason;

            const dayTurnos = turnosByDate[dateStr] || [];
            const isToday = dateStr === todayStr;
            const isPast = dateStr < todayStr;

            return (
              <div
                key={day}
                onClick={() => { setCurrentDate(new Date(dateStr + "T00:00:00")); setViewMode('dia'); }}
                className={cn(
                  "min-h-[140px] p-3 border-r border-b border-slate-100 transition-all duration-200 flex flex-col relative group",
                  isBlockedDay
                    ? NO_AGENDA_CELL_CLASSES
                    : isToday
                      ? "bg-sky-50/50 hover:bg-sky-50/80 cursor-pointer"
                      : "bg-white hover:bg-slate-50/60 cursor-pointer",
                  isPast && 'opacity-40 cursor-not-allowed pointer-events-none'
                )}
              >
                {/* Day number */}
                <div className="flex items-start justify-between mb-2">
                  <div className={cn(
                    "flex items-center justify-center w-8 h-8 rounded-xl text-sm font-bold transition-all",
                    isToday
                      ? "gradient-brand text-white shadow-lg shadow-sky-500/25"
                      : isWeekend
                        ? "text-slate-300 font-semibold"
                        : "text-slate-500 group-hover:text-slate-800"
                  )}>
                    {day}
                  </div>
                  {dayTurnos.filter(t => t.status !== 'BLOCKED').length > 0 && (
                    <span className="type-meta text-sky-500 font-bold">
                      {dayTurnos.filter(t => t.status !== 'BLOCKED').length}
                    </span>
                  )}
                </div>
                {/* F-AGENDA-CONTROL D8: etiqueta con motivo — feriado de clínica */}
                {holidayReason && (
                  <p className="type-meta text-slate-500 font-semibold truncate mb-1" title={holidayReason}>
                    {holidayReason}
                  </p>
                )}
                {/* Events */}
                <div className="flex flex-col gap-1 overflow-hidden flex-1">
                  {dayTurnos.slice(0, 3).map((t, ti) => (
                    <CalendarEventDot key={ti} turno={t} onClick={() => setViewDialog(t)} />
                  ))}
                  {dayTurnos.length > 3 && (
                    <span className="type-meta text-slate-400 px-1 mt-0.5">+{dayTurnos.length - 3} más</span>
                  )}
                </div>
                {/* Today accent line */}
                {isToday && <div className="absolute top-0 left-0 w-full h-0.5 bg-sky-500" />}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderWeekView = () => {
    if (!hasSelectedDoctor) return renderSelectDoctorState();

    const DOW_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    const COL_LABELS = ["Lun", "Mar", "Mié", "Jue", "Vie"];

    return (
      <div className="space-y-4">
        <div className="overflow-x-auto no-scrollbar">
          <div
            className="min-w-[640px] rounded-2xl overflow-hidden border border-slate-100 bg-white"
            style={weekHours.length > 0 ? {
              display: 'grid',
              gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
              gridTemplateRows: `auto repeat(${weekHours.length}, minmax(56px, auto))`,
            } : undefined}
          >
            {scheduleRangesError ? (
              <StateView
                variant="error"
                title="No pudimos cargar la agenda"
                description={scheduleRangesError}
                action={{ label: "Reintentar", onClick: () => setScheduleReloadKey(k => k + 1) }}
                className="min-h-0 py-16"
              />
            ) : weekHours.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center text-center gap-2">
                <CalendarIcon size={32} className="text-slate-200" />
                <p className="type-section text-slate-400">Sin atención esta semana</p>
                <p className="type-meta text-slate-300">El profesional no tiene horarios configurados para estos días.</p>
              </div>
            ) : (
              <>
                {/* Header — fila 1 de la grilla única */}
                <div style={{ gridRow: 1, gridColumn: 1 }} className="p-4 type-label text-sm text-slate-700 flex items-center justify-center bg-slate-50/80 border-b border-slate-200">
                  Hora
                </div>
                {weekDates.map((ds, i) => {
                  const d = new Date(ds + "T00:00:00");
                  const isToday = ds === todayStr;
                  const holidayReason = holidaysByDate[ds];
                  return (
                    <div key={ds} style={{ gridRow: 1, gridColumn: i + 2 }} className={cn(
                      "p-4 text-center border-l border-l-slate-100 border-b border-b-slate-200 flex flex-col items-center gap-1 relative bg-slate-50/80",
                      isToday && "bg-sky-50/80"
                    )}>
                      {isToday && <div className="absolute top-0 left-0 w-full h-0.5 bg-sky-500" />}
                      <span className="type-label text-slate-700">{COL_LABELS[i]}</span>
                      <div className={cn(
                        "w-9 h-9 rounded-2xl flex items-center justify-center text-base font-black transition-all",
                        isToday
                          ? "gradient-brand text-white shadow-lg shadow-sky-500/25"
                          : "text-slate-700"
                      )}>
                        {d.getDate()}
                      </div>
                      {/* F-AGENDA-CONTROL D8: header de columna — feriado de clínica */}
                      {holidayReason && (
                        <span className="type-meta text-amber-600 font-semibold truncate max-w-full" title={holidayReason}>
                          Feriado — {holidayReason}
                        </span>
                      )}
                    </div>
                  );
                })}

                {/* Columna "Hora" — 1 fila por hora de la unión semanal */}
                {weekHours.map((hour, hIdx) => (
                  <div
                    key={`hora-${hour}`}
                    style={{ gridRow: hIdx + 2, gridColumn: 1 }}
                    className={cn(
                      "p-3 text-center type-meta text-sm tabular-nums text-slate-700 border-r border-r-slate-50",
                      hIdx < weekHours.length - 1 && "border-b border-b-slate-300"
                    )}
                  >
                    {hour}
                  </div>
                ))}

                {/* Celdas por día — la celda de inicio de un turno largo ocupa
                    `countCoveredRows(weekHours, ...)` filas de la UNIÓN semanal
                    (no `spanCells`, que es local al bloque del día — la unión
                    puede intercalar horas más finas de otro día, FTD.4). Las
                    celdas `covered` no se renderizan: el bloque de inicio, al
                    spanear filas de la grilla única, ya cubre visualmente esa
                    área (efecto continuo tipo Google). */}
                {weekDates.map((ds, i) => {
                  const isToday = ds === todayStr;
                  return weekHours.map((hour, hIdx) => {
                    // Hora de la unión semanal absorbida por el span de un turno
                    // largo de este día (posiblemente intercalada por la
                    // granularidad de OTRO día) — no renderiza nada, la cubre el
                    // bloque de inicio de más arriba (ver daySpanCoveredHours).
                    if (daySpanCoveredHours[i].has(hour)) return null;

                    const slot = daySlotMaps[i].get(hour);
                    const isLastRow = hIdx === weekHours.length - 1;

                    // Día sin slot en esta hora → celda gris (fuera de schedule).
                    if (!slot) {
                      return (
                        <div
                          key={`${ds}-${hour}`}
                          style={{ gridRow: hIdx + 2, gridColumn: i + 2 }}
                          className={cn("min-h-[56px] p-1.5 border-l border-l-slate-100", !isLastRow && "border-b border-b-slate-300", NO_AGENDA_CELL_CLASSES)}
                        />
                      );
                    }

                    const span = slot.turnos.length > 0
                      ? countCoveredRows(weekHours, slot.time, slot.endMin)
                      : 1;
                    // El borde inferior va al final REAL del span (no por fila interna):
                    // una celda spaneada es visualmente 1 sola celda, como en Día.
                    const isSpanLastRow = hIdx + span - 1 === weekHours.length - 1;

                    return (
                      <div
                        key={`${ds}-${hour}`}
                        style={{ gridRow: `${hIdx + 2} / span ${span}`, gridColumn: i + 2 }}
                        className={cn(
                          "min-h-[56px] p-1.5 border-l border-l-slate-100 flex flex-col gap-1.5 transition-colors",
                          !isSpanLastRow && "border-b border-b-slate-300",
                          isToday && "bg-sky-50/40",
                          slot.turnos.length === 0 && cn(
                            "cursor-pointer",
                            isToday ? "hover:bg-sky-50/60" : "hover:bg-sky-50/20"
                          ),
                          slot.isPast && 'opacity-40 cursor-not-allowed pointer-events-none'
                        )}
                        onClick={() => {
                          if (slot.isPast) return;
                          if (slot.turnos.length > 0) setViewDialog(slot.turnos[0]);
                          else openAdd(ds, hour, slot.location_id);
                        }}
                      >
                        {slot.turnos.map(t => (
                          <CalendarEventDot key={t.id} turno={t} onClick={() => setViewDialog(t)} detailed={true} />
                        ))}
                      </div>
                    );
                  });
                })}
              </>
            )}
          </div>
        </div>

        {/* ── Sección "Fuera de horario" (§4.9) — franja única semanal, agrupada por día ── */}
        {weekHuerfanos.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setWeekOutOfHoursOpen(o => !o)}
              className="w-full flex items-center justify-between px-4 py-3 text-amber-800 hover:bg-amber-50 transition-colors"
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-600 text-xs font-bold">!</span>
                Fuera de horario · {weekHuerfanos.length} turno{weekHuerfanos.length > 1 ? 's' : ''}
              </span>
              <ChevronDown size={18} className={cn("transition-transform", weekOutOfHoursOpen && "rotate-180")} />
            </button>
            {weekOutOfHoursOpen && (
              <div className="pb-4 pt-1 space-y-3">
                <p className="type-meta text-amber-700/70 px-4">
                  Turnos cuya hora no coincide con la grilla del profesional en su día.
                </p>
                {/* Mismo grid-cols-6 que la grilla semanal (col 1 = spacer de la
                    columna "Hora"); cada día cae bajo su columna del calendario. */}
                <div className="overflow-x-auto no-scrollbar">
                  <div className="min-w-[640px] grid grid-cols-6">
                    <div aria-hidden="true" />
                    {weekDates.map((ds, i) => {
                      const delDia = weekHuerfanos.filter(h => h.dayIdx === i);
                      const d = new Date(ds + "T00:00:00");
                      return (
                        <div key={ds} className="px-1.5 space-y-1.5">
                          {delDia.length > 0 && (
                            <>
                              <p className="type-label text-amber-700 font-bold">
                                {DOW_SHORT[d.getDay()]} {d.getDate()}/{(d.getMonth() + 1).toString().padStart(2, '0')}
                              </p>
                              <div className="flex flex-col gap-1.5">
                                {delDia.map(t => (
                                  <CalendarEventDot key={t.id} turno={t} onClick={() => setViewDialog(t)} detailed={true} outOfHours={true} />
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderDayView = () => {
    if (!hasSelectedDoctor) return renderSelectDoctorState();

    const renderTurnoCard = (t, slotTime) => {
      // F-CAL-UI follow-up (tech-debt #38): Día usa el MISMO estilo sólido por estado
      // que Semana/Mes (SOLID_STATUS_COLORS). `.text` resuelve el diferencial: blanco para
      // CONFIRMADO/ASISTIÓ/FALTÓ, blanco + line-through + opacity-60 para CANCELADO, y
      // slate-600 para BLOCKED (gris plano → texto oscuro legible). Reusa el mapa, no crea otro.
      const solid = SOLID_STATUS_COLORS[t.status] || { bg: 'bg-slate-500', text: 'text-white', border: 'border-slate-600', dot: 'bg-white' };
      return (
        <div
          key={t.id}
          onClick={(e) => { e.stopPropagation(); setViewDialog(t); }}
          className={cn(
            "w-full px-4 py-3.5 rounded-xl border shadow-sm cursor-pointer hover:shadow-md transition-all flex justify-between items-center flex-1",
            solid.bg,
            solid.border,
            solid.opacity,
          )}
        >
          <div className="flex items-center gap-3">
            <div className={cn("w-2 h-2 rounded-full shrink-0", solid.dot)} />
            <div className="flex flex-col">
              <span className={cn("text-sm font-bold flex items-center gap-2", solid.text)}>
                {getAppointmentLabel(t, t.paciente)}
                {slotTime && t.hora !== slotTime && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-600 border border-amber-100 tabular-nums">
                    {t.hora}
                  </span>
                )}
              </span>
              <span className={cn("type-meta", solid.text)}>
                {t.hora} hs · {t.servicio}
                {slotTime === null && t.es_sobreturno && ' · Sobreturno'}
              </span>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className={cn(
              "text-[10px] font-bold px-2.5 py-0.5 rounded-full border",
              t.status === 'BLOCKED' ? "bg-slate-100 text-slate-500 border-slate-200" :
                t.status === 'CONFIRMADO' ? "bg-sky-50 text-sky-600 border-sky-100" :
                  t.status === 'ASISTIÓ' ? "bg-emerald-50 text-emerald-600 border-emerald-100" :
                    t.status === 'ATENDIDO' ? "bg-[#FEE9DD] text-[#F56416] border-[#FBD3BC]" :
                      t.status === 'FALTÓ' ? "bg-[#FEF9C3] text-[#854D0E] border-[#FDE68A]" :
                        "bg-slate-50 text-slate-400 border-slate-100"
            )}>{getStatusLabel(t.status)}</span>
            <span className={cn("type-meta", solid.text)}>{t.profesional}</span>
          </div>
        </div>
      );
    };

    return (
      <div className="rounded-2xl overflow-hidden border border-slate-100 bg-white">
        <div className="w-full p-6 space-y-6">
          {scheduleRangesError ? (
            <StateView
              variant="error"
              title="No pudimos cargar la agenda"
              description={scheduleRangesError}
              action={{ label: "Reintentar", onClick: () => setScheduleReloadKey(k => k + 1) }}
              className="min-h-0 py-16"
            />
          ) : dayMatchedBlocks.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center gap-2">
              <CalendarIcon size={32} className="text-slate-200" />
              <p className="type-section text-slate-400">Sin atención este día</p>
              <p className="type-meta text-slate-300">El profesional no tiene horarios configurados para esta fecha.</p>
            </div>
          ) : (
            dayMatchedBlocks.map((block, bi) => (
              <div key={`${block.start}-${bi}`} className={cn(bi > 0 && "pt-6 border-t border-slate-300")}>
                {/* Header del bloque */}
                <div className="flex items-center gap-2 mb-3 px-1">
                  <span className="type-label text-slate-600 font-bold tabular-nums">{block.start} – {block.end}</span>
                  <span className="type-meta text-slate-400">· cada {block.slot_duration} min</span>
                </div>
                {/* Slots del bloque — grilla de 2 columnas (hora + contenido), 1 fila
                    por slot. El slot de inicio de un turno largo ocupa `spanCells`
                    filas en la columna de contenido (efecto continuo tipo Google,
                    FTD.4); las celdas de continuación (`covered`) no renderizan
                    columna de contenido propia — queda cubierta por el bloque de
                    arriba — pero conservan su etiqueta de hora. */}
                <div
                  className="grid gap-x-4 gap-y-2"
                  style={{ gridTemplateColumns: '4rem 1fr', gridTemplateRows: `repeat(${block.slots.length}, minmax(72px, auto))` }}
                >
                  {block.slots.map((slot, si) => (
                    <div
                      key={`hora-${slot.time}`}
                      style={{ gridRow: si + 1, gridColumn: 1 }}
                      className="text-right pt-5 type-meta text-sm tabular-nums text-slate-700 shrink-0 font-semibold"
                    >
                      {slot.time}
                    </div>
                  ))}
                  {block.slots.map((slot, si) => {
                    if (slot.covered) return null;
                    return (
                      <div
                        key={`slot-${slot.time}`}
                        style={{ gridRow: `${si + 1} / span ${slot.spanCells || 1}`, gridColumn: 2 }}
                        className={cn(
                          "group border rounded-2xl p-3 transition-all flex flex-col gap-2",
                          slot.turnos.length === 0
                            ? "bg-slate-50/30 border-slate-300 cursor-pointer hover:bg-sky-50/30 hover:border-sky-200/60"
                            : "bg-white border-slate-300 cursor-pointer hover:border-sky-200/60",
                          slot.isPast && 'opacity-40 cursor-not-allowed pointer-events-none'
                        )}
                        onClick={() => {
                          if (slot.isPast) return;
                          if (slot.turnos.length > 0) setViewDialog(slot.turnos[0]);
                          else openAdd(dayDateStr, slot.time, slot.location_id);
                        }}
                      >
                        {slot.turnos.length === 0 ? (
                          <div className="h-full w-full flex items-center justify-center type-meta transition-opacity py-4 text-sky-400 opacity-0 group-hover:opacity-100">
                            + Agendar cita
                          </div>
                        ) : (
                          slot.turnos.map(t => renderTurnoCard(t, slot.time))
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          {/* ── Sección "Fuera de horario" (§4.9) — turnos huérfanos ── */}
          {dayHuerfanos.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setDayOutOfHoursOpen(o => !o)}
                className="w-full flex items-center justify-between px-4 py-3 text-amber-800 hover:bg-amber-50 transition-colors"
              >
                <span className="flex items-center gap-2 text-sm font-bold">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-600 text-xs font-bold">!</span>
                  Fuera de horario · {dayHuerfanos.length} turno{dayHuerfanos.length > 1 ? 's' : ''}
                </span>
                <ChevronDown size={18} className={cn("transition-transform", dayOutOfHoursOpen && "rotate-180")} />
              </button>
              {dayOutOfHoursOpen && (
                <div className="px-4 pb-4 pt-1 space-y-2">
                  <p className="type-meta text-amber-700/70 mb-2">
                    Turnos cuya hora no coincide con la grilla actual del profesional.
                  </p>
                  {dayHuerfanos.map(t => renderTurnoCard(t, null))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="p-2 animate-in fade-in duration-700">

      {/* ── Contenedor principal unificado ── */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-xl shadow-slate-200/60 overflow-hidden">

        {/* ── Barra superior: tabs izquierda | controles derecha ── */}
        <div className="flex items-center justify-between gap-4 px-6 pt-5 pb-4 border-b border-slate-100">

          {/* Tabs Mes / Semana / Día */}
          <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1">
            <button
              onClick={() => setViewMode('mes')}
              className={cn(
                "flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-semibold transition-all",
                viewMode === 'mes'
                  ? "bg-white text-sky-600 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              )}
            >
              <LayoutGrid size={15} />
              Mes
            </button>
            <button
              onClick={() => setViewMode('semana')}
              className={cn(
                "flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-semibold transition-all",
                viewMode === 'semana'
                  ? "bg-white text-sky-600 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              )}
            >
              <List size={15} />
              Semana
            </button>
            <button
              onClick={() => setViewMode('dia')}
              className={cn(
                "flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-semibold transition-all",
                viewMode === 'dia'
                  ? "bg-white text-sky-600 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              )}
            >
              <CalendarIcon size={15} />
              Día
            </button>
          </div>

          {/* Controles derecha */}
          <div className="flex items-center gap-2">
            {profile?.role !== 'MEDICO' && (
              <Button
                variant="outline"
                onClick={() => setRangeBlockDialog(true)}
                className="h-10 px-4 rounded-xl border-slate-200 text-slate-600 hover:bg-slate-50 gap-2 font-semibold"
              >
                <Lock size={15} className="text-sky-500" /> Bloquear Rango
              </Button>
            )}

            {/* Leyenda de estados (#27) — ancla a la izquierda del cluster de navegación */}
            <div className="relative" ref={legendRef}>
              <button
                type="button"
                onClick={() => setLegendOpen(o => !o)}
                aria-label="Ver leyenda de estados"
                aria-expanded={legendOpen}
                className="h-10 w-10 flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-all"
              >
                <HelpCircle size={18} />
              </button>
              {legendOpen && (
                <div className="absolute right-0 top-full mt-2 z-50 w-56 bg-white rounded-2xl border border-slate-100 shadow-xl p-3 animate-in fade-in zoom-in-95">
                  <p className="type-label text-slate-700 font-bold mb-2 px-1">Estados</p>
                  <div className="flex flex-col gap-1.5">
                    {LEGEND_ITEMS.map(({ status, label }) => {
                      const c = SOLID_STATUS_COLORS[status];
                      const struck = c.text?.includes('line-through');
                      return (
                        <div key={status} className="flex items-center gap-2.5 px-1">
                          <span className={cn("relative w-3.5 h-3.5 rounded-md border shrink-0", c.bg, c.border, c.opacity)}>
                            {struck && <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-slate-700" />}
                          </span>
                          <span className="type-meta text-slate-600">{label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Navegación fecha */}
            <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1">
              <button
                onClick={() => handleNavigate(-1)}
                className="p-2 hover:bg-white hover:shadow-sm rounded-lg text-slate-400 hover:text-slate-700 transition-all"
              ><ChevronLeft size={18} /></button>
              <button
                onClick={() => setCurrentDate(new Date())}
                className="px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-white hover:shadow-sm rounded-lg transition-all"
              >Hoy</button>
              <button
                onClick={() => handleNavigate(1)}
                className="p-2 hover:bg-white hover:shadow-sm rounded-lg text-slate-400 hover:text-slate-700 transition-all"
              ><ChevronRight size={18} /></button>
            </div>
          </div>
        </div>

        {/* ── Filtro Profesional ── */}
        {profile?.role !== 'MEDICO' && (
          <div className="flex flex-col md:flex-row md:items-center gap-3 mt-4 mx-6 mb-4 p-4 bg-slate-50/50 rounded-2xl border border-slate-100">
            <div className="flex items-center gap-2.5 text-slate-400 shrink-0">
              <Users size={18} className="text-sky-400" />
              <span className="text-sm font-bold text-slate-500">Agenda de Profesionales</span>
            </div>
            {clinicOwner.loading ? (
              <div className="flex-1 max-w-xs">
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ) : clinicOwner.isUnipersonalClinic && clinicOwner.hasOwnerDoctor ? (
              <span className="type-meta text-slate-500 font-semibold">
                Agenda de {clinicOwner.ownerFullName}
              </span>
            ) : clinicOwner.isUnipersonalClinic && !clinicOwner.hasOwnerDoctor ? (
              <p className="type-meta text-slate-500">
                Completá tu ficha médica en Ajustes para comenzar a registrar turnos.
              </p>
            ) : (
              <>
                <div className="flex-1 max-w-xs">
                  <Select
                    value={filterDoctorId}
                    onChange={(e) => setFilterDoctorId(e.target.value)}
                    placeholder="Seleccione un profesional..."
                    options={[
                      { value: "", label: "Ver todos (Seleccione uno para agendar)" },
                      ...profesionales.map(p => ({
                        value: p.id,
                        label: `${p.full_name} \u2013 ${p.specialty}`
                      }))
                    ]}
                  />
                </div>
                {filterDoctorId && (
                  <div className="flex items-center gap-2 type-meta">
                    <div className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                    <span className="font-semibold text-slate-500">
                      Mostrando: {profesionales.find(p => p.id === filterDoctorId)?.full_name}
                    </span>
                  </div>
                )}
                {!filterDoctorId && (
                  <span className="type-meta text-slate-400 hidden md:block">Mostrando: Ninguno</span>
                )}
              </>
            )}
          </div>
        )}

        {/* ── Título periodo ── (oculto en Día/Semana sin profesional: solo se ve el mensaje) */}
        {!((viewMode === 'dia' || viewMode === 'semana') && !hasSelectedDoctor) && (
          <div className="flex items-center justify-center py-4 border-b border-slate-100">
            <h2 className="text-xl font-bold text-slate-800 tracking-tight">{
              viewMode === 'mes' ? `${capFirst(monthName)} ${year}` :
                viewMode === 'semana' ? `Semana del ${currentDate.getDate()} de ${new Intl.DateTimeFormat("es-ES", { month: "long" }).format(currentDate)}` :
                  `${capFirst(new Intl.DateTimeFormat("es-ES", { weekday: "long" }).format(currentDate))}, ${currentDate.getDate()} de ${monthName}`
            }</h2>
          </div>
        )}

        {/* F-AGENDA-CONTROL D8: banner — feriado de clínica en vista Día */}
        {viewMode === 'dia' && hasSelectedDoctor && holidaysByDate[dayDateStr] && (
          <div className="flex items-center justify-center gap-2 py-2.5 px-4 bg-amber-50 border-b border-amber-100 text-amber-700 text-sm font-semibold">
            <AlertTriangle size={14} className="shrink-0" />
            Feriado — {holidaysByDate[dayDateStr]}
          </div>
        )}

        {/* ── Grilla del calendario ── */}
        <div className="p-4">
          {viewMode === 'mes' && renderMonthView()}
          {viewMode === 'semana' && renderWeekView()}
          {viewMode === 'dia' && renderDayView()}
        </div>

      </div>{/* fin contenedor principal */}

      <Dialog
        open={!!addDialog}
        onClose={() => setAddDialog(null)}
        title={`Gestión de Turno — ${formatDate(addDialog)}`}
        footer={
          <div className="flex w-full justify-between items-center">
            <div className="flex gap-2 bg-slate-100 p-1 rounded-xl">
              <button type="button" onClick={() => setAddForm({ ...addForm, isBlock: false })} className={cn("px-4 py-1.5 text-xs font-bold rounded-lg transition-all", !addForm.isBlock ? "bg-white text-sky-600 shadow-sm" : "text-slate-500 hover:text-slate-800")}>Cita</button>
              <button type="button" onClick={() => setAddForm({ ...addForm, isBlock: true })} className={cn("px-4 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1", addForm.isBlock ? "bg-white text-sky-600 shadow-sm" : "text-slate-500 hover:text-slate-800")}><Lock size={12} /> Bloqueo</button>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setAddDialog(null)} disabled={isSubmitting}>Cancelar</Button>
              <Button variant="primary" onClick={handleAddTurno} disabled={isSubmitting}>
                {addForm.isBlock ? <Lock size={14} /> : <Plus size={14} />}
                {isSubmitting ? "Guardando..." : addForm.isBlock ? "Bloquear" : "Agendar"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Fecha Seleccionada">
            <Input value={formatDate(addDialog)} disabled className="bg-slate-50 border-none font-bold" />
          </FormField>
          <FormField label="Hora Específica">
            <Input value={addForm.hora} disabled className="bg-slate-50 border-none font-bold" />
          </FormField>
        </div>
        {!addForm.isBlock && (
          <FormField label="Duración del Turno">
            <Select
              options={citaDurationOptions.map(d => ({ value: String(d), label: `${d} min` }))}
              value={String(addForm.duration_minutes || '')}
              onChange={(e) => setAddForm({ ...addForm, duration_minutes: Number(e.target.value) })}
              disabled={citaDurationOptions.length <= 1}
            />
          </FormField>
        )}
        {!addForm.isBlock && (
          <FormField label="Buscar Paciente (DNI o Nombre)">
            <CommandSearch
              placeholder="Escribe el nombre o DNI del paciente..."
              items={patientResults}
              loading={searchingPatients}
              value={addForm.patient_id}
              onChange={(val) => setPatientSearch(val)}
              onSelect={(p) => setAddForm({ ...addForm, patient_id: p.id, paciente: p.label })}
            />
          </FormField>
        )}
        {addForm.isBlock && (
          <FormField label="Motivo del Bloqueo (Opcional)">
            <Input placeholder="Ej. Congreso, Almuerzo, Personal..." value={addForm.blockReason} onChange={(e) => setAddForm({ ...addForm, blockReason: e.target.value })} />
          </FormField>
        )}
        {!addForm.isBlock && (
          <FormField label="Servicio">
            <Select
              placeholder="Seleccionar..."
              options={Array.from(new Set(profesionales.map(p => p.specialty).filter(Boolean))).map(s => ({ value: s, label: s }))}
              value={addForm.servicio}
              onChange={(e) => setAddForm({ ...addForm, servicio: e.target.value, profesional: "" })}
              disabled={!!filterDoctorId}
            />
          </FormField>
        )}
        <FormField label="Profesional">
          <Select
            placeholder="Elegir profesional..."
            options={profesionales
              .filter(p => (addForm.isBlock ? true : (!addForm.servicio || p.specialty === addForm.servicio)))
              .map(p => ({ value: p.id, label: p.full_name }))}
            value={addForm.doctor_id}
            onChange={(e) => setAddForm({ ...addForm, doctor_id: e.target.value, profesional: profesionales.find(p => p.id === e.target.value)?.full_name })}
            disabled={!!filterDoctorId || (!addForm.isBlock && !addForm.servicio)}
          />
        </FormField>
      </Dialog>

      <Dialog
        open={!!viewDialog}
        onClose={() => setViewDialog(null)}
        title={viewDialog?.status === 'BLOCKED' ? "Bloqueo de Agenda" : "Detalle de Cita"}
        footer={
          <div className="flex w-full gap-2">
            {viewDialog?.status === 'CONFIRMADO' ? (
              <>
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
                {profile?.role !== 'MEDICO' && (
                  <Button
                    variant="danger"
                    onClick={() => { setConfirmingCancel(viewDialog.id); setViewDialog(null); }}
                    className="flex-1 h-11 bg-rose-500 hover:bg-rose-600 text-white"
                  >
                    Cancelar
                  </Button>
                )}
              </>
            ) : viewDialog?.status === 'BLOCKED' ? (
              <Button
                variant="primary"
                onClick={() => { setConfirmingUnblock(viewDialog); setViewDialog(null); }}
                className="w-full h-11 bg-sky-600 hover:bg-sky-700 text-white border-0"
              >
                <Lock size={16} className="mr-2 inline" /> Desbloquear y liberar horario
              </Button>
            ) : viewDialog?.status === 'FALTÓ' && profile?.role !== 'MEDICO' ? (
              <Button
                variant="success"
                onClick={() => { onUpdateStatus(viewDialog.id, 'ASISTIÓ'); setViewDialog(null); }}
                className="w-full h-11"
              >
                Asistió
              </Button>
            ) : (
              <div className="flex justify-end w-full">
                <Button variant="outline" onClick={() => setViewDialog(null)} className="px-8 font-bold">Cerrar</Button>
              </div>
            )}
          </div>
        }
      >
        {viewDialog && (() => {
          // D14: lugar principal de la clínica, derivado de locationsById
          // (ya trae is_default, FLOC.4b) — sin fetch extra por turno.
          const defaultLocation = Object.values(locationsById).find(l => l.is_default);
          return (
          <div className="space-y-3 py-2">
            {[
              ["Paciente", viewDialog.paciente],
              ["Profesional", viewDialog.profesional || "Médico"],
              ["Especialidad", viewDialog.servicio],
              // F-LOCATIONS FLOC.4b (D14, casuística 5): cadena única de
              // fallback — lugar del turno (nombre + dirección si tiene,
              // H2 del audit post-feature) → lugar PRINCIPAL de la
              // clínica (nombre + dirección si tiene, reemplaza la regla
              // arbitraria "primer lugar activo") → clinics.address →
              // atenuado (no es un dato faltante, es agenda sin lugar
              // asignado en un momento previo a F-LOCATIONS).
              ["Lugar", viewDialog.location_id && locationsById[viewDialog.location_id]
                ? (locationsById[viewDialog.location_id].address ? `${locationsById[viewDialog.location_id].name} — ${locationsById[viewDialog.location_id].address}` : locationsById[viewDialog.location_id].name)
                : defaultLocation
                  ? (defaultLocation.address ? `${defaultLocation.name} — ${defaultLocation.address}` : defaultLocation.name)
                  : clinicAddress
                    ? clinicAddress
                    : <span className="text-slate-400 font-normal italic">Sin lugar registrado</span>],
              ["Fecha", formatDate(viewDialog.fecha)],
              ["Hora", `${viewDialog.hora} - ${minutesToHHMM(toMinutes(viewDialog.hora) + (viewDialog.duration_minutes || 30))} hs`],
              ["Duración", `${viewDialog.duration_minutes || 30} min`],
              ["Estado", viewDialog.status],
            ].filter(([label]) => !(viewDialog.status === 'BLOCKED' && (label === 'Paciente' || label === 'Especialidad' || label === 'Lugar'))).map(([label, val]) => (
              <div key={label} className="flex justify-between py-2 border-b border-slate-50">
                <span className="type-label">{label}</span>
                <span className={`text-sm font-semibold ${label === 'Estado' ? (
                  val === 'CONFIRMADO' ? 'text-sky-600' :
                    val === 'ASISTIÓ' ? 'text-emerald-600' :
                      val === 'ATENDIDO' ? 'text-[#F56416]' :
                        val === 'FALTÓ' ? 'text-[#854D0E]' :
                          val === 'CANCELADO' ? 'text-rose-600' :
                            val === 'BLOCKED' ? 'text-slate-600' :
                              'text-slate-700'
                ) : 'text-slate-700'}`}>{val}</span>
              </div>
            ))}
            {viewDialog.status === 'BLOCKED' && viewDialog.cancellation_reason && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mt-4">
                <p className="type-meta text-slate-500 mb-1">Motivo del bloqueo</p>
                <p className="text-sm font-bold text-slate-700">{viewDialog.cancellation_reason}</p>
              </div>
            )}
            {viewDialog.status === 'CANCELADO' && viewDialog.cancellation_reason && (
              <div className="bg-rose-50 border border-rose-100 rounded-xl p-4 mt-4 animate-in fade-in">
                <p className="type-meta text-rose-500 mb-1">Motivo de cancelación</p>
                <p className="text-sm font-medium text-rose-700 leading-relaxed">{viewDialog.cancellation_reason}</p>
              </div>
            )}
          </div>
          );
        })()}
      </Dialog>

      <RescheduleDialog
        appointment={rescheduleAppt}
        open={!!rescheduleAppt}
        onClose={() => setRescheduleAppt(null)}
        onSuccess={() => {
          setRescheduleAppt(null);
          fetchTurnos();
          toast("Turno reprogramado con éxito.", "success");
        }}
      />

      <Dialog
        open={confirmingCancel !== null}
        onClose={() => { setConfirmingCancel(null); setCancellationReason(""); }}
        title="¿Confirmar Cancelación?"
        footer={
          <>
            <Button variant="outline" onClick={() => { setConfirmingCancel(null); setCancellationReason(""); }}>Volver</Button>
            <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" onClick={() => { onUpdateStatus(confirmingCancel, 'CANCELADO', cancellationReason); setConfirmingCancel(null); setCancellationReason(""); }}>Eliminar turno</Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-500">¿Estás seguro que deseas cancelar esta cita? Los cambios se reflejarán inmediatamente.</p>
          <FormField label="Motivo de Cancelación (Opcional)">
            <textarea
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-400 focus:bg-white transition-all resize-none h-24"
              placeholder="Ej. Inconveniente del paciente..."
              value={cancellationReason}
              onChange={(e) => setCancellationReason(e.target.value)}
            />
          </FormField>
        </div>
      </Dialog>

      <Dialog
        open={!!confirmingUnblock}
        onClose={() => setConfirmingUnblock(null)}
        title="¿Desbloquear este horario?"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmingUnblock(null)}>Volver</Button>
            <Button
              variant="primary"
              className="bg-sky-600 hover:bg-sky-700"
              onClick={() => { handleUnblock(confirmingUnblock.id); setConfirmingUnblock(null); }}
            >
              Desbloquear
            </Button>
          </>
        }
      >
        {confirmingUnblock && (
          <div className="space-y-4">
            <p className="text-sm text-slate-500">Se liberará este horario y quedará disponible para agendar. Esta acción no se puede deshacer.</p>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex justify-between py-1">
                <span className="type-label">Fecha</span>
                <span className="text-sm font-semibold text-slate-700">{formatDate(confirmingUnblock.fecha)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="type-label">Horario</span>
                <span className="text-sm font-semibold text-slate-700 tabular-nums">
                  {confirmingUnblock.hora} - {minutesToHHMM(toMinutes(confirmingUnblock.hora) + (confirmingUnblock.duration_minutes || 30))} hs
                </span>
              </div>
              {confirmingUnblock.cancellation_reason && (
                <div className="flex justify-between py-1 gap-4">
                  <span className="type-label shrink-0">Motivo</span>
                  <span className="text-sm font-semibold text-slate-700 text-right">{confirmingUnblock.cancellation_reason}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={rangeBlockDialog}
        onClose={() => setRangeBlockDialog(false)}
        title="Bloquear Rango de Agenda"
        footer={
          <>
            <Button variant="outline" onClick={() => setRangeBlockDialog(false)} disabled={isSubmitting}>Cancelar</Button>
            <Button variant="primary" onClick={handleRangeBlock} disabled={isSubmitting}>
              <Lock size={14} /> {isSubmitting ? "Procesando..." : "Bloquear Horarios"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Profesional">
            <Select
              placeholder="Elegir profesional..."
              options={profesionales.map(p => ({ value: p.id, label: p.full_name }))}
              value={rangeBlockForm.doctor_id}
              onChange={(e) => setRangeBlockForm({ ...rangeBlockForm, doctor_id: e.target.value })}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Fecha Inicio">
              <DatePicker value={rangeBlockForm.startDate} onChange={(val) => setRangeBlockForm({ ...rangeBlockForm, startDate: val })} />
            </FormField>
            <FormField label="Fecha Fin">
              <DatePicker value={rangeBlockForm.endDate} onChange={(val) => setRangeBlockForm({ ...rangeBlockForm, endDate: val })} />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Hora Desde">
              <TimePicker value={rangeBlockForm.startTime} onChange={(val) => setRangeBlockForm({ ...rangeBlockForm, startTime: val })} />
            </FormField>
            <FormField label="Hora Hasta">
              <TimePicker value={rangeBlockForm.endTime} onChange={(val) => setRangeBlockForm({ ...rangeBlockForm, endTime: val })} />
            </FormField>
          </div>
          <FormField label="Días de la semana">
            <div className="flex flex-wrap gap-2">
              {["0", "1", "2", "3", "4", "5", "6"].map(day => {
                const names = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
                return (
                  <label key={day} className={cn("px-3 py-1.5 rounded-lg border text-sm font-semibold cursor-pointer transition-all flex items-center gap-2", rangeBlockForm.days.includes(day) ? "bg-sky-50 border-sky-200 text-sky-700" : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50")}>
                    <input
                      type="checkbox"
                      className="hidden"
                      checked={rangeBlockForm.days.includes(day)}
                      onChange={(e) => {
                        if (e.target.checked) setRangeBlockForm({ ...rangeBlockForm, days: [...rangeBlockForm.days, day] });
                        else setRangeBlockForm({ ...rangeBlockForm, days: rangeBlockForm.days.filter(d => d !== day) });
                      }}
                    />
                    {names[day]}
                  </label>
                )
              })}
            </div>
          </FormField>
          <FormField label="Motivo del Bloqueo">
            <Input placeholder="Ej. Congreso Anual, Vacaciones..." value={rangeBlockForm.reason} onChange={(e) => setRangeBlockForm({ ...rangeBlockForm, reason: e.target.value })} />
          </FormField>
        </div>
      </Dialog>

      <Dialog
        open={overlapWarning !== null}
        onClose={() => setOverlapWarning(null)}
        title="Conflictos en Agenda"
        footer={
          <Button onClick={() => setOverlapWarning(null)} className="w-full">
            Entendido (Cancelar Bloqueo)
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-amber-800">
            <div className="shrink-0 mt-0.5">
              <span className="flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-600 font-bold text-xs">!</span>
            </div>
            <div className="text-sm">
              <p className="font-semibold mb-1">El bloqueo no puede completarse</p>
              <p>Se han encontrado {overlapWarning?.length} turnos agendados en los horarios seleccionados. Por favor, gestiona (reagenda o cancela) estos turnos antes de bloquear la agenda.</p>
            </div>
          </div>
          <div className="max-h-[200px] overflow-y-auto pr-2 space-y-2">
            {overlapWarning?.map((ow, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 border border-slate-100 rounded-xl">
                <span className="font-semibold text-slate-800 text-sm">{ow.paciente}</span>
                <span className="text-xs font-mono text-slate-500 bg-white px-2 py-1 rounded-md border border-slate-200">{ow.fecha} - {ow.hora}</span>
              </div>
            ))}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
