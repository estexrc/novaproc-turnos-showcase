import { useState, useEffect } from "react";
import { z } from "zod";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { Card, Button, Input, Select, FormField, Dialog, Skeleton, DatePicker } from "../components/ui/index.jsx";
import { toast } from "../components/ui/Toaster.jsx";
import { ShieldCheck, Mail, Lock, User, PlusCircle, Edit2, Ban, UserCheck, KeyRound, Phone, MapPin, Image as ImageIcon, MessageCircle, FileDigit, Search, Filter, AlertTriangle } from "lucide-react";
import { email, dni, password, nombre } from "../schemas";
import { formatDateTime } from "../lib/utils";

const isUrl = (v) => !v || /^https?:\/\/.+/.test(v);

const flattenStaffRow = (row) => {
  const { profiles: profileData, id, clinic_id, created_at, updated_at, role, ...staffRest } = row;
  return { ...staffRest, ...profileData };
};

const staffSchema = z.object({
  fullName:  nombre,
  email,
  password,
  role:      z.enum(["ADMIN", "RECEPCIONISTA"], { message: "Seleccioná un rol válido" }),
  dni,
  phone:     z.string().optional(),
  address:   z.string().optional(),
  birthDate: z.string().optional(),
  avatarUrl: z.string().refine(isUrl, "URL de avatar inválida").optional(),
});

