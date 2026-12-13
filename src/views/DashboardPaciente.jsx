import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase.js";
import { listLocations } from "../lib/locations.js";
import { useAuth } from "../context/AuthContext.jsx";
import { Card, Button, Badge, Input, FormField, Select, DatePicker, StateView, Dialog } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { cn, formatDate, formatDateLocal as toLocalDateStr, canModifyAppointment } from "../lib/utils.js";
import { patientSelfSchema } from "../schemas/patient.js";
import {
  CalendarDays, User, Phone, MapPin,
  ShieldCheck, Clock, Settings, Upload, 
  CalendarPlus, LayoutDashboard, Pencil, X,
  KeyRound, Eye, EyeOff, Lock
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { LegalDialog } from "../components/LegalDialog";

const ESTADO_LABELS = {
  CONFIRMADO: 'Confirmado',
  PENDIENTE: 'Pendiente de confirmación',
  ASISTIÓ: 'En curso',
  ATENDIDO: 'Atendido',
  CANCELADO: 'Cancelado',
  FALTÓ: 'No asististe',
};

// Coerciona null/undefined → "" SOLO para la entrada del safeParse (no toca
// estado ni write). Un obligatorio en null dispara así el mensaje custom de
// min(1) ("X requerido") en vez del error de tipo de Zod.
const coerceNullToEmpty = (obj) => {
  const out = {};
  for (const k of Object.keys(obj)) out[k] = obj[k] == null ? "" : obj[k];
  return out;
};

// T-AVATAR-LIMITS: redimensiona al lado mayor <= 512px (sin agrandar) y
// reencodea a JPEG calidad 0.8 antes de subir. createImageBitmap rechaza
// formatos no soportados por el browser (ej. HEIC en Chrome) — se traduce
// a un mensaje accionable en vez de propagar el error crudo.
async function compressImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No se pudo procesar la imagen, probá con JPG o PNG");
  }
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const targetWidth = Math.round(bitmap.width * scale);
    const targetHeight = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("No se pudo procesar la imagen, probá con JPG o PNG"))),
        "image/jpeg",
        0.8,
      );
    });
    return blob;
  } finally {
    bitmap.close();
  }
}

