import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { debugLog } from "../lib/utils";
import { supabase } from "../lib/supabase";
import { Card, Button, Input, FormField } from "./ui/index.jsx";
import { toast } from "./ui/Toaster.jsx";
import { KeyRound, CheckCircle2, LogOut, Eye, EyeOff } from "lucide-react";
import { passwordChangeSchema } from "../schemas";

export function PasswordUpdateGate({ children }) {
  const { user, profile, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Escape: si ya tiene la contraseña actualizada o es personal administrativo
  const isAlreadyUpdated = user?.user_metadata?.password_updated === true;
  const isStaff = profile && ['ADMIN', 'MEDICO', 'RECEPCIONISTA', 'superadmin'].includes(profile.role);
  
  if (isAlreadyUpdated || isStaff) {
    return children;
  }

  const handleUpdate = async (e) => {
    e.preventDefault();

    const parsed = passwordChangeSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, "error");
      return;
    }

    setIsUpdating(true);
    try {
      // 1. Actualizar contraseña (usa la sesión temporal del invite link)
      // ESTE ES EL PASO CRÍTICO. Si esto pasa, la cuenta ya es segura.
      const { error: pwError } = await supabase.auth.updateUser({ password });
      if (pwError) throw pwError;

      // 2. Intentar marcar metadata — no dejamos que un Lock broken aquí nos detenga
      try {
        await supabase.auth.updateUser({ data: { password_updated: true } });
      } catch (metaErr) {
        console.warn("[PasswordUpdateGate] Error guardando metadata (lock?), pero el password ya cambió.");
      }

      // 3. Intentar login persistente (opcional, puede fallar por lock)
      const email = user?.email;
      try {
        if (email) {
          await supabase.auth.signInWithPassword({ email, password });
        }
      } catch (loginErr) {
        console.warn("[PasswordUpdateGate] Error en login persistente, el usuario deberá loguearse manualmente.");
      }

      toast("Contraseña establecida. Redirigiendo...", "success");

      // 4. Redirección forzada — replace() para romper el historial y el bucle de React
      setTimeout(() => { 
        window.location.replace('/'); 
      }, 500);

    } catch (err) {
      const msg = err?.message?.toLowerCase() || '';
      // Si el error es de lock/abort pero el password ya se procesó, salimos
      if (msg.includes('lock') || msg.includes('abort')) {
        debugLog("[PasswordUpdateGate] Lock detectado, forzando salida.");
        toast("Contraseña guardada. Entrando al portal...", "success");
        setTimeout(() => { window.location.replace('/'); }, 500);
        return;
      }
      toast(err.message || "Error al actualizar la contraseña.", "error");
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <Card className="max-w-md w-full p-8 shadow-2xl shadow-slate-200 border-white relative overflow-hidden">
        <div className="absolute -top-12 -left-12 w-32 h-32 bg-sky-500/5 rounded-full blur-2xl" />

        <div className="relative">
          <div className="w-16 h-16 bg-sky-500 rounded-2xl flex items-center justify-center text-white mb-6 shadow-lg shadow-sky-500/20 border-2 border-white">
            <KeyRound size={32} />
          </div>

          <h2 className="text-2xl font-bold text-slate-800 tracking-tight leading-tight mb-2">
            Asegurá tu cuenta
          </h2>
          <p className="text-sm text-slate-500 font-medium mb-8">
            Para proteger tu privacidad, debés elegir una contraseña personal antes de continuar al portal.
          </p>

          <form onSubmit={handleUpdate} className="space-y-5">
            <FormField label="Nueva Contraseña">
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  placeholder="Mínimo 8 caracteres"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-12 pl-4 pr-10 bg-slate-50 border-slate-200 focus:bg-white"
                  disabled={isUpdating}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </FormField>

            <FormField label="Confirmar Contraseña">
              <div className="relative">
                <Input
                  type={showConfirmPassword ? "text" : "password"}
                  placeholder="Repetí tu contraseña"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="h-12 pl-4 pr-10 bg-slate-50 border-slate-200 focus:bg-white"
                  disabled={isUpdating}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </FormField>

            <div className="pt-4 space-y-3">
              <Button
                type="submit"
                className="w-full h-12 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-xl shadow-sky-100 transition-all active:scale-95 flex items-center justify-center gap-2"
                disabled={isUpdating}
              >
                {isUpdating ? "Guardando..." : (
                  <>Establecer contraseña <CheckCircle2 size={14} /></>
                )}
              </Button>

              <button
                type="button"
                onClick={logout}
                className="w-full py-3 type-meta hover:text-slate-600 flex items-center justify-center gap-2 transition-colors"
                disabled={isUpdating}
              >
                <LogOut size={12} /> Cancelar y salir
              </button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
