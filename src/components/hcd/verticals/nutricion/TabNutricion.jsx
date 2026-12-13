import { useEffect, useState } from 'react';
import { Eye, FlaskConical, Pencil, Plus, X } from 'lucide-react';
import { Card, Badge, Button, Dialog, Input, Textarea, FormField, StateView, Skeleton } from '../../../ui/index.jsx';
import { toast } from '../../../ui/Toaster.jsx';
import { supabase } from '../../../../lib/supabase';
import { formatDateTime, formatDateLocal, isVitalRegistered, cn } from '../../../../lib/utils';
import { nutritionMeasurementSchema } from '../../../../schemas/nutricion.js';
import { CurvaEvolucion } from '../../shared/CurvaEvolucion.jsx';

const EMPTY_FORM = {
    peso_kg: '',
    talla_cm: '',
    masa_muscular_kg: '',
    masa_grasa_kg: '',
    grasa_corporal_pct: '',
    circ_cintura_cm: '',
    circ_cadera_cm: '',
    circ_brazo_cm: '',
    notas: '',
};

// Set InBody opcional (peso_kg/talla_cm van aparte, son requeridos). Maneja
// tanto el render de la lista (se omite el campo si no está presente) como
// el form de carga, para no repetir las 6 filas dos veces.
const OPTIONAL_FIELDS = [
    { key: 'masa_muscular_kg', label: 'Masa muscular', unit: 'kg' },
    { key: 'masa_grasa_kg', label: 'Masa grasa', unit: 'kg' },
    { key: 'grasa_corporal_pct', label: 'Grasa corporal', unit: '%' },
    { key: 'circ_cintura_cm', label: 'Circ. cintura', unit: 'cm' },
    { key: 'circ_cadera_cm', label: 'Circ. cadera', unit: 'cm' },
    { key: 'circ_brazo_cm', label: 'Circ. brazo', unit: 'cm' },
];

// Ventana D4: "hoy" en hora AR, no en hora del navegador — mismo patrón que
// Pacientes.jsx/DashboardPaciente.jsx (Bug #36). created_at siempre es pasado
// o presente, así que alcanza con el límite inferior (sin cota superior).
function esDeHoyAR(createdAt) {
    const hoyStr = formatDateLocal(new Date());
    const inicioHoyAR = new Date(`${hoyStr}T00:00:00-03:00`);
    return new Date(createdAt) >= inicioHoyAR;
}

// F-LAB-EVOLUCION.1: el selector de series es específico de las 5 métricas de
// Nutrición y vive acá (el gráfico compartido no conoce estas claves).
const NUTRICION_SERIES = [
    { key: 'peso_kg', label: 'Peso (kg)' },
    { key: 'imc', label: 'IMC' },
    { key: 'masa_muscular_kg', label: 'Masa muscular (kg)' },
    { key: 'masa_grasa_kg', label: 'Masa grasa (kg)' },
    { key: 'grasa_corporal_pct', label: 'Grasa corporal (%)' },
];

function SeriesSelector({ activeKey, onChange }) {
    return (
        <div className="flex flex-wrap gap-2 mb-3">
            {NUTRICION_SERIES.map((s) => (
                <button
                    key={s.key}
                    type="button"
                    onClick={() => onChange(s.key)}
                    className={cn(
                        "px-3.5 py-1.5 rounded-full text-xs font-bold tracking-wide transition-all border",
                        activeKey === s.key
                            ? "bg-sky-500 text-white border-sky-500 shadow-sm shadow-sky-500/30"
                            : "bg-white text-slate-500 border-slate-200 hover:border-sky-300 hover:text-sky-600"
                    )}
                >
                    {s.label}
                </button>
            ))}
        </div>
    );
}

// Adapta el formato ancho de nutrition_measurements (una fila = todas las
// métricas de una visita) al contrato domain-agnostic del gráfico compartido:
// coerción numérica + formateo de fecha quedan acá, no en CurvaEvolucion.
function EvolucionNutricion({ mediciones }) {
    const [activeKey, setActiveKey] = useState('peso_kg');
    const activeSeries = NUTRICION_SERIES.find((s) => s.key === activeKey);

    const points = mediciones.map((m) => ({
        value: isVitalRegistered(m[activeKey]) ? Number(m[activeKey]) : null,
        dateLabel: formatDateTime(m.created_at, { withTime: false }),
    }));

    return (
        <div className="relative w-full">
            <SeriesSelector activeKey={activeKey} onChange={setActiveKey} />
            <CurvaEvolucion points={points} label={activeSeries.label} />
        </div>
    );
}

