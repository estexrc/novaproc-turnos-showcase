/**
 * Wizard "Importar pacientes" (F14.3, entry point movido al sidebar en F14.3b).
 * Ruta propia `/superadmin/importar` (`RoleRoute allowedRoles=['superadmin']`, ver
 * App.jsx — mismo gate que `/superadmin`, no se reimplementa acá). 4 pasos: clínica
 * destino → carga de archivo → preview → confirmación/resultado.
 *
 * No valida ni inserta nada por su cuenta: delega el parseo/validación a
 * `parseCsvPacientes` (F14.1, csvImport.js) y la inserción al RPC
 * `import_patients` (F14.2, INTOCABLE). El mapeo UI→RPC es trivial porque
 * `filasValidas` ya tiene el shape exacto que espera `p_rows` (incluye `fila`;
 * el RPC ignora `sin_portal`, que solo se usa client-side).
 *
 * Se monta en su propia sub-ruta (F14.3b), ya no como sección embebida en
 * SuperAdmin.jsx — por eso resuelve su propio listado de clínicas (mismo fetch
 * `superAdminService.getAllClinics()` que ya usaba SuperAdmin.jsx para sus
 * selectores) en vez de recibirlo por prop.
 *
 * F14.4 — reporte descargable: `src/lib/csvImportReport.js` hace el merge por
 * nro de fila (errores + dedup intra-archivo + respuesta del RPC) sobre
 * `parseResult.filasCrudas` (F14.4, csvImport.js). "Descargar detalle" (paso 3)
 * sale de `buildValidationReportRows` — solo filas rechazadas/duplicadas en
 * archivo, sin esperar al RPC. "Descargar reporte" (paso 4) sale de
 * `buildFullReportRows` — el archivo completo anotado, ya con la respuesta
 * del RPC.
 */
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase.js";
import { parseCsvPacientes } from "../../lib/csvImport.js";
import { superAdminService } from "../../lib/superAdminService.js";
import {
  WARNING_LABELS,
  buildValidationReportRows,
  buildFullReportRows,
  generateReportCsv,
  buildReportFileName,
  downloadCsvReport,
} from "../../lib/csvImportReport.js";
import { Card, Button, FormField, Select } from "../ui/index.jsx";
import { toast } from "../ui/Toaster.jsx";
import {
  Download,
  UploadCloud,
  FileWarning,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Users,
} from "lucide-react";

const STEPS = [
  { key: "clinica", label: "Clínica destino" },
  { key: "archivo", label: "Archivo" },
  { key: "preview", label: "Revisión" },
  { key: "resultado", label: "Resultado" },
];

// Techo duro del RPC (F14.2, D8) — se avisa ANTES de llamar, nunca se manda el request.
const MAX_FILAS = 1000;

const EMPTY_PARSE_RESULT = null;

