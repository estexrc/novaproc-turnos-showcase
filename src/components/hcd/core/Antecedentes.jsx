import { ClipboardList, AlertCircle, Save, Edit2 } from "lucide-react";
import { Card, Button, Textarea } from "../../ui/index.jsx";
import { cn } from "../../../lib/utils";

export function Antecedentes({
    antecedentes,
    setAntecedentes,
    isReadOnly,
    isEditingPersonales,
    setIsEditingPersonales,
    isEditingFamiliares,
    setIsEditingFamiliares,
    isEditingHabitos,
    setIsEditingHabitos,
    guardarAntecedentes,
}) {
    return (
        <div className="animate-fade-in pb-20">
            <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                <div className="flex items-center gap-5 mb-10">
                    <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                        <ClipboardList size={24} />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Antecedentes Clínicos</h3>
                        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Historial médico detallado del paciente</p>
                    </div>
                </div>

                <div className="space-y-12">
                    {/* Conditional Allergies Alert */}
                    {antecedentes.allergies && antecedentes.allergies.trim() !== '' && (
                        <div className="bg-rose-50 border border-rose-100 rounded-2xl p-6 flex items-start gap-4">
                            <div className="w-10 h-10 rounded-xl bg-rose-500 flex items-center justify-center shrink-0 shadow-lg shadow-rose-500/20">
                                <AlertCircle size={20} className="text-white" />
                            </div>
                            <div>
                                <h4 className="type-label text-rose-900 mb-1">ALERGIAS IMPORTANTES</h4>
                                <p className="text-sm text-rose-700 font-bold">{antecedentes.allergies}</p>
                            </div>
                        </div>
                    )}

                    {/* Classification Personales */}
                    <section className="space-y-6">
                        <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-2">
                            <h4 className="text-xl font-bold text-slate-800">Antecedentes Personales</h4>
                            {!isReadOnly && (
                                <Button
                                    variant={isEditingPersonales ? "default" : "outline"}
                                    size="sm"
                                    onClick={() => {
                                        if (isEditingPersonales) guardarAntecedentes();
                                        setIsEditingPersonales(!isEditingPersonales);
                                    }}
                                >
                                    {isEditingPersonales ? <Save size={14} /> : <Edit2 size={14} />}
                                    {isEditingPersonales ? "Guardar cambios" : "Editar sección"}
                                </Button>
                            )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-slate-100 rounded-2xl overflow-hidden border border-slate-100">
                            <AntecedenteField label="Enfermedades Previas" placeholder="..." value={antecedentes.personal_illnesses} onChange={(e) => setAntecedentes({ ...antecedentes, personal_illnesses: e.target.value })} disabled={!isEditingPersonales} />
                            <AntecedenteField label="Cirugías" placeholder="..." value={antecedentes.surgeries} onChange={(e) => setAntecedentes({ ...antecedentes, surgeries: e.target.value })} disabled={!isEditingPersonales} />
                            <AntecedenteField label="Internaciones" placeholder="..." value={antecedentes.hospitalizations} onChange={(e) => setAntecedentes({ ...antecedentes, hospitalizations: e.target.value })} disabled={!isEditingPersonales} />
                            <AntecedenteField label="Alergias" placeholder="..." value={antecedentes.allergies} onChange={(e) => setAntecedentes({ ...antecedentes, allergies: e.target.value })} disabled={!isEditingPersonales} />
                        </div>
                    </section>

                    {/* Classification Familiares */}
                    <section className="space-y-6">
                        <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-2">
                            <h4 className="text-xl font-bold text-slate-800">Antecedentes Familiares</h4>
                            {!isReadOnly && (
                                <Button
                                    variant={isEditingFamiliares ? "default" : "outline"}
                                    size="sm"
                                    onClick={() => {
                                        if (isEditingFamiliares) guardarAntecedentes();
                                        setIsEditingFamiliares(!isEditingFamiliares);
                                    }}
                                >
                                    {isEditingFamiliares ? <Save size={14} /> : <Edit2 size={14} />}
                                    {isEditingFamiliares ? "Guardar cambios" : "Editar sección"}
                                </Button>
                            )}
                        </div>
                        <div className="rounded-2xl overflow-hidden border border-slate-100">
                            <AntecedenteField label="Enfermedades hereditarias relevantes" placeholder="..." value={antecedentes.family_history} onChange={(e) => setAntecedentes({ ...antecedentes, family_history: e.target.value })} disabled={!isEditingFamiliares} />
                        </div>
                    </section>

                    {/* Classification Hábitos */}
                    <section className="space-y-6">
                        <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-2">
                            <h4 className="text-xl font-bold text-slate-800">Hábitos y Estilo de Vida</h4>
                            {!isReadOnly && (
                                <Button
                                    variant={isEditingHabitos ? "default" : "outline"}
                                    size="sm"
                                    onClick={() => {
                                        if (isEditingHabitos) guardarAntecedentes();
                                        setIsEditingHabitos(!isEditingHabitos);
                                    }}
                                >
                                    {isEditingHabitos ? <Save size={14} /> : <Edit2 size={14} />}
                                    {isEditingHabitos ? "Guardar cambios" : "Editar sección"}
                                </Button>
                            )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-slate-100 rounded-2xl overflow-hidden border border-slate-100">
                            <AntecedenteField label="Tabaquismo" placeholder="..." value={antecedentes.habits_smoking} onChange={(e) => setAntecedentes({ ...antecedentes, habits_smoking: e.target.value })} disabled={!isEditingHabitos} />
                            <AntecedenteField label="Alcohol" placeholder="..." value={antecedentes.habits_alcohol} onChange={(e) => setAntecedentes({ ...antecedentes, habits_alcohol: e.target.value })} disabled={!isEditingHabitos} />
                            <AntecedenteField label="Actividad Física" placeholder="..." value={antecedentes.habits_physical} onChange={(e) => setAntecedentes({ ...antecedentes, habits_physical: e.target.value })} disabled={!isEditingHabitos} />
                            <AntecedenteField label="Alimentación" placeholder="..." value={antecedentes.habits_diet} onChange={(e) => setAntecedentes({ ...antecedentes, habits_diet: e.target.value })} disabled={!isEditingHabitos} />
                        </div>
                    </section>
                </div>
            </Card>
        </div>
    );
}

function AntecedenteField({ label, placeholder, disabled, value, onChange }) {
    return (
        <div className={cn(
            "bg-white p-6 border-b border-slate-50 last:border-0",
            disabled && "bg-slate-50/20"
        )}>
            <h4 className="type-label mb-3">{label}</h4>
            <Textarea
                className={cn(
                    "rounded-xl p-4 min-h-[120px] text-sm leading-relaxed transition-all",
                    disabled
                        ? "border-transparent bg-transparent pl-0 focus:ring-0 cursor-default text-slate-600 font-medium"
                        : "border-slate-100 bg-slate-50/50 focus:bg-white"
                )}
                placeholder={placeholder}
                disabled={disabled}
                value={value}
                onChange={onChange}
            />
        </div>
    );
}
