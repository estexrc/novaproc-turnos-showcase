import { useState } from "react";
import { supabase } from "../lib/supabase";
import { debugLog } from "../lib/utils";
import { useAuth } from "../context/AuthContext";
import { Card, Button, Input, FormField, Checkbox } from "./ui/index.jsx";
import { toast } from "./ui/Toaster.jsx";
import { ShieldCheck, UserCheck, AlertCircle, ArrowRight, LogOut, FileText } from "lucide-react";

export function VerificationGate({ children }) {
  const { user, profile, loading, isFetchingProfile, logout, fetchProfile } = useAuth();
  const [dni, setDni] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState(null);
  const [showConnectionWarning, setShowConnectionWarning] = useState(false);

  // 1. CARGA (Guardia de entrada principal)
  // Añadimos una guardia para el estado de sincronización de AuthContext
  if (loading || isFetchingProfile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
        <div className="w-12 h-12 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
        <p className="type-meta animate-pulse">Sincronizando identidad...</p>
      </div>
    );
  }

  // Guardia de transición: mientras 'loading' o 'isFetchingProfile' sean true.
  // Si ambos son false y no hay perfil, el componente caerá al formulario de DNI.
  if (user && !profile && (loading || isFetchingProfile)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
        <div className="w-12 h-12 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
        <div className="text-center">
          <p className="type-meta animate-pulse">Cargando credenciales...</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => window.location.reload()}
            className="mt-4 type-meta hover:text-sky-600 transition-colors"
          >
            ¿Demasiado tiempo? Reintentar conexión
          </Button>
        </div>
      </div>
    );
  }

  // REGLA DE BLOQUEO DE FUERZA BRUTA:
  // No hay "return children" al final por defecto. El acceso se gana por estas dos vías:

  // Vía A: Staff verificado
  const isStaff = profile && ['ADMIN', 'MEDICO', 'RECEPCIONISTA', 'superadmin'].includes(profile.role);
  if (isStaff) {
    return children;
  }

  // Vía B: Paciente verificado (DNI ya vinculado)
  const isVerifiedPatient = user && profile?.user_id && profile?.role === 'PACIENTE';
  if (isVerifiedPatient) {
    debugLog('[GATE] Permitiendo acceso: Paciente verificado.');
    return children;
  }

  // SI LLEGAMOS AQUÍ, ESTÁ BLOQUEADO:
  debugLog('[GATE] Bloqueando acceso: falta user_id o rol no autorizado.');

  // Caso especial: safety timeout del AuthContext disparó PACIENTE_DESCONOCIDO.
  // Esto pasa cuando fetchProfile no terminó en 5s (red lenta, RLS delay).
  // En lugar de mostrar el formulario de DNI (confuso), mostramos una pantalla
  // de reintento clara que vuelve a llamar fetchProfile.
  if (profile?.role === 'PACIENTE_DESCONOCIDO') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <Card className="max-w-md w-full p-8 shadow-2xl shadow-slate-200 border-white text-center">
          <div className="w-16 h-16 bg-amber-50 rounded-2xl flex items-center justify-center text-amber-500 mb-6 mx-auto border border-amber-100">
            <AlertCircle size={32} />
          </div>
          <h2 className="text-xl font-bold text-slate-800 tracking-tight mb-2">
            Problema de conexión
          </h2>
          <p className="text-sm text-slate-500 mb-8">
            No pudimos sincronizar tu sesión a tiempo. Esto suele pasar con conexiones lentas. Intentá de nuevo.
          </p>
          <div className="space-y-3">
            <Button
              onClick={() => window.location.reload()}
              className="w-full h-12 text-xs font-semibold"
            >
              Reintentar conexión
            </Button>
            <button
              onClick={logout}
              className="w-full py-3 type-meta hover:text-slate-600 flex items-center justify-center gap-2 transition-colors"
            >
              <LogOut size={12} /> Salir de la sesión
            </button>
          </div>
        </Card>
      </div>
    );
  }


  const handleVerify = async (e) => {
    e.preventDefault();
    if (!dni.trim()) {
      toast("Por favor, ingresá tu DNI para continuar.", "error");
      return;
    }

    // Guardia de entrada: re-leer el perfil por si ya tiene user_id (race condition con la DB)
    if (profile?.user_id) {
      debugLog('[DNI] Profile already linked, skipping verification.');
      toast("Tu cuenta ya está vinculada. Redirigiendo...", "success");
      window.location.reload();
      return;
    }

    debugLog('[DNI] Link Attempt Started...');
    setIsVerifying(true);
    setError(null);
    setShowConnectionWarning(false);

    // Timer de advertencia (3s)
    const connectionTimer = setTimeout(() => setShowConnectionWarning(true), 3000);

    try {
      // Pre-chequeo eliminado: la query directa a 'profiles' es bloqueada por RLS
      // para pacientes no vinculados (user_id = NULL — ninguna condición de la policy se cumple).
      //
      // La RPC verificar_identidad_paciente() tiene SECURITY DEFINER, bypasea RLS,
      // y maneja todos los casos internamente:
      //   - DNI no encontrado → { success: false, message: "..." }
      //   - DNI vinculado a otra cuenta → { success: false, message: "..." }
      //   - Ya vinculado a esta cuenta (idempotencia) → { success: true }
      //   - Vinculación exitosa → { success: true }

      const { data: rpcData, error: rpcError } = await supabase.rpc('verificar_identidad_paciente', {
        p_dni: dni.trim()
      });

      if (rpcError) throw rpcError;

      if (rpcData?.success) {
        debugLog('[DNI] RPC Success.');
        // Actualizar aceptación de términos
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ accepted_terms: true })
          .eq('user_id', user.id);
        
        if (updateError) console.error('[DNI] Error updating terms:', updateError);
        
        toast(`¡Identidad verificada! Accediendo al portal...`, "success");
        await fetchProfile(user.id); // Refrescar perfil local antes de redirección
        window.location.replace('/paciente/dashboard');
      } else {
        throw new Error(rpcData?.message || "No se pudo completar la vinculación.");
      }

    } catch (err) {
      console.error("[DNI Error]", err);
      const msg = err.message || "Error inesperado de verificación.";
      setError(msg);
      toast(msg, "error");
    } finally {
      clearTimeout(connectionTimer);
      setIsVerifying(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-6">
      <Card className="max-w-md w-full p-8 shadow-2xl shadow-slate-200 border-white relative overflow-hidden">
        {/* Decorative background element */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-sky-500/5 rounded-full blur-3xl" />

        <div className="relative">
          <div className="w-16 h-16 bg-sky-500 rounded-2xl flex items-center justify-center text-white mb-6 shadow-lg shadow-sky-500/20 border-2 border-white">
            <ShieldCheck size={32} />
          </div>

          <h2 className="text-2xl font-bold text-slate-800 tracking-tight leading-tight mb-2">
            Verificación de Identidad
          </h2>
          <p className="text-sm text-slate-500 font-medium mb-8">
            Para acceder a tu portal de autogestión, necesitamos vincular tu cuenta con tu ficha médica real.
          </p>

          <form onSubmit={handleVerify} className="space-y-6">
            <FormField label="Ingresá tu Número de Documento (DNI)">
              <Input
                placeholder="Ej: 35123456"
                value={dni}
                onChange={(e) => setDni(e.target.value.replace(/\D/g, ''))}
                className="h-12 bg-slate-50 border-slate-200 focus:bg-white text-lg font-semibold tracking-wider"
                disabled={isVerifying}
                autoFocus
              />
            </FormField>

            {error && (
              <div className="p-4 bg-rose-50 border border-rose-100 rounded-2xl flex gap-3 text-rose-600 text-xs leading-relaxed animate-in fade-in zoom-in duration-200">
                <AlertCircle size={16} className="shrink-0" />
                <p className="font-bold uppercase tracking-tight">{error}</p>
              </div>
            )}

            {isVerifying && showConnectionWarning && (
              <div className="p-4 bg-amber-50 border border-amber-100 rounded-2xl flex gap-3 text-amber-600 text-xs leading-relaxed animate-pulse">
                <AlertCircle size={16} className="shrink-0" />
                <p className="font-bold uppercase tracking-tight">
                  Estamos teniendo problemas de conexión. Si ya vinculaste tu DNI anteriormente, intentá refrescar la página.
                </p>
              </div>
            )}

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 mb-2">
              <Checkbox 
                id="terms"
                checked={acceptedTerms}
                onChange={setAcceptedTerms}
                label="Acepto los Términos y Condiciones de uso y las Políticas de Privacidad."
                disabled={isVerifying}
              />
            </div>

            <div className="pt-2 space-y-3">
              <Button
                type="submit"
                className="w-full h-12 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-xl shadow-sky-100 transition-all active:scale-95 disabled:opacity-50 disabled:grayscale disabled:cursor-not-allowed"
                disabled={isVerifying || !acceptedTerms}
              >
                {isVerifying ? "Verificando..." : (
                  <>Verificar ficha médica <ArrowRight size={14} className="ml-1" /></>
                )}
              </Button>

              <button
                type="button"
                onClick={logout}
                className="w-full py-3 type-meta hover:text-slate-600 flex items-center justify-center gap-2 transition-colors"
                disabled={isVerifying}
              >
                <LogOut size={12} /> Salir de la sesión
              </button>
            </div>
          </form>

          <div className="mt-10 pt-6 border-t border-slate-100 text-center">
            <p className="type-meta leading-relaxed">
              ¿Tenés problemas? Contactá a recepción para validar tu email y DNI.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
