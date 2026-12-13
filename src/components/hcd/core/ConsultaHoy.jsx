import { Stethoscope, AlertCircle } from "lucide-react";
import { Card, Textarea, Badge } from "../../ui/index.jsx";
import { cn } from "../../../lib/utils";

export function ConsultaHoy({ isFinished, isOrphan, consultaActual, setConsultaActual }) {
    return (
        <div className="animate-fade-in pb-20">
            <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                <div className="flex items-center gap-5 mb-10">
                    <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                        <Stethoscope size={24} />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Registro de Evolución</h3>
                        <p className="type-meta">
                            {isFinished ? 'Lienzo de solo lectura' : 'Lienzo clínico de la consulta actual'}
                        </p>
                    </div>
                </div>

                {isOrphan ? (
                    <div className="p-16 text-center border-2 border-dashed border-slate-200 rounded-3xl bg-slate-50 flex flex-col items-center justify-center max-w-2xl mx-auto my-10">
                        <div className="w-16 h-16 bg-white shadow-sm border border-slate-200 rounded-[24px] flex items-center justify-center mb-5 transform -rotate-6">
                            <AlertCircle size={32} className="text-slate-400" />
                        </div>
                        <h3 className="text-2xl font-bold text-slate-800 tracking-tight mb-2">Consulta no vinculada</h3>
                        <p className="text-sm font-semibold text-slate-500 max-w-[340px] leading-relaxed mx-auto">
                            No hay una consulta activa para este paciente. Inicie una atención desde la agenda para registrar una evolución.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-8 pb-2">
                        {/* Motif de consulta */}
                        <div className="space-y-3">
                            <label className="type-label flex items-center gap-2">
                                Motivo de Consulta
                                {isFinished && <Badge variant="outline" className="type-meta bg-slate-50 text-slate-400 border-slate-200 px-1.5 py-0 h-4">Solo Lectura</Badge>}
                            </label>
                            <Textarea
                                disabled={isFinished}
                                className={cn(
                                    "min-h-[80px] resize-none border-slate-200 rounded-2xl p-4 text-[15px] focus:bg-white transition-all shadow-sm focus:shadow-sky-500/10 placeholder:text-slate-300",
                                    isFinished && "bg-slate-50 border-slate-200/60 text-slate-600 font-medium italic opacity-100"
                                )}
                                placeholder="Describa el motivo por el cual el paciente acude a la consulta hoy..."
                                value={consultaActual.reason_for_visit}
                                onChange={(e) => setConsultaActual({ ...consultaActual, reason_for_visit: e.target.value })}
                            />
                        </div>

                        {/* Examen físico y evolución */}
                        <div className="space-y-3">
                            <label className="type-label flex items-center gap-2">
                                Examen Físico y Evolución
                                {isFinished && <Badge variant="outline" className="text-[8px] bg-slate-50 text-slate-400 border-slate-200 px-1.5 py-0 h-4">Solo Lectura</Badge>}
                            </label>
                            <Textarea
                                disabled={isFinished}
                                className={cn(
                                    "min-h-[220px] text-[15px] leading-relaxed resize-none rounded-2xl border-slate-200 p-5 focus:bg-white transition-all shadow-sm focus:shadow-sky-500/10 placeholder:text-slate-300",
                                    isFinished && "bg-slate-50 border-slate-200/60 text-slate-600 font-medium italic opacity-100"
                                )}
                                placeholder="Registre hallazgos del examen físico, evolución de patologías previas y plan médico detallado..."
                                value={consultaActual.evolution_notes}
                                onChange={(e) => setConsultaActual({ ...consultaActual, evolution_notes: e.target.value })}
                            />
                        </div>
                    </div>
                )}
            </Card>
        </div>
    );
}