export default function ImportPatientsWizard() {
  const [clinics, setClinics] = useState([]);
  const [loadingClinics, setLoadingClinics] = useState(true);

  useEffect(() => {
    let mounted = true;
    superAdminService.getAllClinics()
      .then((rows) => { if (mounted) setClinics(rows); })
      .finally(() => { if (mounted) setLoadingClinics(false); });
    return () => { mounted = false; };
  }, []);

  const [step, setStep] = useState("clinica");
  const [clinicId, setClinicId] = useState("");

  const [fileName, setFileName] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [parseResult, setParseResult] = useState(EMPTY_PARSE_RESULT);
  const fileInputRef = useRef(null);

  const [confirming, setConfirming] = useState(false);
  const [rpcError, setRpcError] = useState(null);
  const [reporte, setReporte] = useState(null);

  const clinicOptions = (clinics || []).map((c) => ({ value: c.id, label: c.name }));
  const selectedClinic = (clinics || []).find((c) => c.id === clinicId) || null;

  const resumen = parseResult?.resumen || null;
  const filasValidas = parseResult?.filasValidas || [];
  const excedeTecho = filasValidas.length > MAX_FILAS;
  const sinFilasValidas = filasValidas.length === 0;

  const resetAll = () => {
    setStep("clinica");
    setClinicId("");
    setFileName(null);
    setParsing(false);
    setParseResult(EMPTY_PARSE_RESULT);
    setConfirming(false);
    setRpcError(null);
    setReporte(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    setParseResult(EMPTY_PARSE_RESULT);
    try {
      const buffer = await file.arrayBuffer();
      const result = parseCsvPacientes(buffer, file.name);
      setFileName(file.name);
      setParseResult(result);
    } catch (err) {
      console.error("[ImportPatientsWizard] parseCsvPacientes", err);
      setFileName(file.name);
      setParseResult({
        errorArchivo: "No se pudo leer el archivo. Verificá que sea un CSV válido.",
        filasValidas: [],
        errores: [],
        resumen: { archivo: file.name, total: 0, validas: 0, conError: 0, duplicadasEnArchivo: 0, filasVacias: 0 },
        filasCrudas: new Map(),
      });
    } finally {
      setParsing(false);
    }
  };

  // F14.4: descarga el archivo original anotado (9 columnas del template +
  // resultado + detalle). `clinicName` viaja verbatim al slug del nombre de
  // archivo — sin llamadas a la DB, todo sale del estado ya calculado.
  const descargarCsv = (rows) => {
    const csv = generateReportCsv(rows);
    const fileName = buildReportFileName({ clinicName: selectedClinic?.name, date: new Date() });
    downloadCsvReport(csv, fileName);
  };

  const handleDescargarDetalle = () => {
    descargarCsv(
      buildValidationReportRows({
        filasCrudas: parseResult?.filasCrudas || new Map(),
        errores: parseResult?.errores || [],
      })
    );
  };

  const handleDescargarReporte = () => {
    descargarCsv(
      buildFullReportRows({
        filasCrudas: parseResult?.filasCrudas || new Map(),
        errores: parseResult?.errores || [],
        reporte,
      })
    );
  };

  const handleConfirmImport = async () => {
    if (sinFilasValidas || excedeTecho || !clinicId) return;
    setConfirming(true);
    setRpcError(null);
    try {
      const { data, error } = await supabase.rpc("import_patients", {
        p_clinic_id: clinicId,
        p_rows: filasValidas,
      });
      if (error) {
        console.error("[ImportPatientsWizard] import_patients", error);
        setRpcError(error.message || "Error al importar pacientes.");
        toast("Error al importar pacientes", "error");
        return;
      }
      setReporte(data);
      setStep("resultado");
    } catch (err) {
      console.error("[ImportPatientsWizard] import_patients", err);
      setRpcError(err.message || "No se pudo conectar con el servidor para importar.");
      toast("Error al importar pacientes", "error");
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="font-sans antialiased text-slate-900 selection:bg-sky-100 bg-slate-100 min-h-screen">
      <div className="space-y-10 pb-20 p-8">
        <section className="space-y-6 animate-in fade-in duration-500">
          <Card className="p-8 border-none shadow-xl shadow-slate-200/50 relative overflow-hidden bg-white/80 backdrop-blur-sm">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-sky-400 via-indigo-500 to-purple-500 opacity-50" />

            <div className="flex items-center gap-4 mb-8">
              <div className="w-12 h-12 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                <Users size={20} />
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-800 tracking-tight">Importar pacientes</h3>
                <p className="type-meta mt-1">Carga masiva de pacientes vía CSV para una institución</p>
              </div>
            </div>

            <Stepper current={step} />

            <div className="mt-8">
              {step === "clinica" && (
                <PasoClinica
                  clinicOptions={clinicOptions}
                  clinicId={clinicId}
                  loadingClinics={loadingClinics}
                  onChangeClinic={setClinicId}
                  onNext={() => setStep("archivo")}
                />
              )}

              {step === "archivo" && (
                <PasoArchivo
                  clinicName={selectedClinic?.name}
                  fileName={fileName}
                  parsing={parsing}
                  parseResult={parseResult}
                  fileInputRef={fileInputRef}
                  onFileChange={handleFileChange}
                  onBack={() => setStep("clinica")}
                  onNext={() => setStep("preview")}
                />
              )}

              {step === "preview" && (
                <PasoPreview
                  clinicName={selectedClinic?.name}
                  resumen={resumen}
                  errores={parseResult?.errores || []}
                  excedeTecho={excedeTecho}
                  sinFilasValidas={sinFilasValidas}
                  confirming={confirming}
                  rpcError={rpcError}
                  onBack={() => setStep("archivo")}
                  onConfirm={handleConfirmImport}
                  onDescargarDetalle={handleDescargarDetalle}
                />
              )}

              {step === "resultado" && reporte && (
                <PasoResultado
                  clinicName={selectedClinic?.name}
                  reporte={reporte}
                  onReset={resetAll}
                  onDescargarReporte={handleDescargarReporte}
                />
              )}
            </div>
          </Card>
        </section>
      </div>
    </div>
  );
}

function Stepper({ current }) {
  const idx = STEPS.findIndex((s) => s.key === current);
  return (
    <div className="flex items-center gap-2">
      {STEPS.map((s, i) => (
        <div key={s.key} className="flex items-center gap-2 flex-1 last:flex-none">
          <div className="flex items-center gap-2 shrink-0">
            <div
              className={
                "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 " +
                (i < idx
                  ? "bg-emerald-500 text-white"
                  : i === idx
                  ? "bg-sky-500 text-white"
                  : "bg-slate-100 text-slate-400")
              }
            >
              {i < idx ? <CheckCircle2 size={14} /> : i + 1}
            </div>
            <span className={"type-meta font-sans " + (i === idx ? "text-sky-600 font-bold" : "")}>{s.label}</span>
          </div>
          {i < STEPS.length - 1 && <div className="h-px bg-slate-100 flex-1" />}
        </div>
      ))}
    </div>
  );
}

function PasoClinica({ clinicOptions, clinicId, loadingClinics, onChangeClinic, onNext }) {
  return (
    <div className="space-y-6 max-w-lg">
      <FormField label="Clínica destino">
        <Select
          value={clinicId}
          onChange={(e) => onChangeClinic(e.target.value)}
          options={clinicOptions}
          placeholder={loadingClinics ? "Cargando instituciones..." : "Seleccioná la institución destino..."}
          disabled={loadingClinics}
          className="font-sans"
        />
      </FormField>
      <p className="type-meta italic border-l-2 border-sky-400 pl-3">
        Todos los pacientes del archivo se cargan en esta institución. La clínica destino nunca
        se toma del CSV.
      </p>

      <a
        href="/plantilla-importacion-pacientes.csv"
        download
        className="inline-flex items-center gap-2 text-sm font-semibold text-sky-600 hover:text-sky-700"
      >
        <Download size={15} /> Descargar plantilla CSV
      </a>

      <div className="flex justify-end pt-2">
        <Button variant="primary" disabled={!clinicId || loadingClinics} onClick={onNext} className="gap-1.5 font-sans">
          Siguiente <ArrowRight size={15} />
        </Button>
      </div>
    </div>
  );
}

function PasoArchivo({ clinicName, fileName, parsing, parseResult, fileInputRef, onFileChange, onBack, onNext }) {
  const errorArchivo = parseResult?.errorArchivo || null;
  const resumen = parseResult?.resumen || null;
  const archivoVacio = !!parseResult && !errorArchivo && resumen?.total === 0;
  const puedeAvanzar = !!parseResult && !errorArchivo && !archivoVacio;

  return (
    <div className="space-y-6">
      <p className="type-meta">
        Institución destino: <span className="font-bold text-slate-700">{clinicName || "—"}</span>
      </p>

      <label
        htmlFor="import-csv-input"
        className="flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 p-10 text-center cursor-pointer hover:border-sky-300 hover:bg-sky-50/30 transition-colors"
      >
        <UploadCloud size={32} className="text-slate-400" />
        <span className="font-bold text-slate-600 text-sm">
          {fileName ? fileName : "Hacé clic para elegir el archivo CSV"}
        </span>
        <span className="type-meta">Debe respetar el template canónico de importación</span>
        <input
          id="import-csv-input"
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={onFileChange}
        />
      </label>

      {parsing && (
        <p className="type-meta flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
          Leyendo y validando el archivo...
        </p>
      )}

      {!parsing && errorArchivo && (
        <div className="p-4 bg-rose-50 rounded-xl flex items-start gap-3 border border-rose-100">
          <FileWarning size={18} className="text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-rose-800 font-sans">El archivo no coincide con el template</p>
            <p className="type-meta text-rose-700 font-sans mt-1">{errorArchivo}</p>
          </div>
        </div>
      )}

      {!parsing && archivoVacio && (
        <div className="p-4 bg-amber-50 rounded-xl flex items-start gap-3 border border-amber-100">
          <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
          <p className="type-meta text-amber-700 font-sans">El archivo no tiene filas de datos.</p>
        </div>
      )}

      {!parsing && resumen && !errorArchivo && !archivoVacio && (
        <p className="type-meta text-emerald-600 font-semibold">
          Archivo leído: {resumen.total} filas detectadas. Revisá el detalle en el siguiente paso.
        </p>
      )}

      <div className="flex justify-between pt-2">
        <Button variant="ghost" onClick={onBack} className="gap-1.5 font-sans">
          <ArrowLeft size={15} /> Atrás
        </Button>
        <Button variant="primary" disabled={!puedeAvanzar} onClick={onNext} className="gap-1.5 font-sans">
          Siguiente <ArrowRight size={15} />
        </Button>
      </div>
    </div>
  );
}

function StatTile({ label, value, tone = "slate" }) {
  const tones = {
    slate: "bg-slate-50 text-slate-700 border-slate-100",
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-100",
    rose: "bg-rose-50 text-rose-700 border-rose-100",
    amber: "bg-amber-50 text-amber-700 border-amber-100",
  };
  return (
    <div className={"rounded-2xl border p-4 " + tones[tone]}>
      <p className="type-meta">{label}</p>
      <p className="text-2xl font-black mt-1">{value}</p>
    </div>
  );
}

function PasoPreview({
  clinicName,
  resumen,
  errores,
  excedeTecho,
  sinFilasValidas,
  confirming,
  rpcError,
  onBack,
  onConfirm,
  onDescargarDetalle,
}) {
  if (!resumen) return null;
  const puedeConfirmar = !sinFilasValidas && !excedeTecho && !confirming;

  return (
    <div className="space-y-6">
      <p className="type-meta">
        Institución destino: <span className="font-bold text-slate-700">{clinicName || "—"}</span> · Archivo:{" "}
        <span className="font-bold text-slate-700">{resumen.archivo || "—"}</span>
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatTile label="Total de filas" value={resumen.total} />
        <StatTile label="Válidas" value={resumen.validas} tone="emerald" />
        <StatTile label="Con error" value={resumen.conError} tone={resumen.conError > 0 ? "rose" : "slate"} />
        <StatTile
          label="Duplicadas en archivo"
          value={resumen.duplicadasEnArchivo}
          tone={resumen.duplicadasEnArchivo > 0 ? "amber" : "slate"}
        />
      </div>

      {resumen.filasVacias > 0 && (
        <p className="type-meta italic border-l-2 border-slate-300 pl-3">
          {resumen.filasVacias} filas vacías ignoradas (residuo típico de edición en Excel) — no
          cuentan como error ni aparecen en el reporte descargable.
        </p>
      )}

      {excedeTecho && (
        <div className="p-4 bg-rose-50 rounded-xl flex items-start gap-3 border border-rose-100">
          <AlertTriangle size={18} className="text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-rose-800 font-sans">No se puede confirmar la importación</p>
            <p className="type-meta text-rose-700 font-sans mt-1">
              El archivo tiene {resumen.validas} filas válidas, por encima del máximo de {MAX_FILAS} filas por
              importación. Dividí el archivo en partes más pequeñas y volvé a intentar.
            </p>
          </div>
        </div>
      )}

      {!excedeTecho && sinFilasValidas && (
        <div className="p-4 bg-amber-50 rounded-xl flex items-start gap-3 border border-amber-100">
          <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
          <p className="type-meta text-amber-700 font-sans">No hay filas válidas para importar.</p>
        </div>
      )}

      {errores.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="p-4 bg-slate-50/50 border-b border-slate-100 flex items-center justify-between gap-3">
            <p className="type-section font-sans">Filas con error ({errores.length})</p>
            <Button variant="ghost" onClick={onDescargarDetalle} className="gap-1.5 font-sans shrink-0">
              <Download size={15} /> Descargar detalle
            </Button>
          </div>
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-100">
                  <th className="px-4 py-3 type-section">Fila</th>
                  <th className="px-4 py-3 type-section">Campo</th>
                  <th className="px-4 py-3 type-section">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {errores.map((e, i) => (
                  <tr key={`${e.fila}-${i}`}>
                    <td className="px-4 py-2.5 font-semibold text-slate-700">{e.fila}</td>
                    <td className="px-4 py-2.5 text-slate-500">{e.campo || "—"}</td>
                    <td className="px-4 py-2.5 text-slate-600">{e.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {rpcError && (
        <div className="p-4 bg-rose-50 rounded-xl flex items-start gap-3 border border-rose-100">
          <AlertTriangle size={18} className="text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-rose-800 font-sans">No se pudo completar la importación</p>
            <p className="type-meta text-rose-700 font-sans mt-1">{rpcError}</p>
          </div>
        </div>
      )}

      <div className="flex justify-between pt-2">
        <Button variant="ghost" onClick={onBack} disabled={confirming} className="gap-1.5 font-sans">
          <ArrowLeft size={15} /> Atrás
        </Button>
        <Button variant="primary" disabled={!puedeConfirmar} onClick={onConfirm} className="gap-1.5 font-sans">
          {confirming ? "Importando..." : `Confirmar importación (${resumen.validas})`}
        </Button>
      </div>
    </div>
  );
}

function PasoResultado({ clinicName, reporte, onReset, onDescargarReporte }) {
  const duplicadas = reporte.duplicadas || [];
  const rechazadas = reporte.rechazadas || [];
  const warnings = reporte.warnings || [];

  return (
    <div className="space-y-6">
      <div className="p-4 bg-emerald-50 rounded-xl flex items-start gap-3 border border-emerald-100">
        <CheckCircle2 size={18} className="text-emerald-500 shrink-0 mt-0.5" />
        <div>
          <p className="font-bold text-emerald-800 font-sans">Importación procesada</p>
          <p className="type-meta text-emerald-700 font-sans mt-1">
            Institución: <span className="font-bold">{clinicName || "—"}</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatTile label="Total procesadas" value={reporte.total} />
        <StatTile label="Insertadas" value={reporte.insertadas} tone="emerald" />
        <StatTile label="Duplicadas" value={duplicadas.length} tone={duplicadas.length > 0 ? "amber" : "slate"} />
        <StatTile label="Rechazadas" value={rechazadas.length} tone={rechazadas.length > 0 ? "rose" : "slate"} />
      </div>

      {warnings.length > 0 && (
        <DetailTable
          title={`Warnings (${warnings.length})`}
          rows={warnings}
          columns={[
            { key: "fila", label: "Fila" },
            { key: "tipo", label: "Detalle", render: (w) => WARNING_LABELS[w.tipo] || w.tipo },
          ]}
        />
      )}

      {duplicadas.length > 0 && (
        <DetailTable
          title={`Duplicadas (${duplicadas.length})`}
          rows={duplicadas}
          columns={[
            { key: "fila", label: "Fila" },
            { key: "dni", label: "DNI" },
          ]}
        />
      )}

      {rechazadas.length > 0 && (
        <DetailTable
          title={`Rechazadas (${rechazadas.length})`}
          rows={rechazadas}
          columns={[
            { key: "fila", label: "Fila" },
            { key: "motivo", label: "Motivo" },
          ]}
        />
      )}

      <div className="flex justify-end gap-3 pt-2">
        <Button variant="ghost" onClick={onDescargarReporte} className="gap-1.5 font-sans">
          <Download size={15} /> Descargar reporte
        </Button>
        <Button variant="primary" onClick={onReset} className="gap-1.5 font-sans">
          <RotateCcw size={15} /> Nueva importación
        </Button>
      </div>
    </div>
  );
}

function DetailTable({ title, rows, columns }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="p-4 bg-slate-50/50 border-b border-slate-100">
        <p className="type-section font-sans">{title}</p>
      </div>
      <div className="overflow-x-auto max-h-72 overflow-y-auto">
        <table className="w-full text-sm text-left border-collapse">
          <thead>
            <tr className="bg-slate-50/80 border-b border-slate-100">
              {columns.map((c) => (
                <th key={c.key} className="px-4 py-3 type-section">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map((r, i) => (
              <tr key={`${r.fila}-${i}`}>
                {columns.map((c) => (
                  <td key={c.key} className="px-4 py-2.5 text-slate-600">
                    {c.render ? c.render(r) : r[c.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
