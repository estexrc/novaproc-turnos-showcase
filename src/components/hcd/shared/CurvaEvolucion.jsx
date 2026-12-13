import { useState } from 'react';
import { StateView } from '../../ui/index.jsx';

// F-LAB-EVOLUCION.1: extraído de verticals/nutricion/CurvaEvolucion.jsx —
// gráfico puro, sin claves de dominio ni parseo. El caller entrega points ya
// parseados y ordenados ascendente. Lógica de escala/SVG/tooltip sin cambios.
const DEFAULT_WIDTH = 680;
const DEFAULT_HEIGHT = 320;
const MARGIN = { top: 20, right: 32, bottom: 56, left: 52 };
const TICK_COUNT = 4;
const SERIES_COLOR = '#0ea5e9';

function buildScale(values, { minFloor = null } = {}) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  let scale;
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    scale = { min: min - pad, max: max + pad };
  } else {
    const pad = (max - min) * 0.15;
    scale = { min: min - pad, max: max + pad };
  }
  if (minFloor !== null) scale.min = Math.max(minFloor, scale.min);
  return scale;
}

function ticksFor(scale, { integer = false } = {}) {
  const step = (scale.max - scale.min) / (TICK_COUNT - 1);
  const raw = Array.from({ length: TICK_COUNT }, (_, i) => scale.min + step * i);
  return integer ? raw.map((t) => Math.round(t)) : raw;
}