export function TabNutricion({ patientId, clinicId, doctorId, readOnly, canSaveConsulta, draft, onDraftChange }) {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [mediciones, setMediciones] = useState([]);
    const [editingId, setEditingId] = useState(null);
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [formData, setFormData] = useState(EMPTY_FORM);
    const [formErrors, setFormErrors] = useState({});
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [verTodasHistorial, setVerTodasHistorial] = useState(false);
    const [selectedDetalle, setSelectedDetalle] = useState(null);
    const [isDetalleOpen, setIsDetalleOpen] = useState(false);

    const fetchMediciones = async () => {
        setLoading(true);
        setError(false);
        try {
            const { data, error: fetchError } = await supabase
                .from('nutrition_measurements')
                .select('*')
                .eq('patient_id', patientId)
                .eq('clinic_id', clinicId)
                .order('created_at', { ascending: true });
            if (fetchError) throw fetchError;
            setMediciones(data || []);
        } catch (err) {
            console.error('Error fetching nutrition measurements:', err);
            setError(true);
        } finally {
            setLoading(false);
        }
    };

    // Fetch propio de la pestaña (independiente del useEffect del shell): su
    // error es de sección (StateView acá), no el hcdLoadError de página completa.
    // Mismo patrón fetch-on-mount que el resto de las vistas del proyecto
    // (Pacientes.jsx, DashboardPaciente.jsx, etc.) — react-hooks/set-state-in-effect
    // es una regla nueva de eslint-plugin-react-hooks@7 que este patrón dispara en
    // todo el codebase; se suprime acá igual que ese resto del proyecto lo hace
    // implícitamente, sin migrar la convención de la app en esta tarjeta.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (patientId && clinicId) fetchMediciones();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, clinicId]);

    const resetForm = () => {
        setFormData(EMPTY_FORM);
        setFormErrors({});
        setEditingId(null);
    };

    const closeForm = () => {
        resetForm();
        setIsFormOpen(false);
    };

    const handleFieldChange = (key, value) => {
        setFormData((prev) => ({ ...prev, [key]: value }));
    };

    const handleEditClick = (medicion) => {
        setEditingId(medicion.id);
        setFormErrors({});
        setFormData({
            peso_kg: medicion.peso_kg != null ? String(medicion.peso_kg) : '',
            talla_cm: medicion.talla_cm != null ? String(medicion.talla_cm) : '',
            masa_muscular_kg: medicion.masa_muscular_kg != null ? String(medicion.masa_muscular_kg) : '',
            masa_grasa_kg: medicion.masa_grasa_kg != null ? String(medicion.masa_grasa_kg) : '',
            grasa_corporal_pct: medicion.grasa_corporal_pct != null ? String(medicion.grasa_corporal_pct) : '',
            circ_cintura_cm: medicion.circ_cintura_cm != null ? String(medicion.circ_cintura_cm) : '',
            circ_cadera_cm: medicion.circ_cadera_cm != null ? String(medicion.circ_cadera_cm) : '',
            circ_brazo_cm: medicion.circ_brazo_cm != null ? String(medicion.circ_brazo_cm) : '',
            notas: medicion.notas ?? '',
        });
        setIsFormOpen(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        const parsed = nutritionMeasurementSchema.safeParse(formData);
        if (!parsed.success) {
            const errors = {};
            parsed.error.issues.forEach((issue) => { errors[issue.path[0]] = issue.message; });
            setFormErrors(errors);
            return;
        }
        setFormErrors({});

        // Edición D4 (mismo día, del autor) de una medición YA GUARDADA: sigue
        // siendo un UPDATE directo a DB, sin cambios de mecánica respecto de .2c.
        if (editingId) {
            setIsSubmitting(true);
            try {
                const { error: updateError } = await supabase
                    .from('nutrition_measurements')
                    .update(parsed.data)
                    .eq('id', editingId)
                    .eq('clinic_id', clinicId)
                    .eq('doctor_id', doctorId);
                if (updateError) throw updateError;
                toast('Medición actualizada', 'success');
                closeForm();
                fetchMediciones();
            } catch (err) {
                console.error('Error saving nutrition measurement:', err);
                toast('Error al guardar la medición', 'error');
            } finally {
                setIsSubmitting(false);
            }
            return;
        }

        // F-HCD-VERT.2d (modelo A): la medición nueva no se inserta acá — queda
        // como draft en memoria (levantado al shell vía onDraftChange) y se
        // persiste junto con la consulta en handleGuardarConsulta, heredando su
        // consultation_id. Un solo draft por atención: esto reemplaza el anterior.
        onDraftChange(formData);
        toast('Medición agregada — se guardará junto con la consulta', 'success');
        closeForm();
    };

    const medicionesDesc = [...mediciones].reverse();
    const medicionesVisibles = verTodasHistorial ? medicionesDesc : medicionesDesc.slice(0, 10);

    return (
        <>
        <div className="animate-fade-in pb-20">
            <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                <div className="flex items-center justify-between mb-10">
                    <div className="flex items-center gap-5">
                        <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                            <FlaskConical size={24} />
                        </div>
                        <div>
                            <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Nutrición</h3>
                            <p className="text-xs font-semibold text-slate-400 tracking-wider">Mediciones antropométricas y evolución</p>
                        </div>
                    </div>
                    <Badge className={
                        readOnly
                            ? "bg-slate-50 text-slate-400 border border-slate-200"
                            : canSaveConsulta
                                ? "bg-emerald-50 text-emerald-600 border border-emerald-100"
                                : "bg-amber-50 text-amber-600 border border-amber-100"
                    }>
                        {readOnly
                            ? 'Solo lectura'
                            : canSaveConsulta
                                ? 'Edición habilitada'
                                : 'Edición limitada — sin turno activo'}
                    </Badge>
                </div>

                {loading ? (
                    <div className="space-y-4">
                        <Skeleton className="h-64 w-full rounded-3xl" />
                        <Skeleton className="h-32 w-full rounded-3xl" />
                    </div>
                ) : error ? (
                    <StateView
                        variant="error"
                        title="No pudimos cargar las mediciones"
                        description="Hubo un problema al cargar el historial nutricional del paciente. Reintentá."
                        action={{ label: 'Reintentar', onClick: fetchMediciones }}
                    />
                ) : (
                    <div className="space-y-12">
                        <section className="space-y-4">
                            <h4 className="text-xl font-bold text-slate-800 border-b border-slate-100 pb-2">Evolución</h4>
                            {mediciones.length === 0 ? (
                                <StateView
                                    variant="empty"
                                    title="Sin mediciones registradas"
                                    description="Todavía no se cargó ninguna medición antropométrica para este paciente."
                                />
                            ) : (
                                <EvolucionNutricion mediciones={mediciones} />
                            )}
                        </section>

                        {!readOnly && (
                            <section className="space-y-4">
                                {draft && (
                                    <div className="flex items-start justify-between gap-4 p-5 rounded-2xl border-2 border-dashed border-amber-200 bg-amber-50/60">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 mb-2">
                                                <Badge className="bg-amber-100 text-amber-700 border border-amber-200">Sin guardar</Badge>
                                                <p className="type-meta">Se guarda junto con la consulta</p>
                                            </div>
                                            <div className="flex flex-wrap gap-x-6 gap-y-1">
                                                <p className="text-sm font-bold text-slate-700">Peso: {draft.peso_kg} kg</p>
                                                <p className="text-sm font-bold text-slate-700">Talla: {draft.talla_cm} cm</p>
                                            </div>
                                        </div>
                                        <Button variant="ghost" size="sm" onClick={() => onDraftChange(null)}>
                                            <X size={14} /> Descartar
                                        </Button>
                                    </div>
                                )}

                                {canSaveConsulta && (
                                    <Button variant="default" onClick={() => { resetForm(); setIsFormOpen(true); }}>
                                        <Plus size={16} /> Nueva medición
                                    </Button>
                                )}
                            </section>
                        )}

                        {mediciones.length > 0 && (
                            <section className="space-y-6">
                                <h4 className="text-xl font-bold text-slate-800 border-b border-slate-100 pb-2">Historial de mediciones</h4>
                                {!verTodasHistorial && medicionesDesc.length > 10 && (
                                    <div className="flex justify-end">
                                        <Button variant="outline" size="sm" onClick={() => setVerTodasHistorial(true)}>
                                            Ver todas ({medicionesDesc.length})
                                        </Button>
                                    </div>
                                )}
                                <div className="border border-slate-100 rounded-3xl overflow-hidden shadow-sm bg-white">
                                    <table className="w-full text-left">
                                        <thead className="bg-slate-50/50 border-b border-slate-100">
                                            <tr>
                                                <th className="px-6 py-4 type-label">Fecha</th>
                                                <th className="px-6 py-4 type-label">Peso</th>
                                                <th className="px-6 py-4 type-label">Talla</th>
                                                <th className="px-6 py-4 type-label">IMC</th>
                                                <th className="px-6 py-4 type-label text-right">Acción</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-50 font-medium">
                                            {medicionesVisibles.map((m) => {
                                                const puedeEditar = !readOnly && m.doctor_id === doctorId && esDeHoyAR(m.created_at);
                                                return (
                                                    <tr key={m.id} className="hover:bg-slate-50/30 transition-colors">
                                                        <td className="px-6 py-4 text-sm text-slate-700">{formatDateTime(m.created_at, { withTime: false })}</td>
                                                        <td className="px-6 py-4 text-sm text-slate-700">{Number(m.peso_kg).toFixed(1)} kg</td>
                                                        <td className="px-6 py-4 text-sm text-slate-700">{Number(m.talla_cm).toFixed(1)} cm</td>
                                                        <td className="px-6 py-4 text-sm text-slate-700">{Number(m.imc).toFixed(1)}</td>
                                                        <td className="px-6 py-4">
                                                            <div className="flex items-center justify-end gap-2">
                                                                <Button variant="outline" size="sm" onClick={() => { setSelectedDetalle(m); setIsDetalleOpen(true); }}>
                                                                    <Eye size={14} /> Ver detalle
                                                                </Button>
                                                                {puedeEditar && (
                                                                    <Button variant="outline" size="sm" onClick={() => handleEditClick(m)}>
                                                                        <Pencil size={14} /> Editar
                                                                    </Button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                {verTodasHistorial && medicionesDesc.length > 10 && (
                                    <div className="flex justify-end">
                                        <Button variant="ghost" size="sm" onClick={() => setVerTodasHistorial(false)}>
                                            Ver menos
                                        </Button>
                                    </div>
                                )}
                            </section>
                        )}
                    </div>
                )}
            </Card>
        </div>

        <Dialog
            open={isDetalleOpen}
            onClose={() => setIsDetalleOpen(false)}
            title="Detalle de la medición"
            maxWidth="max-w-lg"
        >
            {selectedDetalle && (
                <div className="space-y-6 pb-2">
                    <p className="type-meta">{formatDateTime(selectedDetalle.created_at, { withTime: false })}</p>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 bg-slate-100 rounded-2xl border border-slate-200 p-5">
                        <div>
                            <p className="type-label mb-1">Peso</p>
                            <p className="type-value">{Number(selectedDetalle.peso_kg).toFixed(1)} kg</p>
                        </div>
                        <div>
                            <p className="type-label mb-1">Talla</p>
                            <p className="type-value">{Number(selectedDetalle.talla_cm).toFixed(1)} cm</p>
                        </div>
                        <div>
                            <p className="type-label mb-1">IMC</p>
                            <p className="type-value">{Number(selectedDetalle.imc).toFixed(1)}</p>
                        </div>
                        {OPTIONAL_FIELDS.filter((f) => isVitalRegistered(selectedDetalle[f.key])).map((f) => (
                            <div key={f.key}>
                                <p className="type-label mb-1">{f.label}</p>
                                <p className="type-value">{selectedDetalle[f.key]} {f.unit}</p>
                            </div>
                        ))}
                    </div>
                    {selectedDetalle.notas && (
                        <p className="type-meta italic">"{selectedDetalle.notas}"</p>
                    )}
                </div>
            )}
        </Dialog>

        <Dialog
            open={isFormOpen}
            onClose={closeForm}
            title={editingId ? 'Editar medición' : 'Cargar nueva medición'}
        >
            <form onSubmit={handleSubmit} className="space-y-6 pb-2">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <FormField label="Peso (kg)">
                        <Input value={formData.peso_kg} onChange={(e) => handleFieldChange('peso_kg', e.target.value)} placeholder="Ej. 72.5" />
                        {formErrors.peso_kg && <p className="text-xs text-rose-500 mt-1">{formErrors.peso_kg}</p>}
                    </FormField>
                    <FormField label="Talla (cm)">
                        <Input value={formData.talla_cm} onChange={(e) => handleFieldChange('talla_cm', e.target.value)} placeholder="Ej. 170" />
                        {formErrors.talla_cm && <p className="text-xs text-rose-500 mt-1">{formErrors.talla_cm}</p>}
                    </FormField>
                    {OPTIONAL_FIELDS.map((f) => (
                        <FormField key={f.key} label={`${f.label} (${f.unit})`}>
                            <Input value={formData[f.key]} onChange={(e) => handleFieldChange(f.key, e.target.value)} placeholder="Opcional" />
                            {formErrors[f.key] && <p className="text-xs text-rose-500 mt-1">{formErrors[f.key]}</p>}
                        </FormField>
                    ))}
                    <div className="md:col-span-2 space-y-1.5">
                        <label className="type-label ml-1">Notas</label>
                        <Textarea
                            className="h-24"
                            value={formData.notas}
                            onChange={(e) => handleFieldChange('notas', e.target.value)}
                            placeholder="Observaciones adicionales..."
                        />
                    </div>
                </div>
                <div className="flex items-center justify-end gap-3 pt-4">
                    <Button type="button" variant="outline" onClick={closeForm}>Cancelar</Button>
                    <Button type="submit" variant="default" disabled={isSubmitting}>
                        {editingId ? 'Guardar cambios' : 'Cargar medición'}
                    </Button>
                </div>
            </form>
        </Dialog>
        </>
    );
}
