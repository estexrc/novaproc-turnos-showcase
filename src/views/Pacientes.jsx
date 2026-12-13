import { useState, useEffect } from "react";
import { Card, Button, Input, FormField, Dialog, Badge, PhoneInput, Select, DatePicker, Textarea, StateView } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import {
  Users, Search, UserPlus, Eye, Pencil, Ban, UserCheck, KeyRound,
  Mail, Phone, Calendar, HeartPulse, MapPin, Contact2, Shield, Stethoscope, AlertTriangle
} from "lucide-react";
import { formatDate, getInvitationBadge, formatDateLocal as toLocalDateStr } from "../lib/utils";
import { supabase } from "../lib/supabase";
import { patientService } from "../lib/patientService";
import { resolvePatientCoverageName } from "../lib/patientCoverage";
import { patientSchema } from "../schemas/patient.js";
import { useAuth } from "../context/AuthContext";
import { useNavigate } from "react-router-dom";

const PAGE_SIZE = 20;

// Coerciona null/undefined → "" SOLO para la entrada del safeParse (no toca
// estado ni write). Un obligatorio en null (paciente legacy con columna nula)
// dispara así el mensaje custom de min(1) ("X requerido") en vez del error de
// tipo de Zod ("expected string, received null").
const coerceNullToEmpty = (obj) => {
  const out = {};
  for (const k of Object.keys(obj)) out[k] = obj[k] == null ? "" : obj[k];
  return out;
};

