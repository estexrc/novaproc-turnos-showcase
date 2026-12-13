import { useState } from "react";
import { supabase } from "../lib/supabase";
import { debugLog } from "../lib/utils";
import { useAuth } from "../context/AuthContext";
import { Dialog, Button } from "./ui/index.jsx";
import { FileText, ShieldCheck, CheckCircle2 } from "lucide-react";
import { toast } from "./ui/Toaster.jsx";

import { LegalTerms } from "./LegalTerms";

export function TermsModal() {
  const { user, profile, fetchProfile } = useAuth();
  const [loading, setLoading] = useState(false);

  // Consideramos 'No aceptado' si es explícitamente false, null o undefined
  const hasAccepted = profile?.accepted_terms === true;
  
  // Solo mostrar si el usuario está logueado, sincronizado y NO ha aceptado términos
  // Para pacientes, solo si ya están vinculados (tienen user_id)
  const isPatientWithoutTerms = profile?.role === 'PACIENTE' && profile?.user_id && !hasAccepted;
  const isStaffWithoutTerms = ['ADMIN', 'MEDICO', 'RECEPCIONISTA', 'superadmin'].includes(profile?.role) && !hasAccepted;

  if (!isPatientWithoutTerms && !isStaffWithoutTerms) return null;

  const handleAccept = async () => {
    try {
      setLoading(true);
      debugLog('[TERMS] Aceptando términos para:', profile.id);
      
      const { error } = await supabase
        .from('profiles')
        .update({ accepted_terms: true })
        .eq('id', profile.id);

      if (error) throw error;

      toast("Términos aceptados correctamente", "success");
      
      // Forzar refresco en AuthContext
      await fetchProfile(user.id);
      
    } catch (error) {
      console.error('[TERMS] Error al aceptar:', error);
      toast("Error al procesar la aceptación. Reintentá.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-md p-4 animate-fade-in">
      <div className="bg-white w-full max-w-lg rounded-[32px] shadow-2xl border border-slate-200 overflow-hidden animate-slide-up">
        <div className="h-2 w-full bg-gradient-to-r from-sky-500 to-indigo-500" />
        
        <div className="p-8">
          <div className="w-16 h-16 bg-sky-50 rounded-2xl flex items-center justify-center text-sky-600 mb-6 border border-sky-100 shadow-sm transition-transform hover:scale-110 duration-500">
            <ShieldCheck size={32} />
          </div>

          <h2 className="text-2xl font-black text-slate-950 tracking-tight mb-2">
            Términos y Condiciones
          </h2>
          <p className="text-sm text-slate-500 font-medium mb-6">
            Para continuar, aceptá los términos de uso y políticas de privacidad de la plataforma.
          </p>

          <div className="bg-slate-50 rounded-2xl border border-slate-200 p-6 mb-8 max-h-[350px] overflow-y-auto custom-scrollbar shadow-inner">
            <LegalTerms />
          </div>

          <div className="flex flex-col gap-3">
            <Button
              onClick={handleAccept}
              loading={loading}
              className="w-full h-12 text-[10px] font-bold uppercase tracking-widest bg-sky-600 hover:bg-sky-700 text-white shadow-xl shadow-sky-100 transition-all active:scale-95"
            >
              He leído y acepto los términos
            </Button>
            <p className="text-[10px] text-slate-400 text-center font-bold uppercase tracking-widest">
              Última actualización: Abril 2026
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
