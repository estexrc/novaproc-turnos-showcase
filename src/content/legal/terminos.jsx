import { AlertTriangle } from 'lucide-react';

export function TerminosContent() {
  return (
    <div className="space-y-6">
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-bold text-slate-800 tracking-tight">Términos y condiciones</h1>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <p className="text-xs font-medium leading-relaxed text-amber-700">
          Documento en revisión legal — versión preliminar. No constituye el texto definitivo.
        </p>
      </div>

      <div className="space-y-5">
        <section>
          <h2 className="type-section">1. Objeto y aceptación</h2>
        </section>
        <section>
          <h2 className="type-section">2. Uso de la plataforma</h2>
        </section>
        <section>
          <h2 className="type-section">3. Responsabilidades y limitaciones</h2>
        </section>
        <section>
          <h2 className="type-section">4. Modificaciones y contacto</h2>
        </section>
      </div>
    </div>
  );
}
