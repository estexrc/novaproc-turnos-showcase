import React from "react";
import { Dialog } from "./ui/index.jsx";
import { LegalTerms } from "./LegalTerms";
import { ShieldAlert } from "lucide-react";

export function LegalDialog({ open, onClose }) {
  return (
    <Dialog 
      open={open} 
      onClose={onClose} 
      title="Términos y Condiciones de Uso"
      maxWidth="max-w-3xl"
    >
      <div className="p-1">
        <div className="flex items-center gap-3 p-4 bg-sky-50 rounded-2xl border border-sky-100 mb-6">
          <ShieldAlert className="text-sky-600 shrink-0" size={20} />
          <p className="text-[11px] text-sky-700 font-bold uppercase tracking-tight">
            Consulta legal vigente para NovaProc Turnos — Última actualización: Abril 2026
          </p>
        </div>
        <div className="max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
          <LegalTerms />
        </div>
      </div>
    </Dialog>
  );
}
