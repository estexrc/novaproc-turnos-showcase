import { useState, useEffect, useMemo } from "react";
import { supabase } from "../lib/supabase";
import { Input } from "./ui/index.jsx";
import { Search, X } from "lucide-react";

// F-COBERTURAS.2 — checklist de coberturas (obras sociales/prepagas) aceptadas
// por un médico. Reutilizado en Profesionales.jsx (alta/edición, ADMIN/OWNER)
// y Ajustes.jsx (self-edit del OWNER). Value/onChange sobre un array de uuids
// (health_insurance_id) — el caller decide cuándo persistir (diff DELETE+INSERT
// contra doctor_health_insurances, ver src/lib/doctorHealthInsurances.js).
//
// Agrupado por `type` (Obra Social / Prepaga / Cobertura Gremial / Particular):
// la columna está poblada de forma consistente en las 109 filas del catálogo
// (T-SEED-OBRAS-SOCIALES, migraciones TSEEDOS1/.1b) — sin NULLs ni blancos.
export function CoberturasChecklist({ value = [], onChange }) {
  const [coberturas, setCoberturas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    fetchCoberturas();
  }, []);

  const fetchCoberturas = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from("health_insurances")
        .select("id, name, type")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      setCoberturas(data || []);
    } catch (error) {
      console.error("[COBERTURAS_CHECKLIST] Error al cargar catálogo:", error);
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return coberturas;
    return coberturas.filter((c) => c.name.toLowerCase().includes(term));
  }, [search, coberturas]);

  const selected = useMemo(() => {
    return coberturas
      .filter((c) => value.includes(c.id))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [coberturas, value]);

  const groups = useMemo(() => {
    const map = new Map();
    filtered.forEach((c) => {
      const key = c.type || "Otras";
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(c);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  const toggle = (id) => {
    if (value.includes(id)) {
      onChange(value.filter((v) => v !== id));
    } else {
      onChange([...value, id]);
    }
  };

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
        <Input
          className="pl-10"
          placeholder="Buscar cobertura..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full text-xs font-semibold border bg-sky-50 text-sky-700 border-sky-100"
            >
              {c.name}
              <button
                type="button"
                onClick={() => toggle(c.id)}
                className="p-0.5 rounded-full text-sky-500 hover:text-sky-700 hover:bg-sky-100 transition-colors"
                aria-label={`Quitar ${c.name}`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {loading ? (
          <p className="type-meta p-3">Cargando coberturas...</p>
        ) : groups.length === 0 ? (
          <p className="type-meta p-3">Sin resultados.</p>
        ) : (
          groups.map(([type, items]) => (
            <div key={type} className="p-3">
              <p className="type-label mb-2">{type}</p>
              <div className="space-y-1.5">
                {items.map((c) => (
                  <label key={c.id} className="flex items-center gap-2.5 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      className="accent-sky-600"
                      checked={value.includes(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                    <span className="type-value">{c.name}</span>
                  </label>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="type-meta">
          {value.length} cobertura{value.length !== 1 ? "s" : ""} seleccionada{value.length !== 1 ? "s" : ""}
        </span>
        <span className="type-meta text-slate-400 text-right">Sin selección = sin declaración pública</span>
      </div>
    </div>
  );
}