export function DashboardPaciente({ view = "turnos" }) {
  const { profile, logout, fetchProfile } = useAuth();
  const [upcomingAppointments, setUpcomingAppointments] = useState([]);
  const [historyAppointments, setHistoryAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState(false);
  const [obrasSociales, setObrasSociales] = useState([]);
  const [isEditing, setIsEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);
  const [confirmCancelId, setConfirmCancelId] = useState(null);
  const [activeTab, setActiveTab] = useState('proximos');
  const navigate = useNavigate();

  // F-LOCATIONS FLOC.5 (D14): lugares de la clínica (id → row) + dirección de la
  // clínica, para resolver el nombre de "Lugar" en la card de turno sin fetch por
  // turno — mismo patrón que Calendario.jsx/Reservar.jsx (listLocations 1 vez).
  const [locationsById, setLocationsById] = useState({});
  const [clinicAddress, setClinicAddress] = useState(null);

  // Security form state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [profileErrors, setProfileErrors] = useState({});

  const [profileForm, setProfileForm] = useState({
    full_name: "", phone: "+54 9 ", address: "", coverage: "", dni: "", 
    birth_date: "", email: "", biological_sex: "", gender: "", 
    ocupacion: "", plan_obra_social: "", numero_afiliado: "", emergency_contact: "", nhc: "",
    health_insurance_id: ""
  });

  useEffect(() => {
    fetchObrasSociales();
  }, []);

  // F-LOCATIONS FLOC.5 (D14): 1 fetch por clínica (no por turno). Reusa
  // src/lib/locations.js (listLocations), igual que Calendario.jsx/Reservar.jsx.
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

  // D14: cadena única de fallback — lugar del turno → lugar principal de la
  // clínica → clinics.address → atenuado. Misma cadena que el modal de detalle
  // de Calendario.jsx y el modal de revisión de Reservar.jsx.
  function resolveLocationDisplay(locationId) {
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
  }

  const fetchObrasSociales = async () => {
    try {
      const { data, error } = await supabase
        .from('health_insurances')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (error) throw error;
      setObrasSociales(data || []);
    } catch (err) {
      console.error("Error fetching health insurances:", err);
    }
  };

  useEffect(() => {
    if (profile && !isEditing) {
      const coverageValue = profile.obra_social || "";
      setProfileForm({
        full_name: profile.full_name || "",
        phone: profile.phone || "+54 9 ",
        address: profile.address || "",
        coverage: coverageValue,
        dni: profile.dni || "",
        birth_date: profile.birth_date || "",
        email: profile.email || "",
        biological_sex: profile.biological_sex || "",
        gender: profile.gender || "",
        ocupacion: profile.ocupacion || "",
        plan_obra_social: profile.plan_obra_social || "",
        numero_afiliado: profile.numero_afiliado || "",
        emergency_contact: profile.emergency_contact || "",
        nhc: profile.nhc || "",
        health_insurance_id: profile.health_insurance_id || ""
      });
      fetchUpcomingAppointments();
      fetchHistoryAppointments();
    }
  }, [profile, isEditing]);

  async function fetchUpcomingAppointments() {
    try {
      setLoading(true);
      setError(false);
      // Acotamos el dataset server-side: solo lo NO-cancelado desde hoy (AR, Bug #36).
      // El cancelado que el paciente aún no vio (patient_acknowledged=false) pasa SIN tope de
      // fecha, para no perder el aviso de cancelación aunque la fecha ya sea pasada.
      // appointment_date es DATE → comparamos contra el string de fecha (no ISO timestamp).
      const inicioHoy = toLocalDateStr(new Date());
      const { data, error } = await supabase
        .from('appointments')
        .select('*, doctors(*, profile:profiles!doctors_id_fkey(full_name))')
        .eq('patient_id', profile.id)
        .in('status', ['PENDIENTE', 'CONFIRMADO', 'CANCELADO', 'ASISTIÓ'])
        .or(`and(status.neq.CANCELADO,appointment_date.gte.${inicioHoy}),and(status.eq.CANCELADO,patient_acknowledged.eq.false)`)
        .order('appointment_date', { ascending: true })
        .order('start_time', { ascending: true });

      if (error) throw error;

      const now = new Date();
      const filtered = (data || []).filter(appt => {
        const apptTime = new Date(`${appt.appointment_date}T${appt.start_time}`);
        const isCancelledUnseen = appt.status === 'CANCELADO' && !appt.patient_acknowledged;
        const isInProgress = appt.status === 'ASISTIÓ';
        return (appt.status !== 'CANCELADO' && apptTime >= now) || isCancelledUnseen || isInProgress;
      });

      setUpcomingAppointments(filtered);
    } catch (err) {
      console.error("Error fetching upcoming appointments:", err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  async function fetchHistoryAppointments() {
    try {
      setHistoryLoading(true);
      setError(false);
      const { data, error } = await supabase
        .from('appointments')
        .select('*, doctors(*, profile:profiles!doctors_id_fkey(full_name))')
        .eq('patient_id', profile.id)
        .in('status', ['ATENDIDO', 'FALTÓ', 'CANCELADO'])
        .order('appointment_date', { ascending: false })
        .order('start_time', { ascending: false })
        .limit(20);

      if (error) throw error;

      const history = (data || []).filter(appt => {
        if (appt.status === 'CANCELADO') return appt.patient_acknowledged;
        return true;
      });

      setHistoryAppointments(history);
    } catch (err) {
      console.error("Error fetching history appointments:", err);
      setError(true);
    } finally {
      setHistoryLoading(false);
    }
  }

  // Abre el modal de confirmación (patrón TU7 Turnos.jsx). La acción real
  // de cancelación se ejecuta en confirmCancel() al confirmar en el modal.
  function handleCancel(apptId) {
    setConfirmCancelId(apptId);
  }

  async function confirmCancel() {
    const apptId = confirmCancelId;
    if (!apptId) return;
    try {
      setCancellingId(apptId);
      const { error } = await supabase
        .from('appointments')
        .update({ status: 'CANCELADO', patient_acknowledged: true })
        .eq('id', apptId);
      if (error) throw error;
      toast('Turno cancelado correctamente.', 'success');
      fetchUpcomingAppointments();
      fetchHistoryAppointments();
    } catch (err) {
      toast('Error al cancelar el turno.', 'error');
    } finally {
      setCancellingId(null);
      setConfirmCancelId(null);
    }
  }

  async function handleAcknowledgeCancel(apptId) {
    try {
      setCancellingId(apptId);
      const { error } = await supabase
        .from('appointments')
        .update({ patient_acknowledged: true })
        .eq('id', apptId);
      if (error) throw error;
      toast('Notificación confirmada.', 'success');
      fetchUpcomingAppointments();
      fetchHistoryAppointments();
    } catch (err) {
      toast('Error al mover turno.', 'error');
    } finally {
      setCancellingId(null);
    }
  }

  async function handleProfileUpdate(e) {
    e.preventDefault();

    // Validación Zod (patrón AJ3): reemplaza el check de presencia-only previo.
    // `coverage` (state key de PA12) se mapea a `obra_social` del schema.
    // coerceNullToEmpty: defensa por si algún campo llega null → mensaje custom.
    const result = patientSelfSchema.safeParse(coerceNullToEmpty({
      full_name: profileForm.full_name,
      dni: profileForm.dni,
      birth_date: profileForm.birth_date,
      biological_sex: profileForm.biological_sex,
      phone: profileForm.phone,
      email: profileForm.email,
      health_insurance_id: profileForm.health_insurance_id,
      plan_obra_social: profileForm.plan_obra_social,
      numero_afiliado: profileForm.numero_afiliado,
      obra_social: profileForm.coverage,
    }));
    if (!result.success) {
      const errors = {};
      result.error.issues.forEach((i) => { if (i.path[0] != null) errors[i.path[0]] = i.message; });
      setProfileErrors(errors);
      return;
    }
    setProfileErrors({});
    const data = result.data; // ya normalizado por el transform ("" → null)

    try {
      const birthDate = data.birth_date ? data.birth_date.split('T')[0] : null;

      // Columnas que viven en profiles post-F01. Los campos que PA12 no edita
      // (address, gender) se round-trippean desde profileForm como antes.
      const profilesUpdate = {
        full_name: data.full_name,
        dni: data.dni,
        phone: data.phone,
        address: profileForm.address || null,
        email: data.email,
        biological_sex: data.biological_sex,
        gender: profileForm.gender || null,
        health_insurance_id: data.health_insurance_id, // "" → null vía transform
        birth_date: birthDate,
      };

      // Columnas que viven en patients post-F01. ocupacion/nhc/emergency_contact
      // no los edita el paciente: se round-trippean desde profileForm.
      const patientsUpdate = {
        ocupacion: profileForm.ocupacion || null,
        plan_obra_social: data.plan_obra_social,
        obra_social: data.obra_social,
        numero_afiliado: data.numero_afiliado,
        nhc: profileForm.nhc || null,
        emergency_contact: profileForm.emergency_contact || null,
      };

      const filterColumn = profile.user_id ? 'user_id' : 'id';
      const filterValue = profile.user_id || profile.id;

      if (!filterValue) throw new Error("No user identifier found");

      const { error: profilesError } = await supabase
        .from('profiles')
        .update(profilesUpdate)
        .eq(filterColumn, filterValue);

      if (profilesError) {
        toast("Error al actualizar perfil", "error");
        return;
      }

      // patients.id = profiles.id (PK compartida post-F01)
      const { error: patientsError } = await supabase
        .from('patients')
        .update(patientsUpdate)
        .eq('id', profile.id);

      if (patientsError) {
        toast("Datos personales guardados, pero falló cobertura médica", "error");
        return;
      }

      await fetchProfile(profile.user_id || profile.id);
      toast("¡Perfil actualizado correctamente!", "success");
      setIsEditing(false);
    } catch (err) {
      toast("Error al actualizar perfil", "error");
    }
  }

  function handlePhoneChange(val) {
    if (!val.startsWith("+54 9 ")) {
      setProfileForm({ ...profileForm, phone: "+54 9 " });
    } else {
      setProfileForm({ ...profileForm, phone: val });
    }
  }

  async function handleAvatarUpload(e) {
    try {
      setUploading(true);
      if (!e.target.files || e.target.files.length === 0) return;
      const file = e.target.files[0];

      if (!file.type.startsWith('image/')) {
        toast("El archivo debe ser una imagen", "error");
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast("La imagen no puede superar los 5 MB", "error");
        return;
      }

      const blob = await compressImage(file);

      // F-AVATAR-OWNERSHIP: el path debe quedar <auth.uid()>/<file> para que las
      // policies de storage (foldername[1] = auth.uid()) permitan la operación.
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw authError || new Error('No hay sesión activa');
      const uid = user.id;
      // T-AVATAR-LIMITS: path fijo (mismo prefijo <uid> que exigen las policies
      // de ownership) + upsert → reemplaza el archivo en vez de acumular huérfanos.
      const filePath = `${uid}/avatar.jpg`;
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, blob, { upsert: true, contentType: 'image/jpeg' });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(filePath);
      // Cache-bust: el path fijo mantiene la misma URL base entre subidas, así
      // que sin esto el navegador serviría la imagen vieja desde caché.
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: `${publicUrl}?v=${Date.now()}` })
        .eq(profile.user_id ? 'user_id' : 'id', profile.user_id || profile.id);
      if (updateError) throw updateError;
      toast("Foto de perfil actualizada", "success");
      await fetchProfile(profile.user_id || profile.id);
    } catch (err) {
      toast(err.message || "Error al subir imagen", "error");
    } finally {
      setUploading(false);
    }
  }

  async function handlePasswordChange(e) {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast('La contraseña debe tener al menos 6 caracteres', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast('Las contraseñas no coinciden', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      toast('¡Contraseña actualizada correctamente!', 'success');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      toast(err.message || 'Error al cambiar la contraseña', 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header with avatar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-2">
        <div className="flex items-center gap-5">
          <div className="relative group">
            <div className="w-20 h-20 rounded-3xl bg-slate-200 border-4 border-white shadow-xl overflow-hidden">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt="Profile" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-400 font-bold text-2xl">
                  {profile?.full_name?.substring(0,2).toUpperCase() || "PA"}
                </div>
              )}
            </div>
            {view === "perfil" && isEditing && (
              <label className="absolute -bottom-2 -right-2 bg-white p-2 rounded-xl shadow-lg border border-slate-100 cursor-pointer hover:bg-sky-50 transition-colors">
                <Upload size={14} className="text-sky-500" />
                <input type="file" className="hidden" accept="image/*" onChange={handleAvatarUpload} disabled={uploading} />
              </label>
            )}
          </div>
          <div>
            <h2 className="text-2xl font-bold text-slate-800 tracking-tight leading-tight">
              Bienvenido, {profile?.full_name?.split(" ")[0] || "Paciente"}
            </h2>
            <p className="text-xs text-slate-400 font-medium tracking-tight mt-1">Gestiona tus consultas y mantén tu ficha actualizada.</p>
          </div>
        </div>
      </div>

      {/* ── Mis Turnos ── */}
      {view === "turnos" && (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
          <div className="flex gap-1 bg-slate-100 p-1 rounded-2xl w-fit">
            {[{id: 'proximos', label: 'Próximos'}, {id: 'historial', label: 'Historial'}].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-5 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeTab === tab.id ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {(() => {
              const currentLoading = activeTab === 'proximos' ? loading : historyLoading;
              const currentData = activeTab === 'proximos' ? upcomingAppointments : historyAppointments;

              if (currentLoading) {
                return [1,2,3].map(i => <Card key={i} className="h-40 animate-pulse bg-slate-100 border-none" />);
              }

              if (error) return (
                <div className="col-span-full">
                  <StateView
                    variant="error"
                    title="No pudimos cargar tus turnos"
                    description="Hubo un problema al cargar tus turnos. Reintentá."
                    action={{ label: "Reintentar", onClick: () => { setError(false); fetchUpcomingAppointments(); fetchHistoryAppointments(); } }}
                  />
                </div>
              );

              if (currentData.length === 0) return (
                <div className="col-span-full py-20 bg-white rounded-3xl border border-dashed border-slate-200 text-center">
                  <LayoutDashboard size={48} className="mx-auto text-slate-200 mb-4 opacity-20" />
                  {activeTab === 'proximos' ? (
                    <>
                      <p className="type-meta">No tienes turnos próximos</p>
                      <Link to="/paciente/inicio">
                        <Button variant="ghost" className="mt-4 type-meta text-sky-600">¡Reservar una consulta!</Button>
                      </Link>
                    </>
                  ) : (
                    <p className="type-meta">No hay historial registrado aún</p>
                  )}
                </div>
              );

              return currentData.map(appt => {
                const policyMsg = 'Modificación: 1hs de antelación.';
                const modifiable = canModifyAppointment(appt);
                const isCancelled = appt.status === 'CANCELADO';
                const isPast = activeTab === 'historial';

                return (
                  <Card key={appt.id} className={`p-6 rounded-3xl border-slate-100 hover:shadow-2xl hover:shadow-sky-500/5 transition-all flex flex-col justify-between gap-6 ${
                    isPast ? 'bg-slate-50/30' : 'bg-white'
                  }`}>
                    <div>
                      <div className="flex justify-between items-start mb-5">
                        <div className="bg-sky-50 text-sky-600 type-meta px-2.5 py-1 rounded-lg border border-sky-100">
                          {appt.doctors?.specialty}
                        </div>
                        <Badge className={cn(
                          "px-2.5 py-1 rounded-lg type-meta border",
                          appt.status === 'CONFIRMADO' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                          appt.status === 'ATENDIDO' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                          appt.status === 'CANCELADO' ? 'bg-rose-50 text-rose-500 border-rose-100' :
                          appt.status === 'FALTÓ' ? 'bg-orange-50 text-orange-600 border-orange-100' :
                          'bg-slate-50 text-slate-400 border-slate-100'
                        )}>
                          {ESTADO_LABELS[appt.status] ?? appt.status}
                        </Badge>
                      </div>

                      <h4 className="font-bold text-slate-800 text-lg leading-tight mb-4 transition-colors">
                        {appt.doctors?.profile?.full_name}
                      </h4>

                      <div className="space-y-3 bg-slate-50/50 p-4 rounded-2xl border border-slate-100/50">
                        <div className="flex items-center gap-3 text-xs text-slate-500 font-bold tracking-tight">
                          <div className="w-7 h-7 rounded-lg bg-white border border-slate-100 flex items-center justify-center text-sky-500 shadow-sm">
                            <CalendarDays size={14} />
                          </div>
                          {new Date(appt.appointment_date + "T00:00:00").toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 font-bold tracking-tight">
                          <div className="w-7 h-7 rounded-lg bg-white border border-slate-100 flex items-center justify-center text-sky-500 shadow-sm">
                            <Clock size={14} />
                          </div>
                          {appt.start_time?.slice(0,5)} HS
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 font-bold tracking-tight min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-white border border-slate-100 flex items-center justify-center text-sky-500 shadow-sm shrink-0">
                            <MapPin size={14} />
                          </div>
                          <span className="truncate min-w-0 flex-1">{resolveLocationDisplay(appt.location_id)}</span>
                        </div>
                      </div>

                      {isCancelled && appt.cancellation_reason && (
                        <div className="mt-4 bg-rose-50/50 border border-rose-100/50 rounded-2xl p-4">
                          <p className="type-meta text-rose-400 mb-1.5 flex items-center gap-1.5">
                            <X size={10} /> Motivo de Cancelación
                          </p>
                          <p className="text-xs text-rose-600/80 font-bold leading-relaxed italic">"{appt.cancellation_reason}"</p>
                        </div>
                      )}
                    </div>

                    {activeTab === 'proximos' && (
                      <div className="pt-4 border-t border-slate-50 space-y-3">
                        {isCancelled && !appt.patient_acknowledged ? (
                          <button
                            onClick={() => handleAcknowledgeCancel(appt.id)}
                            disabled={cancellingId === appt.id}
                            className="w-full flex items-center justify-center gap-2 text-xs font-semibold py-3 rounded-2xl bg-slate-800 text-white hover:bg-slate-700 shadow-xl shadow-slate-200 transition-all active:scale-95 disabled:opacity-50"
                          >
                            <ShieldCheck size={14} /> Confirmar Notificación
                          </button>
                        ) : (
                          <>
                            {!modifiable && !isCancelled && (
                              <div className="bg-amber-50 rounded-xl p-2.5 border border-amber-100 flex items-center justify-center gap-2">
                                <Clock size={12} className="text-amber-500" />
                                <p className="type-meta text-amber-600 text-center">{policyMsg}</p>
                              </div>
                            )}
                            <div className="flex gap-2">
                              <button
                                onClick={() => modifiable && navigate(`/paciente/reservar/${appt.doctor_id}?reschedule=${appt.id}`)}
                                disabled={!modifiable || isCancelled}
                                className="flex-1 flex items-center justify-center gap-2 text-xs font-semibold py-3 rounded-2xl border border-slate-100 text-slate-400 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-100 transition-all active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed"
                              >
                                <Pencil size={12} /> Modificar
                              </button>
                              <button
                                onClick={() => modifiable && handleCancel(appt.id)}
                                disabled={!modifiable || cancellingId === appt.id || isCancelled}
                                className="flex-1 flex items-center justify-center gap-2 text-xs font-semibold py-3 rounded-2xl border border-slate-100 text-slate-400 hover:bg-rose-50 hover:text-rose-500 hover:border-rose-100 transition-all active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed"
                              >
                                <X size={12} /> {cancellingId === appt.id ? '...' : 'Cancelar'}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {isPast && appt.status === 'ATENDIDO' && (
                      <div className="pt-4 border-t border-slate-50">
                        <Button
                          variant="outline"
                          onClick={() => navigate(`/paciente/reservar/${appt.doctor_id}`)}
                          className="w-full h-11 rounded-2xl text-xs font-semibold gap-2 bg-white border-slate-100 text-slate-500 hover:text-sky-600 hover:border-sky-100"
                        >
                          SOLICITAR NUEVA CONSULTA <CalendarPlus size={14} />
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* ── Mi Ficha ── */}
      {view === "perfil" && (
        <div className="animate-in fade-in slide-in-from-bottom-4">
          <Card className="max-w-4xl p-8 border-slate-100 mx-auto">
            <div className="flex items-center gap-3 mb-8 pb-4 border-b border-slate-50">
              <ShieldCheck className="text-sky-500" size={20} />
              <h3 className="font-bold text-slate-800 tracking-tight">Ficha Personal y Cobertura</h3>
            </div>

            <form onSubmit={handleProfileUpdate} className="space-y-10">
              <section>
                <div className="flex items-center gap-2 mb-6 pb-2 border-b border-slate-50">
                  <User size={14} className="text-sky-500" />
                  <h4 className="font-bold text-sm text-slate-700 tracking-tight">Datos Personales</h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <FormField label={<span className="flex items-center gap-1">Nombre Completo <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <Input value={profileForm.full_name} onChange={(e) => setProfileForm({...profileForm, full_name: e.target.value})} />
                    ) : (
                      <p className="text-sm font-bold text-slate-800 py-2">{profileForm.full_name || "-"}</p>
                    )}
                    {isEditing && profileErrors.full_name && <p className="text-xs text-rose-500 mt-1">{profileErrors.full_name}</p>}
                  </FormField>
                  <FormField label={<span className="flex items-center gap-1">Documento (DNI) <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <Input value={profileForm.dni} onChange={(e) => setProfileForm({...profileForm, dni: e.target.value})} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.dni || "-"}</p>
                    )}
                    {isEditing && profileErrors.dni && <p className="text-xs text-rose-500 mt-1">{profileErrors.dni}</p>}
                  </FormField>
                  <FormField label={<span className="flex items-center gap-1">Fecha de Nacimiento <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <DatePicker value={profileForm.birth_date} onChange={(val) => setProfileForm({...profileForm, birth_date: val})} blockFuture={true} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.birth_date ? formatDate(profileForm.birth_date) : "-"}</p>
                    )}
                    {isEditing && profileErrors.birth_date && <p className="text-xs text-rose-500 mt-1">{profileErrors.birth_date}</p>}
                  </FormField>
                  <FormField label={<span className="flex items-center gap-1">Sexo Biológico <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <Select value={profileForm.biological_sex} onChange={(e) => setProfileForm({...profileForm, biological_sex: e.target.value})} options={[{ value: "Masculino", label: "Masculino" }, { value: "Femenino", label: "Femenino" }]} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.biological_sex || "-"}</p>
                    )}
                    {isEditing && profileErrors.biological_sex && <p className="text-xs text-rose-500 mt-1">{profileErrors.biological_sex}</p>}
                  </FormField>
                </div>
              </section>

              <section>
                <div className="flex items-center gap-2 mb-6 pb-2 border-b border-slate-50">
                  <Phone size={14} className="text-sky-500" />
                  <h4 className="font-bold text-sm text-slate-700 tracking-tight">Datos de Contacto</h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <FormField label={<span className="flex items-center gap-1">Teléfono Particular <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <Input value={profileForm.phone} onChange={(e) => handlePhoneChange(e.target.value)} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.phone || "-"}</p>
                    )}
                    {isEditing && profileErrors.phone && <p className="text-xs text-rose-500 mt-1">{profileErrors.phone}</p>}
                  </FormField>
                  <FormField label={<span className="flex items-center gap-1">Email <span className="text-red-500">*</span></span>}>
                    {isEditing ? (
                      <Input type="email" value={profileForm.email} onChange={(e) => setProfileForm({...profileForm, email: e.target.value})} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.email || "-"}</p>
                    )}
                    {isEditing && profileErrors.email && <p className="text-xs text-rose-500 mt-1">{profileErrors.email}</p>}
                  </FormField>
                </div>
              </section>

              <section>
                <div className="flex items-center gap-2 mb-6 pb-2 border-b border-slate-50">
                  <ShieldCheck size={14} className="text-sky-500" />
                  <h4 className="font-bold text-sm text-slate-700 tracking-tight">Cobertura Médica</h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <FormField label="Obra Social">
                    {isEditing ? (
                      <Select 
                        value={profileForm.health_insurance_id} 
                        onChange={(e) => setProfileForm({
                          ...profileForm, 
                          health_insurance_id: e.target.value,
                          coverage: e.target.option?.label || ""
                        })} 
                        options={[
                          { value: "", label: "Particular / Sin Cobertura" },
                          ...obrasSociales.map(o => ({
                            value: o.id,
                            label: o.name,
                            slug: o.slug,
                            type: o.type,
                            region: o.region
                          }))
                        ]}
                      />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">
                        {(() => {
                          const os = obrasSociales.find(o => o.id === profileForm.health_insurance_id);
                          return os ? os.name : (profileForm.coverage || "-");
                        })()}
                      </p>
                    )}
                  </FormField>
                  <FormField label="Plan">
                    {isEditing ? (
                      <Input value={profileForm.plan_obra_social} onChange={(e) => setProfileForm({...profileForm, plan_obra_social: e.target.value})} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.plan_obra_social || "-"}</p>
                    )}
                    {isEditing && profileErrors.plan_obra_social && <p className="text-xs text-rose-500 mt-1">{profileErrors.plan_obra_social}</p>}
                  </FormField>
                  <FormField label="Nº Afiliado">
                    {isEditing ? (
                      <Input value={profileForm.numero_afiliado} onChange={(e) => setProfileForm({...profileForm, numero_afiliado: e.target.value})} />
                    ) : (
                      <p className="text-sm font-medium text-slate-600 py-2">{profileForm.numero_afiliado || "-"}</p>
                    )}
                    {isEditing && profileErrors.numero_afiliado && <p className="text-xs text-rose-500 mt-1">{profileErrors.numero_afiliado}</p>}
                  </FormField>
                </div>
              </section>

              <div className="pt-6 flex gap-4">
                {isEditing ? (
                  <>
                    <Button key="save" type="submit" variant="primary" className="px-12 h-12">Guardar Cambios</Button>
                    <Button
                      key="cancel"
                      type="button"
                      variant="ghost"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setProfileErrors({});
                        setIsEditing(false);
                      }}
                      className="px-10 h-12"
                    >
                      Cancelar
                    </Button>
                  </>
                ) : (
                  <Button
                    key="edit"
                    type="button"
                    variant="ghost"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setProfileErrors({});
                      setIsEditing(true);
                    }}
                    className="px-10 h-12 bg-slate-100"
                  >
                    Editar Ficha Personal
                  </Button>
                )}
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* ── Seguridad ── */}
      {view === "seguridad" && (
        <div className="animate-in fade-in slide-in-from-bottom-4">
          <Card className="max-w-lg p-8 border-slate-100 mx-auto">
            <div className="flex items-center gap-3 mb-8 pb-4 border-b border-slate-50">
              <div className="w-10 h-10 rounded-2xl gradient-brand flex items-center justify-center shadow-md shadow-sky-500/20">
                <Lock size={18} className="text-white" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 tracking-tight">Seguridad de la Cuenta</h3>
                <p className="text-xs text-slate-400 font-medium mt-0.5">Actualizá tu contraseña de acceso</p>
              </div>
            </div>

            <form onSubmit={handlePasswordChange} className="space-y-5">
              <FormField label="Nueva Contraseña">
                <div className="relative">
                  <Input
                    className="pl-4 pr-10"
                    type={showNew ? "text" : "password"}
                    placeholder="Mínimo 6 caracteres"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew(!showNew)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </FormField>

              <FormField label="Confirmar Nueva Contraseña">
                <div className="relative">
                  <Input
                    className="pl-4 pr-10"
                    type={showConfirm ? "text" : "password"}
                    placeholder="Repetí la contraseña"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(!showConfirm)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {confirmPassword && newPassword !== confirmPassword && (
                  <p className="type-meta text-rose-500 mt-1.5 ml-1">Las contraseñas no coinciden</p>
                )}
              </FormField>

              <div className="pt-2">
                <Button
                  variant="primary"
                  type="submit"
                  className="w-full h-12 shadow-lg shadow-sky-500/20"
                  disabled={savingPassword || !newPassword || newPassword !== confirmPassword}
                >
                  {savingPassword ? 'Guardando...' : 'Actualizar Contraseña'}
                </Button>
              </div>
            </form>

            <div className="mt-6 p-4 bg-slate-50 rounded-2xl border border-slate-100">
              <p className="type-meta leading-relaxed">
                Tu contraseña debe tener al menos 6 caracteres. Por seguridad, no la compartas con nadie.
              </p>
            </div>

            <div className="mt-4 pt-6 border-t border-slate-100">
              <button 
                onClick={() => setLegalOpen(true)}
                className="flex items-center gap-3 w-full p-4 rounded-2xl border border-slate-100 bg-white hover:bg-slate-50 hover:border-slate-200 transition-all group"
              >
                <div className="w-10 h-10 rounded-xl bg-sky-50 flex items-center justify-center text-sky-600 group-hover:scale-110 transition-transform">
                  <ShieldCheck size={20} />
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold text-slate-800">Términos y Privacidad</p>
                  <p className="type-meta">Consultar mis derechos y obligaciones</p>
                </div>
              </button>
            </div>
          </Card>
        </div>
      )}
      <LegalDialog open={legalOpen} onClose={() => setLegalOpen(false)} />

      {/* Confirm Cancel Dialog (patrón TU7 Turnos.jsx:888-911) */}
      <Dialog
        open={confirmCancelId !== null}
        onClose={() => setConfirmCancelId(null)}
        title="¿Confirmar Cancelación?"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmCancelId(null)} disabled={cancellingId !== null}>Volver</Button>
            <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" onClick={confirmCancel} disabled={cancellingId !== null}>Sí, Cancelar</Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-500">¿Confirmás que querés cancelar este turno?</p>
        </div>
      </Dialog>
    </div>
  );
}
