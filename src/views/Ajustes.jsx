import { useState, useEffect, useRef } from "react";
import { supabase } from "../lib/supabase";
import { Card, Button, Input, Select, Textarea, FormField, Skeleton, Dialog, Badge, StateView, DatePicker } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { Settings, AlertTriangle, Save, Building2, Clock, Activity, Lock, Eye, EyeOff, Copy, Link2, CheckCheck, CalendarDays, CalendarOff, Plus, X, Stethoscope, MapPin } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { validateDay, hasAnyError } from "../lib/schedules";
import { PROVINCIAS_AR, ESTADOS_MATRICULA, ESPECIALIDADES } from "../lib/constants.js";
import { doctorFichaSchema, doctorHealthInsurancesSchema, settingsSchema, locationSchema, locationUpdateSchema, clinicHolidaySchema, password as passwordSchema } from "../schemas";
import { CoberturasChecklist } from "../components/CoberturasChecklist.jsx";
import { fetchDoctorHealthInsuranceIds, syncDoctorHealthInsurances } from "../lib/doctorHealthInsurances.js";
import { listLocations, createLocation, updateLocation, setLocationActive, setDefaultLocation } from "../lib/locations.js";
import { listClinicHolidays, createClinicHoliday, deleteClinicHoliday, countActiveAppointmentsOnDate } from "../lib/holidays.js";
import { formatDate } from "../lib/utils.js";

// T-FAC-CLEANUP m3: tope explícito para el listado de gestión (incluye
// feriados pasados, a diferencia de Reservar.jsx que solo pide desde hoy).
// Volumen realista es de decenas por año — 500 da margen de sobra sin dejar
// la query sin cota.
const HOLIDAYS_LIST_LIMIT = 500;

const DAYS_TEMPLATE = [
  { day_of_week: 1, label: "Lunes",     is_active: false, start_time: "09:00", end_time: "18:00" },
  { day_of_week: 2, label: "Martes",    is_active: false, start_time: "09:00", end_time: "18:00" },
  { day_of_week: 3, label: "Miércoles", is_active: false, start_time: "09:00", end_time: "18:00" },
  { day_of_week: 4, label: "Jueves",    is_active: false, start_time: "09:00", end_time: "18:00" },
  { day_of_week: 5, label: "Viernes",   is_active: false, start_time: "09:00", end_time: "18:00" },
];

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

