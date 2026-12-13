import { TrendingDown } from "lucide-react";
import { Card, DatePicker, Skeleton, StateView, Button } from "../ui/index.jsx";
import { toast } from "../ui/Toaster.jsx";
import { getStatusLabel } from "../../lib/utils";
import { computeAsistencia } from "../../lib/dashboardMetrics";

// PENDIENTE y COMPLETADO quedan fuera de las cards (estados intermedios/
// redundantes) — get_dashboard_kpis sigue devolviendo esas columnas, solo se
// dejó de mostrarlas acá (F13.5).
const ESTADO_FIELD = {
  CONFIRMADO: 'confirmado',
  'ASISTIÓ': 'asistio',
  ATENDIDO: 'atendido',
  'FALTÓ': 'falto',
  CANCELADO: 'cancelado',
};
const ESTADOS = Object.keys(ESTADO_FIELD);

/**
 * Panel de métricas del médico: selector de rango libre (desde/hasta) +
 * turnos por estado + ausentismo del período. Puramente presentacional —
 * Dashboard.jsx es dueño del rango/fetch de get_dashboard_kpis (F13.1) para
 * que el bento superior ("Pacientes atendidos"/"Presencialidad") comparta
 * la misma ventana sin duplicar el fetch ni levantar estado del padre desde
 * un efecto del hijo.
 */
export function MedicoMetricsPanel({ range, onRangeChange, kpis, loading, error, onRetry }) {
  function handleFromChange(val) {
    if (range.to && val > range.to) {
      toast("La fecha 'Desde' no puede ser posterior a 'Hasta'", "error");
      return;
    }
    onRangeChange({ ...range, from: val });
  }

  function handleToChange(val) {
    if (range.from && val < range.from) {
      toast("La fecha 'Hasta' no puede ser anterior a 'Desde'", "error");
      return;
    }
    onRangeChange({ ...range, to: val });
  }

  const { ausentismo } = kpis ? computeAsistencia(kpis) : { ausentismo: null };

  return (
    <Card className="p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <h3 className="font-bold text-slate-800 text-base">Turnos por estado</h3>
        <div className="flex items-center gap-2">
          {/* Ancho fijo + shrink-0: DatePicker es w-full internamente (no
             reenvía className al trigger), así que sin un contenedor de
             ancho fijo ambos compiten por espacio en el flex row y el más
             angosto envuelve el texto de la fecha a 2 líneas. */}
          <div className="w-64 shrink-0">
            <DatePicker value={range.from} onChange={handleFromChange} placeholder="Desde" />
          </div>
          <span className="type-meta">a</span>
          <div className="w-64 shrink-0">
            <DatePicker value={range.to} onChange={handleToChange} placeholder="Hasta" />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}
        </div>
      ) : error ? (
        <StateView
          variant="error"
          title="No pudimos cargar las métricas"
          description="Hubo un problema al cargar los datos del período. Reintentá."
          action={<Button onClick={onRetry}>Reintentar</Button>}
          className="min-h-0 py-10"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
            {ESTADOS.map(estado => (
              <div key={estado} className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
                <p className="type-meta mb-1">{getStatusLabel(estado)}</p>
                <p className="text-xl font-bold text-slate-900">{kpis[ESTADO_FIELD[estado]]}</p>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3">
            <TrendingDown size={18} className="text-amber-600 shrink-0" />
            <div>
              <p className="type-meta">Ausentismo del período</p>
              <p className="text-lg font-bold text-amber-700">{ausentismo === null ? "—" : `${ausentismo}%`}</p>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
