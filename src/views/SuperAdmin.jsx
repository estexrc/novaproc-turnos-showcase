import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase.js";
import { superAdminService } from "../lib/superAdminService.js";
import { useAuth } from "../context/AuthContext.jsx";
import { Card, Button, Input, FormField, Select, Dialog, Badge, Textarea } from "../components/ui/index.jsx";
import { cn } from "../lib/utils";
import { toast } from "../components/ui/Toaster.jsx";
import { LayoutDashboard, Building2, UserCog, Plus, ShieldAlert, CheckCircle2, Search, UserPlus2, UserPlus, Crown, Eye, Pencil, PauseCircle, KeyRound, ArrowLeft, FileText, Gauge, Palette, Mail, CalendarClock, Save } from "lucide-react";

// Panel SA: PAGE_SIZE alto a propósito — el superadmin necesita ver más de un vistazo
// (criterio H-02 / F05 §4.5). Paginación numerada simple, server-side.
// 10 en prod; bajar a 5 solo para smoke local de paginación (F05.2).
const PAGE_SIZE = 10;

// Roles que muestra la tarjeta "Personal Administrativo de la Institución". Preserva
// el filtro client-side que existía (ADMIN/OWNER), ahora aplicado server-side
// para que la paginación cuente solo administradores, no pacientes/médicos de la clínica.
const ADMIN_ROLES = ['ADMIN', 'OWNER'];

// Catálogo de contrato de clínica (F05.1). Los `value` son EXACTAMENTE los del CHECK
// de la migración 20260624200506_f05_1_clinics_contract_branding.sql; los `label` son
// legibles para la UI. No inventar valores: extender la lista requiere migrar el CHECK.
const PLAN_OPTIONS = [
  { value: "TRIAL", label: "Trial" },
  { value: "BASICO", label: "Básico" },
  { value: "PRO", label: "Pro" },
];

const CLINIC_TYPE_OPTIONS = [
  { value: "GENERAL", label: "Clínica general" },
  { value: "NUTRICION", label: "Nutrición" },
  { value: "ODONTOLOGIA", label: "Odontología" },
];

// Sets de valores válidos para validar antes del insert (defensa cliente; el CHECK
// del servidor es la autoridad final).
const PLAN_VALUES = PLAN_OPTIONS.map(o => o.value);
const CLINIC_TYPE_VALUES = CLINIC_TYPE_OPTIONS.map(o => o.value);

// Lookups value→label para la TABLA de clínicas (F05.3c-ii). NO redefinen el mapeo:
// derivan de las MISMAS constantes del alta (PLAN_OPTIONS / CLINIC_TYPE_OPTIONS).
const PLAN_LABELS = Object.fromEntries(PLAN_OPTIONS.map(o => [o.value, o.label]));
const CLINIC_TYPE_LABELS = Object.fromEntries(CLINIC_TYPE_OPTIONS.map(o => [o.value, o.label]));

// Form de clínica vacío para el ALTA. plan: "TRIAL" coincide con el DEFAULT de la
// columna; clinic_type: "" fuerza una elección consciente (la columna no tiene default).
const EMPTY_CLINIC_FORM = { name: "", plan: "TRIAL", clinic_type: "" };

// Mapea el row de `clinics` al shape del form de la FICHA (F05.3c-ii.b). Normaliza para
// los inputs controlados: null → "" (texto/number vacío), timestamptz → "YYYY-MM-DD"
// (input date). Devuelve SIEMPRE el shape completo (evita inputs uncontrolled si clinic
// es undefined, p.ej. mientras refresca el listado).
function clinicToForm(clinic) {
  const s = (v) => (v === null || v === undefined ? "" : v);
  return {
    name: s(clinic?.name),
    plan: s(clinic?.plan),
    clinic_type: s(clinic?.clinic_type),
    trial_ends_at: clinic?.trial_ends_at ? String(clinic.trial_ends_at).slice(0, 10) : "",
    max_receptionistas: s(clinic?.max_receptionistas),
    max_doctors: s(clinic?.max_doctors),
    max_staff: s(clinic?.max_staff),
    max_patients: s(clinic?.max_patients),
    logo_url: s(clinic?.logo_url),
    brand_color: s(clinic?.brand_color),
    sender_email: s(clinic?.sender_email),
    reservation_min_hours: s(clinic?.reservation_min_hours),
    reservation_max_days: s(clinic?.reservation_max_days),
    cancellation_policy: s(clinic?.cancellation_policy),
  };
}

// Pestañas de la Ficha (F05.3c-ii.c). 6 de datos (una por ClinicSection existente, mismo
// contenido reubicado) + "usuarios" (listado de staff bajo demanda, solo lectura).
const CLINIC_TABS = [
  { key: 'identidad', label: 'Identidad' },
  { key: 'contrato', label: 'Contrato' },
  { key: 'limites', label: 'Límites' },
  { key: 'branding', label: 'Branding' },
  { key: 'notificaciones', label: 'Notificaciones' },
  { key: 'agenda', label: 'Agenda' },
  { key: 'usuarios', label: 'Usuarios' },
];

