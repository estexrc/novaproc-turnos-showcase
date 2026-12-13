import { useState, useEffect } from "react";
import { Gauge } from "lucide-react";
import { Card, Skeleton, StateView, Button, Badge } from "../ui/index.jsx";
import { formatDateLocal, cn } from "../../lib/utils";
import { fetchOcupacionAgenda, computeOcupacion } from "../../lib/dashboardMetrics";

const PERIODO_OPTIONS = [
  { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mes' },
];

function startOfWeekMonday(date) {
  const d = new Date(date);
  const day = d.getDay(); // 0=Domingo … 6=Sábado
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function periodoActualRange(periodo) {
  const now = new Date();
  if (periodo === 'week') {
    const start = startOfWeekMonday(now);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    return { from: formatDateLocal(start), to: formatDateLocal(end) };
  }
  return {
    from: formatDateLocal(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: formatDateLocal(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
}

/**
 * Ocupación de agenda del período CORRIENTE (semana o mes en curso) — F13.4.
 * Independiente del selector de rango libre del resto del Dashboard: la
 * ventana se recalcula sobre "hoy", no sobre medicoRange. Consume
 * get_ocupacion_agenda (F13.1); % derivado en el front (computeOcupacion).
 */
export function OcupacionAgendaCard({ doctorId }) {
  const [periodo, setPeriodo] = useState('month');
  const [ocupacion, setOcupacion] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    async function load() {
      if (!doctorId) return;
      try {
        setLoading(true);
        setError(false);
        const { from, to } = periodoActualRange(periodo);
        const data = await fetchOcupacionAgenda({ from, to, doctorId });
        setOcupacion(data);
      } catch (err) {
        console.error("Error cargando ocupación de agenda:", err);
        setError(true);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [doctorId, periodo, reloadTick]);

  const porcentaje = ocupacion ? computeOcupacion(ocupacion) : null;
  const barWidth = porcentaje === null ? 0 : Math.min(Math.max(porcentaje, 0), 100);

  return (
    <Card className="p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="font-bold text-slate-800 text-base truncate">Ocupación de agenda</h3>
          {/* shrink-0: sin esto el header lo comprime y corta el texto
             ("Período actual"). El título de al lado tiene truncate para
             absorber la compresión en vez del badge o el toggle. */}
          <Badge className="bg-sky-50 text-sky-600 border border-sky-100 shrink-0 whitespace-nowrap">Período actual</Badge>
        </div>
        <div className="inline-flex items-center self-start rounded-xl border border-slate-200 bg-slate-50 p-1 shrink-0">
          {PERIODO_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setPeriodo(opt.value)}
              className={cn(
                "px-3 py-1 rounded-lg text-xs font-semibold transition-all",
                periodo === opt.value ? "bg-white text-sky-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-24 w-full rounded-2xl" />
      ) : error ? (
        <StateView
          variant="error"
          title="No pudimos cargar la ocupación"
          description="Hubo un problema al cargar la agenda del período. Reintentá."
          action={<Button onClick={() => setReloadTick((t) => t + 1)}>Reintentar</Button>}
          className="min-h-0 py-10"
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center shrink-0 shadow-lg">
              <Gauge size={20} className="text-white" />
            </div>
            <div>
              <p className="type-meta">Turnos ocupados sobre agenda disponible</p>
              <p className="text-3xl font-bold text-slate-950 tracking-tight">
                {porcentaje === null ? "—" : `${porcentaje}%`}
              </p>
            </div>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full gradient-brand rounded-full transition-all duration-700"
              style={{ width: `${barWidth}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div>
              <p className="type-meta mb-1">Ofertados</p>
              <p className="text-sm font-bold text-slate-700">{ocupacion.minutosOfertados} min</p>
            </div>
            <div>
              <p className="type-meta mb-1">Ocupados</p>
              <p className="text-sm font-bold text-slate-700">{ocupacion.minutosOcupados} min</p>
            </div>
            <div>
              <p className="type-meta mb-1">Bloqueados</p>
              <p className="text-sm font-bold text-slate-700">{ocupacion.minutosBloqueados} min</p>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
