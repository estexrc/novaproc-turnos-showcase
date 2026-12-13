import React from "react";
import { ShieldCheck, FileText, Lock, UserCheck, AlertCircle, Scale } from "lucide-react";

export function LegalTerms({ className = "" }) {
  return (
    <div className={`space-y-8 text-slate-700 ${className}`}>
      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <FileText size={16} className="text-sky-500" /> 1. Aceptación de los Términos
        </h3>
        <p className="text-[13px] leading-relaxed">
          Al utilizar esta plataforma de gestión de turnos y salud, el Usuario acepta de manera expresa e irrevocable los presentes <strong>Términos y Condiciones</strong>. El acceso al sistema está condicionado a la aceptación de estos términos.
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <Scale size={16} className="text-sky-500" /> 2. Naturaleza del Servicio
        </h3>
        <p className="text-[13px] leading-relaxed">
          La plataforma es una herramienta tecnológica de intermediación y gestión. NovaProc Turnos no presta servicios médicos por sí misma, sino que facilita la interacción entre profesionales de la salud y pacientes. La responsabilidad por el acto médico, diagnóstico y tratamiento recae exclusivamente en el profesional tratante.
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <ShieldCheck size={16} className="text-emerald-500" /> 3. Tratamiento de Datos (Ley 25.326 / GDPR)
        </h3>
        <p className="text-[13px] leading-relaxed mb-2">
          De conformidad con las normativas de protección de datos personales, el Usuario presta su consentimiento informado y expreso para que sus datos de salud (datos sensibles) sean recolectados, almacenados y procesados con el único fin de:
        </p>
        <ul className="list-disc list-inside text-[12px] space-y-1 ml-2 text-slate-600 font-medium">
          <li>Gestión de turnos médicos.</li>
          <li>Mantenimiento de la Historia Clínica digital.</li>
          <li>Comunicación relacionada con su atención médica.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <Lock size={16} className="text-indigo-500" /> 4. Seguridad y Confidencialidad
        </h3>
        <p className="text-[13px] leading-relaxed">
          Nos comprometemos a implementar medidas de seguridad técnicas y organizativas para evitar la alteración, pérdida o acceso no autorizado a los datos. El sistema utiliza protocolos de cifrado y almacenamiento seguro. Sin embargo, el Usuario reconoce que las medidas de seguridad en Internet no son inexpugnables.
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <UserCheck size={16} className="text-sky-500" /> 5. Derechos del Titular (Habeas Data)
        </h3>
        <p className="text-[13px] leading-relaxed">
          El Usuario tiene derecho a acceder, rectificar, actualizar o solicitar la supresión de sus datos personales en cualquier momento, de acuerdo con los procedimientos establecidos en la ley vigente, salvo que existan obligaciones legales de conservación (como la preservación de la Historia Clínica por 10 años según <strong>Ley 26.529</strong>).
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold text-slate-950 uppercase tracking-widest flex items-center gap-2">
          <AlertCircle size={16} className="text-amber-500" /> 6. Limitación de Responsabilidad
        </h3>
        <p className="text-[13px] leading-relaxed mb-2">
          La plataforma no será responsable por:
        </p>
        <ul className="list-disc list-inside text-[12px] space-y-1 ml-2 text-slate-600 font-medium">
          <li>Interrupciones del servicio por causas técnicas ajenas o fuerza mayor.</li>
          <li>Uso indebido de las credenciales de acceso por parte del Usuario.</li>
          <li>Errores en la carga de datos realizados por el personal administrativo o médico.</li>
        </ul>
      </section>

      <section className="space-y-3 pt-4 border-t border-slate-100">
        <p className="text-[11px] text-slate-400 font-bold uppercase tracking-tighter">
          Propiedad de NovaProc. Prohibida su reproducción total o parcial. Nos reservamos el derecho de modificar estos términos. El uso continuado implica la aceptación de los nuevos términos.
        </p>
      </section>
    </div>
  );
}
