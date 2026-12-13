import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { ProfessionalCard } from "../components/ui/ProfessionalCard.jsx";
import { SisaVerifyButton } from "../components/SisaVerifyButton.jsx";
import { Card, Button, Input, Select, FormField, Dialog, Skeleton } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { UserPlus, UserCog, AlertTriangle, Mail, Lock, User, Phone, FileDigit, X, Plus, Ban, UserCheck } from "lucide-react";
import { PROVINCIAS_AR, ESTADOS_MATRICULA, ESPECIALIDADES } from "../lib/constants.js";
import { validateDay, hasAnyError } from "../lib/schedules";
import { doctorSchema, doctorEditSchema, doctorHealthInsurancesSchema } from "../schemas";
import { CoberturasChecklist } from "../components/CoberturasChecklist.jsx";
import { fetchDoctorHealthInsuranceIds, syncDoctorHealthInsurances } from "../lib/doctorHealthInsurances.js";
import { listLocations } from "../lib/locations.js";
import { formatDateTime } from "../lib/utils.js";

// FLOC.3 — opciones del selector de lugar por bloque. Base = lugares ACTIVOS;
// si el bloque ya trae un location_id de un lugar INACTIVO (o que ya no está
// en la lista, p.ej. falló el fetch), se agrega igual para no perder el valor
// en silencio (casuística 9, audit §9.1).
function buildLocationOptions(allLocations, currentLocationId) {
  const active = allLocations.filter((l) => l.is_active);
  const opts = [{ value: '', label: 'Sin lugar' }, ...active.map((l) => ({ value: l.id, label: l.name }))];
  if (currentLocationId && !active.some((l) => l.id === currentLocationId)) {
    const inactiveMatch = allLocations.find((l) => l.id === currentLocationId);
    opts.push(
      inactiveMatch
        ? { value: inactiveMatch.id, label: `${inactiveMatch.name} (inactivo)` }
        : { value: currentLocationId, label: 'Lugar actual (no disponible)' }
    );
  }
  return opts;
}

const EMPTY_FORM = {
  full_name: "", email: "", dni: "", phone: "", password: "",
  license_number: "", matricula_emisor: "", matricula_provincia: "", matricula_estado: "", sisa_verified: false,
  specialty: "", bio: "", health_insurance_ids: [], reservation_max_days: "",
};