// ── Card de seguridad — reutilizable en todos los roles ────────────────────
// Componente top-level (no anidado en Ajustes()): declararlo dentro del
// render de Ajustes() recreaba su identidad de función en cada keystroke,
// forzando a React a desmontar/remontar el subárbol y perder el foco del input.
function SecurityCard({
  newPassword,
  setNewPassword,
  confirmPassword,
  setConfirmPassword,
  showNew,
  setShowNew,
  showConfirm,
  setShowConfirm,
  savingPassword,
  handlePasswordChange,
}) {
  return (
    <Card className="p-6 md:p-8 border-slate-200">
      <div className="flex items-center gap-4 mb-8 border-b border-slate-100 pb-6">
        <div className="w-12 h-12 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100">
          <Lock size={22} className="text-sky-500" />
        </div>
        <div>
          <h3 className="font-bold text-xl text-slate-800">Seguridad de la Cuenta</h3>
          <p className="text-sm text-slate-500">Actualizá tu contraseña de acceso al sistema.</p>
        </div>
      </div>

      <form onSubmit={handlePasswordChange} className="space-y-5">
        <FormField label="Nueva Contraseña">
          <div className="relative">
            <Input
              className="pl-4 pr-10"
              type={showNew ? "text" : "password"}
              placeholder="Mínimo 8 caracteres"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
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
            <p className="type-meta text-rose-500 font-semibold mt-1.5 ml-1">Las contraseñas no coinciden</p>
          )}
        </FormField>

        <div className="pt-2">
          <Button
            variant="primary"
            type="submit"
            className="h-11 px-8 shadow-md"
            disabled={savingPassword || !newPassword || newPassword !== confirmPassword}
          >
            {savingPassword ? 'Guardando...' : 'Actualizar Contraseña'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ── Card de Lugares de Atención — compartida entre ADMIN y OWNER ───────────
// `locations` es una entidad de la clínica (no del profesional): la RLS
// `locations_manage` habilita ambos roles (FLOC.1) y FLOC.3 va a mostrar el
// selector de lugar en el editor de agenda de Profesionales.jsx (ADMIN/OWNER).
// Extraída a top-level por el mismo motivo que SecurityCard: declararla
// inline recrea su identidad de función en cada render y React pierde el
// foco/estado del subárbol.
function LocationsCard({
  locations,
  locationsLoading,
  locationsError,
  fetchLocations,
  togglingLocationId,
  settingDefaultLocationId,
  onOpenAdd,
  onOpenEdit,
  onToggleActive,
  onSetDefault,
  locationDialog,
  locationForm,
  setLocationForm,
  locationFormErrors,
  isSavingLocation,
  onSaveLocation,
  onCloseDialog,
}) {
  return (
    <>
      <Card className="p-6 md:p-8 border-slate-200 md:col-span-2">
        <div className="flex items-center justify-between gap-4 mb-8 border-b border-slate-100 pb-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100">
              <MapPin size={22} className="text-sky-600" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-slate-800 tracking-tight">Lugares de Atención</h3>
              <p className="text-sm text-slate-500">Direcciones de la clínica — el paciente las ve al elegir turno.</p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onOpenAdd} className="shrink-0">
            <Plus size={14} /> Agregar Lugar de Atención
          </Button>
        </div>

        {locationsLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : locationsError ? (
          <StateView
            variant="error"
            title="No pudimos cargar los lugares"
            description={locationsError}
            action={{ label: "Reintentar", onClick: fetchLocations }}
            className="min-h-0 py-8"
          />
        ) : locations.length === 0 ? (
          <StateView
            variant="empty"
            title="Sin lugares de atención"
            description="Todavía no hay lugares cargados para tu clínica."
            className="min-h-0 py-8"
          />
        ) : (
          <div className="space-y-2">
            {locations.map((location) => (
              <div
                key={location.id}
                className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${
                  location.is_active ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 opacity-60'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-700 truncate">{location.name}</span>
                    <Badge className={location.is_active
                      ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                      : 'bg-slate-100 text-slate-400 border border-slate-200'}
                    >
                      {location.is_active ? 'Activo' : 'Inactivo'}
                    </Badge>
                    {location.is_default && (
                      <Badge className="bg-sky-50 text-sky-600 border border-sky-100">
                        Principal
                      </Badge>
                    )}
                  </div>
                  <p className={`type-meta truncate ${location.address ? 'text-slate-400' : 'text-slate-300 italic'}`}>
                    {location.address || 'Sin dirección'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {location.is_active && !location.is_default && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={settingDefaultLocationId === location.id}
                      onClick={() => onSetDefault(location)}
                    >
                      {settingDefaultLocationId === location.id ? '...' : 'Marcar como principal'}
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => onOpenEdit(location)}>
                    Editar
                  </Button>
                  <Button
                    type="button"
                    variant={location.is_active ? 'outline' : 'success'}
                    size="sm"
                    disabled={togglingLocationId === location.id}
                    onClick={() => onToggleActive(location)}
                  >
                    {togglingLocationId === location.id
                      ? '...'
                      : location.is_active ? 'Desactivar' : 'Reactivar'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Dialog
        open={!!locationDialog}
        onClose={onCloseDialog}
        title={locationDialog?.mode === 'edit' ? 'Editar lugar de atención' : 'Nuevo lugar de atención'}
        maxWidth="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={onCloseDialog}>Cancelar</Button>
            <Button variant="primary" onClick={onSaveLocation} disabled={isSavingLocation}>
              {isSavingLocation ? 'Guardando...' : 'Guardar'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Nombre">
            <Input
              value={locationForm.name}
              onChange={(e) => setLocationForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Ej: Sede Centro"
              autoFocus
            />
            {locationFormErrors.name && (
              <p className="text-xs text-rose-500 mt-1">{locationFormErrors.name}</p>
            )}
          </FormField>
          <FormField label="Dirección (opcional)">
            <Input
              value={locationForm.address}
              onChange={(e) => setLocationForm((f) => ({ ...f, address: e.target.value }))}
              placeholder="Ej: San Martín 1234, Rosario"
            />
            {locationFormErrors.address && (
              <p className="text-xs text-rose-500 mt-1">{locationFormErrors.address}</p>
            )}
          </FormField>
        </div>
      </Dialog>
    </>
  );
}

// ── Card de Días no laborables — compartida entre ADMIN y OWNER ────────────
// clinic_holidays es una entidad de la clínica (D4/D8, F-AGENDA-CONTROL); la
// RLS clinic_holidays_manage habilita ambos roles. Extraída a top-level por
// el mismo motivo que LocationsCard/SecurityCard (evitar que React pierda
// foco/estado del subárbol en cada render).
function HolidaysCard({
  holidays,
  holidaysLoading,
  holidaysError,
  fetchHolidays,
  onOpenAdd,
  onOpenDelete,
  holidayDialog,
  holidayForm,
  setHolidayForm,
  holidayFormErrors,
  holidayWarning,
  setHolidayWarning,
  isSavingHoliday,
  onSaveHoliday,
  onCloseDialog,
  deleteHolidayDialog,
  onConfirmDelete,
  isDeletingHoliday,
  onCloseDeleteDialog,
}) {
  return (
    <>
      <Card className="p-6 md:p-8 border-slate-200 md:col-span-2">
        <div className="flex items-center justify-between gap-4 mb-8 border-b border-slate-100 pb-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100">
              <CalendarOff size={22} className="text-sky-600" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-slate-800 tracking-tight">Días no laborables</h3>
              <p className="text-sm text-slate-500">Feriados de la clínica — ocultos para los pacientes al reservar.</p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onOpenAdd} className="shrink-0">
            <Plus size={14} /> Agregar feriado
          </Button>
        </div>

        {holidaysLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : holidaysError ? (
          <StateView
            variant="error"
            title="No pudimos cargar los días no laborables"
            description={holidaysError}
            action={{ label: "Reintentar", onClick: fetchHolidays }}
            className="min-h-0 py-8"
          />
        ) : holidays.length === 0 ? (
          <StateView
            variant="empty"
            title="Sin días no laborables"
            description="Todavía no hay feriados cargados para tu clínica."
            className="min-h-0 py-8"
          />
        ) : (
          <div className="space-y-2">
            {holidays.map((holiday) => (
              <div
                key={holiday.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-white"
              >
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-slate-700">{formatDate(holiday.holiday_date)}</span>
                  <p className="type-meta text-slate-400 truncate">{holiday.reason}</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => onOpenDelete(holiday)} className="shrink-0">
                  Eliminar
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Dialog
        open={!!holidayDialog}
        onClose={onCloseDialog}
        title="Nuevo día no laborable"
        maxWidth="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={onCloseDialog}>Cancelar</Button>
            <Button variant="primary" onClick={onSaveHoliday} disabled={isSavingHoliday}>
              {isSavingHoliday ? 'Guardando...' : holidayWarning ? 'Agregar de todos modos' : 'Guardar'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Fecha">
            <DatePicker
              value={holidayForm.holiday_date}
              onChange={(d) => {
                setHolidayForm((f) => ({ ...f, holiday_date: d }));
                setHolidayWarning(null);
              }}
              blockPast
            />
            {holidayFormErrors.holiday_date && (
              <p className="text-xs text-rose-500 mt-1">{holidayFormErrors.holiday_date}</p>
            )}
          </FormField>
          <FormField label="Motivo">
            <Input
              value={holidayForm.reason}
              onChange={(e) => setHolidayForm((f) => ({ ...f, reason: e.target.value }))}
              placeholder="Ej: Feriado nacional, cierre por capacitación..."
              autoFocus
            />
            {holidayFormErrors.reason && (
              <p className="text-xs text-rose-500 mt-1">{holidayFormErrors.reason}</p>
            )}
          </FormField>
          {holidayWarning && (
            <div className="flex gap-3 items-start p-3 bg-amber-50 text-amber-800 rounded-xl border border-amber-100">
              <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size={18} />
              <p className="text-sm">
                Ya hay {holidayWarning.count} turno{holidayWarning.count === 1 ? '' : 's'} activo{holidayWarning.count === 1 ? '' : 's'} agendado{holidayWarning.count === 1 ? '' : 's'} ese día. No se cancelan ni reprograman automáticamente — podés continuar igual.
              </p>
            </div>
          )}
        </div>
      </Dialog>

      <Dialog open={!!deleteHolidayDialog} onClose={onCloseDeleteDialog} title="Eliminar día no laborable">
        <div className="space-y-6">
          <div className="flex gap-4 items-start p-4 bg-amber-50 text-amber-800 rounded-xl border border-amber-100">
            <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size={20} />
            <div>
              <p className="font-bold">
                ¿Eliminar el feriado del {deleteHolidayDialog ? formatDate(deleteHolidayDialog.holiday_date) : ''}?
              </p>
              <p className="text-sm mt-1">{deleteHolidayDialog?.reason}</p>
            </div>
          </div>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" onClick={onCloseDeleteDialog} disabled={isDeletingHoliday}>Cancelar</Button>
            <button
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-medium transition-colors disabled:opacity-50"
              onClick={onConfirmDelete}
              disabled={isDeletingHoliday}
            >
              {isDeletingHoliday ? "Eliminando..." : "Sí, eliminar"}
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function Ajustes() {
  const { profile } = useAuth();
  const [settings, setSettings] = useState({
    business_name: "",
    business_type: "",
    opening_time: "09:00",
    closing_time: "18:00"
  });

  const [doctorInfo, setDoctorInfo] = useState({
    id: "",
    specialty: "",
    license_number: "",
    bio: "",
    matricula_emisor: "",
    matricula_provincia: "",
    matricula_estado: "HABILITADA",
    reservation_max_days: "",
  });

  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Schedule state (OWNER)
  const [scheduleForm, setScheduleForm] = useState({ 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] });
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);

  // Security state — shared across all roles
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [originalSpecialty, setOriginalSpecialty] = useState("");
  const [doctorErrors, setDoctorErrors] = useState({});
  // T-FAC-CLEANUP m4: reservation_max_days ya coercionado por Zod
  // (doctorFichaSchema, corrido en handleDoctorSave) — handleDoctorUpsert lo
  // consume de acá en vez de reconvertir doctorInfo.reservation_max_days
  // crudo. Ref (no state): solo lo lee handleDoctorUpsert, no dispara render.
  const validatedReservationMaxDaysRef = useRef(undefined);
  const [doctorHealthInsuranceIds, setDoctorHealthInsuranceIds] = useState([]);
  const [showSpecialtyModal, setShowSpecialtyModal] = useState(false);
  const [isSavingDoctor, setIsSavingDoctor] = useState(false);

  // Lugares de Atención (FLOC.2) — OWNER
  const [locations, setLocations] = useState([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [locationsError, setLocationsError] = useState(null);
  const [togglingLocationId, setTogglingLocationId] = useState(null);
  const [settingDefaultLocationId, setSettingDefaultLocationId] = useState(null);
  const [locationDialog, setLocationDialog] = useState(null); // null | { mode: 'create' } | { mode: 'edit', id }
  const [locationForm, setLocationForm] = useState({ name: '', address: '' });
  const [locationFormErrors, setLocationFormErrors] = useState({});
  const [isSavingLocation, setIsSavingLocation] = useState(false);

  // Días no laborables (F-AGENDA-CONTROL.4) — ADMIN/OWNER
  const [holidays, setHolidays] = useState([]);
  const [holidaysLoading, setHolidaysLoading] = useState(true);
  const [holidaysError, setHolidaysError] = useState(null);
  const [holidayDialog, setHolidayDialog] = useState(false);
  const [holidayForm, setHolidayForm] = useState({ holiday_date: '', reason: '' });
  const [holidayFormErrors, setHolidayFormErrors] = useState({});
  const [holidayWarning, setHolidayWarning] = useState(null); // null | { count }
  const [isSavingHoliday, setIsSavingHoliday] = useState(false);
  const [deleteHolidayDialog, setDeleteHolidayDialog] = useState(null); // null | holiday
  const [isDeletingHoliday, setIsDeletingHoliday] = useState(false);

  useEffect(() => {
    if (profile?.role === 'MEDICO' || profile?.role === 'OWNER') {
      fetchDoctorSettings();
    }
    if (profile?.role !== 'MEDICO') {
      fetchSettings();
    }
    if (profile?.role === 'OWNER' || profile?.role === 'ADMIN') {
      fetchLocations();
      fetchHolidays();
    }
  }, [profile]);

  const fetchLocations = async () => {
    if (!profile?.clinic_id) return;
    try {
      setLocationsLoading(true);
      setLocationsError(null);
      const data = await listLocations(profile.clinic_id);
      setLocations(data || []);
    } catch (err) {
      console.error('[Ajustes] listLocations:', err);
      setLocationsError('No pudimos cargar los lugares de atención.');
    } finally {
      setLocationsLoading(false);
    }
  };

  const openAddLocationDialog = () => {
    setLocationForm({ name: '', address: '' });
    setLocationFormErrors({});
    setLocationDialog({ mode: 'create' });
  };

  const openEditLocationDialog = (location) => {
    setLocationForm({ name: location.name, address: location.address || '' });
    setLocationFormErrors({});
    setLocationDialog({ mode: 'edit', id: location.id });
  };

  const closeLocationDialog = () => {
    setLocationDialog(null);
  };

  const handleLocationSave = async () => {
    if (locationDialog?.mode === 'edit') {
      const result = locationUpdateSchema.safeParse({
        name: locationForm.name,
        address: locationForm.address,
      });
      if (!result.success) {
        const errors = {};
        result.error.issues.forEach((issue) => { errors[issue.path[0]] = issue.message; });
        setLocationFormErrors(errors);
        return;
      }
      setLocationFormErrors({});
      setIsSavingLocation(true);
      try {
        await updateLocation(locationDialog.id, result.data, profile?.clinic_id);
        toast('Lugar de atención actualizado', 'success');
        closeLocationDialog();
        await fetchLocations();
      } catch (err) {
        console.error('[Ajustes] updateLocation:', err);
        toast('No pudimos actualizar el lugar de atención. Probá de nuevo en unos segundos.', 'error');
      } finally {
        setIsSavingLocation(false);
      }
      return;
    }

    const result = locationSchema.safeParse({
      clinic_id: profile?.clinic_id,
      name: locationForm.name,
      address: locationForm.address,
    });
    if (!result.success) {
      const errors = {};
      result.error.issues.forEach((issue) => { errors[issue.path[0]] = issue.message; });
      setLocationFormErrors(errors);
      return;
    }
    setLocationFormErrors({});
    setIsSavingLocation(true);
    try {
      await createLocation(result.data);
      toast('Lugar de atención agregado', 'success');
      closeLocationDialog();
      await fetchLocations();
    } catch (err) {
      console.error('[Ajustes] createLocation:', err);
      toast('No pudimos agregar el lugar de atención. Probá de nuevo en unos segundos.', 'error');
    } finally {
      setIsSavingLocation(false);
    }
  };

  const handleToggleLocationActive = async (location) => {
    setTogglingLocationId(location.id);
    try {
      await setLocationActive(location.id, !location.is_active, profile?.clinic_id);
      toast(location.is_active ? 'Lugar desactivado' : 'Lugar reactivado', 'success');
      await fetchLocations();
    } catch (err) {
      console.error('[Ajustes] setLocationActive:', err);
      toast('No pudimos actualizar el estado del lugar. Probá de nuevo en unos segundos.', 'error');
    } finally {
      setTogglingLocationId(null);
    }
  };

  const handleSetDefaultLocation = async (location) => {
    setSettingDefaultLocationId(location.id);
    try {
      await setDefaultLocation(location.id, profile?.clinic_id);
      toast('Lugar marcado como principal', 'success');
      await fetchLocations();
    } catch (err) {
      console.error('[Ajustes] setDefaultLocation:', err);
      toast('No pudimos marcar el lugar como principal. Probá de nuevo en unos segundos.', 'error');
    } finally {
      setSettingDefaultLocationId(null);
    }
  };

  const fetchHolidays = async () => {
    if (!profile?.clinic_id) return;
    try {
      setHolidaysLoading(true);
      setHolidaysError(null);
      const data = await listClinicHolidays(profile.clinic_id, { limit: HOLIDAYS_LIST_LIMIT });
      setHolidays(data || []);
    } catch (err) {
      console.error('[Ajustes] listClinicHolidays:', err);
      setHolidaysError('No pudimos cargar los días no laborables.');
    } finally {
      setHolidaysLoading(false);
    }
  };

  const openAddHolidayDialog = () => {
    setHolidayForm({ holiday_date: '', reason: '' });
    setHolidayFormErrors({});
    setHolidayWarning(null);
    setHolidayDialog(true);
  };

  const closeHolidayDialog = () => {
    setHolidayDialog(false);
    setHolidayWarning(null);
  };

  const handleHolidaySave = async () => {
    const result = clinicHolidaySchema.safeParse({
      clinic_id: profile?.clinic_id,
      holiday_date: holidayForm.holiday_date,
      reason: holidayForm.reason,
    });
    if (!result.success) {
      const errors = {};
      result.error.issues.forEach((issue) => { errors[issue.path[0]] = issue.message; });
      setHolidayFormErrors(errors);
      return;
    }
    setHolidayFormErrors({});

    // D9: primera pasada sin advertencia todavía reconocida — chequea turnos
    // activos de la clínica en esa fecha antes de insertar. Si hay, muestra
    // la advertencia y espera un segundo click ("Agregar de todos modos")
    // en vez de bloquear — no auto-cancela ni reprograma nada.
    if (!holidayWarning) {
      try {
        const count = await countActiveAppointmentsOnDate(profile.clinic_id, result.data.holiday_date);
        if (count > 0) {
          setHolidayWarning({ count });
          return;
        }
      } catch (err) {
        console.error('[Ajustes] countActiveAppointmentsOnDate:', err);
        toast('No pudimos verificar los turnos existentes en esa fecha. Probá de nuevo en unos segundos.', 'error');
        return;
      }
    }

    setIsSavingHoliday(true);
    try {
      await createClinicHoliday(result.data);
      toast('Día no laborable agregado', 'success');
      closeHolidayDialog();
      await fetchHolidays();
    } catch (err) {
      console.error('[Ajustes] createClinicHoliday:', err);
      if (err?.code === '23505') {
        toast('Ya existe un feriado registrado para esa fecha.', 'warning');
      } else {
        toast('No pudimos agregar el día no laborable. Probá de nuevo en unos segundos.', 'error');
      }
    } finally {
      setIsSavingHoliday(false);
    }
  };

  const openDeleteHolidayDialog = (holiday) => setDeleteHolidayDialog(holiday);
  const closeDeleteHolidayDialog = () => setDeleteHolidayDialog(null);

  const handleDeleteHoliday = async () => {
    if (!deleteHolidayDialog) return;
    setIsDeletingHoliday(true);
    try {
      await deleteClinicHoliday(deleteHolidayDialog.id, profile.clinic_id);
      toast('Día no laborable eliminado', 'success');
      setDeleteHolidayDialog(null);
      await fetchHolidays();
    } catch (err) {
      console.error('[Ajustes] deleteClinicHoliday:', err);
      toast('No pudimos eliminar el día no laborable. Probá de nuevo en unos segundos.', 'error');
    } finally {
      setIsDeletingHoliday(false);
    }
  };

  const fetchDoctorSettings = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from("doctors")
        .select("*, schedules(id, day_of_week, start_time, end_time, slot_duration, location_id)")
        .eq("id", profile.id)
        .eq("schedules.clinic_id", profile.clinic_id)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        setDoctorInfo({
          id: data.id,
          specialty: data.specialty || "",
          license_number: data.license_number || "",
          bio: data.bio || "",
          matricula_emisor: data.matricula_emisor || "",
          matricula_provincia: data.matricula_provincia || "",
          matricula_estado: data.matricula_estado || "HABILITADA",
          reservation_max_days: data.reservation_max_days != null ? String(data.reservation_max_days) : "",
        });
        setOriginalSpecialty(data.specialty || "");
        const form = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
        (data.schedules || []).forEach(s => {
          const day = s.day_of_week;
          if (form[day] !== undefined) {
            form[day].push({
              start_time: s.start_time?.slice(0, 5) || '09:00',
              end_time: s.end_time?.slice(0, 5) || '18:00',
              slot_duration: s.slot_duration || 30,
              location_id: s.location_id ?? null,
            });
          }
        });
        DAYS_TEMPLATE.forEach(({ day_of_week }) => {
          form[day_of_week].sort((a, b) => a.start_time.localeCompare(b.start_time));
        });
        setScheduleForm(form);

        try {
          const ids = await fetchDoctorHealthInsuranceIds(data.id);
          setDoctorHealthInsuranceIds(ids);
        } catch (err) {
          console.error(err);
          toast("No se pudieron cargar las coberturas aceptadas del profesional", "error");
        }
      }
    } catch (err) {
      console.error(err);
      toast("No se pudieron cargar los datos del profesional", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleDoctorChange = (field, value) => {
    setDoctorInfo(prev => ({ ...prev, [field]: value }));
    if (doctorErrors[field]) {
      setDoctorErrors(prev => { const n = { ...prev }; delete n[field]; return n; });
    }
  };

  const handleDoctorUpsert = async () => {
    setShowSpecialtyModal(false);
    setIsSavingDoctor(true);
    try {
      const payload = {
        id: profile.id,
        clinic_id: profile.clinic_id,
        specialty: doctorInfo.specialty,
        license_number: doctorInfo.license_number,
        bio: doctorInfo.bio || null,
        matricula_emisor: doctorInfo.matricula_emisor || null,
        matricula_provincia: doctorInfo.matricula_provincia || null,
        matricula_estado: doctorInfo.matricula_estado || "HABILITADA",
        reservation_max_days: validatedReservationMaxDaysRef.current,
      };
      const { error } = await supabase.from('doctors').upsert(payload, { onConflict: 'id' });
      if (error) throw error;

      setOriginalSpecialty(doctorInfo.specialty);
      if (!doctorInfo.id) {
        setDoctorInfo(prev => ({ ...prev, id: profile.id }));
      }

      try {
        await syncDoctorHealthInsurances(profile.id, doctorHealthInsuranceIds);
      } catch (dhiError) {
        console.error(dhiError);
        toast("Ficha guardada, pero hubo un error al actualizar las coberturas aceptadas.", "warning");
        return;
      }

      toast("Ficha actualizada", "success");
    } catch (err) {
      toast(err.message || "Error al guardar la ficha. Revisá los datos e intentá de nuevo.", "error");
    } finally {
      setIsSavingDoctor(false);
    }
  };

  const handleDoctorSave = (e) => {
    e.preventDefault();
    const result = doctorFichaSchema.safeParse(doctorInfo);
    if (!result.success) {
      const errors = {};
      result.error.issues.forEach(err => { errors[err.path[0]] = err.message; });
      setDoctorErrors(errors);
      toast(result.error.issues[0].message, "error");
      return;
    }
    const coberturasResult = doctorHealthInsurancesSchema.safeParse({
      health_insurance_ids: doctorHealthInsuranceIds,
    });
    if (!coberturasResult.success) {
      toast(coberturasResult.error.issues[0].message, "error");
      return;
    }
    setDoctorErrors({});
    validatedReservationMaxDaysRef.current = result.data.reservation_max_days;
    if (originalSpecialty && originalSpecialty !== doctorInfo.specialty) {
      setShowSpecialtyModal(true);
    } else {
      handleDoctorUpsert();
    }
  };

  const handleScheduleSave = async (e) => {
    e.preventDefault();
    if (!doctorInfo.id || hasAnyError(scheduleForm)) return;
    try {
      setIsSavingSchedule(true);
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
      const { error } = await supabase.rpc('guardar_agenda_medico', {
        p_doctor_id: doctorInfo.id,
        p_bloques: bloques,
      });
      if (error) {
        console.error('guardar_agenda_medico:', error);
        toast("Error al guardar la agenda", "error");
        return;
      }
      toast("Agenda actualizada correctamente", "success");
    } catch (err) {
      toast("Error al guardar la agenda", "error");
    } finally {
      setIsSavingSchedule(false);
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

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    const parsed = passwordSchema.safeParse(newPassword);
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, 'error');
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
  };

  const fetchSettings = async () => {
    if (!profile?.clinic_id) return;
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from("system_settings")
        .select("*")
        .eq("clinic_id", profile.clinic_id)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        setSettings({
          business_name: data.business_name || "",
          business_type: data.business_type || "",
          opening_time: data.opening_time?.slice(0, 5) || "09:00",
          closing_time: data.closing_time?.slice(0, 5) || "18:00"
        });
      }
    } catch (err) {
      console.error("Error fetching system settings:", err);
      setSettings(prev => ({...prev}));
      toast("Los ajustes usarán valores por defecto temporalmente", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const parsed = settingsSchema.safeParse(settings);
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }

    try {
      setIsSaving(true);

      const payload = {
        business_name: settings.business_name,
        business_type: settings.business_type,
        opening_time: settings.opening_time,
        closing_time: settings.closing_time,
        clinic_id: profile?.clinic_id
      };

      const { error } = await supabase
        .from("system_settings")
        .upsert(payload, { onConflict: 'clinic_id' });

      if (error) {
        console.error('system_settings upsert:', error);
        toast("No se pudo guardar la configuración", "error");
        return;
      }

      toast("Configuración guardada exitosamente", "success");
    } catch (err) {
      toast(err.message || "Error al actualizar la base de datos", "error");
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[400px] w-full rounded-2xl" />
      </div>
    );
  }

  // ── Vista OWNER ────────────────────────────────────────────────────────────
  if (profile?.role === 'OWNER') {
    return (
      <div className="max-w-7xl pb-10">
        <div className="mb-8">
          <h2 className="text-2xl font-bold text-slate-800">Configuración del Consultorio</h2>
          <p className="text-sm text-slate-500 font-medium mt-1">Ajustes del negocio y tu perfil profesional</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Bloque 1: Configuración de negocio (igual que ADMIN) */}
        <Card className="p-6 md:p-8 border-slate-200">
          <div className="flex items-center gap-4 mb-8 border-b border-slate-100 pb-6">
            <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center shadow-lg shadow-sky-500/20">
              <Settings size={22} className="text-white" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-slate-800">Información del Consultorio</h3>
              <p className="text-sm text-slate-500">Nombre, horarios y configuración comercial.</p>
            </div>
          </div>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField label="Nombre Comercial">
                <div className="relative">
                  <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input className="pl-10" value={settings.business_name} onChange={(e) => setSettings({...settings, business_name: e.target.value})} placeholder="Ej. Consultorio Dra. López" />
                </div>
              </FormField>
              <FormField label="Especialidad / Rubro">
                <div className="relative">
                  <Activity className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input className="pl-10" value={settings.business_type} onChange={(e) => setSettings({...settings, business_type: e.target.value})} placeholder="Ej. Consultorio de Kinesiología" />
                </div>
              </FormField>
              <FormField label="Hora Apertura">
                <div className="relative">
                  <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input type="time" className="pl-10" value={settings.opening_time} onChange={(e) => setSettings({...settings, opening_time: e.target.value})} />
                </div>
              </FormField>
              <FormField label="Hora Cierre">
                <div className="relative">
                  <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input type="time" className="pl-10" value={settings.closing_time} onChange={(e) => setSettings({...settings, closing_time: e.target.value})} />
                </div>
              </FormField>
            </div>
            <div className="pt-4 flex md:justify-end">
              <Button variant="primary" type="submit" className="w-full md:w-auto h-12 px-8 shadow-md" disabled={isSaving}>
                {isSaving ? "Guardando..." : <><Save size={16} className="mr-1" /> Guardar Consultorio</>}
              </Button>
            </div>
          </form>
        </Card>

        {/* Row 1 col 2: Link de Registro para Pacientes */}
        {(() => {
          const registrationLink = `${window.location.origin}/register?c=${profile?.clinic_id}`;
          const handleCopyLink = async () => {
            try {
              await navigator.clipboard.writeText(registrationLink);
              setLinkCopied(true);
              toast("¡Link copiado al portapapeles!", "success");
              setTimeout(() => setLinkCopied(false), 2500);
            } catch {
              toast("No se pudo copiar. Copialo manualmente.", "error");
            }
          };
          return (
            <Card className="p-6 md:p-8 border-slate-200">
              <div className="flex items-center gap-4 mb-6 border-b border-slate-100 pb-6">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 flex items-center justify-center border border-emerald-100">
                  <Link2 size={22} className="text-emerald-600" />
                </div>
                <div>
                  <h3 className="font-bold text-xl text-slate-800">Link de Registro para Pacientes</h3>
                  <p className="text-sm text-slate-500">Marketing directo sin registros huérfanos.</p>
                </div>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed mb-5">
                Compartí este link en tu <strong>Instagram</strong> o <strong>WhatsApp</strong> para que tus pacientes se registren y queden vinculados automáticamente a tu consultorio.
              </p>

              <div className="flex items-center gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <code className="flex-1 text-xs text-slate-600 font-mono truncate select-all">
                  {registrationLink}
                </code>
                <button
                  onClick={handleCopyLink}
                  className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 ${
                    linkCopied
                      ? 'bg-emerald-500 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:border-sky-300 hover:text-sky-600'
                  }`}
                >
                  {linkCopied ? <><CheckCheck size={13} /> Copiado</> : <><Copy size={13} /> Copiar</>}
                </button>
              </div>

              <p className="type-meta mt-3 ml-1 text-slate-400">
                El link incluye tu ID de clínica. Solo los pacientes que accedan desde él quedarán asociados a tu consultorio.
              </p>
            </Card>
          );
        })()}

        {/* Ficha Médica Profesional */}
        <Card className="p-6 md:p-8 border-slate-200 md:col-span-2">
          <div className="flex items-center gap-4 mb-8 border-b border-slate-100 pb-6">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100">
              <Stethoscope size={22} className="text-sky-600" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-slate-800 tracking-tight">Ficha Médica Profesional</h3>
              {!doctorInfo.id && (
                <p className="text-sm text-slate-500">Completá tu ficha para activar tu agenda médica</p>
              )}
            </div>
          </div>
          <form onSubmit={handleDoctorSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField label="Especialidad">
                <Select
                  value={doctorInfo.specialty}
                  onChange={(e) => handleDoctorChange('specialty', e.target.value)}
                >
                  <option value="" disabled>Seleccionar especialidad...</option>
                  {doctorInfo.specialty && !ESPECIALIDADES.includes(doctorInfo.specialty) && (
                    <option value={doctorInfo.specialty}>
                      {doctorInfo.specialty} (valor previo — elegí uno de la lista)
                    </option>
                  )}
                  {ESPECIALIDADES.map((esp) => (
                    <option key={esp} value={esp}>{esp}</option>
                  ))}
                </Select>
                {doctorErrors.specialty && (
                  <p className="text-xs text-rose-500 mt-1">{doctorErrors.specialty}</p>
                )}
              </FormField>
              <FormField label="Matrícula">
                <Input
                  value={doctorInfo.license_number}
                  onChange={(e) => handleDoctorChange('license_number', e.target.value)}
                  placeholder="Ej: MP 12345"
                />
                {doctorErrors.license_number && (
                  <p className="text-xs text-rose-500 mt-1">{doctorErrors.license_number}</p>
                )}
              </FormField>
              <FormField label="Estado de Matrícula">
                <Select
                  value={doctorInfo.matricula_estado}
                  onChange={(e) => handleDoctorChange('matricula_estado', e.target.value)}
                  options={ESTADOS_MATRICULA}
                />
              </FormField>
              <FormField label="Colegio Emisor">
                <Input
                  value={doctorInfo.matricula_emisor}
                  onChange={(e) => handleDoctorChange('matricula_emisor', e.target.value)}
                  placeholder="Ej: Colegio de Médicos 2ª Circ."
                />
              </FormField>
              <FormField label="Provincia de la Matrícula">
                <Select
                  value={doctorInfo.matricula_provincia}
                  onChange={(e) => handleDoctorChange('matricula_provincia', e.target.value)}
                  placeholder="Seleccioná una provincia"
                  options={[{ value: '', label: '— Sin especificar —' }, ...PROVINCIAS_AR]}
                />
              </FormField>
            </div>
            <FormField label="Anticipación máxima de reserva (días, opcional)">
              <Input
                type="number"
                min="0"
                value={doctorInfo.reservation_max_days}
                onChange={(e) => handleDoctorChange('reservation_max_days', e.target.value)}
                placeholder="Sin límite"
              />
              <p className="text-xs text-slate-400 mt-1">
                Cuántos días hacia adelante puede reservar un paciente con vos. Vacío = sin límite.
              </p>
              {doctorErrors.reservation_max_days && (
                <p className="text-xs text-rose-500 mt-1">{doctorErrors.reservation_max_days}</p>
              )}
            </FormField>
            <FormField label="Presentación profesional">
              <Textarea
                value={doctorInfo.bio}
                onChange={(e) => handleDoctorChange('bio', e.target.value)}
                placeholder="Describí tu formación, experiencia y enfoque..."
                className="min-h-[120px]"
              />
              {doctorErrors.bio && (
                <p className="text-xs text-rose-500 mt-1">{doctorErrors.bio}</p>
              )}
            </FormField>
            <FormField label="Coberturas aceptadas (opcional)">
              <CoberturasChecklist
                value={doctorHealthInsuranceIds}
                onChange={setDoctorHealthInsuranceIds}
              />
            </FormField>
            <div className="flex md:justify-end pt-2">
              <Button
                variant="primary"
                type="submit"
                className="w-full md:w-auto h-11 px-8 shadow-md"
                disabled={
                  !doctorInfo.specialty.trim() ||
                  !doctorInfo.license_number.trim() ||
                  Object.values(doctorErrors).some(Boolean) ||
                  isSavingDoctor
                }
              >
                {isSavingDoctor ? "Guardando..." : "Guardar ficha"}
              </Button>
            </div>
          </form>
        </Card>

        {/* Lugares de Atención */}
        <LocationsCard
          locations={locations}
          locationsLoading={locationsLoading}
          locationsError={locationsError}
          fetchLocations={fetchLocations}
          togglingLocationId={togglingLocationId}
          settingDefaultLocationId={settingDefaultLocationId}
          onOpenAdd={openAddLocationDialog}
          onOpenEdit={openEditLocationDialog}
          onToggleActive={handleToggleLocationActive}
          onSetDefault={handleSetDefaultLocation}
          locationDialog={locationDialog}
          locationForm={locationForm}
          setLocationForm={setLocationForm}
          locationFormErrors={locationFormErrors}
          isSavingLocation={isSavingLocation}
          onSaveLocation={handleLocationSave}
          onCloseDialog={closeLocationDialog}
        />

        {/* Días no laborables */}
        <HolidaysCard
          holidays={holidays}
          holidaysLoading={holidaysLoading}
          holidaysError={holidaysError}
          fetchHolidays={fetchHolidays}
          onOpenAdd={openAddHolidayDialog}
          onOpenDelete={openDeleteHolidayDialog}
          holidayDialog={holidayDialog}
          holidayForm={holidayForm}
          setHolidayForm={setHolidayForm}
          holidayFormErrors={holidayFormErrors}
          holidayWarning={holidayWarning}
          setHolidayWarning={setHolidayWarning}
          isSavingHoliday={isSavingHoliday}
          onSaveHoliday={handleHolidaySave}
          onCloseDialog={closeHolidayDialog}
          deleteHolidayDialog={deleteHolidayDialog}
          onConfirmDelete={handleDeleteHoliday}
          isDeletingHoliday={isDeletingHoliday}
          onCloseDeleteDialog={closeDeleteHolidayDialog}
        />

        {/* Horarios de Atención */}
        <Card className="p-6 md:p-8 border-slate-200 md:col-span-2">
          <div className="flex items-center gap-4 mb-8 border-b border-slate-100 pb-6">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100">
              <CalendarDays size={22} className="text-sky-600" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-slate-800">Horarios de Atención</h3>
              <p className="text-sm text-slate-500">Configurá los días y horarios en que recibís pacientes.</p>
            </div>
          </div>
          {!doctorInfo.id ? (
            <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
              <AlertTriangle size={18} className="text-amber-600 shrink-0" />
              <p className="text-sm text-amber-700">Completá tu ficha profesional arriba primero para configurar horarios.</p>
            </div>
          ) : (
            <form onSubmit={handleScheduleSave}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                            <div className="flex items-center gap-2 flex-wrap">
                              <Input
                                type="time"
                                className="py-1.5 px-3 text-sm flex-1 min-w-[90px] bg-white"
                                value={block.start_time}
                                onChange={(e) => updateBlock(t.day_of_week, bIdx, 'start_time', e.target.value)}
                              />
                              <span className="type-meta shrink-0">a</span>
                              <Input
                                type="time"
                                className="py-1.5 px-3 text-sm flex-1 min-w-[90px] bg-white"
                                value={block.end_time}
                                onChange={(e) => updateBlock(t.day_of_week, bIdx, 'end_time', e.target.value)}
                              />
                              <div className="w-32 shrink-0">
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
                                  options={buildLocationOptions(locations, block.location_id)}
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
                <Button
                  variant="primary"
                  type="submit"
                  className="w-full sm:w-auto h-11 px-8 shadow-md"
                  disabled={isSavingSchedule || hasAnyError(scheduleForm)}
                >
                  {isSavingSchedule ? "Guardando..." : "Guardar Horarios"}
                </Button>
              </div>
            </form>
          )}
        </Card>

        {/* Seguridad de la Cuenta */}
        <SecurityCard
          newPassword={newPassword}
          setNewPassword={setNewPassword}
          confirmPassword={confirmPassword}
          setConfirmPassword={setConfirmPassword}
          showNew={showNew}
          setShowNew={setShowNew}
          showConfirm={showConfirm}
          setShowConfirm={setShowConfirm}
          savingPassword={savingPassword}
          handlePasswordChange={handlePasswordChange}
        />
        </div>

        <Dialog
          open={showSpecialtyModal}
          onClose={() => setShowSpecialtyModal(false)}
          title="Cambio de especialidad"
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowSpecialtyModal(false)}>Cancelar</Button>
              <Button variant="primary" onClick={handleDoctorUpsert}>Confirmar cambio</Button>
            </>
          }
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            Estás cambiando tu especialidad de <strong>'{originalSpecialty}'</strong> a{' '}
            <strong>'{doctorInfo.specialty}'</strong>. Esto afecta cómo te ven los pacientes
            en la cartilla médica del consultorio. ¿Querés confirmar el cambio?
          </p>
        </Dialog>
      </div>
    );
  }
  if (profile?.role === 'MEDICO') {
    return (
      <div className="max-w-3xl space-y-8 pb-10">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Mi Perfil Profesional</h2>
          <p className="text-sm text-slate-500 font-medium mt-1">Configura tus credenciales</p>
        </div>

        <Card className="p-8 md:p-12 border-slate-200 text-center">
          <div className="w-14 h-14 rounded-2xl bg-sky-50 flex items-center justify-center border border-sky-100 mx-auto mb-4">
            <CalendarDays size={26} className="text-sky-600" />
          </div>
          <h3 className="font-bold text-lg text-slate-800 mb-2">Tus horarios los gestiona la clínica</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Si necesitás modificar tus días u horarios de atención, contactá al administrador de tu clínica.
          </p>
        </Card>

        <SecurityCard
          newPassword={newPassword}
          setNewPassword={setNewPassword}
          confirmPassword={confirmPassword}
          setConfirmPassword={setConfirmPassword}
          showNew={showNew}
          setShowNew={setShowNew}
          showConfirm={showConfirm}
          setShowConfirm={setShowConfirm}
          savingPassword={savingPassword}
          handlePasswordChange={handlePasswordChange}
        />
      </div>
    );
  }

  // ── Vista ADMIN ─────────────────────────────────────────────────────────────
  return (
    <div className="max-w-7xl pb-10">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Ajustes del Sistema</h2>
          <p className="text-sm text-slate-500 font-medium mt-1">Configura parámetros globales, comerciales y técnicos</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <Card className="p-6 md:p-8 border-slate-200">
        <div className="flex items-center gap-4 mb-8 border-b border-slate-100 pb-6">
          <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center shadow-lg shadow-sky-500/20">
            <Settings size={22} className="text-white" />
          </div>
          <div>
            <h3 className="font-bold text-xl text-slate-800">Configuración de Negocio</h3>
            <p className="text-sm text-slate-500">Aplica globalmente en toda la plataforma.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FormField label="Nombre Comercial">
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  value={settings.business_name}
                  onChange={(e) => setSettings({...settings, business_name: e.target.value})}
                  placeholder="Ej. Clínica Salud Rosario"
                />
              </div>
            </FormField>

            <FormField label="Especialidad / Rubro">
              <div className="relative">
                <Activity className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  value={settings.business_type}
                  onChange={(e) => setSettings({...settings, business_type: e.target.value})}
                  placeholder="Ej. Clínica Especializada"
                />
              </div>
            </FormField>

            <FormField label="Hora Apertura Base">
              <div className="relative">
                <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  type="time"
                  className="pl-10"
                  value={settings.opening_time}
                  onChange={(e) => setSettings({...settings, opening_time: e.target.value})}
                />
              </div>
            </FormField>

            <FormField label="Hora Fin Jornada">
              <div className="relative">
                <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  type="time"
                  className="pl-10"
                  value={settings.closing_time}
                  onChange={(e) => setSettings({...settings, closing_time: e.target.value})}
                />
              </div>
            </FormField>

          </div>

          <div className="pt-4 flex md:justify-end">
            <Button variant="primary" type="submit" className="w-full md:w-auto h-12 px-8 shadow-md" disabled={isSaving}>
              {isSaving ? "Guardando..." : <><Save size={16} className="mr-1" /> Grabar Sistema Global</>}
            </Button>
          </div>
        </form>
      </Card>

      <SecurityCard
        newPassword={newPassword}
        setNewPassword={setNewPassword}
        confirmPassword={confirmPassword}
        setConfirmPassword={setConfirmPassword}
        showNew={showNew}
        setShowNew={setShowNew}
        showConfirm={showConfirm}
        setShowConfirm={setShowConfirm}
        savingPassword={savingPassword}
        handlePasswordChange={handlePasswordChange}
      />

      {/* Lugares de Atención */}
      <LocationsCard
        locations={locations}
        locationsLoading={locationsLoading}
        locationsError={locationsError}
        fetchLocations={fetchLocations}
        togglingLocationId={togglingLocationId}
        settingDefaultLocationId={settingDefaultLocationId}
        onOpenAdd={openAddLocationDialog}
        onOpenEdit={openEditLocationDialog}
        onToggleActive={handleToggleLocationActive}
        onSetDefault={handleSetDefaultLocation}
        locationDialog={locationDialog}
        locationForm={locationForm}
        setLocationForm={setLocationForm}
        locationFormErrors={locationFormErrors}
        isSavingLocation={isSavingLocation}
        onSaveLocation={handleLocationSave}
        onCloseDialog={closeLocationDialog}
      />

      {/* Días no laborables */}
      <HolidaysCard
        holidays={holidays}
        holidaysLoading={holidaysLoading}
        holidaysError={holidaysError}
        fetchHolidays={fetchHolidays}
        onOpenAdd={openAddHolidayDialog}
        onOpenDelete={openDeleteHolidayDialog}
        holidayDialog={holidayDialog}
        holidayForm={holidayForm}
        setHolidayForm={setHolidayForm}
        holidayFormErrors={holidayFormErrors}
        holidayWarning={holidayWarning}
        setHolidayWarning={setHolidayWarning}
        isSavingHoliday={isSavingHoliday}
        onSaveHoliday={handleHolidaySave}
        onCloseDialog={closeHolidayDialog}
        deleteHolidayDialog={deleteHolidayDialog}
        onConfirmDelete={handleDeleteHoliday}
        isDeletingHoliday={isDeletingHoliday}
        onCloseDeleteDialog={closeDeleteHolidayDialog}
      />
      </div>
    </div>
  );
}