// points: { value: number | null, dateLabel: string }[]. value=null representa
// "sin dato en esa fecha" (ej. medición parcial) — el punto se omite de la
// línea pero conserva su posición/banda de hover ("Sin dato registrado"),
// igual que el componente original. No wrappea en div propio: el caller es
// dueño del contenedor (permite anteponer un selector como sibling, igual que
// el original).
// minFloor/integerTicks (F13.3): opcionales, sin efecto si se omiten (mismo
// comportamiento que antes) — permiten forzar piso 0 + ticks enteros para
// series de counts (turnos), a diferencia de las mediciones clínicas
// continuas del uso original (InBody, signos vitales).
// width/height (F13.5): opcionales, default 680x320 (idéntico a antes) —
// permiten un caller compacto (ej. EvolucionTurnosCard, altura reducida)
// sin tocar el aspect ratio de los usos clínicos existentes.
// formatValue (F13.5): opcional, formatea el valor del tooltip completo
// (ej. singular/plural "1 turno"/"5 turnos"); sin ella usa el fallback
// previo `${value.toFixed(decimals)}${unit}`.
export function CurvaEvolucion({ points, unit = '', decimals = 1, label = '', minFloor = null, integerTicks = false, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, formatValue }) {
  const [hoverIndex, setHoverIndex] = useState(null);

  if (!points || points.length === 0) return null;

  const WIDTH = width;
  const HEIGHT = height;
  const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
  const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;

  const n = points.length;
  const xFor = (i) => (n <= 1 ? MARGIN.left + PLOT_WIDTH / 2 : MARGIN.left + (i / (n - 1)) * PLOT_WIDTH);

  const presentPoints = points.reduce((acc, p, i) => {
    if (p.value !== null && p.value !== undefined) acc.push({ i, value: p.value });
    return acc;
  }, []);

  if (presentPoints.length === 0) {
    return (
      <StateView
        variant="empty"
        title="Sin datos"
        description={`Ninguna medición registrada tiene ${label ? label.toLowerCase() : 'esta serie'} cargado.`}
      />
    );
  }

  const scale = buildScale(presentPoints.map((p) => p.value), { minFloor });
  const ticks = ticksFor(scale, { integer: integerTicks });
  const yFor = (v) => MARGIN.top + PLOT_HEIGHT - ((v - scale.min) / (scale.max - scale.min)) * PLOT_HEIGHT;
  const linePoints = presentPoints.map((p) => ({ x: xFor(p.i), y: yFor(p.value) }));
  const hoverPoint = presentPoints.find((p) => p.i === hoverIndex);

  // Ralea labels del eje X si hay muchos puntos, para que no se solapen;
  // siempre conserva el primer y el último punto como referencia del rango.
  const thinFactor = Math.max(1, Math.ceil(n / 7));
  const showLabel = (i) => i % thinFactor === 0 || i === n - 1;

  const unitSuffix = unit ? ` ${unit}` : '';
  const formatPointValue = formatValue || ((v) => `${v.toFixed(decimals)}${unitSuffix}`);

  return (
    <>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full h-auto"
        role="img"
        aria-label={`Evolución${label ? ` de ${label}` : ''}, ${n} medición${n === 1 ? '' : 'es'}`}
      >
        {/* Gridlines horizontales (hairline, recesivas) ancladas a los ticks */}
        {ticks.map((t, i) => (
          <line
            key={`grid-${i}`}
            x1={MARGIN.left}
            x2={MARGIN.left + PLOT_WIDTH}
            y1={yFor(t)}
            y2={yFor(t)}
            stroke="#e2e8f0"
            strokeWidth={1}
          />
        ))}

        {/* Eje Y — serie activa */}
        {ticks.map((t, i) => (
          <text key={`tick-${i}`} x={MARGIN.left - 8} y={yFor(t)} textAnchor="end" dominantBaseline="middle" className="text-[10px] fill-slate-400 font-medium">
            {t.toFixed(decimals)}
          </text>
        ))}

        {/* Eje X — fechas */}
        {points.map((p, i) =>
          showLabel(i) ? (
            <text
              key={`x-label-${i}`}
              x={xFor(i)}
              y={HEIGHT - MARGIN.bottom + 18}
              textAnchor="end"
              className="text-[10px] fill-slate-400 font-medium"
              transform={`rotate(-40 ${xFor(i)} ${HEIGHT - MARGIN.bottom + 18})`}
            >
              {p.dateLabel}
            </text>
          ) : null,
        )}

        {/* Crosshair del punto en hover */}
        {hoverIndex !== null && (
          <line
            x1={xFor(hoverIndex)}
            x2={xFor(hoverIndex)}
            y1={MARGIN.top}
            y2={MARGIN.top + PLOT_HEIGHT}
            stroke="#c3c2b7"
            strokeWidth={1}
          />
        )}

        {/* Serie activa — línea sólida + puntos */}
        {linePoints.length > 1 && (
          <polyline
            points={linePoints.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke={SERIES_COLOR}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {linePoints.map((p, i) => (
          <circle key={`pt-${i}`} cx={p.x} cy={p.y} r={4} fill={SERIES_COLOR} stroke="#fcfcfb" strokeWidth={1.5} />
        ))}

        {/* Franjas invisibles de hover (hit target ancho, no solo el punto de 4px) */}
        {points.map((_, i) => {
          const bandWidth = n > 1 ? PLOT_WIDTH / n : PLOT_WIDTH;
          return (
            <rect
              key={`hit-${i}`}
              x={xFor(i) - bandWidth / 2}
              y={MARGIN.top}
              width={bandWidth}
              height={PLOT_HEIGHT}
              fill="transparent"
              onMouseEnter={() => setHoverIndex(i)}
              onMouseLeave={() => setHoverIndex((cur) => (cur === i ? null : cur))}
            />
          );
        })}
      </svg>

      {hoverIndex !== null && (
        <div
          className="absolute pointer-events-none bg-slate-800 text-white text-xs font-medium rounded-lg px-3 py-2 shadow-lg whitespace-nowrap"
          style={{
            left: `${(xFor(hoverIndex) / WIDTH) * 100}%`,
            top: `${((hoverPoint ? yFor(hoverPoint.value) : MARGIN.top) / HEIGHT) * 100}%`,
            transform: 'translate(-50%, -130%)',
          }}
        >
          <p className="font-semibold mb-0.5">{points[hoverIndex].dateLabel}</p>
          <p>{label}{label ? ': ' : ''}{hoverPoint ? formatPointValue(hoverPoint.value) : 'Sin dato registrado'}</p>
        </div>
      )}
    </>
  );
}
