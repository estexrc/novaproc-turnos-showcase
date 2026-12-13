import { useState } from "react";
import { Outlet } from "react-router-dom";
import { PatientNavbar } from "./PatientNavbar.jsx";
import { LegalDialog } from "../LegalDialog";

export function PatientLayout({ children }) {
  const [legalOpen, setLegalOpen] = useState(false);
  return (
 <div className="min-h-screen bg-slate-100 flex flex-col ">
 {/* Header Centralizado */}
 <PatientNavbar />
 
 {/* Contenido — No use Sidebar, use 100% de ancho */}
 <div className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
 <div className="bg-white/40 backdrop-blur-sm rounded-[40px] border border-white/60 p-6 shadow-2xl shadow-slate-200/50">
 {children || <Outlet />}
 </div>
 </div>
 
 {/* Footer Minimalista */}
 <footer className="py-8 text-center bg-white/50 border-t border-slate-100 flex flex-col items-center gap-2">
 <button 
  onClick={() => setLegalOpen(true)}
  className="type-meta hover:text-sky-600 transition-colors mb-1"
  >
  Términos y Privacidad
  </button>
 <p className="type-meta text-neutral-300">Premium Clinic Experience — Powered by NovaProc</p>
 </footer>
 <LegalDialog open={legalOpen} onClose={() => setLegalOpen(false)} />
 </div>
 );
}