export function Profesionales() {
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const { profile, adminRegisterUser, adminDisableUser, adminEnableUser, canDisableUsers } = useAuth();

  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [disableDialog, setDisableDialog] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const [editDialog, setEditDialog] = useState(null);
  const [editForm, setEditForm] = useState({
    dni: "", phone: "", email: "",
    specialty: "", licenseNumber: "",
    matriculaEmisor: "", matriculaProvincia: "", matriculaEstado: "", bio: "",
    healthInsuranceIds: [], reservationMaxDays: "",
  });
  const [editSisaInvalidated, setEditSisaInvalidated] = useState(false);
  const [editOriginalSisaVerifiedAt, setEditOriginalSisaVerifiedAt] = useState(null);
  const [editSisaChecked, setEditSisaChecked] = useState(false);

  const [scheduleDialog, setScheduleDialog] = useState(null);
  const [scheduleForm, setScheduleForm] = useState({});
  const [scheduleLocations, setScheduleLocations] = useState([]);
  const [scheduleLocationsError, setScheduleLocationsError] = useState(null);

  const DAYS_TEMPLATE = [
    { day_of_week: 1, label: "Lunes",     is_active: false, start_time: "09:00:00", end_time: "18:00:00" },
    { day_of_week: 2, label: "Martes",    is_active: false, start_time: "09:00:00", end_time: "18:00:00" },
    { day_of_week: 3, label: "Miércoles", is_active: false, start_time: "09:00:00", end_time: "18:00:00" },
    { day_of_week: 4, label: "Jueves",    is_active: false, start_time: "09:00:00", end_time: "18:00:00" },
    { day_of_week: 5, label: "Viernes",   is_active: false, start_time: "09:00:00", end_time: "18:00:00" },
  ];

  const STRING_TO_DAY = { 0: "Dom", 1: "Lun", 2: "Mar", 3: "Mie", 4: "Jue", 5: "Vie", 6: "Sab" };

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    if (!profile?.clinic_id) return;
    try {
      setLoading(true);

      const { data: doctorsData, error: docsError } = await supabase
        .from("doctors")
        .select(`
          id,
          specialty,
          license_number,
          bio,
          shift_duration,
          matricula_emisor,
          matricula_provincia,
          matricula_estado,
          sisa_verified_at,
          reservation_max_days,
          profiles!doctors_id_fkey(full_name, avatar_url, dni, phone, email, deactivated_at),
          schedules(id, doctor_id, day_of_week, start_time, end_time, slot_duration, location_id)
        `)
        .eq("clinic_id", profile.clinic_id)
        .eq("schedules.clinic_id", profile.clinic_id);

      if (docsError) throw docsError;

      const mappedDoctors = doctorsData.map((d) => {
        const full_name = d.profiles?.full_name || "Desconocido";
        const [nombre, ...apellidos] = full_name.split(" ");
        const activeSchedules = d.schedules || [];
        let dias = [], horarioInicio = "--:--", horarioFin = "--:--";

        if (activeSchedules.length > 0) {
          dias = activeSchedules.map((s) => STRING_TO_DAY[s.day_of_week]);
          horarioInicio = activeSchedules[0].start_time?.slice(0, 5) || "09:00";
          horarioFin = activeSchedules[0].end_time?.slice(0, 5) || "18:00";
        }

        return {
          id: d.id,
          nombre: nombre || full_name,
          apellido: apellidos.join(" ") || "",
          dni: d.profiles?.dni || "",
          phone: d.profiles?.phone || "",
          email: d.profiles?.email || "",
          especialidad: d.specialty,
          matricula: d.license_number,
          matriculaEmisor: d.matricula_emisor || null,
          matriculaProvincia: d.matricula_provincia || null,
          matriculaEstado: d.matricula_estado || null,
          sisaVerifiedAt: d.sisa_verified_at || null,
          reservationMaxDays: d.reservation_max_days ?? null,
          shift_duration: d.shift_duration || 30,
          bio: d.bio || "",
          avatar_url: d.profiles?.avatar_url || null,
          deactivated_at: d.profiles?.deactivated_at || null,
          dias,
          horarioInicio,
          horarioFin,
          rawSchedules: [0, 1, 2, 3, 4, 5, 6].reduce((acc, day) => {
            acc[day] = (d.schedules || [])
              .filter((s) => s.day_of_week === day)
              .sort((a, b) => a.start_time.localeCompare(b.start_time));
            return acc;
          }, {}),
        };
      });

      setDoctors(mappedDoctors);
    } catch (error) {
      toast(error.message || "Error al cargar datos", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateDoctor = async (e) => {
    e.preventDefault();

    const parsed = doctorSchema.safeParse(form);
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }

    const parsedCoberturas = doctorHealthInsurancesSchema.safeParse({
      health_insurance_ids: form.health_insurance_ids,
    });
    if (!parsedCoberturas.success) {
      toast(parsedCoberturas.error.issues[0].message, "error");
      return;
    }

    setIsSubmitting(true);
    try {
      // Paso 1: crear auth user + profile base (edge function — no hijack de sesión)
      const data = await adminRegisterUser(
        form.email,
        form.password,
        form.full_name,
        "MEDICO",
        profile.clinic_id,
      );
      if (!data?.userId) throw new Error("No se obtuvo el ID del usuario creado");
      const authUserId = data.userId;

      // Paso 2: completar campos extra del profile
      const { error: profileError } = await supabase
        .from("profiles")
        .update({
          dni: form.dni,
          phone: form.phone || null,
          clinic_id: profile.clinic_id,
        })
        .eq("id", authUserId);
      if (profileError) throw profileError;

      // Paso 3: crear fila en doctors
      const { error: doctorError } = await supabase.from("doctors").insert({
        id: authUserId,
        specialty: form.specialty,
        license_number: form.license_number,
        matricula_emisor: form.matricula_emisor,
        matricula_provincia: form.matricula_provincia,
        matricula_estado: form.matricula_estado,
        bio: form.bio || null,
        reservation_max_days: parsed.data.reservation_max_days,
        clinic_id: profile.clinic_id,
        sisa_verified_at: form.sisa_verified ? new Date().toISOString() : null,
        sisa_verified_by: form.sisa_verified ? profile.id : null,
      });
      if (doctorError) throw doctorError;

      // Paso 4: coberturas aceptadas (puente, alta = solo INSERT, doctor recién creado sin filas previas)
      if (parsedCoberturas.data.health_insurance_ids.length > 0) {
        await syncDoctorHealthInsurances(authUserId, parsedCoberturas.data.health_insurance_ids);
      }

      toast("Profesional creado correctamente", "success");
      setIsAddDialogOpen(false);
      setForm(EMPTY_FORM);
      await fetchData();
    } catch (err) {
      console.error("[PROFESIONALES] Error en alta:", err);
      toast(err.message ?? "Error al crear profesional", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDisable = (index) => setDisableDialog(doctors[index]);

  const confirmDisable = async () => {
    if (!disableDialog) return;
    try {
      setIsSubmitting(true);
      await adminDisableUser(disableDialog.id);   // id del profesional = profiles.id (PK compartida doctors.id=profiles.id)
      toast("Profesional deshabilitado", "success");
      setDisableDialog(null);
      await fetchData();
    } catch (error) {
      toast(error.message || "Error al deshabilitar", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEnable = async (index) => {
    try {
      setIsSubmitting(true);
      await adminEnableUser(doctors[index].id);
      toast("Profesional reactivado", "success");
      await fetchData();
    } catch (error) {
      toast(error.message || "Error al reactivar", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditClick = async (index) => {
    const doc = doctors[index];
    setEditDialog({ id: doc.id });
    setEditForm({
      dni: doc.dni || "",
      phone: doc.phone || "",
      email: doc.email || "",
      specialty: doc.especialidad || "",
      licenseNumber: doc.matricula || "",
      matriculaEmisor: doc.matriculaEmisor || "",
      matriculaProvincia: doc.matriculaProvincia || "",
      matriculaEstado: doc.matriculaEstado || "",
      bio: doc.bio || "",
      healthInsuranceIds: [],
      reservationMaxDays: doc.reservationMaxDays != null ? String(doc.reservationMaxDays) : "",
    });
    setEditOriginalSisaVerifiedAt(doc.sisaVerifiedAt);
    setEditSisaInvalidated(false);
    setEditSisaChecked(false);

    try {
      const ids = await fetchDoctorHealthInsuranceIds(doc.id);
      setEditForm((f) => ({ ...f, healthInsuranceIds: ids }));
    } catch (error) {
      console.error("[PROFESIONALES] Error al cargar coberturas:", error);
      toast("No se pudieron cargar las coberturas aceptadas del profesional", "error");
    }
  };

  const handleEditMatriculaChange = (field, value) => {
    setEditSisaInvalidated(true);
    setEditForm((f) => ({ ...f, [field]: value }));
  };

  const handleEditSave = async (e) => {
    e.preventDefault();

    const parsed = doctorEditSchema.safeParse({
      dni: editForm.dni,
      phone: editForm.phone || undefined,
      specialty: editForm.specialty,
      license_number: editForm.licenseNumber,
      matricula_emisor: editForm.matriculaEmisor || null,
      matricula_provincia: editForm.matriculaProvincia || null,
      matricula_estado: editForm.matriculaEstado || undefined,
      bio: editForm.bio || null,
      reservation_max_days: editForm.reservationMaxDays,
    });
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }

    const parsedCoberturas = doctorHealthInsurancesSchema.safeParse({
      health_insurance_ids: editForm.healthInsuranceIds,
    });
    if (!parsedCoberturas.success) {
      toast(parsedCoberturas.error.issues[0].message, "error");
      return;
    }

    try {
      setIsSubmitting(true);

      const { error: profileError } = await supabase
        .from("profiles").update({ dni: editForm.dni || null, phone: editForm.phone || null })
        .eq("id", editDialog.id);
      if (profileError) throw profileError;

      const doctorPayload = {
        specialty: editForm.specialty,
        license_number: editForm.licenseNumber,
        matricula_emisor: editForm.matriculaEmisor || null,
        matricula_provincia: editForm.matriculaProvincia || null,
        matricula_estado: editForm.matriculaEstado || null,
        bio: editForm.bio || null,
        reservation_max_days: parsed.data.reservation_max_days,
      };
      // D1 (T-SISA-VERIFY-BUTTON): el tilde en edición es un acto nuevo de
      // verificación y pisa cualquier invalidación; sin tilde, la invalidación
      // anula (comportamiento previo); sin tilde ni invalidación, no se tocan.
      if (editSisaChecked) {
        doctorPayload.sisa_verified_at = new Date().toISOString();
        doctorPayload.sisa_verified_by = profile.id;
      } else if (editSisaInvalidated) {
        doctorPayload.sisa_verified_at = null;
        doctorPayload.sisa_verified_by = null;
      }
      const { error: doctorError } = await supabase
        .from("doctors").update(doctorPayload)
        .eq("id", editDialog.id).eq("clinic_id", profile.clinic_id);
      if (doctorError) {
        toast("Datos personales guardados, pero hubo un error al actualizar datos de la consulta.", "warning");
        setEditDialog(null);
        await fetchData();
        return;
      }

      try {
        await syncDoctorHealthInsurances(editDialog.id, parsedCoberturas.data.health_insurance_ids);
      } catch (dhiError) {
        console.error("[PROFESIONALES] Error al sincronizar coberturas:", dhiError);
        toast("Datos guardados, pero hubo un error al actualizar las coberturas aceptadas.", "warning");
        setEditDialog(null);
        await fetchData();
        return;
      }

      toast("Datos actualizados correctamente");
      setEditDialog(null);
      await fetchData();
    } catch (error) {
      toast(error.message || "Error al actualizar profesional", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleScheduleClick = (index) => {
    const doc = doctors[index];
    setScheduleDialog(doc);
    const form = {};
    DAYS_TEMPLATE.forEach(({ day_of_week }) => {
      form[day_of_week] = (doc.rawSchedules?.[day_of_week] || []).map((b) => ({
        start_time: b.start_time?.slice(0, 5) || '09:00',
        end_time: b.end_time?.slice(0, 5) || '18:00',
        slot_duration: b.slot_duration || 30,
        location_id: b.location_id ?? null,
      }));
    });
    setScheduleForm(form);
    fetchScheduleLocations();
  };

  const fetchScheduleLocations = async () => {
    if (!profile?.clinic_id) return;
    try {
      setScheduleLocationsError(null);
      const data = await listLocations(profile.clinic_id);
      setScheduleLocations(data || []);
    } catch (err) {
      console.error('[Profesionales] listLocations:', err);
      setScheduleLocationsError('No pudimos cargar los lugares de atención.');
    }
  };

  const addBlock = (day) => {
    setScheduleForm((prev) => ({
      ...prev,
      [day]: [...(prev[day] || []), { start_time: '09:00', end_time: '13:00', slot_duration: 30, location_id: null }],
    }));
  };

  const removeBlock = (day, index) => {
    setScheduleForm((prev) => ({
      ...prev,
      [day]: prev[day].filter((_, i) => i !== index),
    }));
  };

  const updateBlock = (day, index, field, value) => {
    setScheduleForm((prev) => ({
      ...prev,
      [day]: prev[day].map((b, i) => (i === index ? { ...b, [field]: value } : b)),
    }));
  };

  const applyChip = (day, start_time, end_time) => {
    setScheduleForm((prev) => ({
      ...prev,
      [day]: [...(prev[day] || []), { start_time, end_time, slot_duration: 30, location_id: null }],
    }));
  };

  // D13 — atajo "Aplicar a todo el día": azúcar sobre updateBlock, no crea
  // un concepto "lugar por día" (el lugar sigue siendo atributo de la franja).
  const applyLocationToDay = (day, location_id) => {
    (scheduleForm[day] || []).forEach((_, idx) => updateBlock(day, idx, 'location_id', location_id));
  };

  const handleScheduleSave = async (e) => {
    e.preventDefault();
    if (hasAnyError(scheduleForm)) return;
    try {
      setIsSubmitting(true);
      const doctorId = scheduleDialog.id;

      const bloques = [];
      for (const [dayStr, blocks] of Object.entries(scheduleForm)) {
        const day = parseInt(dayStr);
        for (const block of blocks) {
          bloques.push({
            day_of_week: day,
            start_time: block.start_time,
            end_time: block.end_time,
            slot_duration: block.slot_duration,
            location_id: block.location_id || null,
            is_active: true,
          });
        }
      }

      const { error } = await supabase.rpc("guardar_agenda_medico", {
        p_doctor_id: doctorId,
        p_bloques: bloques,
      });
      if (error) {
        console.error("guardar_agenda_medico:", error);
        toast("Error al actualizar agenda", "error");
        return;
      }

      toast("Agenda configurada con éxito", "success");
      setScheduleDialog(null);
      await fetchData();
    } catch (error) {
      toast(error.message || "Error al actualizar agenda", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const sisaCheckboxDisabled =
    !form.license_number ||
    !form.matricula_emisor ||
    !form.matricula_provincia ||
    !form.matricula_estado;

  // D2 (T-SISA-VERIFY-BUTTON): misma condición que el alta, sobre el form de edición.
  const editSisaCheckboxDisabled =
    !editForm.licenseNumber ||
    !editForm.matriculaEmisor ||
    !editForm.matriculaProvincia ||
    !editForm.matriculaEstado;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Cuerpo médico</h2>
          <p className="text-sm text-slate-500">Gestioná los profesionales y sus especialidades.</p>
        </div>
        <Button
          onClick={() => setIsAddDialogOpen(true)}
          className="px-4 py-2 bg-sky-600 text-white rounded-xl hover:bg-sky-700 transition-colors h-12"
        >
          <UserPlus size={18} /> Nuevo profesional
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
        {loading ? (
          [...Array(4)].map((_, i) => (
            <Card key={i} className="p-6 h-[280px] flex flex-col justify-between">
              <div className="flex items-center gap-4">
                <Skeleton className="w-14 h-14 rounded-2xl" />
                <div className="space-y-2 flex-1">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-4 w-16" />
                </div>
              </div>
              <Skeleton className="h-12 w-full mt-4" />
              <Skeleton className="h-8 w-full mt-4" />
            </Card>
          ))
        ) : doctors.length === 0 ? (
          <div className="col-span-full py-20 text-center bg-slate-50/50 rounded-3xl border border-dashed border-slate-200">
            <UserCog size={48} className="mx-auto text-slate-200 mb-4" />
            <p className="text-slate-400 font-medium">No hay médicos registrados en el sistema.</p>
            <Button variant="ghost" className="mt-2 text-sky-600" onClick={() => setIsAddDialogOpen(true)}>
              Registrar el primer profesional
            </Button>
          </div>
        ) : (
          doctors.map((doc, i) => (
            <ProfessionalCard
              key={doc.id}
              profesional={doc}
              index={i}
              onEdit={handleEditClick}
              onDisable={handleDisable}
              onEnable={handleEnable}
              canDisableUsers={canDisableUsers}
              onSchedule={handleScheduleClick}
            />
          ))
        )}
      </div>

      {/* ── Add Doctor Dialog ── */}
      <Dialog
        open={isAddDialogOpen}
        onClose={() => !isSubmitting && setIsAddDialogOpen(false)}
        title="Nuevo profesional"
      >
        <form onSubmit={handleCreateDoctor} className="space-y-6">

          {/* Sección 1 — Datos personales */}
          <div className="space-y-4">
            <p className="type-section">Datos personales</p>

            <FormField label="Nombre completo">
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="Ej. Dra. Ana López"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                />
              </div>
            </FormField>

            <div className="grid md:grid-cols-2 gap-4">
              <FormField label="Correo electrónico">
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    type="email"
                    placeholder="ana.lopez@clinica.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </div>
              </FormField>

              <FormField label="Contraseña temporal">
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    type="password"
                    placeholder="Mínimo 8 caracteres"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </div>
              </FormField>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <FormField label="DNI">
                <div className="relative">
                  <FileDigit className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    placeholder="Sin puntos"
                    value={form.dni}
                    onChange={(e) => setForm({ ...form, dni: e.target.value.replace(/\D/g, "") })}
                  />
                </div>
              </FormField>

              <FormField label="Teléfono (opcional)">
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    placeholder="+54 9 11..."
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </div>
              </FormField>
            </div>
          </div>

          {/* Sección 2 — Matrícula profesional */}
          <div className="space-y-4">
            <p className="type-section">Matrícula profesional</p>

            <div className="flex items-end gap-2">
              <FormField label="Matrícula (MN/MP)" className="flex-1">
                <Input
                  placeholder="Ej. MP 123456"
                  value={form.license_number}
                  onChange={(e) => setForm({ ...form, license_number: e.target.value })}
                />
              </FormField>
              <SisaVerifyButton dni={form.dni} disabled={!form.dni} />
            </div>

            <FormField label="Entidad emisora">
              <Input
                placeholder='Ej. Colegio de Médicos — Segunda Circunscripción'
                value={form.matricula_emisor}
                onChange={(e) => setForm({ ...form, matricula_emisor: e.target.value })}
              />
            </FormField>

            <div className="grid md:grid-cols-2 gap-4">
              <FormField label="Provincia de habilitación">
                <Select
                  value={form.matricula_provincia}
                  onChange={(e) => setForm({ ...form, matricula_provincia: e.target.value })}
                >
                  <option value="" disabled>Seleccionar provincia...</option>
                  {PROVINCIAS_AR.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Estado de la matrícula">
                <Select
                  value={form.matricula_estado}
                  onChange={(e) => setForm({ ...form, matricula_estado: e.target.value })}
                >
                  <option value="" disabled>Seleccionar estado...</option>
                  {ESTADOS_MATRICULA.map((e) => (
                    <option key={e.value} value={e.value}>{e.label}</option>
                  ))}
                </Select>
              </FormField>
            </div>

            <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${sisaCheckboxDisabled ? "opacity-50 cursor-not-allowed bg-slate-50 border-slate-100" : "bg-sky-50 border-sky-100 hover:bg-sky-100"}`}>
              <input
                type="checkbox"
                className="mt-0.5 accent-sky-600"
                checked={form.sisa_verified}
                disabled={sisaCheckboxDisabled}
                onChange={(e) => setForm({ ...form, sisa_verified: e.target.checked })}
              />
              <span className="type-value text-slate-700 leading-snug">
                Confirmo que verifiqué la matrícula contra REFEPS y los datos coinciden
              </span>
            </label>
          </div>

          {/* Sección 3 — Datos de la consulta */}
          <div className="space-y-4">
            <p className="type-section">Datos de la consulta</p>

            <FormField label="Especialidad">
              <Select
                value={form.specialty}
                onChange={(e) => setForm({ ...form, specialty: e.target.value })}
              >
                <option value="" disabled>Seleccionar especialidad...</option>
                {ESPECIALIDADES.map((esp) => (
                  <option key={esp} value={esp}>{esp}</option>
                ))}
              </Select>
            </FormField>

            <FormField label="Anticipación máxima de reserva (días, opcional)">
              <Input
                type="number"
                min="0"
                placeholder="Sin límite"
                value={form.reservation_max_days}
                onChange={(e) => setForm({ ...form, reservation_max_days: e.target.value })}
              />
              <p className="text-xs text-slate-400 mt-1">
                Cuántos días hacia adelante puede reservar un paciente con este profesional. Vacío = sin límite.
              </p>
            </FormField>

            <FormField label="Presentación (opcional)">
              <textarea
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-sky-500 resize-none"
                rows={3}
                placeholder="Breve descripción del profesional..."
                value={form.bio}
                onChange={(e) => setForm({ ...form, bio: e.target.value })}
              />
            </FormField>

            <FormField label="Coberturas aceptadas (opcional)">
              <CoberturasChecklist
                value={form.health_insurance_ids}
                onChange={(ids) => setForm({ ...form, health_insurance_ids: ids })}
              />
            </FormField>
          </div>

          <Button variant="primary" className="w-full" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Creando profesional..." : "Crear profesional"}
          </Button>
        </form>
      </Dialog>

      {/* ── Edit Doctor Dialog ── */}
      <Dialog
        open={!!editDialog}
        onClose={() => !isSubmitting && setEditDialog(null)}
        title="Editar ficha del profesional"
      >
        <form onSubmit={handleEditSave} className="space-y-6">

          {editSisaInvalidated && editOriginalSisaVerifiedAt && !editSisaChecked && (
            <div className="flex gap-3 p-3 bg-amber-50 border border-amber-100 rounded-xl text-amber-800 type-meta">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>Modificaste campos de matrícula. La verificación REFEPS previa quedará anulada al guardar.</span>
            </div>
          )}

          <div className="space-y-4">
            <p className="type-section">Datos personales</p>

            <div className="grid md:grid-cols-2 gap-4">
              <FormField label="DNI">
                <Input
                  placeholder="Ej. 30123456"
                  value={editForm.dni}
                  onChange={(e) => setEditForm({ ...editForm, dni: e.target.value.replace(/\D/g, "") })}
                />
              </FormField>

              <FormField label="Teléfono">
                <Input
                  placeholder="Ej. +54 9 351 123-4567"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                />
              </FormField>
            </div>

            <FormField label="Correo electrónico">
              <Input
                type="email"
                value={editForm.email}
                readOnly
                className="bg-slate-50 text-slate-400 cursor-not-allowed"
                title="El correo se gestiona desde el panel de autenticación"
              />
              <p className="text-xs text-slate-400 mt-1">El correo no puede modificarse desde aquí.</p>
            </FormField>
          </div>

          <div className="space-y-4">
            <p className="type-section">Datos de la consulta</p>

            <FormField label="Especialidad">
              <Select
                value={editForm.specialty}
                onChange={(e) => setEditForm({ ...editForm, specialty: e.target.value })}
                required
              >
                <option value="" disabled>Seleccionar especialidad...</option>
                {ESPECIALIDADES.map((esp) => (
                  <option key={esp} value={esp}>{esp}</option>
                ))}
              </Select>
            </FormField>

            <FormField label="Anticipación máxima de reserva (días, opcional)">
              <Input
                type="number"
                min="0"
                placeholder="Sin límite"
                value={editForm.reservationMaxDays}
                onChange={(e) => setEditForm({ ...editForm, reservationMaxDays: e.target.value })}
              />
              <p className="text-xs text-slate-400 mt-1">
                Cuántos días hacia adelante puede reservar un paciente con este profesional. Vacío = sin límite.
              </p>
            </FormField>

            <FormField label="Presentación (opcional)">
              <Input
                placeholder="Breve descripción..."
                value={editForm.bio}
                onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
              />
            </FormField>

            <FormField label="Coberturas aceptadas (opcional)">
              <CoberturasChecklist
                value={editForm.healthInsuranceIds}
                onChange={(ids) => setEditForm({ ...editForm, healthInsuranceIds: ids })}
              />
            </FormField>
          </div>

          <div className="space-y-4">
            <p className="type-section">Matrícula profesional</p>

            {editOriginalSisaVerifiedAt && (
              <p className="type-meta text-emerald-700">
                ✔ Verificada el {formatDateTime(editOriginalSisaVerifiedAt, { withTime: false })}
              </p>
            )}

            <div className="flex items-end gap-2">
              <FormField label="Matrícula (MN/MP)" className="flex-1">
                <Input
                  placeholder="Ej. MP 123456"
                  value={editForm.licenseNumber}
                  onChange={(e) => handleEditMatriculaChange("licenseNumber", e.target.value)}
                  required
                />
              </FormField>
              <SisaVerifyButton dni={editForm.dni} disabled={!editForm.dni} />
            </div>

            <FormField label="Entidad emisora">
              <Input
                placeholder='Ej. Colegio de Médicos — Segunda Circunscripción'
                value={editForm.matriculaEmisor}
                onChange={(e) => handleEditMatriculaChange("matriculaEmisor", e.target.value)}
              />
            </FormField>

            <div className="grid md:grid-cols-2 gap-4">
              <FormField label="Provincia de habilitación">
                <Select
                  value={editForm.matriculaProvincia}
                  onChange={(e) => handleEditMatriculaChange("matriculaProvincia", e.target.value)}
                >
                  <option value="">Sin especificar</option>
                  {PROVINCIAS_AR.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Estado de la matrícula">
                <Select
                  value={editForm.matriculaEstado}
                  onChange={(e) => handleEditMatriculaChange("matriculaEstado", e.target.value)}
                >
                  <option value="">Sin especificar</option>
                  {ESTADOS_MATRICULA.map((e) => (
                    <option key={e.value} value={e.value}>{e.label}</option>
                  ))}
                </Select>
              </FormField>
            </div>

            <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${editSisaCheckboxDisabled ? "opacity-50 cursor-not-allowed bg-slate-50 border-slate-100" : "bg-sky-50 border-sky-100 hover:bg-sky-100"}`}>
              <input
                type="checkbox"
                className="mt-0.5 accent-sky-600"
                checked={editSisaChecked}
                disabled={editSisaCheckboxDisabled}
                onChange={(e) => setEditSisaChecked(e.target.checked)}
              />
              <span className="type-value text-slate-700 leading-snug">
                Confirmo que verifiqué la matrícula contra REFEPS y los datos coinciden
              </span>
            </label>
          </div>

          <Button variant="primary" className="w-full" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Guardando cambios..." : "Guardar cambios"}
          </Button>
        </form>
      </Dialog>

      {/* ── Disable Confirmation Dialog ── */}
      <Dialog open={!!disableDialog} onClose={() => !isSubmitting && setDisableDialog(null)} title="Deshabilitar profesional">
        <div className="space-y-6">
          <div className="flex gap-4 items-start p-4 bg-amber-50 text-amber-800 rounded-xl border border-amber-100">
            <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size={20} />
            <div>
              <p className="font-bold">¿Deshabilitar al Dr. {disableDialog?.nombre} {disableDialog?.apellido}?</p>
              <p className="text-sm mt-1">El profesional no podrá iniciar sesión. Sus consultas y registros se conservan, y podés reactivarlo cuando quieras.</p>
            </div>
          </div>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" onClick={() => setDisableDialog(null)} disabled={isSubmitting}>Cancelar</Button>
            <button className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-medium transition-colors disabled:opacity-50"
              onClick={confirmDisable} disabled={isSubmitting}>
              {isSubmitting ? "Deshabilitando..." : "Sí, deshabilitar"}
            </button>
          </div>
        </div>
      </Dialog>

      {/* ── Schedule Dialog ── */}
      <Dialog
        open={!!scheduleDialog}
        onClose={() => !isSubmitting && setScheduleDialog(null)}
        title={`Agenda — ${scheduleDialog?.nombre} ${scheduleDialog?.apellido}`}
      >
        <form onSubmit={handleScheduleSave}>
          {scheduleLocationsError && (
            <div className="flex items-center gap-2 p-2 mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 type-meta">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{scheduleLocationsError} Podés seguir editando horarios; el lugar por bloque no está disponible.</span>
            </div>
          )}
          <div className="space-y-3">
            {DAYS_TEMPLATE.map((t) => {
              const blocks = scheduleForm[t.day_of_week] || [];
              const blockErrors = validateDay(blocks);
              return (
                <div key={t.day_of_week} className="rounded-xl border border-slate-100 overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2 flex items-center justify-between border-b border-slate-100">
                    <span className="text-sm font-semibold text-slate-700">{t.label}</span>
                    <span className="type-meta">
                      {blocks.length === 0 ? 'Sin atención' : `${blocks.length} bloque${blocks.length > 1 ? 's' : ''}`}
                    </span>
                  </div>
                  <div className="p-3 space-y-2">
                    {blocks.length === 0 && (
                      <p className="type-meta text-slate-400 py-1">Sin atención este día</p>
                    )}
                    {blocks.map((block, bIdx) => (
                      <div key={bIdx} className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="type-meta font-semibold text-slate-500">Bloque {bIdx + 1}</span>
                          <button
                            type="button"
                            onClick={() => removeBlock(t.day_of_week, bIdx)}
                            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                            aria-label="Eliminar bloque"
                          >
                            <X size={13} />
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
                            type="time"
                            className="py-1.5 px-3 text-sm flex-1 bg-white"
                            value={block.start_time}
                            onChange={(e) => updateBlock(t.day_of_week, bIdx, 'start_time', e.target.value)}
                          />
                          <span className="type-meta shrink-0">a</span>
                          <Input
                            type="time"
                            className="py-1.5 px-3 text-sm flex-1 bg-white"
                            value={block.end_time}
                            onChange={(e) => updateBlock(t.day_of_week, bIdx, 'end_time', e.target.value)}
                          />
                          <div className="w-40 shrink-0">
                            <Select
                              centered
                              value={block.slot_duration}
                              onChange={(e) => updateBlock(t.day_of_week, bIdx, 'slot_duration', Number(e.target.value))}
                            >
                              {[15, 20, 30, 45, 60].map((m) => (
                                <option key={m} value={m}>{m} min</option>
                              ))}
                            </Select>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="flex-1 min-w-[160px]">
                            <Select
                              value={block.location_id ?? ''}
                              onChange={(e) => updateBlock(t.day_of_week, bIdx, 'location_id', e.target.value || null)}
                              options={buildLocationOptions(scheduleLocations, block.location_id)}
                            />
                          </div>
                          {blocks.length > 1 && (
                            <button
                              type="button"
                              onClick={() => applyLocationToDay(t.day_of_week, block.location_id ?? null)}
                              className="text-xs font-medium text-slate-500 hover:text-sky-600 underline underline-offset-2 transition-colors shrink-0"
                            >
                              Aplicar a todo el día
                            </button>
                          )}
                        </div>
                        {blockErrors[bIdx] && (
                          <p className="text-rose-500 text-xs mt-1">{blockErrors[bIdx]}</p>
                        )}
                      </div>
                    ))}
                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <button
                        type="button"
                        onClick={() => applyChip(t.day_of_week, '08:00', '13:00')}
                        className="text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2.5 py-1 rounded-full transition-colors"
                      >
                        Mañana (08–13)
                      </button>
                      <button
                        type="button"
                        onClick={() => applyChip(t.day_of_week, '16:00', '20:00')}
                        className="text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2.5 py-1 rounded-full transition-colors"
                      >
                        Tarde (16–20)
                      </button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => addBlock(t.day_of_week)}
                      >
                        <Plus size={12} /> Agregar bloque
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end mt-6">
            <Button variant="primary" type="submit" className="w-full sm:w-auto" disabled={isSubmitting || hasAnyError(scheduleForm)}>
              {isSubmitting ? "Guardando..." : "Guardar agenda"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
