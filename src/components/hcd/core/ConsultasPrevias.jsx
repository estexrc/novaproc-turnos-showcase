import { useEffect, useState } from "react";
import { Calendar, History, Lock, User, Activity, Download, FlaskConical } from "lucide-react";
import { generateConsultationPDF } from "../../../utils/pdfGenerator";
import { toast } from "../../ui/Toaster.jsx";
import { Button, Card, Badge, Dialog, FormField, Textarea } from "../../ui/index.jsx";
import { supabase } from "../../../lib/supabase";
import { cn, formatDate, isVitalRegistered } from "../../../lib/utils";

// F-HCD-VERT.2d: mismo set InBody opcional que TabNutricion.jsx — se
// duplica acá (en vez de importarlo) porque son dos puntos de render
// independientes (pestaña vertical vs. timeline multidisciplinario), no un
// componente compartido.
const NUTRITION_OPTIONAL_FIELDS = [
    { key: 'masa_muscular_kg', label: 'Masa muscular', unit: 'kg' },
    { key: 'masa_grasa_kg', label: 'Masa grasa', unit: 'kg' },
    { key: 'grasa_corporal_pct', label: 'Grasa corporal', unit: '%' },
    { key: 'circ_cintura_cm', label: 'Circ. cintura', unit: 'cm' },
    { key: 'circ_cadera_cm', label: 'Circ. cadera', unit: 'cm' },
    { key: 'circ_brazo_cm', label: 'Circ. brazo', unit: 'cm' },
];

