import { AlertTriangle } from 'lucide-react';

export function PrivacidadContent() {
  return (
    <div className="space-y-6">
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-bold text-slate-800 tracking-tight">Política de privacidad</h1>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <p className="text-xs font-medium leading-relaxed text-amber-700">
          Documento en revisión legal — versión preliminar. No constituye el texto definitivo.
        </p>
      </div>

      <div className="space-y-5">
        <section>
          <h2 className="type-section">1. Datos que recopilamos</h2>
        </section>
        <section>
          <h2 className="type-section">2. Finalidad del tratamiento</h2>
        </section>
        <section>
          <h2 className="type-section">3. Derechos del titular (Ley 25.326)</h2>
        </section>
        <section>
          <h2 className="type-section">4. Contacto y reclamos</h2>
        </section>
      </div>
    </div>
  );
}