export function Pacientes() {
 const { profile, adminInvitePatient, adminResetPassword, canResetOtherUsersPassword, adminDisableUser, adminEnableUser, canDisableUsers } = useAuth();
 const navigate = useNavigate();
 const [invitingId, setInvitingId] = useState(null);
 const [resetTarget, setResetTarget] = useState(null);
 const [isResettingPassword, setIsResettingPassword] = useState(false);
 const [pacientes, setPacientes] = useState([]);
 const [turnosCount, setTurnosCount] = useState({});
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState(false);
 const [search, setSearch] = useState("");
 const [debouncedSearch, setDebouncedSearch] = useState("");
 const [page, setPage] = useState(0);
 const [total, setTotal] = useState(0);
 // Stats clinic-wide (head:true, sin traer filas). Independientes de page/search.
 const [totalAppts, setTotalAppts] = useState(0);
 const [nuevosHoy, setNuevosHoy] = useState(0);
 const [statsError, setStatsError] = useState(false);
 const [viewDialog, setViewDialog] = useState(null);
 const [disableDialog, setDisableDialog] = useState(null);
 const [isSubmitting, setIsSubmitting] = useState(false);
 const [editDialog, setEditDialog] = useState(null);
 const [editForm, setEditForm] = useState({});
 const [editErrors, setEditErrors] = useState({});
 const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [form, setForm] = useState({
  full_name: "", email: "", phone: "", dni: "", address: "",
  emergency_contact: "", birth_date: "",
  biological_sex: "", gender: "", ocupacion: "",
  obra_social: "", plan_obra_social: "", numero_afiliado: "", nhc: "",
  health_insurance_id: ""
  });
 const [addErrors, setAddErrors] = useState({});
 const [obrasSociales, setObrasSociales] = useState([]);

 useEffect(() => {
 fetchObrasSociales();
 }, []);

 // Debounce del buscador (300ms): al cambiar el término, volver a la página 0.
 useEffect(() => {
 const t = setTimeout(() => {
 setPage(0);
 setDebouncedSearch(search.trim());
 }, 300);
 return () => clearTimeout(t);
 }, [search]);

 // Refetch server-side cuando cambia la página o el término ya debounced.
 useEffect(() => {
 fetchData();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [page, debouncedSearch]);

 // Stats clinic-wide: NO dependen de page/search. Solo de la clínica.
 useEffect(() => {
 fetchStats();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [profile?.clinic_id]);

 const fetchObrasSociales = async () => {
  try {
  const { data, error } = await supabase
  .from('health_insurances')
  .select('*')
  .eq('is_active', true)
  .order('name', { ascending: true });
  // Nota: health_insurances es un catálogo global, no requiere clinic_id
  if (error) throw error;
  setObrasSociales(data || []);
  } catch (err) {
  console.error("Error fetching health insurances:", err);
  }
 };

 // Counts clinic-wide con head:true (no traen filas). Estables ante page/search.
 const fetchStats = async () => {
 if (!profile?.clinic_id) return;
 try {
 setStatsError(false);
 const { count: apptCount, error: apptErr } = await supabase
 .from('appointments')
 .select('*', { count: 'exact', head: true })
 .eq('clinic_id', profile.clinic_id);
 if (apptErr) throw apptErr;
 setTotalAppts(apptCount || 0);

 // Inicio de "hoy" en hora AR (UTC-3) para evitar off-by-one nocturno (Bug #36).
 const hoyStr = toLocalDateStr(new Date());
 const inicioHoy = new Date(`${hoyStr}T00:00:00-03:00`).toISOString();
 const { count: nuevosCount, error: nuevosErr } = await supabase
 .from('profiles')
 .select('*', { count: 'exact', head: true })
 .eq('role', 'PACIENTE')
 .eq('clinic_id', profile.clinic_id)
 .gte('created_at', inicioHoy);
 if (nuevosErr) throw nuevosErr;
 setNuevosHoy(nuevosCount || 0);
 } catch (err) {
 // Los counts fallaron (red/RLS): estado de error EXPLÍCITO en las 2 cards
 // alimentadas por fetchStats. NO dejar 0 (indistinguible de cero real).
 console.error("Error al cargar estadísticas:", err);
 setStatsError(true);
 }
 };

 const fetchData = async () => {
 if (!profile?.clinic_id) return;
 try {
 setLoading(true);
 setError(false);
    const { rows: pacientes, total: totalCount } = await patientService.getByClinic(profile.clinic_id, {
      page,
      pageSize: PAGE_SIZE,
      search: debouncedSearch,
    });
    setPacientes(pacientes);
    setTotal(totalCount);

    // Conteo de turnos server-side, acotado a los pacientes de la página visible.
    // get_turnos_counts deriva clinic_id internamente (no se pasa por parámetro).
    const ids = pacientes.map(p => p.id);
    if (ids.length > 0) {
      const { data: countsData, error: countsError } = await supabase
        .rpc('get_turnos_counts', { p_patient_ids: ids });
      if (countsError) throw countsError;
      const counts = (countsData || []).reduce((acc, r) => {
        acc[r.patient_id] = Number(r.turnos_count) || 0;
        return acc;
      }, {});
      setTurnosCount(counts);
    } else {
      setTurnosCount({});
    }
 } catch (err) {
 console.error(err);
 setError(true);
 toast("Error al cargar pacientes", "error");
 } finally {
 setLoading(false);
 }
 };

 const getInitials = (name) => {
 return name?.split(' ')
 .filter(n => n.length > 0)
 .map(n => n[0].toUpperCase())
 .join('') || "";
 };

 const onAddClient = async (formData) => {
 // Validación Zod (patrón AJ3): safeParse → errores por campo → no escribir.
 const result = patientSchema.safeParse(formData);
 if (!result.success) {
   const errors = {};
   result.error.issues.forEach((i) => { if (i.path[0] != null) errors[i.path[0]] = i.message; });
   setAddErrors(errors);
   return;
 }
 setAddErrors({});
 const data = result.data; // ya normalizado por el transform ("" → null)
 try {
 const initials = getInitials(data.full_name);
 const dniClean = data.dni?.toString().replace(/\./g, '') || "";
 const generatedNhc = initials && dniClean ? `${initials}-${dniClean}` : data.nhc;

 const p_profile_data = {
 full_name: data.full_name,
 email: data.email,
 phone: data.phone,
 dni: data.dni,
 address: data.address,
 birth_date: data.birth_date,
 biological_sex: data.biological_sex,
 gender: data.gender,
 health_insurance_id: data.health_insurance_id,
 role: 'PACIENTE',
 clinic_id: profile?.clinic_id,
 };

 const p_patient_data = {
 nhc: generatedNhc,
 emergency_contact: data.emergency_contact,
 obra_social: data.obra_social,
 plan_obra_social: data.plan_obra_social,
 numero_afiliado: data.numero_afiliado,
 ocupacion: data.ocupacion,
 clinic_id: profile?.clinic_id,
 };

 const { data: rpcData, error } = await supabase.rpc('create_patient', { p_profile_data, p_patient_data });
 if (error) throw error;

 if (rpcData?.created === false) {
 toast("Ya existe un paciente con ese DNI en esta clínica.", "warning");
 return;
 }

 toast("Paciente registrado exitosamente", "success");
 setForm({
  full_name: "", email: "", phone: "", dni: "", address: "",
  emergency_contact: "", birth_date: "",
  biological_sex: "", gender: "", ocupacion: "",
  obra_social: "", plan_obra_social: "", numero_afiliado: "", nhc: "",
  health_insurance_id: ""
  });
 setIsAddDialogOpen(false);
 fetchData();
 fetchStats();
 } catch (err) {
 // No exponer el mensaje crudo de PostgREST al usuario; el detalle queda en consola.
 console.error("Insert error details:", err);
 toast("No pudimos registrar al paciente. Revisá los datos e intentá de nuevo.", "error");
 }
 };

 const onEdit = async (id, formData) => {
 // Validación Zod (patrón AJ3). email es disabled en PAC6 (identidad): viene de
 // la fila existente y la regla "válido-si-viene" no lo bloquea.
 // coerceNullToEmpty: pacientes legacy pueden traer columnas obligatorias en null
 // (address, emergency_contact, etc.) → "" dispara el mensaje custom, no el de tipo.
 const result = patientSchema.safeParse(coerceNullToEmpty(formData));
 if (!result.success) {
   const errors = {};
   result.error.issues.forEach((i) => { if (i.path[0] != null) errors[i.path[0]] = i.message; });
   setEditErrors(errors);
   return;
 }
 setEditErrors({});
 const data = result.data; // ya normalizado por el transform ("" → null)
 try {
 const initials = getInitials(data.full_name);
 const dniClean = data.dni?.toString().replace(/\./g, "") || "";

 let nhc = formData.nhc;
 if (!nhc || nhc === "Generando...") {
 nhc = (initials && dniClean) ? `${initials}-${dniClean}` : formData.nhc;
 }

 const fullPatch = {
 full_name: data.full_name,
 email: data.email,
 phone: data.phone,
 dni: data.dni,
 address: data.address,
 birth_date: data.birth_date,
 biological_sex: data.biological_sex,
 gender: data.gender,
 health_insurance_id: data.health_insurance_id,
 nhc,
 emergency_contact: data.emergency_contact,
 obra_social: data.obra_social,
 plan_obra_social: data.plan_obra_social,
 numero_afiliado: data.numero_afiliado,
 ocupacion: data.ocupacion,
 };

 await patientService.update(id, profile.clinic_id, fullPatch);

 toast("Ficha actualizada", "success");
 setEditDialog(null);
 fetchData();
 } catch (err) {
 console.error("Update error:", err);
 toast("Error al actualizar", "error");
 }
 };

 const handleDisable = (c) => setDisableDialog(c);

 const confirmDisable = async () => {
   if (!disableDialog) return;
   try {
     setIsSubmitting(true);
     await adminDisableUser(disableDialog.id);
     toast("Paciente deshabilitado");
     setDisableDialog(null);
     await fetchData();
   } catch (error) {
     toast(error.message || "Error al deshabilitar", "error");
   } finally {
     setIsSubmitting(false);
   }
 };

 const handleEnable = async (c) => {
   try {
     setIsSubmitting(true);
     await adminEnableUser(c.id);
     toast("Paciente reactivado");
     await fetchData();
   } catch (error) {
     toast(error.message || "Error al reactivar", "error");
   } finally {
     setIsSubmitting(false);
   }
 };

 const handleInvite = async (patient) => {
    if (!patient.email) {
      toast("El paciente debe tener un email registrado para ser invitado.", "error");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(patient.email)) {
      toast("Por favor, ingresa un formato de correo válido.", "error");
      return;
    }

        try {
       setInvitingId(patient.id);
       
       // Task 3: Token Explícito (Fuerza Bruta contra el 401)
       // No confiamos en el estado interno del cliente, obtenemos el token fresco ahora mismo.
       const { data: { session } } = await supabase.auth.getSession();
       const token = session?.access_token;
       
       if (!token) throw new Error("Sesión expirada o inválida. Por favor re-inicie sesión.");

       await adminInvitePatient(patient.email, patient.full_name, patient.id);
       toast(`Invitación enviada a ${patient.email}`, "success");
       
       setPacientes(prev => prev.map(p => 
         p.id === patient.id 
           ? { ...p, invitation_sent_at: new Date().toISOString() } 
           : p
       ));
     } catch (err) {
       console.error("Invite error:", err);
       toast(err.message || "Error al enviar invitación", "error");
     } finally {
       setInvitingId(null);
     }
  };

 const handleResetPassword = async () => {
   if (!resetTarget) return;
   try {
     setIsResettingPassword(true);
     await adminResetPassword(resetTarget.email);
     // Copy honesto: la Edge responde 200 siempre (anti-enumeración), no confirma envío.
     toast("Si el email está registrado, se enviará un link de recuperación.", "success");
   } catch {
     toast("No se pudo enviar el link de recuperación.", "error");
   } finally {
     setIsResettingPassword(false);
     setResetTarget(null);
   }
 };

 // Búsqueda y paginación ahora son server-side (ver fetchData / getByClinic).
 const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

 const handleSubmit = (e) => {
 e.preventDefault();
 onAddClient(form);
 };

 const handleEditChange = (updates) => {
 const newForm = { ...editForm, ...updates };
 if (updates.full_name !== undefined || updates.dni !== undefined) {
 const initials = getInitials(newForm.full_name);
 const dni = newForm.dni?.replace(/\./g, '') || ""; 
 newForm.nhc = initials && dni ? `${initials}-${dni}` : "Generando...";
 }
 setEditForm(newForm);
 };

 const handleAddChange = (updates) => {
 setForm(prev => {
 const next = { ...prev, ...updates };
 const initials = getInitials(next.full_name);
 const dni = next.dni?.replace(/\./g, '') || "";
 if (initials && dni) {
 next.nhc = `${initials}-${dni}`;
 } else if (!next.full_name || !next.dni) {
 next.nhc = "";
 }
 return next;
 });
 };

 const calcularEdad = (fechaStr) => {
 if (!fechaStr) return "—";
 const birthDate = new Date(fechaStr + "T00:00:00");
 const today = new Date();
 let age = today.getFullYear() - birthDate.getFullYear();
 const m = today.getMonth() - birthDate.getMonth();
 if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
 age--;
 }
 return age;
 };

 const openView = async (c) => {
 setViewDialog({ ...c, totalTurnos: turnosCount[c.id] || 0 });
 };

 const openEdit = (c) => {
 setEditErrors({});
 setEditDialog(c.id);
 setEditForm({ ...c });
 };

 return (
 <div className="space-y-6">
 {/* Stats */}
 <div className="grid grid-cols-3 gap-4">
 {[
 { label: "Total Pacientes", value: total, gradient: "gradient-brand", fromStats: false },
 { label: "Visitas Totales", value: totalAppts, gradient: "gradient-success", fromStats: true },
 { label: "Nuevos Hoy", value: nuevosHoy, gradient: "gradient-amber", fromStats: true },
 ].map(({ label, value, gradient, fromStats }) => (
 <Card key={label} className="p-5 flex items-center gap-4">
 <div className={`w-10 h-10 rounded-xl ${gradient} flex items-center justify-center shrink-0`}>
 <Users size={16} className="text-white" />
 </div>
 <div>
 <p className="text-xs text-slate-400 font-medium">{label}</p>
 {statsError && fromStats ? (
 <p className="text-xl font-bold text-rose-400 flex items-center gap-1.5">
 —<span className="text-[10px] font-semibold uppercase tracking-wide">Error</span>
 </p>
 ) : (
 <p className="text-xl font-bold text-slate-800">{value}</p>
 )}
 </div>
 </Card>
 ))}
 </div>

 <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center mb-2">
 <div>
 <h2 className="text-2xl font-bold text-slate-800">Directorio de Pacientes</h2>
 <p className="text-sm text-slate-500">Gestiona la información y contacto de tus pacientes.</p>
 </div>
 {profile?.role !== 'MEDICO' && (
 <Button onClick={() => { setAddErrors({}); setIsAddDialogOpen(true); }} className="px-4 py-2 bg-sky-600 text-white rounded-xl hover:bg-sky-700 transition-colors h-12">
 <UserPlus size={18} /> Nuevo paciente
 </Button>
 )}
 </div>


 <Card className="p-6">
 <div className="flex items-center justify-between mb-6">
 <div className="relative flex-1 max-w-md">
 <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
 <input 
 className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400/30 focus:border-sky-400 transition-all font-medium" 
 placeholder="Buscar por nombre o DNI..." 
 value={search} 
 onChange={(e) => setSearch(e.target.value)} 
 />
 </div>
 <Badge className="bg-slate-100 text-slate-500 p-2 px-4 rounded-xl">{total} pacientes</Badge>
 </div>

 {loading ? (
 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
 {[...Array(6)].map((_, i) => (
 <div key={i} className="h-40 rounded-2xl bg-slate-100 animate-pulse border border-slate-100" />
 ))}
 </div>
 ) : error ? (
 <StateView
 variant="error"
 title="No pudimos cargar los pacientes"
 description="Hubo un problema al cargar el directorio de pacientes. Reintentá."
 action={{ label: "Reintentar", onClick: fetchData }}
 />
 ) : pacientes.length === 0 ? (
 <div className="text-center py-20 bg-slate-50/50 rounded-3xl border border-dashed border-slate-200">
 <Users size={48} className="mx-auto text-slate-200 mb-4" />
 <p className="text-sm font-medium text-slate-400">
 {debouncedSearch.trim()
 ? "No se encontraron pacientes para tu búsqueda."
 : "No se encontraron pacientes registrados."}
 </p>
 </div>
 ) : (
 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
 {pacientes.map((c) => (
 <div key={c.id} className="p-5 rounded-2xl border border-slate-100 hover:border-sky-200 hover:shadow-xl hover:shadow-sky-500/5 transition-all group relative bg-white overflow-hidden">
 <div className="absolute top-0 right-0 p-3 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1">
 {['MEDICO', 'OWNER'].includes(profile?.role) && (
 <button onClick={() => navigate(`/${profile?.role === 'OWNER' ? 'owner' : 'medico'}/hcd/${c.id}`)} className="p-2 rounded-lg text-slate-400 hover:text-emerald-500 hover:bg-emerald-50 transition-colors" title="Abrir Historia Clínica"><Stethoscope size={14} /></button>
 )}
 <button onClick={() => openView(c)} className="p-2 rounded-lg text-slate-400 hover:text-sky-500 hover:bg-sky-50 transition-colors" title="Ver ficha"><Eye size={14} /></button>
 {profile?.role !== 'MEDICO' && (
 <>
 {!c.user_id && (
    <button
      onClick={() => handleInvite(c)}
      disabled={invitingId === c.id}
      className={`p-2 rounded-lg transition-colors ${invitingId === c.id ? 'text-slate-300 animate-pulse' : 'text-slate-400 hover:text-sky-600 hover:bg-sky-50'}`}
      title={c.invitation_sent_at ? "Re-enviar Invitación" : "Invitar al Portal (Autogestión)"}
    >
      <Mail size={14} />
    </button>
  )}
 {canResetOtherUsersPassword && (
   <button
     onClick={() => c.user_id ? setResetTarget({ email: c.email, fullName: c.full_name }) : undefined}
     disabled={!c.user_id}
     className={`p-2 rounded-lg transition-colors ${!c.user_id ? 'text-slate-200 cursor-not-allowed' : 'text-slate-400 hover:text-violet-500 hover:bg-violet-50'}`}
     title={!c.user_id ? "Este paciente aún no aceptó la invitación" : "Resetear contraseña"}
   >
     <KeyRound size={14} />
   </button>
 )}
 <button onClick={() => openEdit(c)} className="p-2 rounded-lg text-slate-400 hover:text-amber-500 hover:bg-amber-50 transition-colors" title="Editar"><Pencil size={14} /></button>
 {canDisableUsers && (
   c.deactivated_at ? (
     <button onClick={() => handleEnable(c)} disabled={isSubmitting}
       className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50"
       title="Reactivar paciente">
       <UserCheck size={14} />
     </button>
   ) : (
     <button onClick={() => handleDisable(c)} disabled={isSubmitting}
       className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50"
       title="Deshabilitar paciente">
       <Ban size={14} />
     </button>
   )
 )}
 </>
 )}
 </div>

 <div className="flex items-start gap-4">
 {c.avatar_url ? (
 <img src={c.avatar_url} alt={c.full_name} className="w-12 h-12 rounded-2xl object-cover shadow-lg shadow-sky-500/20 shrink-0 border-2 border-white" />
 ) : (
 <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center shrink-0 shadow-lg shadow-sky-500/20 text-white font-bold text-lg border-2 border-white">
 {c.full_name?.[0]?.toUpperCase()}
 </div>
 )}
 <div className="flex-1 min-w-0">
  <h3 className="font-semibold text-slate-800 tracking-tight truncate">{c.full_name}</h3>
  <p className="type-meta truncate">{c.email || 'Sin email'}</p>
  
  {/* Estado del Portal Badge */}
  <div className="mt-2 flex items-center gap-1.5">
    {(() => {
      const badge = getInvitationBadge(c.invitation_status, c.user_id);
      return (
        <span
          title={badge.tooltip}
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium cursor-help ${badge.className}`}
        >
          {badge.label}
        </span>
      );
    })()}
    {c.deactivated_at && (
      <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-500 border border-slate-200">
        Deshabilitado
      </span>
    )}
  </div>
  </div>
 </div>

 <div className="grid grid-cols-1 gap-2 mt-5 pt-5 border-t border-slate-50">
 <div className="flex items-center gap-2 text-xs text-slate-500">
 <Mail size={12} className="text-slate-300" /> {c.email || 'Sin email'}
 </div>
 <div className="flex items-center gap-2 text-xs text-slate-500">
 <Phone size={12} className="text-slate-300" /> +54 9 {c.phone || '—'}
 </div>
 {resolvePatientCoverageName(c, obrasSociales) && (
 <div className="flex items-center gap-2 text-xs text-slate-500">
 <Shield size={12} className="text-slate-300" /> {resolvePatientCoverageName(c, obrasSociales)}
 </div>
 )}
 </div>
 </div>
 ))}
 </div>
 )}

 {/* Paginación server-side */}
 {total > 0 && (
 <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-100">
 <span className="type-meta">Página {page + 1} de {totalPages}</span>
 <div className="flex items-center gap-2">
 <Button variant="outline" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>Anterior</Button>
 <Button variant="outline" disabled={page + 1 >= totalPages} onClick={() => setPage(p => p + 1)}>Siguiente</Button>
 </div>
 </div>
 )}
 </Card>

 {/* Add New Patient Dialog */}
 <Dialog 
 open={isAddDialogOpen} 
 onClose={() => setIsAddDialogOpen(false)} 
 title="Nuevo registro de paciente"
 footer={
 <>
 <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>Cancelar</Button>
 <Button variant="primary" onClick={handleSubmit}>Registrar paciente</Button>
 </>
 }
 >
 <div className="space-y-8 py-2" autoComplete="off">
 {/* Section A: Datos Personales */}
 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Datos Personales</h4>
 <div className="space-y-4">
 <FormField label="Nombre Completo">
 <Input
 placeholder="Ej. Juan Pérez"
 value={form.full_name}
 onChange={(e) => handleAddChange({full_name: e.target.value})}
 />
 {addErrors.full_name && <p className="text-xs text-rose-500 mt-1">{addErrors.full_name}</p>}
 </FormField>
 <div className="grid grid-cols-2 gap-4">
 <FormField label="DNI">
 <Input
 placeholder="Sin puntos ni guiones"
 value={form.dni}
 onChange={(e) => handleAddChange({dni: e.target.value})}
 />
 {addErrors.dni && <p className="text-xs text-rose-500 mt-1">{addErrors.dni}</p>}
 </FormField>
 <FormField label="Fec. Nacimiento">
 <DatePicker
 value={form.birth_date}
 onChange={(val) => setForm({...form, birth_date: val})}
 blockFuture={true}
 />
 {addErrors.birth_date && <p className="text-xs text-rose-500 mt-1">{addErrors.birth_date}</p>}
 </FormField>
 </div>
 <div className="grid grid-cols-2 gap-4">
 <FormField label="Sexo Biológico">
 <Select
 value={form.biological_sex}
 onChange={(e) => setForm({...form, biological_sex: e.target.value})}
 placeholder="Seleccionar..."
 options={[
 { value: "Masculino", label: "Masculino" },
 { value: "Femenino", label: "Femenino" },

 ]}
 />
 {addErrors.biological_sex && <p className="text-xs text-rose-500 mt-1">{addErrors.biological_sex}</p>}
 </FormField>
 <FormField label="Género">
 <Input 
 placeholder="Identidad de género" 
 value={form.gender} 
 onChange={(e) => setForm({...form, gender: e.target.value})} 
 />
 </FormField>
 </div>
 <FormField label="Ocupación">
 <Input 
 placeholder="Ej. Ingeniero Civil" 
 value={form.ocupacion} 
 onChange={(e) => setForm({...form, ocupacion: e.target.value})} 
 />
 </FormField>
 </div>
 </section>

 {/* Section B: Contacto */}
 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Contacto</h4>
 <div className="space-y-4">
 <div className="grid grid-cols-2 gap-4">
 <FormField label="Email">
 <Input
 type="email"
 placeholder="correo@ejemplo.com"
 value={form.email}
 onChange={(e) => setForm({...form, email: e.target.value})}
 />
 {addErrors.email && <p className="text-xs text-rose-500 mt-1">{addErrors.email}</p>}
 </FormField>
 <FormField label="Teléfono">
 <PhoneInput
 value={form.phone}
 onChange={(val) => setForm({...form, phone: val})}
 />
 {addErrors.phone && <p className="text-xs text-rose-500 mt-1">{addErrors.phone}</p>}
 </FormField>
 </div>
 <FormField label="Dirección Particular">
 <Input
 placeholder="Calle, Número, Depto, Ciudad"
 value={form.address}
 onChange={(e) => setForm({...form, address: e.target.value})}
 />
 {addErrors.address && <p className="text-xs text-rose-500 mt-1">{addErrors.address}</p>}
 </FormField>
 <FormField label="Contacto Emergencia">
 <Input
 placeholder="Nombre y Teléfono de contacto rápido"
 value={form.emergency_contact}
 onChange={(e) => setForm({...form, emergency_contact: e.target.value})}
 />
 {addErrors.emergency_contact && <p className="text-xs text-rose-500 mt-1">{addErrors.emergency_contact}</p>}
 </FormField>
 </div>
 </section>

 {/* Section C: Cobertura y Administrativo */}
 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Cobertura y Administrativo</h4>
 <div className="space-y-4">
 <div className="grid grid-cols-2 gap-4">
  <FormField label="Obra Social">
  <Select 
  value={form.health_insurance_id || ""} 
  onChange={(e) => handleAddChange({
  health_insurance_id: e.target.value,
  obra_social: e.target.option?.label || ""
  })}
  placeholder="Seleccione una cobertura..."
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
  </FormField>
 <FormField label="Plan">
 <Input
 placeholder="Ej. Plan 210"
 value={form.plan_obra_social}
 onChange={(e) => setForm({...form, plan_obra_social: e.target.value})}
 />
 {addErrors.plan_obra_social && <p className="text-xs text-rose-500 mt-1">{addErrors.plan_obra_social}</p>}
 </FormField>
 </div>
 <div className="grid grid-cols-2 gap-4">
 <FormField label="Nº Afiliado">
 <Input
 placeholder="000000000"
 value={form.numero_afiliado}
 onChange={(e) => setForm({...form, numero_afiliado: e.target.value})}
 />
 {addErrors.numero_afiliado && <p className="text-xs text-rose-500 mt-1">{addErrors.numero_afiliado}</p>}
 </FormField>
 <FormField label="NHC (Auto-generado)">
 <Input 
 value={form.nhc || ""} 
 placeholder="Generando..." 
 disabled 
 className="bg-slate-100 text-slate-500 cursor-not-allowed " 
 />
 </FormField>
 </div>
 </div>
 </section>
 </div>
 </Dialog>

 {/* View Dialog */}
 <Dialog open={!!viewDialog} onClose={() => setViewDialog(null)} title={`Ficha: ${viewDialog?.full_name}`} maxWidth="max-w-2xl">
 {viewDialog && (
 <div className="space-y-8 py-2">
 <div className="flex gap-6 p-6 bg-slate-50/50 rounded-2xl border border-slate-100 mb-2">
 {viewDialog.avatar_url ? (
 <img src={viewDialog.avatar_url} alt={viewDialog.full_name} className="w-20 h-20 rounded-2xl object-cover shadow-lg shadow-sky-500/20 shrink-0 border-4 border-white" />
 ) : (
 <div className="w-20 h-20 rounded-2xl gradient-brand flex items-center justify-center shrink-0 text-white font-bold text-3xl shadow-lg shadow-sky-500/20 border-4 border-white">
 {viewDialog.full_name?.[0]?.toUpperCase()}
 </div>
 )}
 
 <div className="flex-1 min-w-0 flex flex-col justify-center">
    <div className="flex items-center justify-between mb-2">
      <h3 className="text-2xl font-bold text-slate-800 tracking-tight leading-none">{viewDialog.full_name}</h3>
      
      {/* Badge de Estado Alineado a la Derecha */}
      <div className="shrink-0 flex items-center gap-2">
        {(() => {
          const badge = getInvitationBadge(viewDialog.invitation_status, viewDialog.user_id);
          return (
            <span
              title={badge.tooltip}
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium cursor-help ${badge.className}`}
            >
              {badge.label}
            </span>
          );
        })()}
      </div>
    </div>

    <div className="flex items-center justify-between">
      <div className="flex flex-col gap-0.5">
        <p className="type-meta leading-none">DNI: {viewDialog.dni || "—"}</p>
        <p className="type-meta leading-none">NHC: {viewDialog.nhc || "—"}</p>
      </div>
      
      {profile?.role !== 'MEDICO' && (
        <button 
          onClick={() => {
            const p = {...viewDialog};
            setViewDialog(null);
            openEdit(p);
          }}
          className="p-2 ml-4 rounded-xl text-slate-400 hover:text-amber-500 hover:bg-amber-50 transition-all border border-transparent hover:border-amber-100"
          title="Editar paciente"
        >
          <Pencil size={18} />
        </button>
      )}
    </div>
  </div>
 </div>
 
 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Datos Personales</h4>
 <div className="grid grid-cols-2 md:grid-cols-2 gap-x-8 gap-y-4">
 <ViewField 
 label="Fec. Nacimiento" 
 value={`${formatDate(viewDialog.birth_date)} (${calcularEdad(viewDialog.birth_date)} años)`}
 icon={<Calendar size={12}/>} 
 />
 <ViewField label="Sexo Biológico" value={viewDialog.biological_sex || "—"} icon={<Users size={12}/>} />
 <ViewField label="Género" value={viewDialog.gender || "—"} icon={<Users size={12}/>} />
 <ViewField label="Ocupación" value={viewDialog.ocupacion || "—"} icon={<Contact2 size={12}/>} />
 </div>
 </section>

 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Contacto y Emergencia</h4>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
 <ViewField label="Email" value={viewDialog.email || "—"} icon={<Mail size={12}/>} />
 <ViewField label="Teléfono" value={viewDialog.phone ? `+54 9 ${viewDialog.phone}` : "—"} icon={<Phone size={12}/>} />
 <div className="md:col-span-2">
 <ViewField label="Dirección" value={viewDialog.address || "—"} icon={<MapPin size={12}/>} />
 </div>
 <div className="md:col-span-2">
 <ViewField label="Emergencia" value={viewDialog.emergency_contact || "—"} icon={<Contact2 size={12}/>} />
 </div>
 </div>
 </section>

 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Cobertura y Administrativo</h4>
 <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
 <ViewField
 label="Obra Social"
 value={resolvePatientCoverageName(viewDialog, obrasSociales) || "Particular"}
 icon={<Shield size={12}/>}
 />
 <ViewField label="Plan" value={viewDialog.plan_obra_social || "—"} icon={<Shield size={12}/>} />
 <ViewField label="Nº Afiliado" value={viewDialog.numero_afiliado || "—"} icon={<Shield size={12}/>} />
 </div>
 </section>
 
 <div className="pt-6 border-t border-slate-100 flex items-center justify-between text-slate-400">
 <div className="flex items-center gap-2">
 <HeartPulse size={14} className="text-sky-400" />
 <span className="type-meta">Consultas: {viewDialog.totalTurnos}</span>
 </div>
 <span className="type-meta italic opacity-70">
 Paciente desde {viewDialog.created_at ? new Date(viewDialog.created_at).getFullYear() : new Date().getFullYear()}
 </span>
 </div>
 </div>
 )}
 </Dialog>

 <Dialog open={editDialog !== null} onClose={() => setEditDialog(null)} title="Editar ficha de paciente"
 maxWidth="max-w-2xl"
 footer={<><Button variant="outline" onClick={() => setEditDialog(null)}>Cancelar</Button><Button variant="primary" onClick={() => onEdit(editDialog, editForm)}>Guardar cambios</Button></>}>
 <div className="space-y-8 py-2" autoComplete="off">
 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Datos Personales</h4>
 <div className="space-y-4">
 <FormField label="Nombre Completo">
 <Input value={editForm.full_name || ""} onChange={(e) => handleEditChange({full_name: e.target.value})} />
 {editErrors.full_name && <p className="text-xs text-rose-500 mt-1">{editErrors.full_name}</p>}
 </FormField>
 <div className="grid grid-cols-2 gap-4">
 <FormField label="DNI">
 <Input value={editForm.dni || ""} onChange={(e) => handleEditChange({dni: e.target.value})} />
 {editErrors.dni && <p className="text-xs text-rose-500 mt-1">{editErrors.dni}</p>}
 </FormField>
 <FormField label="Fec. Nacimiento">
 <DatePicker value={editForm.birth_date || ""} onChange={(val) => setEditForm({...editForm, birth_date: val})} blockFuture={true} />
 {editErrors.birth_date && <p className="text-xs text-rose-500 mt-1">{editErrors.birth_date}</p>}
 </FormField>
 </div>
 <div className="grid grid-cols-2 gap-4">
 <FormField label="Sexo Biológico">
 <Select
 value={editForm.biological_sex || ""}
 onChange={(e) => setEditForm({...editForm, biological_sex: e.target.value})}
 placeholder="Seleccionar..."
 options={[
 { value: "Masculino", label: "Masculino" },
 { value: "Femenino", label: "Femenino" }
 ]}
 />
 {editErrors.biological_sex && <p className="text-xs text-rose-500 mt-1">{editErrors.biological_sex}</p>}
 </FormField>
 <FormField label="Género">
 <Input value={editForm.gender || ""} placeholder="Identidad de género" onChange={(e) => setEditForm({...editForm, gender: e.target.value})} />
 </FormField>
 </div>
 <FormField label="Ocupación">
 <Input value={editForm.ocupacion || ""} placeholder="Ej. Ingeniero Civil" onChange={(e) => setEditForm({...editForm, ocupacion: e.target.value})} />
 </FormField>
 </div>
 </section>

 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Contacto</h4>
 <div className="space-y-4">
 <div className="grid grid-cols-2 gap-4">
 <FormField label="Email">
 <Input 
 type="email" 
 value={editForm.email || ""} 
 disabled={true}
 readOnly={true}
 className="bg-slate-50 text-slate-500 cursor-not-allowed opacity-70"
 title="El email es la identidad del usuario y no puede modificarse desde aquí."
 />
 </FormField>
 <FormField label="Teléfono">
 <PhoneInput value={editForm.phone || ""} onChange={(val) => setEditForm({...editForm, phone: val})} />
 {editErrors.phone && <p className="text-xs text-rose-500 mt-1">{editErrors.phone}</p>}
 </FormField>
 </div>
 <FormField label="Dirección Particular">
 <Input value={editForm.address || ""} onChange={(e) => setEditForm({...editForm, address: e.target.value})} />
 {editErrors.address && <p className="text-xs text-rose-500 mt-1">{editErrors.address}</p>}
 </FormField>
 <FormField label="Contacto Emergencia">
 <Input value={editForm.emergency_contact || ""} onChange={(e) => setEditForm({...editForm, emergency_contact: e.target.value})} />
 {editErrors.emergency_contact && <p className="text-xs text-rose-500 mt-1">{editErrors.emergency_contact}</p>}
 </FormField>
 </div>
 </section>

 <section>
 <h4 className="border-b border-slate-100 type-section mb-4 pb-2">Cobertura y Administrativo</h4>
 <div className="space-y-4">
 <div className="grid grid-cols-2 gap-4">
  <FormField label="Obra Social">
  <Select 
  value={editForm.health_insurance_id || ""} 
  placeholder="Seleccione una cobertura..."
  onChange={(e) => handleEditChange({
  health_insurance_id: e.target.value,
  obra_social: e.target.option?.label || ""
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
  </FormField>
 <FormField label="Plan">
 <Input
 value={editForm.plan_obra_social || ""}
 placeholder="Ej. Plan 210"
 onChange={(e) => handleEditChange({plan_obra_social: e.target.value})}
 />
 {editErrors.plan_obra_social && <p className="text-xs text-rose-500 mt-1">{editErrors.plan_obra_social}</p>}
 </FormField>
 </div>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 <FormField label="Nº Afiliado">
 <Input value={editForm.numero_afiliado || ""} onChange={(e) => setEditForm({...editForm, numero_afiliado: e.target.value})} />
 {editErrors.numero_afiliado && <p className="text-xs text-rose-500 mt-1">{editErrors.numero_afiliado}</p>}
 </FormField>
 <FormField label="NHC">
 <Input 
 value={editForm.nhc || "Generando..."} 
 className="bg-slate-50 text-slate-400 cursor-not-allowed text-xs font-bold"
 disabled={true}
 readOnly={true} 
 />
 </FormField>
 </div>
 </div>
 </section>
 </div>
 </Dialog>

 {/* Disable Confirmation Dialog */}
 <Dialog open={!!disableDialog} onClose={() => !isSubmitting && setDisableDialog(null)} title="Deshabilitar paciente">
   <div className="space-y-6">
     <div className="flex gap-4 items-start p-4 bg-amber-50 text-amber-800 rounded-xl border border-amber-100">
       <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size={20} />
       <div>
         <p className="font-bold">¿Deshabilitar a {disableDialog?.full_name}?</p>
         <p className="text-sm mt-1">El paciente no podrá iniciar sesión en el portal. Su historia clínica y registros se conservan, y podés reactivarlo cuando quieras.</p>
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

 {/* Reset Password Dialog */}
 <Dialog open={!!resetTarget} onClose={() => !isResettingPassword && setResetTarget(null)} title="Resetear contraseña">
   <div className="space-y-6">
     <p className="text-sm text-slate-600">
       Se enviará un link de recuperación de contraseña a <strong>{resetTarget?.email}</strong>.
     </p>
     <div className="flex gap-3 justify-end">
       <Button variant="outline" onClick={() => setResetTarget(null)} disabled={isResettingPassword}>Cancelar</Button>
       <Button variant="primary" onClick={handleResetPassword} disabled={isResettingPassword}>
         {isResettingPassword ? "Enviando..." : "Enviar link"}
       </Button>
     </div>
   </div>
 </Dialog>
 </div>
 );
}

function ViewField({ label, value, icon }) {
 return (
 <div className="flex flex-col py-1">
 <span className="type-label flex items-center gap-1.5 mb-1">
 {icon} {label}
 </span>
 <span className="type-value">
 {value || "—"}
 </span>
 </div>
 );
}