export function ConsultasPrevias({
    consultasVerTodas,
    setConsultasVerTodas,
    fetchConsultasPrevias,
    isLoadingConsultas,
    consultasPrevias,
    currentDoctorId,
    isHiddenByRestriction,
    setUnrestrictModal,
    setRestrictModal,
    setRestrictReason,
    setSelectedConsultaFecha,
    fetchConsultationDetail,
    isConsultaDetailOpen,
    setIsConsultaDetailOpen,
    isLoadingDetail,
    selectedConsultaDetail,
    selectedConsultaFecha,
    paciente,
    profile,
    clinica,
    restrictModal,
    restrictReason,
    restrictLoading,
    handleConfirmRestrict,
    unrestrictModal,
    unrestrictLoading,
    handleConfirmUnrestrict,
}) {
    // F-HCD-VERT.2d: fetch acotado a los consultation_id ya presentes en el
    // timeline (visibilidad multidisciplinaria, consistente con la RLS SELECT
    // de nutrition_measurements) — NO extiende el fetch del shell.
    const [nutritionByConsultation, setNutritionByConsultation] = useState({});

    const fetchNutritionForTimeline = async (ids, clinicId) => {
        try {
            const { data, error } = await supabase
                .from('nutrition_measurements')
                .select('*')
                .in('consultation_id', ids)
                .eq('clinic_id', clinicId);
            if (error) throw error;
            const grouped = {};
            (data || []).forEach((m) => {
                (grouped[m.consultation_id] ??= []).push(m);
            });
            setNutritionByConsultation(grouped);
        } catch (err) {
            console.error('Error fetching nutrition measurements for timeline:', err);
        }
    };

    useEffect(() => {
        const ids = consultasPrevias.flatMap((c) => (c.consultations || []).map((cc) => cc.id)).filter(Boolean);
        if (ids.length > 0 && profile?.clinic_id) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            fetchNutritionForTimeline(ids, profile.clinic_id);
        } else {
            setNutritionByConsultation({});
        }
    }, [consultasPrevias, profile?.clinic_id]);

    return (
        <>
            <div className="animate-fade-in pb-20">
                <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                    <div className="flex items-center gap-5 mb-10">
                        <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                            <History size={24} />
                        </div>
                        <div>
                            <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Consultas previas</h3>
                            <p className="text-xs font-semibold text-slate-400 tracking-wider">Línea de tiempo histórica del paciente</p>
                        </div>
                    </div>

                    {!consultasVerTodas && consultasPrevias.length >= 10 && (
                        <div className="flex justify-end mb-4">
                            <Button variant="outline" size="sm" onClick={() => { setConsultasVerTodas(true); fetchConsultasPrevias(true); }}>
                                Ver todas</Button>
                        </div>
                    )}

                    <div className="relative ml-4 pl-10 border-l-2 border-slate-100 space-y-12 pb-10">
                        {isLoadingConsultas ? (
                            <div className="py-20 text-center text-slate-300 font-bold tracking-wider text-xs animate-pulse">Sincronizando historial...</div>
                        ) : consultasPrevias.length === 0 ? (
                            <div className="border-2 border-dashed border-slate-200 rounded-3xl p-16 flex flex-col items-center justify-center text-slate-300 bg-white/50">
                                <Calendar size={48} className="mb-4 opacity-20" />
                                <p className="text-sm font-bold tracking-wider opacity-60">No hay consultas previas registradas</p>
                            </div>
                        ) : consultasPrevias.map((c) => (
                            <div key={c.id} className="relative group">
                                <div className={cn(
                                    "absolute -left-[51px] top-4 w-5 h-5 rounded-full border-4 border-white shadow-md z-10 transition-transform group-hover:scale-125",
                                    c.status === 'ATENDIDO' ? 'bg-sky-500 shadow-sky-500/20' :
                                        c.status === 'CANCELADO' ? 'bg-rose-400' : 'bg-orange-400'
                                )} />

                                {isHiddenByRestriction(c) ? (
                                    // Caso B: consulta existe pero RLS la oculta (restringida, no soy autor)
                                    <Card className="p-6 border-slate-100 bg-white rounded-3xl opacity-90">
                                        <div className="flex items-center gap-4">
                                            <div className="text-center bg-slate-50 px-4 py-2 rounded-xl border border-slate-100 min-w-[70px]">
                                                <p className="type-meta">{new Date(c.appointment_date + 'T00:00:00').toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')}</p>
                                                <p className="text-lg font-bold text-slate-800 tabular-nums">{new Date(c.appointment_date + 'T00:00:00').getDate()}</p>
                                            </div>
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <h4 className="font-bold text-slate-800 text-lg leading-tight">Consulta Médica</h4>
                                                    <Badge className="bg-amber-50 text-amber-700 border border-amber-200 gap-1">
                                                        <Lock size={12} /> Consulta restringida
                                                    </Badge>
                                                </div>
                                                <p className="text-xs text-slate-500 font-medium flex items-center gap-1.5 mt-1">
                                                    <User size={12} className="text-sky-400" /> Atendido por: <span className="font-bold text-slate-700">{c.doctor?.profile?.full_name}</span>
                                                </p>
                                                <p className="type-meta mt-1">Contactá al profesional para más información sobre esta consulta.</p>
                                            </div>
                                        </div>
                                    </Card>
                                ) : c.status === 'ATENDIDO' ? (
                                    // Caso A: consulta accesible (soy autor o no está restringida)
                                    <Card className="p-6 border-slate-100 hover:border-sky-200 transition-all hover:shadow-xl hover:shadow-sky-500/5 bg-white rounded-3xl">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                            <div className="flex items-center gap-4">
                                                <div className="text-center bg-slate-50 px-4 py-2 rounded-xl border border-slate-100 min-w-[70px]">
                                                    <p className="type-meta">{new Date(c.appointment_date + 'T00:00:00').toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')}</p>
                                                    <p className="text-lg font-bold text-slate-800 tabular-nums">{new Date(c.appointment_date + 'T00:00:00').getDate()}</p>
                                                </div>
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <h4 className="font-bold text-slate-800 text-lg leading-tight">Consulta Médica</h4>
                                                        {c.consultations?.[0]?.is_private && (
                                                            <Badge className="bg-amber-50 text-amber-700 border border-amber-200 gap-1">
                                                                <Lock size={12} /> Restringida
                                                            </Badge>
                                                        )}
                                                    </div>
                                                    <p className="text-xs text-slate-500 font-medium flex items-center gap-1.5 mt-1">
                                                        <User size={12} className="text-sky-400" /> Atendido por: <span className="font-bold text-slate-700">{c.doctor?.profile?.full_name}</span>
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {c.doctor_id === currentDoctorId && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => {
                                                            const consultaVinculada = c.consultations?.[0];
                                                            if (!consultaVinculada) {
                                                                toast('Esta consulta no tiene registro clínico para restringir', 'error');
                                                                return;
                                                            }
                                                            if (consultaVinculada.is_private) {
                                                                setUnrestrictModal({ consultationId: consultaVinculada.id });
                                                                return;
                                                            }
                                                            setRestrictModal({ consultationId: consultaVinculada.id, currentState: false });
                                                            setRestrictReason('');
                                                        }}
                                                    >
                                                        <Lock size={14} /> {c.consultations?.[0]?.is_private ? 'Quitar restricción' : 'Restringir'}
                                                    </Button>
                                                )}
                                                <Button
                                                    onClick={() => {
                                                        if (c.status === 'ATENDIDO') {
                                                            setSelectedConsultaFecha(c.appointment_date);
                                                            fetchConsultationDetail(c.id);
                                                        }
                                                    }}
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={c.status !== 'ATENDIDO'}
                                                >
                                                    Ver detalle <Activity size={12} />
                                                </Button>
                                            </div>
                                        </div>

                                        {nutritionByConsultation[c.consultations?.[0]?.id]?.length > 0 && (
                                            <div className="mt-4 pt-4 border-t border-slate-100">
                                                <div className="flex items-center gap-2 mb-3">
                                                    <FlaskConical size={14} className="text-emerald-500" />
                                                    <span className="type-label text-emerald-600">Nutrición</span>
                                                </div>
                                                <div className="space-y-2">
                                                    {nutritionByConsultation[c.consultations[0].id].map((m) => (
                                                        <div key={m.id} className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                                                            <div>
                                                                <p className="type-label mb-0.5">Peso</p>
                                                                <p className="text-sm font-bold text-slate-700">{Number(m.peso_kg).toFixed(1)} kg</p>
                                                            </div>
                                                            <div>
                                                                <p className="type-label mb-0.5">Talla</p>
                                                                <p className="text-sm font-bold text-slate-700">{Number(m.talla_cm).toFixed(1)} cm</p>
                                                            </div>
                                                            <div>
                                                                <p className="type-label mb-0.5">IMC</p>
                                                                <p className="text-sm font-bold text-slate-700">{Number(m.imc).toFixed(1)}</p>
                                                            </div>
                                                            {NUTRITION_OPTIONAL_FIELDS.filter((f) => isVitalRegistered(m[f.key])).map((f) => (
                                                                <div key={f.key}>
                                                                    <p className="type-label mb-0.5">{f.label}</p>
                                                                    <p className="text-sm font-bold text-slate-700">{m[f.key]} {f.unit}</p>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </Card>
                                ) : (
                                    // Caso C: turno cancelado / faltó / sin consulta
                                    <div className="flex items-center gap-4 py-2 opacity-60 group-hover:opacity-100 transition-opacity pl-4">
                                        <p className="text-xs font-bold text-slate-400 tabular-nums w-24">
                                            {formatDate(c.appointment_date)}
                                        </p>
                                        <div className={cn(
                                            "px-3 py-1 rounded-full type-meta border",
                                            c.status === 'CANCELADO' ? 'text-rose-500 border-rose-100 bg-rose-50' : 'text-orange-500 border-orange-100 bg-orange-50'
                                        )}>
                                            Turno {c.status}
                                        </div>
                                        {c.cancellation_reason && (
                                            <span className="type-meta font-medium italic truncate max-w-xs">
                                                — "{c.cancellation_reason}"
                                            </span>
                                        )}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </Card>
            </div>

            {/* Modal Detalle Consulta */}
            <Dialog open={isConsultaDetailOpen} onClose={() => setIsConsultaDetailOpen(false)} maxWidth="max-w-3xl">
                {isLoadingDetail ? (
                    <div className="py-20 text-center">
                        <div className="w-8 h-8 border-2 border-sky-500/20 border-t-sky-500 rounded-full animate-spin mx-auto mb-4" />
                        <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Recuperando registro clínico...</p>
                    </div>
                ) : selectedConsultaDetail ? (
                    <div className="space-y-6 -mt-2">
                        {/* Nuevo Header Integrado y Compacto */}
                        <div className="flex flex-col gap-2 pb-4 border-b border-slate-100/60 pr-12">
                            <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100">
                                    <History size={16} />
                                </div>
                                <h3 className="text-lg font-bold text-slate-800 tracking-tight">Registro de Consulta Histórica</h3>
                            </div>
                            <div className="flex items-center gap-3 type-label ml-1">
                                <span>FECHA: <span className="text-slate-800 ml-1">{formatDate(selectedConsultaFecha)}</span></span>
                                <span className="w-1 h-1 rounded-full bg-slate-200"></span>
                                <span>MÉDICO: <span className="text-sky-600 ml-1">{selectedConsultaDetail.doctors?.profile?.full_name}</span></span>
                            </div>
                        </div>

                        {/* D-A opción 1 (auditoría .2f): cuando hay nutrición se muestran AMBOS
                            bloques — Nutrición aporta peso/talla/IMC y el núcleo conserva los
                            vitales sin equivalente (presión/FC/temp/sat). Mismo
                            nutritionByConsultation que ya arma el timeline, acotado por consultation_id. */}
                        {(() => {
                            const nutricionRegistros = nutritionByConsultation[selectedConsultaDetail.id] || [];
                            const tieneNutricion = nutricionRegistros.length > 0;

                            const bloqueNutricion = tieneNutricion ? (
                                <div>
                                    <div className="flex items-center gap-2 mb-3">
                                        <FlaskConical size={14} className="text-emerald-500" />
                                        <span className="type-label text-emerald-600">Nutrición</span>
                                    </div>
                                    <div className="space-y-2">
                                        {nutricionRegistros.map((m) => (
                                            <div key={m.id} className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                                                <div>
                                                    <p className="type-label mb-0.5">Peso</p>
                                                    <p className="text-sm font-bold text-slate-700">{Number(m.peso_kg).toFixed(1)} kg</p>
                                                </div>
                                                <div>
                                                    <p className="type-label mb-0.5">Talla</p>
                                                    <p className="text-sm font-bold text-slate-700">{Number(m.talla_cm).toFixed(1)} cm</p>
                                                </div>
                                                <div>
                                                    <p className="type-label mb-0.5">IMC</p>
                                                    <p className="text-sm font-bold text-slate-700">{Number(m.imc).toFixed(1)}</p>
                                                </div>
                                                {NUTRITION_OPTIONAL_FIELDS.filter((f) => isVitalRegistered(m[f.key])).map((f) => (
                                                    <div key={f.key}>
                                                        <p className="type-label mb-0.5">{f.label}</p>
                                                        <p className="text-sm font-bold text-slate-700">{m[f.key]} {f.unit}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ) : null;

                            // Sin nutrición: los 7 vitales del núcleo, como siempre (se
                            // resumen los ausentes en una lista). Con nutrición: los 4
                            // sin equivalente (altura/peso/IMC ya los aportó el bloque de
                            // Nutrición de arriba) — F-HCD-VERT.2g: se muestran SIEMPRE,
                            // con "-" si esta fila puntual no los tiene cargados. Nunca se
                            // ocultan ni se heredan de otra consulta.
                            const nucleoCoreDefs = [
                                { label: 'Presión',    val: selectedConsultaDetail.blood_pressure,    unit: ''    },
                                { label: 'Frec. Card', val: selectedConsultaDetail.heart_rate,        unit: 'bpm' },
                                { label: 'Temp',       val: selectedConsultaDetail.temperature,       unit: '°C'  },
                                { label: 'Sat. O2',    val: selectedConsultaDetail.oxygen_saturation, unit: '%'   },
                            ];

                            let bloqueNucleo;
                            if (tieneNutricion) {
                                bloqueNucleo = (
                                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                        {nucleoCoreDefs.map(v => (
                                            <div key={v.label} className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                                                <p className="type-label mb-0.5">{v.label}</p>
                                                <p className="text-sm font-bold text-slate-700">
                                                    {isVitalRegistered(v.val)
                                                        ? (<>{v.val}<span className="type-meta ml-0.5">{v.unit}</span></>)
                                                        : '-'}
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                );
                            } else {
                                const vitalesDefs = [
                                    { label: 'Altura', val: selectedConsultaDetail.height, unit: 'cm' },
                                    { label: 'Peso',   val: selectedConsultaDetail.weight, unit: 'kg' },
                                    { label: 'IMC',    val: selectedConsultaDetail.bmi,    unit: ''   },
                                    ...nucleoCoreDefs,
                                ];
                                const vitalesRegistrados = vitalesDefs.filter(v => isVitalRegistered(v.val));
                                const vitalesAusentes    = vitalesDefs.filter(v => !isVitalRegistered(v.val));

                                bloqueNucleo = vitalesRegistrados.length === 0 ? (
                                    <div className="bg-slate-50/60 px-4 py-2.5 rounded-xl border border-slate-100 flex items-center gap-2">
                                        <Activity size={14} className="text-slate-400" />
                                        <p className="type-meta">Signos vitales no registrados en esta consulta</p>
                                    </div>
                                ) : (
                                    <div>
                                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                            {vitalesRegistrados.map(v => (
                                                <div key={v.label} className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                                                    <p className="type-label mb-0.5">{v.label}</p>
                                                    <p className="text-sm font-bold text-slate-700">
                                                        {v.val}<span className="type-meta ml-0.5">{v.unit}</span>
                                                    </p>
                                                </div>
                                            ))}
                                        </div>
                                        {vitalesAusentes.length > 0 && (
                                            <p className="type-meta mt-2 ml-1">
                                                Otros vitales no registrados: {vitalesAusentes.map(v => v.label).join(', ')}
                                            </p>
                                        )}
                                    </div>
                                );
                            }

                            if (!tieneNutricion) return bloqueNucleo;
                            return (
                                <div className="space-y-4">
                                    {bloqueNutricion}
                                    {bloqueNucleo}
                                </div>
                            );
                        })()}

                        {/* Notas de la Consulta */}
                        <div className="space-y-4">
                            <div>
                                <h4 className="type-label text-sky-500 mb-1.5">Motivo de Consulta</h4>
                                <div className="bg-slate-50/50 p-4 rounded-xl border border-slate-100/50 italic text-slate-600 text-sm leading-relaxed">
                                    "{selectedConsultaDetail.reason_for_visit || 'No se registró motivo'}"
                                </div>
                            </div>

                            <div>
                                <h4 className="type-label text-sky-500 mb-1.5">Evolución y Examen Físico</h4>
                                <div className="bg-white p-4 rounded-xl border border-slate-100 whitespace-pre-wrap text-slate-700 text-sm leading-relaxed shadow-sm">
                                    {selectedConsultaDetail.evolution_notes || 'No se registraron notas de evolución.'}
                                </div>
                            </div>
                        </div>

                        <div className="pt-2 flex gap-3">
                            <Button
                                onClick={() => generateConsultationPDF({
                                    paciente,
                                    consulta: { ...selectedConsultaDetail, appointment_date: selectedConsultaFecha },
                                    medico: { full_name: selectedConsultaDetail.doctors?.profile?.full_name },
                                    clinica,
                                    clinicId: profile?.clinic_id,
                                    nutricion: nutritionByConsultation[selectedConsultaDetail.id] || []
                                })}
                                className="flex-1"
                                variant="default"
                            >
                                <Download size={16} /> Exportar PDF
                            </Button>
                            <Button onClick={() => setIsConsultaDetailOpen(false)} className="flex-1" variant="outline">
                                Cerrar Detalles
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="py-12 text-center space-y-6">
                        <p className="text-slate-400 font-bold uppercase tracking-wider text-xs">No se encontraron datos clínicos para esta consulta.</p>
                        <Button onClick={() => setIsConsultaDetailOpen(false)} variant="outline" size="sm">
                            Cerrar
                        </Button>
                    </div>
                )}
            </Dialog>

            {/* Modal Restringir Consulta */}
            <Dialog
                open={restrictModal !== null}
                onClose={() => !restrictLoading && setRestrictModal(null)}
                title="Restringir visibilidad"
                footer={
                    <>
                        <Button
                            variant="ghost"
                            onClick={() => setRestrictModal(null)}
                            disabled={restrictLoading}
                        >
                            Cancelar
                        </Button>
                        <Button
                            variant="warning"
                            onClick={handleConfirmRestrict}
                            disabled={restrictLoading}
                        >
                            {restrictLoading ? 'Aplicando…' : 'Confirmar restricción'}
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <p className="type-meta">
                        Esta consulta dejará de ser visible para otros profesionales de la clínica.
                        El paciente y vos seguirán viéndola con normalidad.
                    </p>
                    <FormField label="Motivo (opcional)">
                        <Textarea
                            value={restrictReason}
                            onChange={(e) => setRestrictReason(e.target.value)}
                            placeholder="Ej: caso de estudio, información sensible, derivación específica."
                            className="min-h-[100px]"
                            disabled={restrictLoading}
                        />
                    </FormField>
                </div>
            </Dialog>

            {/* Modal Quitar Restricción */}
            <Dialog
                open={unrestrictModal !== null}
                onClose={() => !unrestrictLoading && setUnrestrictModal(null)}
                title="Quitar restricción"
                footer={
                    <>
                        <Button
                            variant="ghost"
                            onClick={() => setUnrestrictModal(null)}
                            disabled={unrestrictLoading}
                        >
                            Cancelar
                        </Button>
                        <Button
                            variant="default"
                            onClick={handleConfirmUnrestrict}
                            disabled={unrestrictLoading}
                        >
                            {unrestrictLoading ? 'Aplicando…' : 'Confirmar'}
                        </Button>
                    </>
                }
            >
                <p className="type-meta">
                    Esta consulta volverá a ser visible para todos los médicos de la clínica.
                    El motivo de restricción anterior se eliminará del registro.
                </p>
            </Dialog>
        </>
    );
}