export function Usuarios() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState("TODOS");
  const [profileDialog, setProfileDialog] = useState(null);
  const [disableDialog, setDisableDialog] = useState(null);

  const [createDialog, setCreateDialog] = useState(false);
  const [form, setForm] = useState({
    fullName: "", email: "", password: "", role: "",
    dni: "", phone: "", address: "", birthDate: "", avatarUrl: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editDialog, setEditDialog] = useState(null);
  const [editForm, setEditForm] = useState({ fullName: "", role: "", phone: "", dni: "", address: "", birthDate: "", avatarUrl: "" });

  const [resetTarget, setResetTarget] = useState(null);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [maxReceptionistas, setMaxReceptionistas] = useState(1);

  const { profile, adminRegisterUser, adminUpdateUser, adminDisableUser, adminEnableUser, adminResetPassword, canResetOtherUsersPassword, canDisableUsers } = useAuth();

  const ALLOWED_STAFF_ROLES = ["ADMIN", "RECEPCIONISTA"];
  const isOwner = profile?.role === "OWNER";
  const ROLES = isOwner ? ["RECEPCIONISTA"] : ["ADMIN", "RECEPCIONISTA"];

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    if (!profile?.clinic_id) return;
    try {
      setLoading(true);
      const [{ data, error }, { data: clinic, error: clinicError }] = await Promise.all([
        supabase
          .from("staff")
          .select("*, profiles!inner(*)")
          .in("role", ["ADMIN", "RECEPCIONISTA"])
          .eq("clinic_id", profile.clinic_id)
          .order("created_at", { ascending: false }),
        supabase
          .from("clinics")
          .select("max_receptionistas")
          .eq("id", profile.clinic_id)
          .single(),
      ]);
      if (error) throw error;
      if (clinicError) throw clinicError;
      setUsers((data || []).map(flattenStaffRow));
      setMaxReceptionistas(clinic?.max_receptionistas ?? 1);
    } catch {
      toast("Error al cargar el equipo", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();

    const parsed = staffSchema.safeParse(form);
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }
    if (!ALLOWED_STAFF_ROLES.includes(form.role)) {
      toast("Rol no válido para el módulo de Equipo", "error");
      return;
    }

    try {
      setIsSubmitting(true);

      // Paso 1: crear usuario en auth + profile base (via edge function — nunca cliente principal)
      const data = await adminRegisterUser(
        form.email,
        form.password,
        form.fullName,
        form.role,
        profile?.clinic_id ?? null,
      );

      // Paso 2: completar campos extra del profile con el userId devuelto
      if (data?.userId) {
        const extraFields = {};
        if (form.dni) extraFields.dni = form.dni;
        if (form.phone) extraFields.phone = form.phone;
        if (form.address) extraFields.address = form.address;
        if (form.birthDate) extraFields.birth_date = form.birthDate;
        if (form.avatarUrl) extraFields.avatar_url = form.avatarUrl;

        if (Object.keys(extraFields).length > 0) {
          const { error: profileError } = await supabase
            .from("profiles")
            .update(extraFields)
            .eq("id", data.userId);
          if (profileError) {
            toast(`Usuario creado pero algunos datos extra no se guardaron: ${profileError.message}`, "error");
          }
        }
      }

      toast(`${form.fullName} agregado al equipo`);
      setCreateDialog(false);
      setForm({ fullName: "", email: "", password: "", role: "", dni: "", phone: "", address: "", birthDate: "", avatarUrl: "" });
      await fetchUsers();
    } catch (error) {
      toast(error.message || "Error al crear el miembro del equipo", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const recepcionistaCount = users.filter((u) => u.role === "RECEPCIONISTA").length;
  const ownerStaffLimitReached = isOwner && recepcionistaCount >= maxReceptionistas;

  const getRoleColor = (role) => {
    switch (role) {
      case "ADMIN": return "bg-red-50 text-red-600 border-red-200";
      case "OWNER": return "bg-indigo-50 text-indigo-600 border-indigo-200";
      case "MEDICO": return "bg-sky-50 text-sky-600 border-sky-200";
      case "RECEPCIONISTA": return "bg-amber-50 text-amber-600 border-amber-200";
      default: return "bg-emerald-50 text-emerald-600 border-emerald-200";
    }
  };

  const handleEditClick = (u) => {
    setEditDialog(u.id);
    setEditForm({
      fullName: u.full_name || "",
      role: u.role || "",
      phone: u.phone || "",
      dni: u.dni || "",
      address: u.address || "",
      birthDate: u.birth_date || "",
      avatarUrl: u.avatar_url || "",
    });
  };

  const handleEditSave = async (e) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      // En la propia fila el rol no se edita (selector oculto): excluimos `role` del payload
      // para no disparar la RPC actualizar_rol_staff (rechazaría con 'No podés cambiar tu propio rol').
      const { role: _selfRole, ...editFormSinRole } = editForm;
      const payload = editDialog === profile?.id ? editFormSinRole : editForm;
      await adminUpdateUser(editDialog, payload);
      toast("Usuario actualizado correctamente");
      setEditDialog(null);
      await fetchUsers();
    } catch (error) {
      toast(error.message || "Error al actualizar usuario", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDisable = (u) => setDisableDialog(u);

  const handleEnable = async (u) => {
    try {
      setIsSubmitting(true);
      await adminEnableUser(u.id);
      toast("Usuario reactivado");
      await fetchUsers();
    } catch (error) {
      toast(error.message || "Error al reactivar usuario", "error");
    } finally {
      setIsSubmitting(false);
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

  const confirmDisable = async () => {
    if (!disableDialog) return;
    try {
      setIsSubmitting(true);
      await adminDisableUser(disableDialog.id);
      toast("Usuario deshabilitado");
      setDisableDialog(null);
      await fetchUsers();
    } catch (error) {
      toast(error.message || "Error al deshabilitar usuario", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredUsers = users.filter((u) => {
    const term = searchTerm.toLowerCase();
    const matchSearch =
      !term ||
      (u.full_name || "").toLowerCase().includes(term) ||
      (u.email || "").toLowerCase().includes(term);
    const matchRole = roleFilter === "TODOS" || u.role === roleFilter;
    return matchSearch && matchRole;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Gestión de equipo</h2>
          <p className="text-sm text-slate-500 font-medium mt-1">Administradores y recepcionistas con acceso al sistema</p>
        </div>
        <Button
          onClick={() => setCreateDialog(true)}
          className="px-4 py-2 bg-sky-600 text-white rounded-xl hover:bg-sky-700 transition-colors h-12 disabled:opacity-50 disabled:cursor-not-allowed"
          disabled={ownerStaffLimitReached}
          title={ownerStaffLimitReached ? `Límite de ${maxReceptionistas} recepcionista${maxReceptionistas === 1 ? "" : "s"} alcanzado (Plan Profesional)` : ""}
        >
          <PlusCircle size={16} /> Nuevo miembro
        </Button>
      </div>

      {/* Banner de límite para OWNER */}
      {isOwner && (
        <div className={`flex items-center gap-3 p-4 rounded-xl border text-sm font-medium ${ownerStaffLimitReached ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-indigo-50 border-indigo-100 text-indigo-700"}`}>
          <ShieldCheck size={16} className="shrink-0" />
          <span>
            <strong>Plan Profesional:</strong>{" "}
            {ownerStaffLimitReached
              ? `Podés tener hasta ${maxReceptionistas} recepcionista${maxReceptionistas === 1 ? "" : "s"}. Límite alcanzado.`
              : `Podés tener hasta ${maxReceptionistas} recepcionista${maxReceptionistas === 1 ? "" : "s"}. Usados: ${recepcionistaCount} / ${maxReceptionistas}.`
            }
          </span>
        </div>
      )}

      {/* Filters Bar */}
      <Card className="p-4 flex flex-col sm:flex-row gap-4 items-center">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <Input
            className="pl-10 w-full"
            placeholder="Buscar por nombre o correo..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="relative w-full sm:w-64">
          <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <Select
            className="pl-10 w-full"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="TODOS">Todos los roles</option>
            {["ADMIN", "RECEPCIONISTA"].map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
        </div>
      </Card>

      {/* Users List */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/50 border-b border-slate-100">
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 tracking-wider">Usuario</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 tracking-wider">ID (UUID)</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 tracking-wider">Rol de acceso</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 tracking-wider text-right">Registro</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 tracking-wider text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                [...Array(4)].map((_, i) => (
                  <tr key={i}>
                    <td className="py-4 px-6"><Skeleton className="h-5 w-40" /></td>
                    <td className="py-4 px-6"><Skeleton className="h-4 w-24" /></td>
                    <td className="py-4 px-6"><Skeleton className="h-6 w-20 rounded-full" /></td>
                    <td className="py-4 px-6"><Skeleton className="h-4 w-24 ml-auto" /></td>
                    <td className="py-4 px-6"><Skeleton className="h-6 w-12 ml-auto" /></td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    No hay miembros del equipo encontrados.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/50 transition-colors group">
                    <td className="py-4 px-6 cursor-pointer" onClick={() => setProfileDialog(u)}>
                      <div className="flex items-center gap-3">
                        {u.avatar_url ? (
                          <img src={u.avatar_url} alt={u.full_name} className="w-8 h-8 rounded-full object-cover border border-slate-200" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center border border-slate-200 text-slate-500 font-semibold text-xs shrink-0">
                            {u.full_name ? u.full_name.charAt(0).toUpperCase() : "?"}
                          </div>
                        )}
                        <p className="font-semibold text-slate-800 text-sm">{u.full_name || "Sin nombre"}</p>
                      </div>
                    </td>
                    <td className="py-4 px-6">
                      <code className="type-meta bg-slate-50 px-2 py-1 rounded-xl">{u.id.split("-")[0]}...</code>
                    </td>
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRoleColor(u.role)}`}>
                          {u.role}
                        </span>
                        {u.deactivated_at && (
                          <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                            Deshabilitado
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-6 text-right text-sm text-slate-500 font-medium">
                      {u.created_at ? formatDateTime(u.created_at, { withTime: false }) : "N/A"}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="flex justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                        {u.phone && (
                          <a
                            href={`https://wa.me/${u.phone.replace(/\D/g, "")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2 rounded-xl text-slate-400 hover:text-emerald-500 hover:bg-emerald-50 transition-colors"
                            title="Contactar por WhatsApp"
                          >
                            <MessageCircle size={16} />
                          </a>
                        )}
                        {canResetOtherUsersPassword && profile?.id !== u.id && (
                          <button
                            onClick={() => setResetTarget({ email: u.email, fullName: u.full_name })}
                            className="p-2 rounded-xl text-slate-400 hover:text-violet-500 hover:bg-violet-50 transition-colors"
                            title="Resetear contraseña"
                          >
                            <KeyRound size={16} />
                          </button>
                        )}
                        <button
                          onClick={() => handleEditClick(u)}
                          className="p-2 rounded-xl text-slate-400 hover:text-sky-500 hover:bg-sky-50 transition-colors"
                          title="Editar usuario"
                        >
                          <Edit2 size={16} />
                        </button>
                        {canDisableUsers && (
                          u.deactivated_at ? (
                            <button onClick={() => handleEnable(u)} disabled={isSubmitting}
                              className="p-2 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                              title="Reactivar usuario">
                              <UserCheck size={16} />
                            </button>
                          ) : (
                            <button onClick={() => handleDisable(u)} disabled={isSubmitting}
                              className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50"
                              title="Deshabilitar usuario">
                              <Ban size={16} />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ── Create Member Dialog ── */}
      <Dialog
        open={createDialog}
        onClose={() => !isSubmitting && setCreateDialog(false)}
        title="Nuevo miembro del equipo"
      >
        <form onSubmit={handleCreateUser} className="space-y-6">

          {/* Sección 1 — Acceso */}
          <div className="space-y-4">
            <p className="type-section">Acceso</p>

            <FormField label="Nombre completo">
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="Ej. Ana López"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                />
              </div>
            </FormField>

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

            <div className="grid md:grid-cols-2 gap-4">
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

              <FormField label="Rol">
                <div className="relative">
                  <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Select
                    className="pl-10"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  >
                    <option value="" disabled>Seleccionar rol...</option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r === "ADMIN" ? "Administrador" : "Recepcionista"}
                      </option>
                    ))}
                  </Select>
                </div>
              </FormField>
            </div>
          </div>

          {/* Sección 2 — Información de contacto */}
          <div className="space-y-4">
            <p className="type-section">Información de contacto</p>

            <div className="grid md:grid-cols-3 gap-4">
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

              <FormField label="Teléfono / WhatsApp">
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

              <FormField label="Fecha de nacimiento">
                <DatePicker
                  value={form.birthDate || ""}
                  onChange={(val) => setForm({ ...form, birthDate: val })}
                  blockFuture={true}
                  placeholder="Elegir fecha"
                />
              </FormField>
            </div>

            <FormField label="Dirección">
              <div className="relative">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="Ej. Av. Pellegrini 1234"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
            </FormField>

            <FormField label="URL del avatar (opcional)">
              <div className="relative">
                <ImageIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="https://ejemplo.com/foto.jpg"
                  value={form.avatarUrl}
                  onChange={(e) => setForm({ ...form, avatarUrl: e.target.value })}
                />
                {form.avatarUrl && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2">
                    <img
                      src={form.avatarUrl}
                      alt="Preview"
                      className="w-6 h-6 rounded-full object-cover border border-slate-200"
                      onError={(e) => (e.target.style.display = "none")}
                    />
                  </div>
                )}
              </div>
            </FormField>
          </div>

          <Button variant="primary" className="w-full" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Creando cuenta..." : "Crear miembro del equipo"}
          </Button>
        </form>
      </Dialog>

      {/* ── Edit User Dialog ── */}
      <Dialog
        open={!!editDialog}
        onClose={() => !isSubmitting && setEditDialog(null)}
        title="Editar usuario"
      >
        <form onSubmit={handleEditSave} className="space-y-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-800 border-b border-slate-100 pb-2">Seguridad y Acceso</h3>

            <FormField label="Nombre Completo">
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="Ej. Ana López"
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  required
                />
              </div>
            </FormField>

            {/* No podés cambiar tu propio rol (la RPC lo rechaza server-side; ocultamos el
                selector para tu propia fila — mismo patrón que el botón de reset password). */}
            {editDialog !== profile?.id && (
              <FormField label="Nivel de Acceso">
                <div className="relative">
                  <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Select
                    className="pl-10"
                    value={editForm.role}
                    onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                    required
                  >
                    <option value="" disabled>Seleccionar nivel de acceso...</option>
                    {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </Select>
                </div>
              </FormField>
            )}

            <div className="p-3 bg-amber-50 rounded-lg border border-amber-100 flex gap-2 text-amber-800 type-meta">
              <ShieldCheck className="shrink-0 mt-0.5" size={14} />
              <p className="leading-relaxed">
                <strong>Credenciales:</strong> La actualización de correo electrónico o contraseña no está permitida desde este panel por seguridad.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-800 border-b border-slate-100 pb-2">Información de Contacto y Legal</h3>

            <div className="grid grid-cols-2 gap-4">
              <FormField label="DNI">
                <div className="relative">
                  <FileDigit className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    placeholder="Sin puntos ni espacios"
                    value={editForm.dni}
                    onChange={(e) => setEditForm({ ...editForm, dni: e.target.value.replace(/\D/g, "") })}
                  />
                </div>
              </FormField>

              <FormField label="Teléfono (WhatsApp)">
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <Input
                    className="pl-10"
                    placeholder="Ej. +54911223344"
                    value={editForm.phone}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  />
                </div>
              </FormField>
            </div>

            <FormField label="Dirección">
              <div className="relative">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="Ej. Av. Siempre Viva 742"
                  value={editForm.address}
                  onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                />
              </div>
            </FormField>

            <div className="grid grid-cols-2 gap-4">
              <FormField label="Fecha de Nacimiento">
                <DatePicker
                  value={editForm.birthDate || ""}
                  onChange={(val) => setEditForm({ ...editForm, birthDate: val })}
                  blockFuture={true}
                  placeholder="Elegir fecha"
                />
              </FormField>
            </div>

            <FormField label="URL del Avatar (Opcional)">
              <div className="relative">
                <ImageIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  placeholder="https://ejemplo.com/foto.jpg"
                  value={editForm.avatarUrl}
                  onChange={(e) => setEditForm({ ...editForm, avatarUrl: e.target.value })}
                />
                {editForm.avatarUrl && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2">
                    <img
                      src={editForm.avatarUrl}
                      alt="Preview"
                      className="w-6 h-6 rounded-full object-cover border border-slate-200"
                      onError={(e) => (e.target.style.display = "none")}
                    />
                  </div>
                )}
              </div>
            </FormField>
          </div>

          <Button variant="primary" className="w-full mt-2" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Guardando cambios..." : "Guardar ficha completa"}
          </Button>
        </form>
      </Dialog>

      {/* ── Profile Detail Dialog ── */}
      <Dialog open={!!profileDialog} onClose={() => setProfileDialog(null)} title="Perfil del empleado">
        {profileDialog && (
          <div className="space-y-6">
            <div className="flex items-center gap-4 border-b border-slate-100 pb-6">
              {profileDialog.avatar_url ? (
                <img src={profileDialog.avatar_url} alt={profileDialog.full_name} className="w-16 h-16 rounded-full object-cover border-4 border-white shadow-md shadow-slate-200" />
              ) : (
                <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center border-4 border-white shadow-md shadow-slate-200 text-slate-500 font-bold text-xl">
                  {profileDialog.full_name ? profileDialog.full_name.charAt(0).toUpperCase() : "?"}
                </div>
              )}
              <div>
                <h3 className="text-xl font-bold text-slate-800">{profileDialog.full_name || "Sin nombre"}</h3>
                <span className={`mt-1 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRoleColor(profileDialog.role)}`}>
                  {profileDialog.role}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-y-4 gap-x-6 text-sm">
              <div>
                <p className="text-slate-500 font-medium mb-1">DNI</p>
                <p className="font-semibold text-slate-800">{profileDialog.dni || "No especificado"}</p>
              </div>
              <div>
                <p className="text-slate-500 font-medium mb-1">Teléfono</p>
                <p className="font-semibold text-slate-800">{profileDialog.phone || "No especificado"}</p>
              </div>
              <div className="col-span-2">
                <p className="text-slate-500 font-medium mb-1">Dirección</p>
                <p className="font-semibold text-slate-800">{profileDialog.address || "No especificada"}</p>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* ── Reset Password Dialog ── */}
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

      {/* ── Disable Confirmation Dialog ── */}
      <Dialog open={!!disableDialog} onClose={() => !isSubmitting && setDisableDialog(null)} title="Deshabilitar usuario">
        <div className="space-y-6">
          <div className="flex gap-4 items-start p-4 bg-amber-50 text-amber-800 rounded-xl border border-amber-100">
            <AlertTriangle className="shrink-0 mt-0.5 text-amber-500" size={20} />
            <div>
              <p className="font-bold">¿Deshabilitar a {disableDialog?.full_name}?</p>
              <p className="text-sm mt-1">El usuario no podrá iniciar sesión. Sus datos y registros se conservan, y podés reactivarlo cuando quieras.</p>
            </div>
          </div>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" onClick={() => setDisableDialog(null)} disabled={isSubmitting}>Cancelar</Button>
            <button
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-medium transition-colors disabled:opacity-50"
              onClick={confirmDisable}
              disabled={isSubmitting}
            >
              {isSubmitting ? "Deshabilitando..." : "Sí, deshabilitar"}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