export default function SuperAdmin() {
  const { adminRegisterUser } = useAuth();

  // Lista COMPLETA (lite) de clínicas. La refrescan los flujos de update/alta de clínica
  // y se usa como fallback para resolver el nombre de la clínica destino del alta.
  const [clinics, setClinics] = useState([]);

  // LISTADO paginado de clínicas (izquierda) — server-side (range + ilike por name).
  const [clinicsList, setClinicsList] = useState([]);
  const [clinicsPage, setClinicsPage] = useState(0);
  const [clinicsTotal, setClinicsTotal] = useState(0);
  const [clinicsSearch, setClinicsSearch] = useState("");
  const [clinicsSearchDebounced, setClinicsSearchDebounced] = useState("");

  // LISTADO paginado de staff (derecha) — server-side, scoped a selectedClinicId + ADMIN_ROLES.
  const [staff, setStaff] = useState([]);
  const [staffPage, setStaffPage] = useState(0);
  const [staffTotal, setStaffTotal] = useState(0);
  const [staffSearch, setStaffSearch] = useState("");
  const [staffSearchDebounced, setStaffSearchDebounced] = useState("");

  const [loading, setLoading] = useState(true);
  // Form de alta de clínica (name/plan/clinic_type). Mismo shape que consumirá
  // <ClinicFormFields>, así la edición (F05.3c-ii) reusa el componente con valores
  // precargados sin reescribir el form.
  const [clinicForm, setClinicForm] = useState(EMPTY_CLINIC_FORM);
  const [isClinicModalOpen, setIsClinicModalOpen] = useState(false);

  // Navegación list ↔ Ficha (vista aparte, NO modal). mode: 'view' | 'edit'.
  const [clinicNav, setClinicNav] = useState({ view: 'list', clinicId: null, mode: 'view' });
  const [isUpdatingClinic, setIsUpdatingClinic] = useState(false);

  // selectedClinicId y todo el subsistema de staff (fetchStaff, handleSelectClinic,
  // handleOpenCreateUserModal, handleCreateUser, createForm, el modal de usuario) quedan
  // INTACTOS pero desconectados de la vista en ii.a: el panel de staff salió del listado
  // y se re-hospeda dentro de la Ficha en F05.3c-ii.b reusando esta misma lógica.
  const [selectedClinicId, setSelectedClinicId] = useState(null);

  const [isCreateUserModalOpen, setIsCreateUserModalOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: "",
    email: "",
    password: "",
    role: "OWNER",
    clinic_id: ""
  });
  // Clínica destino del alta (iii-B): SIEMPRE la de la Ficha abierta, fija/no editable.
  const [createUserClinic, setCreateUserClinic] = useState(null);

  // Lista completa de clínicas (selectores) — una sola vez al montar.
  useEffect(() => {
    fetchAllClinics();
  }, []);

  // Debounce búsqueda de clínicas (300ms): al cambiar el término, volver a page 0.
  useEffect(() => {
    const t = setTimeout(() => {
      setClinicsPage(0);
      setClinicsSearchDebounced(clinicsSearch.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [clinicsSearch]);

  // Refetch del listado de clínicas (server-side) al cambiar page o término debounced.
  useEffect(() => {
    fetchClinics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicsPage, clinicsSearchDebounced]);

  // Debounce búsqueda de staff (300ms): al cambiar el término, volver a page 0.
  useEffect(() => {
    const t = setTimeout(() => {
      setStaffPage(0);
      setStaffSearchDebounced(staffSearch.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [staffSearch]);

  // Refetch del listado de staff (server-side) scoped a la clínica seleccionada.
  // Sin clínica seleccionada no se fetchea; `staff` queda en su estado inicial ([]).
  // (selectedClinicId solo pasa de null→id vía handleSelectClinic, nunca vuelve a null.)
  useEffect(() => {
    if (!selectedClinicId) return;
    fetchStaff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClinicId, staffPage, staffSearchDebounced]);

  const fetchAllClinics = async () => {
    const rows = await superAdminService.getAllClinics();
    setClinics(rows);
  };

  // NOTA: no togglea `loading` (eso es solo el gate de carga inicial). Las refetch de
  // paginación/búsqueda actualizan el listado sin blanquear todo el panel.
  const fetchClinics = async () => {
    try {
      const { rows, total } = await superAdminService.getClinics({
        page: clinicsPage,
        pageSize: PAGE_SIZE,
        search: clinicsSearchDebounced,
      });
      setClinicsList(rows);
      setClinicsTotal(total);
      // Devuelve las filas frescas: el estado `clinicsList` queda stale dentro del mismo
      // closure tras el await, así que quien refresca (p.ej. handleUpdateClinic) lee la
      // página recién traída por acá, sin query extra. No altera la paginación (F05.2).
      return rows;
    } catch (err) {
      console.error("Error fetching clinics:", err);
      toast("Error al cargar clínicas", "error");
      return [];
    } finally {
      setLoading(false);
    }
  };

  const fetchStaff = async () => {
    try {
      const { rows, total } = await superAdminService.getStaffProfiles({
        page: staffPage,
        pageSize: PAGE_SIZE,
        search: staffSearchDebounced,
        clinicId: selectedClinicId,
        roles: ADMIN_ROLES,
      });
      setStaff(rows);
      setStaffTotal(total);
    } catch (err) {
      console.error("Error fetching staff:", err);
      toast("Error al cargar el personal de la clínica", "error");
    }
  };

  // Al seleccionar una clínica (botón "Cargar usuarios" de la Ficha): resetear paginación
  // y búsqueda del staff (page 0) y limpiar el listado previo, para no mostrar staff de
  // otra clínica mientras resuelve el fetch. Setear selectedClinicId dispara la useEffect
  // preservada que trae el staff (carga diferida: solo acá, no al abrir la Ficha).
  const handleSelectClinic = (id) => {
    setSelectedClinicId(id);
    setStaffPage(0);
    setStaffSearch("");
    setStaffSearchDebounced("");
    setStaff([]);
    setStaffTotal(0);
  };

  // Abre el modal de alta reseteando el form a su estado vacío (plan=TRIAL, type="").
  const handleOpenClinicModal = () => {
    setClinicForm(EMPTY_CLINIC_FORM);
    setIsClinicModalOpen(true);
  };

  // Navegación a la Ficha de clínica (vista aparte). Ver → modo lectura; Editar → modo
  // edición; Volver → listado. handleSwitchToEdit lo usa el botón "Editar" de la Ficha.
  const handleViewClinic = (id) => setClinicNav({ view: 'detail', clinicId: id, mode: 'view' });
  const handleEditClinic = (id) => setClinicNav({ view: 'detail', clinicId: id, mode: 'edit' });
  const handleBackToList = () => setClinicNav({ view: 'list', clinicId: null, mode: 'view' });
  const handleSwitchToEdit = () => setClinicNav(nav => ({ ...nav, mode: 'edit' }));
  const handleSwitchToView = () => setClinicNav(nav => ({ ...nav, mode: 'view' }));  // Cancelar: vuelve a Ver, misma clínica

  // Persistencia de la Ficha (F05.3c-ii.b). Escritura SA-only sobre `clinics` (§9.1):
  // SIN .eq('clinic_id') — la vista SA es cross-tenant legítima y el RLS de SA gobierna.
  // Manda SOLO las columnas de la Ficha (no toca active/id/created_at). Integers nullable:
  // "" → null. max_receptionistas es NOT NULL (cuota viva) → se exige entero ≥ 0.
  const handleUpdateClinic = async (clinicId, form) => {
    const name = (form.name || "").trim();
    if (!name) { toast("El nombre de la clínica es obligatorio", "error"); return; }
    if (!PLAN_VALUES.includes(form.plan)) { toast("Seleccioná un plan válido", "error"); return; }
    if (!CLINIC_TYPE_VALUES.includes(form.clinic_type)) { toast("Seleccioná un tipo de clínica válido", "error"); return; }

    const toInt = (v) => (v === "" || v === null || v === undefined) ? null : Number(v);

    // max_receptionistas (NOT NULL, con efecto): entero ≥ 0 obligatorio.
    const recep = Number(form.max_receptionistas);
    if (form.max_receptionistas === "" || !Number.isInteger(recep) || recep < 0) {
      toast("El máximo de recepcionistas debe ser un entero ≥ 0", "error");
      return;
    }

    // Integers nullable de F05.1: "" → null; el resto debe respetar el CHECK (≥ 0).
    const intCols = {
      max_doctors: toInt(form.max_doctors),
      max_staff: toInt(form.max_staff),
      max_patients: toInt(form.max_patients),
      reservation_min_hours: toInt(form.reservation_min_hours),
      reservation_max_days: toInt(form.reservation_max_days),
    };
    for (const v of Object.values(intCols)) {
      if (v !== null && (!Number.isInteger(v) || v < 0)) {
        toast("Los valores numéricos deben ser enteros ≥ 0", "error");
        return;
      }
    }

    const toText = (v) => { const t = (v ?? "").toString().trim(); return t === "" ? null : t; };
    const payload = {
      name,
      plan: form.plan,
      clinic_type: form.clinic_type,
      trial_ends_at: form.trial_ends_at ? form.trial_ends_at : null,
      max_receptionistas: recep,
      ...intCols,
      logo_url: toText(form.logo_url),
      brand_color: toText(form.brand_color),
      sender_email: toText(form.sender_email),
      cancellation_policy: toText(form.cancellation_policy),
    };

    try {
      setIsUpdatingClinic(true);
      const { error } = await supabase.from('clinics').update(payload).eq('id', clinicId);
      if (error) throw error;
      toast("Clínica actualizada correctamente", "success");
      const rows = await fetchClinics();  // refresca el listado paginado (F05.2) y devuelve la página fresca
      await fetchAllClinics();            // selectores (lite); no participa en la detección
      // Post-guardado: detectar sobre la lista YA refrescada (sin query extra) si la clínica
      // sigue en la página visible. Si el cambio (típicamente el name) la reordenó fuera de
      // la página, volver al listado en silencio; si sigue, quedarse en modo Ver (como hoy).
      const stillOnPage = Array.isArray(rows) && rows.some(c => c.id === clinicId);
      if (stillOnPage) {
        setClinicNav(nav => ({ ...nav, mode: 'view' }));  // comportamiento actual
      } else {
        handleBackToList();  // se mudó de página → al listado, automático y silencioso
      }
    } catch (err) {
      console.error("Error updating clinic:", err);
      toast("Error al actualizar la clínica", "error");
    } finally {
      setIsUpdatingClinic(false);
    }
  };

  const handleCreateClinic = async (e) => {
    e.preventDefault();
    const name = clinicForm.name.trim();
    // Validación cliente: name no vacío + plan/clinic_type dentro del set del CHECK.
    if (!name) {
      toast("El nombre de la clínica es obligatorio", "error");
      return;
    }
    if (!PLAN_VALUES.includes(clinicForm.plan)) {
      toast("Seleccioná un plan válido", "error");
      return;
    }
    if (!CLINIC_TYPE_VALUES.includes(clinicForm.clinic_type)) {
      toast("Seleccioná un tipo de clínica", "error");
      return;
    }
    try {
      // Alta: SOLO name + plan + clinic_type. El resto de columnas de `clinics`
      // (límites, branding, ventana de reserva) quedan en su DEFAULT/null y se
      // completan en la Ficha de edición (F05.3c-ii).
      const { error } = await supabase.from('clinics').insert([{
        name,
        plan: clinicForm.plan,
        clinic_type: clinicForm.clinic_type,
      }]);
      if (error) throw error;
      toast("Clínica creada correctamente", "success");
      setClinicForm(EMPTY_CLINIC_FORM);
      setIsClinicModalOpen(false);
      fetchClinics();      // refresca el listado paginado
      fetchAllClinics();   // refresca los selectores (lista completa)
    } catch (err) {
      console.error("Error creating clinic:", err);
      toast("Error al crear clínica", "error");
    }
  };

  // El listado de "Personal Administrativo" (staff) ahora viene paginado y filtrado
  // server-side (ver fetchStaff / getStaffProfiles con clinicId + ADMIN_ROLES).

  // Abre el alta con la clínica de la Ficha como destino FIJO (no editable). `clinic` lo
  // pasa la pestaña Usuarios (ClinicUsersTab); su id es el clinic_id que viaja como override
  // cross-clínica del SA a create-staff-user (F05.3a). Nunca un valor elegido por el usuario.
  const handleOpenCreateUserModal = (clinic) => {
    setCreateUserClinic(clinic ? { id: clinic.id, name: clinic.name } : null);
    setCreateForm({ fullName: "", email: "", password: "", role: "OWNER", clinic_id: clinic?.id || "" });
    setIsCreateUserModalOpen(true);
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (!createForm.fullName || !createForm.email || !createForm.password || !createForm.role || !createForm.clinic_id) {
      toast("Completá todos los campos", "error");
      return;
    }
    try {
      setIsCreating(true);
      // clinic_id se pasa directamente — adminRegisterUser lo incluye en el retry UPDATE
      await adminRegisterUser(createForm.email, createForm.password, createForm.fullName, createForm.role, createForm.clinic_id);
      toast(`${createForm.role} creado y asignado correctamente`, "success");
      setIsCreateUserModalOpen(false);
      fetchStaff();   // refresca el listado de staff de la clínica seleccionada
    } catch (err) {
      toast(err.message || "Error al crear usuario", "error");
    } finally {
      setIsCreating(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
      </div>
    );
  }

  // Habilita "Crear Clínica" solo con name + plan + clinic_type válidos.
  const isClinicFormValid =
    clinicForm.name.trim() &&
    PLAN_VALUES.includes(clinicForm.plan) &&
    CLINIC_TYPE_VALUES.includes(clinicForm.clinic_type);

  return (
    <div className="font-sans antialiased text-slate-900 selection:bg-sky-100 bg-slate-100 min-h-screen">
      {/* Ancho: sin max-w/mx-auto — llena flex-1 menos p-8, igual que Archivo de Turnos
          (<main flex-1 p-8> + Turnos en space-y-6 sin cap). Aplica a tabla y Ficha. */}
      <div className="space-y-10 pb-20 p-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 tracking-tight flex items-center gap-3">
              <LayoutDashboard className="text-sky-500" /> Backoffice Central
            </h1>
            <p className="text-slate-500 font-medium mt-1 type-meta">
              SaaS Multi-tenant Control Center
            </p>
          </div>
        </div>

        {clinicNav.view === 'detail' ? (
          /* FICHA DE CLÍNICA (vista aparte, NO modal). Placeholder en ii.a; contenido real en ii.b. */
          <ClinicDetail
            clinic={clinicsList.find(c => c.id === clinicNav.clinicId)}
            mode={clinicNav.mode}
            onBack={handleBackToList}
            onEdit={handleSwitchToEdit}
            onCancel={handleSwitchToView}
            onSave={(form) => handleUpdateClinic(clinicNav.clinicId, form)}
            saving={isUpdatingClinic}
            staffPanel={{
              staff,
              staffTotal,
              staffPage,
              setStaffPage,
              staffSearch,
              setStaffSearch,
              staffSearchDebounced,
              selectedClinicId,
              onLoad: handleSelectClinic,
              onRefresh: fetchStaff,
              onCreateUser: handleOpenCreateUserModal,
            }}
          />
        ) : (
          /* LISTADO DE CLÍNICAS — tabla full-width estilo "Archivo de Turnos" (F05.3c-ii.a).
             Consume tal cual la paginación/búsqueda de F05.2 (clinicsList, clinicsPage,
             clinicsTotal, clinicsSearch) — esa lógica NO se modifica. El panel de staff salió
             del listado y se re-hospeda dentro de la Ficha en ii.b. */
          <section className="space-y-6">
            <Card className="p-8 border-none shadow-xl shadow-slate-200/50 relative overflow-hidden bg-white/80 backdrop-blur-sm">
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-sky-400 via-indigo-500 to-purple-500 opacity-50" />

              {/* Header: ícono + título + alta (F05.3c-i, handleOpenClinicModal intacto) */}
              <div className="flex items-center justify-between gap-4 mb-8">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                    <Building2 size={20} />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-slate-800 tracking-tight">Instituciones</h3>
                    <p className="type-meta mt-1">Catálogo de clínicas del SaaS</p>
                  </div>
                </div>
                <Button variant="primary" size="sm" onClick={handleOpenClinicModal} className="h-9 gap-1.5 font-bold font-sans">
                  <Plus size={15} /> Nueva institución
                </Button>
              </div>

              {/* Búsqueda server-side por nombre (ilike) — resetea a page 0 (ver useEffect, F05.2). */}
              <div className="relative mb-6 max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <Input
                  placeholder="Buscar institución por nombre..."
                  value={clinicsSearch}
                  onChange={(e) => setClinicsSearch(e.target.value)}
                  className="pl-9 h-10 font-sans"
                />
              </div>

              {/* Tabla de clínicas */}
              <div className="overflow-x-auto rounded-3xl border border-slate-100 shadow-sm bg-white">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100">
                      <th className="px-8 py-5 type-section">Clínica</th>
                      <th className="px-8 py-5 type-section">Tipo (HCD)</th>
                      <th className="px-8 py-5 type-section">Plan</th>
                      <th className="px-8 py-5 type-section">Estado</th>
                      <th className="px-8 py-5 type-section text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {clinicsList.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-8 py-20 text-center">
                          <div className="flex flex-col items-center gap-3 opacity-40">
                            <Building2 size={48} className="text-slate-300" />
                            <p className="type-meta text-slate-500">
                              {clinicsSearchDebounced ? "Sin instituciones que coincidan con la búsqueda." : "No hay instituciones registradas."}
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : clinicsList.map(clinic => (
                      <tr key={clinic.id} className="hover:bg-sky-50/30 transition-all group">
                        {/* Clínica: avatar (iniciales) + nombre */}
                        <td className="px-8 py-6">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs bg-slate-100 text-slate-500 group-hover:bg-sky-500 group-hover:text-white transition-colors shrink-0">
                              {clinic.name.substring(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <p className="font-bold text-slate-800 group-hover:text-sky-700 transition-colors">{clinic.name}</p>
                              <p className="type-meta">ID: {clinic.id.split('-')[0]}</p>
                            </div>
                          </div>
                        </td>
                        {/* Tipo (HCD): label legible reusando CLINIC_TYPE_LABELS; guion si null */}
                        <td className="px-8 py-6">
                          <span className="text-slate-600 font-medium">
                            {clinic.clinic_type ? (CLINIC_TYPE_LABELS[clinic.clinic_type] || clinic.clinic_type) : "—"}
                          </span>
                        </td>
                        {/* Plan: badge pastel (label reusa PLAN_LABELS) */}
                        <td className="px-8 py-6">
                          {clinic.plan ? (
                            <Badge className={cn(
                              "px-3 py-1 rounded-2xl border type-meta shadow-sm",
                              clinic.plan === 'PRO' ? 'bg-indigo-50 text-indigo-600 border-indigo-100/50' :
                              clinic.plan === 'BASICO' ? 'bg-sky-50 text-sky-600 border-sky-100/50' :
                              'bg-slate-100 text-slate-500 border-slate-200/50'
                            )}>
                              {PLAN_LABELS[clinic.plan] || clinic.plan}
                            </Badge>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        {/* Estado: clinics.active (NOT NULL DEFAULT true) → Activa/Suspendida */}
                        <td className="px-8 py-6">
                          <Badge className={cn(
                            "px-3 py-1 rounded-2xl border type-meta shadow-sm",
                            clinic.active ? 'bg-emerald-50 text-emerald-600 border-emerald-100/50' : 'bg-amber-50 text-amber-600 border-amber-100/50'
                          )}>
                            {clinic.active ? "Activa" : "Suspendida"}
                          </Badge>
                        </td>
                        {/* Acciones: Ver (ojo) / Editar (lápiz) / Suspender (pausa, INERTE) */}
                        <td className="px-8 py-6">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleViewClinic(clinic.id)}
                              title="Ver ficha"
                              aria-label="Ver ficha"
                              className="p-2 rounded-xl text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition-colors"
                            >
                              <Eye size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditClinic(clinic.id)}
                              title="Editar ficha"
                              aria-label="Editar ficha"
                              className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
                            >
                              <Pencil size={16} />
                            </button>
                            {/* INERTE: disabled + "Próximamente". La suspensión real es feature aparte
                                (ninguna perilla que mienta). */}
                            <button
                              type="button"
                              disabled
                              title="Suspender — Próximamente"
                              aria-label="Suspender (próximamente)"
                              className="p-2 rounded-xl text-slate-300 opacity-50 cursor-not-allowed"
                            >
                              <PauseCircle size={16} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Paginador F05.2 — intacto, consume el mismo estado (clinicsPage/clinicsTotal). */}
              <div className="mt-8">
                <Paginador
                  page={clinicsPage}
                  pageSize={PAGE_SIZE}
                  total={clinicsTotal}
                  onPrev={() => setClinicsPage(p => Math.max(0, p - 1))}
                  onNext={() => setClinicsPage(p => p + 1)}
                />
              </div>
            </Card>
          </section>
        )}

        {/* CREATE CLINIC MODAL */}
        <Dialog
          open={isClinicModalOpen}
          onClose={() => setIsClinicModalOpen(false)}
          title="Registrar Nueva Institución"
          footer={
            <>
              <Button variant="ghost" onClick={() => setIsClinicModalOpen(false)}>Cancelar</Button>
              <Button onClick={handleCreateClinic} disabled={!isClinicFormValid}>Crear Clínica</Button>
            </>
          }
        >
          <form onSubmit={handleCreateClinic} className="space-y-4">
            {/* Campos compartidos con la edición (F05.3c-ii): modo "create" → vacíos. */}
            <ClinicFormFields values={clinicForm} onChange={setClinicForm} autoFocusName />
            <p className="type-meta italic border-l-2 border-sky-400 pl-3">
              Al crear la clínica, se generará un ID único de aislamiento multitenant en la base de datos automáticamente.
            </p>
          </form>
        </Dialog>

        {/* CREATE USER MODAL */}
        <Dialog
          open={isCreateUserModalOpen}
          onClose={() => !isCreating && setIsCreateUserModalOpen(false)}
          title={`Crear nuevo usuario${createUserClinic?.name ? ` · ${createUserClinic.name}` : ""}`}
        >
          <form onSubmit={handleCreateUser} className="space-y-5">

            {/* Role selector con visual destacado */}
            <div className="grid grid-cols-2 gap-3">
              {[
                { value: "OWNER", label: "Owner", desc: "Profesional independiente", color: "indigo", icon: Crown },
                { value: "ADMIN", label: "Admin", desc: "Director de clínica", color: "sky", icon: UserCog },
              ].map(({ value, label, desc, color, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setCreateForm({ ...createForm, role: value })}
                  className={`p-4 rounded-2xl border-2 text-left transition-all ${
                    createForm.role === value
                      ? color === 'indigo'
                        ? 'border-indigo-500 bg-indigo-50'
                        : 'border-sky-500 bg-sky-50'
                      : 'border-slate-100 bg-white hover:border-slate-200'
                  }`}
                >
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center mb-2 ${
                    createForm.role === value
                      ? color === 'indigo' ? 'bg-indigo-500 text-white' : 'bg-sky-500 text-white'
                      : 'bg-slate-100 text-slate-400'
                  }`}>
                    <Icon size={16} />
                  </div>
                  <p className="font-bold text-slate-800 text-sm font-sans">{label}</p>
                  <p className="type-meta text-slate-400 mt-0.5 font-sans">{desc}</p>
                </button>
              ))}
            </div>

            {createForm.role === 'OWNER' && (
              <div className="p-3 bg-indigo-50 rounded-xl flex items-start gap-3 border border-indigo-100">
                <Crown size={15} className="text-indigo-500 shrink-0 mt-0.5" />
                <p className="type-meta text-indigo-700 font-sans leading-relaxed">
                  <strong>Recordá:</strong> el OWNER nace sin ficha médica. Deberá completar su matrícula y agenda desde Ajustes de su clínica.
                </p>
              </div>
            )}

            <FormField label="Nombre completo">
              <Input
                value={createForm.fullName}
                onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })}
                placeholder="Ej. Dra. Ana López"
                className="font-sans"
                required
              />
            </FormField>

            <FormField label="Email">
              <Input
                type="email"
                value={createForm.email}
                onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
                placeholder="ana.lopez@consultorio.com"
                className="font-sans"
                required
              />
            </FormField>

            <FormField label="Contraseña temporal">
              <Input
                type="password"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                placeholder="Mínimo 6 caracteres"
                className="font-sans"
                required
                minLength={6}
              />
            </FormField>

            {/* Institución FIJA: el destino lo da el contexto de la Ficha, no es editable.
                El clinic_id viaja en createForm.clinic_id (seteado al abrir el modal). */}
            <FormField label="Institución">
              <div className="flex items-center gap-2.5 px-4 h-11 rounded-xl border border-slate-200 bg-slate-50 font-sans">
                <Building2 size={15} className="text-slate-400 shrink-0" />
                <span className="font-semibold text-sm text-slate-700 truncate">{createUserClinic?.name || clinics.find(c => c.id === createForm.clinic_id)?.name || "—"}</span>
                <span className="ml-auto type-meta text-slate-400">Destino fijo</span>
              </div>
            </FormField>

            <div className="p-3 bg-amber-50 rounded-xl flex items-center gap-3 border border-amber-100">
              <ShieldAlert size={15} className="text-amber-500 shrink-0" />
              <p className="type-meta text-amber-700 font-sans">
                La sesión del SuperAdmin no se verá afectada. Se usa un cliente aislado para la creación.
              </p>
            </div>

            <div className="flex gap-3 justify-end pt-1">
              <Button variant="ghost" type="button" onClick={() => setIsCreateUserModalOpen(false)} disabled={isCreating} className="font-sans">
                Cancelar
              </Button>
              <Button variant="primary" type="submit" disabled={isCreating} className="font-sans">
                {isCreating ? "Creando..." : `Crear ${createForm.role}`}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </div>
  );
}

// FICHA DE CLÍNICA — vista aparte (NO modal). Contenedor fijo arriba (header de ii.a +
// barra de pestañas pill toggle estilo Archivo de Turnos) y contenido que cambia abajo
// según la pestaña activa. 6 pestañas de datos (cada una = SU ClinicSection existente, tal
// cual; el form `form` conserva TODOS los campos aunque solo se muestre una) + "usuarios"
// (listado de staff bajo demanda, solo lectura). Guardar/Editar aplican solo a las
// pestañas de datos. `clinic` es el row completo (clinicsList, select('*')).
function ClinicDetail({ clinic, mode, onBack, onEdit, onCancel, onSave, saving, staffPanel }) {
  const isEdit = mode === 'edit';
  const [form, setForm] = useState(() => clinicToForm(clinic));
  const [activeTab, setActiveTab] = useState('identidad');

  // Re-sincroniza el form al entrar a la Ficha, cambiar de modo, o tras guardar+refetch.
  useEffect(() => {
    setForm(clinicToForm(clinic));
  }, [clinic, mode]);

  const isUsers = activeTab === 'usuarios';

  // Cancelar edición: descarta los cambios en memoria (el form vuelve a los valores
  // ORIGINALES de la clínica) y vuelve a modo Ver de la MISMA clínica — no sale al listado,
  // no toca la DB. El re-sync por useEffect([clinic, mode]) también restaura al cambiar de
  // modo; el reset explícito lo hace robusto ante cambios futuros de esas deps.
  const handleCancelEdit = () => {
    setForm(clinicToForm(clinic));
    onCancel();
  };

  return (
    <section className="space-y-6 animate-in fade-in duration-500">
      <Card className="p-8 border-none shadow-xl shadow-slate-200/50 relative overflow-hidden bg-white/80 backdrop-blur-sm">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-sky-400 via-indigo-500 to-purple-500 opacity-50" />

        {/* CONTENEDOR FIJO ARRIBA — Header (ii.a): Volver + identidad + indicador de modo. */}
        <div className="flex items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="sm" onClick={onBack} className="gap-1.5 font-sans">
              <ArrowLeft size={16} /> Volver
            </Button>
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-sky-500 text-white flex items-center justify-center shadow-xl shadow-sky-200 font-black text-sm shrink-0">
                {clinic?.name?.substring(0, 2).toUpperCase() || "—"}
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-800 tracking-tight">{clinic?.name || "Clínica"}</h3>
                <p className="type-meta mt-0.5">Ficha de institución</p>
              </div>
            </div>
          </div>
          <Badge className={cn(
            "px-4 py-1.5 rounded-2xl border type-meta shadow-sm",
            isEdit ? 'bg-indigo-50 text-indigo-600 border-indigo-100/50' : 'bg-slate-100 text-slate-500 border-slate-200/50'
          )}>
            {isEdit ? "Modo edición" : "Solo lectura"}
          </Badge>
        </div>

        {/* Barra de pestañas (pill toggle, estilo Archivo de Turnos). */}
        <div className="flex gap-1 bg-slate-100 p-1 rounded-2xl w-fit max-w-full overflow-x-auto no-scrollbar mb-8">
          {CLINIC_TABS.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={cn(
                "px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap",
                activeTab === t.key ? "bg-white text-sky-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* CONTENIDO de la pestaña activa. Datos → su ClinicSection (form completo en `form`,
            no se pierde al cambiar de pestaña). Usuarios → listado de staff bajo demanda. */}
        {isUsers ? (
          <ClinicUsersTab clinic={clinic} {...staffPanel} />
        ) : (
          <ClinicFormFields values={form} onChange={setForm} variant="full" readOnly={!isEdit} activeTab={activeTab} />
        )}

        {/* Acciones inferiores (SOLO pestañas de datos): Ver → "Editar"; Editar → "Cancelar"
            + "Guardar". El "Volver" al listado es el de ARRIBA (junto al nombre), intacto. */}
        {!isUsers && (
          <div className="flex justify-end gap-3 mt-8">
            {!isEdit ? (
              <Button variant="primary" onClick={onEdit} className="gap-1.5 font-sans">
                <Pencil size={15} /> Editar
              </Button>
            ) : (
              <>
                <Button variant="ghost" type="button" onClick={handleCancelEdit} disabled={saving} className="font-sans">
                  Cancelar
                </Button>
                <Button variant="primary" onClick={() => onSave(form)} disabled={saving} className="gap-1.5 font-sans">
                  <Save size={15} /> {saving ? "Guardando..." : "Guardar"}
                </Button>
              </>
            )}
          </div>
        )}
      </Card>
    </section>
  );
}

// Pestaña USUARIOS — listado de staff de la clínica, BAJO DEMANDA (ii.c).
// No dispara query al entrar: muestra el botón "Cargar usuarios", que llama onLoad
// (=handleSelectClinic) y recién ahí la useEffect preservada trae el staff. Reusa la
// paginación/búsqueda de staff de F05.2. Acciones de DESACTIVAR/REACTIVAR por fila
// (iii-A): reusan adminDisableUser/adminEnableUser de AuthContext (RPC desactivar_perfil/
// reactivar_perfil, que aceptan al superadmin cross-clínica). El alta de usuario es iii-B.
function ClinicUsersTab({ clinic, staff, staffTotal, staffPage, setStaffPage, staffSearch, setStaffSearch, staffSearchDebounced, selectedClinicId, onLoad, onRefresh, onCreateUser }) {
  const { canDisableUsers, adminDisableUser, adminEnableUser, canResetOtherUsersPassword, adminResetPassword } = useAuth();
  const [disableTarget, setDisableTarget] = useState(null); // usuario pendiente de confirmar desactivación
  const [actingId, setActingId] = useState(null);           // id de la fila en curso (desactivar/reactivar)
  const [resetTarget, setResetTarget] = useState(null);     // usuario pendiente de confirmar envío de recovery
  const [resetting, setResetting] = useState(false);        // envío de recovery en curso (modal)

  const loaded = !!clinic && selectedClinicId === clinic.id;

  // Solo ADMIN/OWNER son accionables. La lista ya viene filtrada server-side por ADMIN_ROLES
  // (getStaffProfiles), así que este guard siempre da true acá; es explícito para respetar el
  // acotamiento de la tarjeta y no accionar sobre roles fuera de ADMIN/OWNER.
  const canAct = (user) => canDisableUsers && ADMIN_ROLES.includes(user.role);

  // Recuperar contraseña por fila (iii-C): mismo acotamiento ADMIN/OWNER, gateado por el
  // permiso específico (incluye superadmin). Reusa adminResetPassword → Edge Function
  // send-recovery-email (sin barrera cross-clínica). NO maneja contraseñas: solo dispara el email.
  const canReset = (user) => canResetOtherUsersPassword && ADMIN_ROLES.includes(user.role);

  // Reactivar: restaura acceso (no destructivo) → directo, sin modal. Tras éxito, refresca la
  // lista de la clínica (onRefresh = fetchStaff) para reflejar el nuevo estado de la fila.
  const handleEnable = async (user) => {
    try {
      setActingId(user.id);
      await adminEnableUser(user.id);
      toast(`${user.full_name || "Usuario"} reactivado`);
      await onRefresh?.();
    } catch (err) {
      toast(err.message || "Error al reactivar el usuario", "error");
    } finally {
      setActingId(null);
    }
  };

  // Desactivar: pasa por modal de confirmación (quita acceso). Tras éxito, cierra y refresca.
  const confirmDisable = async () => {
    if (!disableTarget) return;
    try {
      setActingId(disableTarget.id);
      await adminDisableUser(disableTarget.id);
      toast(`${disableTarget.full_name || "Usuario"} desactivado`);
      setDisableTarget(null);
      await onRefresh?.();
    } catch (err) {
      toast(err.message || "Error al desactivar el usuario", "error");
    } finally {
      setActingId(null);
    }
  };

  // Recuperar contraseña: pasa por modal de confirmación (manda email). NO refresca la lista —
  // el reset no cambia el estado visible del usuario, solo dispara el link de recuperación.
  const confirmReset = async () => {
    if (!resetTarget) return;
    try {
      setResetting(true);
      await adminResetPassword(resetTarget.email);
      toast(`Se envió el link de recuperación a ${resetTarget.email}`);
      setResetTarget(null);
    } catch (err) {
      toast(err.message || "No se pudo enviar el link de recuperación", "error");
    } finally {
      setResetting(false);
    }
  };

  if (!loaded) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 p-12 text-center">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-4">
          <UserCog size={26} className="text-slate-400" />
        </div>
        <p className="type-section text-slate-500">Usuarios de la institución</p>
        <p className="type-meta text-slate-400 mt-1 mb-5">El listado se carga bajo demanda para no pedir datos innecesarios.</p>
        <Button variant="primary" onClick={() => onLoad(clinic.id)} className="gap-1.5 font-sans">
          <UserCog size={15} /> Cargar usuarios
        </Button>
      </div>
    );
  }

  return (
    <>
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      {/* Header + búsqueda server-side. A la DERECHA, en orden: buscador (existente) y luego
          el botón "Nuevo usuario" (iii-B), que abre el alta con la clínica de la Ficha fija. */}
      <div className="p-4 bg-slate-50/50 border-b border-slate-100 flex items-center justify-between gap-3">
        <p className="type-section font-sans">Personal Administrativo de la Institución</p>
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-56 max-w-[40vw]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <Input
              placeholder="Buscar por nombre o email..."
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              className="pl-9 h-9 font-sans"
            />
          </div>
          <Button variant="primary" size="sm" onClick={() => onCreateUser?.(clinic)} className="shrink-0 gap-1.5 font-sans" title="Crear nuevo usuario">
            <UserPlus size={14} /> Nuevo usuario
          </Button>
        </div>
      </div>

      <div className="divide-y divide-slate-50">
        {staff.length === 0 ? (
          <div className="p-16 text-center flex flex-col items-center justify-center">
            <UserPlus2 size={40} className="text-slate-200 mb-3" />
            <p className="text-slate-400 font-bold text-sm font-sans">
              {staffSearchDebounced ? "Sin resultados para la búsqueda" : "No hay administradores asignados"}
            </p>
          </div>
        ) : (
          staff.map(user => {
            const inactive = !!user.deactivated_at; // estado de desactivación (RPC F-BUG11)
            const busy = actingId === user.id;
            return (
            <div key={user.id} className="p-5 flex items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors">
              {/* Bloque de identidad ATENUADO si el usuario está inactivo (la acción queda nítida). */}
              <div className={cn("flex items-center gap-4 min-w-0", inactive && "opacity-60")}>
                <div className="w-12 h-12 rounded-2xl bg-white border border-slate-100 flex items-center justify-center shadow-sm text-sky-500 font-black text-lg shrink-0">
                  {user.full_name?.substring(0, 1).toUpperCase() || "?"}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 text-base leading-tight font-sans truncate">{user.full_name}</p>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className={cn(
                      "text-[10px] font-semibold px-1.5 py-0.5 rounded font-sans flex items-center gap-1",
                      user.role === 'OWNER' ? 'bg-indigo-100 text-indigo-700' : 'bg-sky-100 text-sky-700'
                    )}>
                      {user.role === 'OWNER' && <Crown size={9} />}
                      {user.role}
                    </span>
                    {inactive && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded font-sans bg-slate-100 text-slate-500 border border-slate-200">
                        Inactivo
                      </span>
                    )}
                    <span className="type-meta font-sans">{user.email || user.dni || "Sin ID"}</span>
                  </div>
                </div>
              </div>

              {/* Acciones de fila. Solo para ADMIN/OWNER. Recuperar contraseña (iii-C) +
                  el toggle Desactivar/Reactivar (iii-A). */}
              {(canReset(user) || canAct(user)) && (
                <div className="flex items-center gap-2 shrink-0">
                  {canReset(user) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setResetTarget(user)}
                      disabled={!user.email || busy}
                      title={user.email ? "Enviar link de recuperación de contraseña" : "El usuario no tiene email"}
                      className="shrink-0 gap-1.5 font-sans text-violet-500 hover:bg-violet-50 hover:text-violet-600"
                    >
                      <KeyRound size={14} /> Recuperar contraseña
                    </Button>
                  )}
                  {canAct(user) && (
                    inactive ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleEnable(user)}
                        disabled={busy}
                        title="Reactivar usuario"
                        className="shrink-0 gap-1.5 font-sans text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
                      >
                        <CheckCircle2 size={14} /> {busy ? "Reactivando..." : "Reactivar"}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDisableTarget(user)}
                        disabled={busy}
                        title="Desactivar usuario"
                        className="shrink-0 gap-1.5 font-sans text-rose-500 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <PauseCircle size={14} /> Desactivar
                      </Button>
                    )
                  )}
                </div>
              )}
            </div>
            );
          })
        )}
      </div>

      <div className="p-4 border-t border-slate-100">
        <Paginador
          page={staffPage}
          pageSize={PAGE_SIZE}
          total={staffTotal}
          onPrev={() => setStaffPage(p => Math.max(0, p - 1))}
          onNext={() => setStaffPage(p => p + 1)}
        />
      </div>
    </div>

    {/* ── Modal de confirmación de DESACTIVACIÓN (reactivar no lleva modal) ── */}
    <Dialog
      open={!!disableTarget}
      onClose={() => actingId == null && setDisableTarget(null)}
      title="Desactivar usuario"
      maxWidth="max-w-md"
    >
      <div className="space-y-6">
        <div className="p-4 bg-amber-50 rounded-xl flex items-start gap-3 border border-amber-100">
          <ShieldAlert size={18} className="text-amber-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-amber-800 font-sans">¿Desactivar a {disableTarget?.full_name}?</p>
            <p className="type-meta text-amber-700 font-sans mt-1">Perderá acceso a la clínica. Es reversible.</p>
          </div>
        </div>
        <div className="flex gap-3 justify-end">
          <Button variant="ghost" type="button" onClick={() => setDisableTarget(null)} disabled={actingId != null} className="font-sans">
            Cancelar
          </Button>
          <Button variant="warning" type="button" onClick={confirmDisable} disabled={actingId != null} className="font-sans">
            {actingId != null ? "Desactivando..." : "Desactivar"}
          </Button>
        </div>
      </div>
    </Dialog>

    {/* ── Modal de confirmación de RECUPERACIÓN DE CONTRASEÑA (envía email, no cambia estado) ── */}
    <Dialog
      open={!!resetTarget}
      onClose={() => !resetting && setResetTarget(null)}
      title="Recuperar contraseña"
      maxWidth="max-w-md"
    >
      <div className="space-y-6">
        <div className="p-4 bg-violet-50 rounded-xl flex items-start gap-3 border border-violet-100">
          <KeyRound size={18} className="text-violet-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-violet-800 font-sans">¿Enviar link de recuperación a {resetTarget?.full_name}?</p>
            <p className="type-meta text-violet-700 font-sans mt-1">
              Se enviará a <strong>{resetTarget?.email}</strong>. El usuario define su nueva contraseña desde el link.
            </p>
          </div>
        </div>
        <div className="flex gap-3 justify-end">
          <Button variant="ghost" type="button" onClick={() => setResetTarget(null)} disabled={resetting} className="font-sans">
            Cancelar
          </Button>
          <Button variant="primary" type="button" onClick={confirmReset} disabled={resetting} className="font-sans">
            {resetting ? "Enviando..." : "Enviar link"}
          </Button>
        </div>
      </div>
    </Dialog>
    </>
  );
}

// Sección de la Ficha al estilo Ajustes (header ícono+título sobre grid de 2 columnas).
// Contenedor liviano (div, no Card) para no anidar cards dentro de la Card de la Ficha.
// `iconClass` se pasa como string estático completo (Tailwind no genera clases dinámicas
// interpoladas como `bg-${color}-50`).
function ClinicSection({ icon: Icon, title, subtitle, iconClass, children }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6">
      <div className="flex items-center gap-4 mb-6 border-b border-slate-100 pb-5">
        <div className={cn("w-12 h-12 rounded-2xl flex items-center justify-center border shrink-0", iconClass)}>
          <Icon size={22} />
        </div>
        <div>
          <h3 className="font-bold text-lg text-slate-800 tracking-tight">{title}</h3>
          {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">{children}</div>
    </div>
  );
}

// Hint sutil para campos INERTES (aún sin efecto). Los campos con efecto real
// (name, plan, clinic_type, max_receptionistas) NO lo llevan.
function FieldHint({ children }) {
  return <p className="type-meta text-slate-400 italic mt-1.5">{children}</p>;
}

// Campos de la FICHA DE CLÍNICA. Dos variantes:
//   - variant="create" (DEFAULT): SOLO name/plan/clinic_type, siempre editable. Es lo que
//     usa el modal de ALTA (F05.3c-i) — su render queda IDÉNTICO, no se toca.
//   - variant="full" (F05.3c-ii.b): TODOS los campos agrupados en secciones. `readOnly`
//     deshabilita todos los inputs (modo Ver) y al desactivarse los habilita (modo Editar).
// `values` es el shape de clinicToForm (o EMPTY_CLINIC_FORM en el alta); `onChange` emite
// el objeto completo actualizado.
function ClinicFormFields({ values, onChange, variant = 'create', readOnly = false, autoFocusName = false, activeTab = 'identidad' }) {
  const setField = (field, value) => onChange({ ...values, [field]: value });

  if (variant === 'create') {
    // ALTA (F05.3c-i): name/plan/clinic_type. NO modificar — el alta depende de este render.
    return (
      <div className="space-y-4">
        <FormField label="Nombre de la Clínica">
          <Input
            value={values.name}
            onChange={(e) => setField("name", e.target.value)}
            placeholder="Ej: Clínica San Francisco"
            autoFocus={autoFocusName}
            className="font-sans"
          />
        </FormField>

        <FormField label="Plan">
          <Select
            value={values.plan}
            onChange={(e) => setField("plan", e.target.value)}
            options={PLAN_OPTIONS}
            placeholder="Seleccionar plan..."
            className="font-sans"
          />
        </FormField>

        <FormField label="Tipo de Clínica">
          <Select
            value={values.clinic_type}
            onChange={(e) => setField("clinic_type", e.target.value)}
            options={CLINIC_TYPE_OPTIONS}
            placeholder="Seleccionar tipo de clínica..."
            className="font-sans"
          />
        </FormField>
      </div>
    );
  }

  // FICHA completa (variant="full"). dis = inputs deshabilitados (modo Ver). Cada sección
  // vive en SU pestaña (activeTab) y se renderiza SOLA, pero `values` conserva TODOS los
  // campos → cambiar de pestaña no pierde lo editado. Contenido idéntico a ii.b: mismos
  // íconos/colores/campos/hints/orden, solo reubicado a su pestaña.
  const dis = readOnly;
  const sections = {
    identidad: (
      <ClinicSection icon={Building2} title="Identidad" subtitle="Nombre de la institución." iconClass="bg-sky-50 border-sky-100 text-sky-600">
        <div className="md:col-span-2">
          <FormField label="Nombre de la Clínica">
            <Input value={values.name} onChange={(e) => setField("name", e.target.value)} disabled={dis} placeholder="Ej: Clínica San Francisco" className="font-sans" />
          </FormField>
        </div>
      </ClinicSection>
    ),
    contrato: (
      <ClinicSection icon={FileText} title="Contrato" subtitle="Plan, especialidad y vigencia de prueba." iconClass="bg-indigo-50 border-indigo-100 text-indigo-600">
        <FormField label="Plan">
          <Select value={values.plan} onChange={(e) => setField("plan", e.target.value)} options={PLAN_OPTIONS} placeholder="Seleccionar plan..." disabled={dis} className="font-sans" />
        </FormField>
        <FormField label="Tipo de Clínica">
          <Select value={values.clinic_type} onChange={(e) => setField("clinic_type", e.target.value)} options={CLINIC_TYPE_OPTIONS} placeholder="Seleccionar tipo..." disabled={dis} className="font-sans" />
        </FormField>
        <FormField label="Fin del período de prueba">
          <Input type="date" value={values.trial_ends_at} onChange={(e) => setField("trial_ends_at", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Aún sin efecto: no corta el acceso al vencer.</FieldHint>
        </FormField>
      </ClinicSection>
    ),
    limites: (
      <ClinicSection icon={Gauge} title="Límites" subtitle="Cupos de la institución." iconClass="bg-emerald-50 border-emerald-100 text-emerald-600">
        <FormField label="Máx. recepcionistas">
          <Input type="number" min={0} value={values.max_receptionistas} onChange={(e) => setField("max_receptionistas", e.target.value)} disabled={dis} className="font-sans" />
        </FormField>
        <FormField label="Máx. médicos">
          <Input type="number" min={0} value={values.max_doctors} onChange={(e) => setField("max_doctors", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Definido por el plan a futuro.</FieldHint>
        </FormField>
        <FormField label="Máx. staff">
          <Input type="number" min={0} value={values.max_staff} onChange={(e) => setField("max_staff", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Definido por el plan a futuro.</FieldHint>
        </FormField>
        <FormField label="Máx. pacientes">
          <Input type="number" min={0} value={values.max_patients} onChange={(e) => setField("max_patients", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Definido por el plan a futuro.</FieldHint>
        </FormField>
      </ClinicSection>
    ),
    branding: (
      <ClinicSection icon={Palette} title="Branding" subtitle="Identidad visual de la clínica." iconClass="bg-violet-50 border-violet-100 text-violet-600">
        <FormField label="Logo (URL)">
          <Input type="url" value={values.logo_url} onChange={(e) => setField("logo_url", e.target.value)} disabled={dis} placeholder="https://..." className="font-sans" />
          <FieldHint>Aún sin efecto visual.</FieldHint>
        </FormField>
        <FormField label="Color de marca">
          <Input value={values.brand_color} onChange={(e) => setField("brand_color", e.target.value)} disabled={dis} placeholder="#0EA5E9" className="font-sans" />
          <FieldHint>Aún sin efecto visual.</FieldHint>
        </FormField>
      </ClinicSection>
    ),
    notificaciones: (
      <ClinicSection icon={Mail} title="Notificaciones" subtitle="Remitente de los emails de la clínica." iconClass="bg-amber-50 border-amber-100 text-amber-600">
        <div className="md:col-span-2">
          <FormField label="Email remitente">
            <Input type="email" value={values.sender_email} onChange={(e) => setField("sender_email", e.target.value)} disabled={dis} placeholder="turnos@clinica.com" className="font-sans" />
            <FieldHint>Informativo: los emails aún se envían con el remitente por defecto.</FieldHint>
          </FormField>
        </div>
      </ClinicSection>
    ),
    agenda: (
      <ClinicSection icon={CalendarClock} title="Agenda" subtitle="Ventana de reserva y cancelación." iconClass="bg-teal-50 border-teal-100 text-teal-600">
        <FormField label="Antelación mínima (horas)">
          <Input type="number" min={0} value={values.reservation_min_hours} onChange={(e) => setField("reservation_min_hours", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Aún sin efecto en el wizard de turnos.</FieldHint>
        </FormField>
        <FormField label="Ventana máxima a futuro (días)">
          <Input type="number" min={0} value={values.reservation_max_days} onChange={(e) => setField("reservation_max_days", e.target.value)} disabled={dis} className="font-sans" />
          <FieldHint>Aún sin efecto en el wizard de turnos.</FieldHint>
        </FormField>
        <div className="md:col-span-2">
          <FormField label="Política de cancelación">
            <Textarea value={values.cancellation_policy} onChange={(e) => setField("cancellation_policy", e.target.value)} disabled={dis} rows={3} placeholder="Describí la política de cancelación..." className={cn(dis && "opacity-60 cursor-not-allowed")} />
            <FieldHint>Aún sin efecto: no se muestra al cancelar.</FieldHint>
          </FormField>
        </div>
      </ClinicSection>
    ),
  };

  return sections[activeTab] || sections.identidad;
}

// Paginador numerado simple (server-side). Muestra "Mostrando X–Y de N" + prev/next.
// No renderiza nada si no hay filas (total === 0).
function Paginador({ page, pageSize, total, onPrev, onNext }) {
  if (!total) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = page * pageSize + 1;
  const to = Math.min((page + 1) * pageSize, total);
  return (
    <div className="flex items-center justify-between pt-2 px-1">
      <span className="type-meta">Mostrando {from}–{to} de {total}</span>
      <div className="flex items-center gap-3">
        <span className="type-meta">Página {page + 1} de {totalPages}</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={onPrev}>Anterior</Button>
          <Button variant="outline" size="sm" disabled={page + 1 >= totalPages} onClick={onNext}>Siguiente</Button>
        </div>
      </div>
    </div>
  );
}
