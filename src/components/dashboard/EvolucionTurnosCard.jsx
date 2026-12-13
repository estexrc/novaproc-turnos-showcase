import { useState, useEffect } from "react";
import { Card, Skeleton, StateView, Button } from "../ui/index.jsx";
import { CurvaEvolucion } from "../hcd/shared/CurvaEvolucion.jsx";
import { formatDate, getStatusLabel, cn } from "../../lib/utils";
import { fetchTurnosSeries } from "../../lib/dashboardMetrics";

const BUCKET_OPTIONS = [
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
];

// Estados disponibles como pills (mono-serie: una activa a la vez). Mismas
// claves/acentos que ESTADO_FIELD de MedicoMetricsPanel.jsx y el whitelist
// de get_turnos_series — PENDIENTE/COMPLETADO/BLOCKED quedan fuera a propósito.
const ESTADOS = ['CONFIRMADO', 'ASISTIÓ', 'ATENDIDO', 'FALTÓ', 'CANCELADO'];

/**
 * Evolución de turnos por estado (pills, mono-serie) por bucket (semana/mes),
 * sobre el rango libre vigente del Dashboard (F13.3/F13.5). Reusa
 * CurvaEvolucion (shared/HCD) con piso 0 + ticks enteros (es una serie de
 * counts, no una medición clínica continua) vía get_turnos_series (F13.1).
 */
export function EvolucionTurnosCard({ doctorId, from, to }) {
  const [bucket, setBucket] = useState('week');
  const [status, setStatus] = useState('ATENDIDO');
  const [series, setSeries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    async function load() {
      if (!doctorId || !from || !to) return;
      try {
        setLoading(true);
        setError(false);
        const data = await fetchTurnosSeries({ from, to, bucket, status, doctorId });
        setSeries(data);
      } catch (err) {
        console.error("Error cargando evolución de turnos:", err);
        setError(true);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [doctorId, from, to, bucket, status, reloadTick]);

  const points = (series || []).map((row) => ({
    value: row.cantidad,
    dateLabel: formatDate(row.bucket),
  }));

  return (
    <Card className="p-6">
      <div className="flex flex-col gap-4 mb-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h3 className="font-bold text-slate-800 text-base">Evolución de turnos</h3>
          <div className="inline-flex items-center self-start rounded-xl border border-slate-200 bg-slate-50 p-1">
            {BUCKET_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setBucket(opt.value)}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-semibold transition-all",
                  bucket === opt.value ? "bg-white text-sky-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {ESTADOS.map((estado) => (
            <button
              key={estado}
              type="button"
              onClick={() => setStatus(estado)}
              className={cn(
                "px-3 py-1.5 rounded-full text-xs font-semibold transition-all border",
                status === estado
                  ? "bg-sky-600 text-white border-sky-600 shadow-sm"
                  : "bg-slate-50 text-slate-500 border-slate-100 hover:bg-slate-100"
              )}
            >
              {getStatusLabel(estado)}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-32 w-full rounded-2xl" />
      ) : error ? (
        <StateView
          variant="error"
          title="No pudimos cargar la evolución"
          description="Hubo un problema al cargar la serie del período. Reintentá."
          action={<Button onClick={() => setReloadTick((t) => t + 1)}>Reintentar</Button>}
          className="min-h-0 py-10"
        />
      ) : (
        <div className="relative w-full">
          <CurvaEvolucion
            points={points}
            decimals={0}
            label={`Turnos ${getStatusLabel(status)}`}
            minFloor={0}
            integerTicks
            height={160}
            formatValue={(v) => `${v} turno${v === 1 ? '' : 's'}`}
          />
        </div>
      )}
    </Card>
  );
}
