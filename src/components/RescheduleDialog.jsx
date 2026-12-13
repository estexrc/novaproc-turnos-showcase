import { useEffect, useState } from "react";
import { Clock, MapPin } from "lucide-react";
import { Dialog, Button, FormField, DatePicker } from "./ui/index.jsx";
import { generateAvailableSlots } from "../lib/slots.js";
import { listLocations } from "../lib/locations.js";
import { fetchDoctorSchedules } from "../lib/schedules.js";
import { supabase } from "../lib/supabase.js";
import { useAuth } from "../context/AuthContext.jsx";
import { rescheduleSchema } from "../schemas";
import { formatDate } from "../lib/utils.js";

// Diálogo compartido de reprogramación (D5, F-RESCHED-STAFF FRS.1). UPDATE
// in-place calcado del portal paciente (Reservar.jsx ~402-408): jamás incluye
// patient_id ni doctor_id en el payload.
export function RescheduleDialog({ appointment, open, onClose, onSuccess }) {
  const { profile } = useAuth();
  const [selectedDate, setSelectedDate] = useState("");
  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [locationsById, setLocationsById] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [updateError, setUpdateError] = useState(null);
  const [workingDays, setWorkingDays] = useState([]);
  const [daysError, setDaysError] = useState(false);

  useEffect(() => {
    if (!open || !appointment) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedDate(appointment.fecha || "");
    setSelectedSlot(null);
    setUpdateError(null);
  }, [open, appointment]);

  useEffect(() => {
    if (!open || !profile?.clinic_id) return;
    listLocations(profile.clinic_id)
      .then(locs => setLocationsById(Object.fromEntries((locs || []).map(l => [l.id, l]))))
      .catch(err => console.error("Error cargando lugares de atención:", err));
  }, [open, profile?.clinic_id]);

  const loadWorkingDays = async () => {
    if (!appointment?.doctor_id) return;
    setDaysError(false);
    try {
      const schedules = await fetchDoctorSchedules(appointment.doctor_id);
      setWorkingDays([...new Set(schedules.map(s => s.day_of_week))]);
    } catch (err) {
      console.error("Error cargando días de atención:", err);
      setDaysError(true);
    }
  };

  useEffect(() => {
    if (!open || !appointment?.doctor_id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadWorkingDays();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appointment?.doctor_id]);

  const loadSlots = async (dateStr) => {
    if (!dateStr || !appointment?.doctor_id || !profile?.clinic_id) return;
    try {
      setLoadingSlots(true);
      setSlotsError(false);
      setSelectedSlot(null);
      const result = await generateAvailableSlots(
        appointment.doctor_id, dateStr, profile.clinic_id, appointment.duration_minutes ?? null, null
      );
      setSlots(result || []);
    } catch (err) {
      console.error("Error cargando horarios disponibles:", err);
      setSlots([]);
      setSlotsError(true);
    } finally {
      setLoadingSlots(false);
    }
  };

  useEffect(() => {
    if (!open || !selectedDate) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSlots(selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedDate, appointment?.doctor_id]);

  const resolveLocationDisplay = (locationId) => {
    if (locationId && locationsById[locationId]) {
      const loc = locationsById[locationId];
      return loc.address ? `${loc.name} — ${loc.address}` : loc.name;
    }
    return "Sin lugar asignado";
  };

  const handleConfirm = async () => {
    if (!selectedSlot) return;
    setSubmitting(true);
    setUpdateError(null);
    try {
      const payload = {
        appointment_date: selectedDate,
        start_time: selectedSlot.time,
        status: "CONFIRMADO",
        duration_minutes: appointment.duration_minutes,
        location_id: selectedSlot.location_id,
      };
      const parsed = rescheduleSchema.safeParse(payload);
      if (!parsed.success) {
        setUpdateError(parsed.error.issues[0].message);
        return;
      }
      const { data, error } = await supabase
        .from("appointments")
        .update(payload)
        .eq("id", appointment.id);
      if (error) throw error;
      void data;
      onSuccess?.();
    } catch (err) {
      console.error("Error reprogramando turno:", err);
      if (err?.code === "23P01" || err?.code === "23505") {
        setUpdateError("El horario elegido acaba de ocuparse. Elegí otro horario disponible.");
        setSelectedSlot(null);
        loadSlots(selectedDate);
      } else {
        setUpdateError("Hubo un error al reprogramar el turno. Reintentá.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !appointment) return null;

  return (
    <Dialog open={open} onClose={onClose} title="Reprogramar Turno">
        <div className="space-y-4">
          <FormField label="Nueva fecha">
            {daysError ? (
              <div className="py-6 text-center bg-rose-50 rounded-2xl border border-rose-100">
                <p className="text-xs font-bold text-rose-600 mb-3">No se pudieron cargar los días de atención.</p>
                <Button variant="outline" className="h-9 px-5 text-xs" onClick={loadWorkingDays}>
                  Reintentar
                </Button>
              </div>
            ) : (
              <DatePicker
                value={selectedDate}
                onChange={(val) => setSelectedDate(val)}
                blockPast={true}
                workingDays={workingDays}
                placeholder="Seleccionar fecha"
              />
            )}
          </FormField>

          <FormField label="Horarios disponibles">
            {loadingSlots ? (
              <div className="py-8 text-center">
                <div className="animate-spin w-6 h-6 border-4 border-sky-500 border-t-transparent rounded-full mx-auto" />
              </div>
            ) : slotsError ? (
              <div className="py-6 text-center bg-rose-50 rounded-2xl border border-rose-100">
                <p className="text-xs font-bold text-rose-600 mb-3">No se pudieron cargar los horarios.</p>
                <Button variant="outline" className="h-9 px-5 text-xs" onClick={() => loadSlots(selectedDate)}>
                  Reintentar
                </Button>
              </div>
            ) : slots.length === 0 ? (
              <div className="py-8 text-center bg-amber-50 rounded-2xl border border-dashed border-amber-200">
                <p className="text-xs font-bold text-amber-600">No hay horarios disponibles para esta fecha.</p>
                <p className="type-meta text-amber-500 mt-1">Probá con otra fecha.</p>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2 max-h-[200px] overflow-y-auto pr-2 no-scrollbar">
                {slots.map(s => (
                  <button
                    key={s.time}
                    type="button"
                    onClick={() => setSelectedSlot(s)}
                    className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${selectedSlot?.time === s.time ? 'gradient-brand text-white border-sky-400 shadow-md transform -translate-y-0.5' : 'bg-white text-slate-600 border-slate-100 hover:border-sky-200'}`}
                  >
                    {s.time}
                  </button>
                ))}
              </div>
            )}
          </FormField>

          {updateError && (
            <div className="bg-rose-50 border border-rose-100 rounded-xl p-3">
              <p className="text-xs font-bold text-rose-600">{updateError}</p>
            </div>
          )}

          {selectedSlot && (
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 space-y-2">
              <p className="type-meta mb-1">Resumen de la reprogramación</p>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <Clock size={14} className="text-sky-500" />
                {formatDate(selectedDate)} — {selectedSlot.time} hs
              </div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <MapPin size={14} className="text-sky-500" />
                {resolveLocationDisplay(selectedSlot.location_id)}
              </div>
              <Button
                variant="primary"
                className="w-full h-11 mt-2"
                disabled={submitting}
                onClick={handleConfirm}
              >
                {submitting ? "Confirmando..." : "Confirmar reprogramación"}
              </Button>
            </div>
          )}
        </div>
    </Dialog>
  );
}
