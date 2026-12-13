import { Pill, Plus, Ban, History, AlertCircle } from "lucide-react";
import { Card, Button, Input, Textarea, Select, Dialog } from "../../ui/index.jsx";
import { formatDate } from "../../../lib/utils";

export function Medicacion({
    isReadOnly,
    isLoadingMedicacion,
    medicacionActiva,
    medicacionHistorial,
    setSelectedMedication,
    isAddMedModalOpen,
    setIsAddMedModalOpen,
    handleSaveMedication,
    medicationForm,
    setMedicationForm,
    isSuspendModalOpen,
    setIsSuspendModalOpen,
    selectedMedication,
    suspendReason,
    setSuspendReason,
    handleSuspendMedication,
}) {
    return (
        <>
            <div className="animate-fade-in pb-20">
                <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                    <div className="flex items-center justify-between mb-10">
                        <div className="flex items-center gap-5">
                            <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                                <Pill size={24} />
                            </div>
                            <div>
                                <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Esquema de medicación</h3>
                                <p className="text-xs font-semibold text-slate-400 tracking-wider">Control de tratamientos activos e históricos</p>
                            </div>
                        </div>
                        {!isReadOnly && (
                            <Button onClick={() => setIsAddMedModalOpen(true)} variant="default">
                                <Plus size={16} />
                                <span>Nueva medicación</span>
                            </Button>
                        )}
                    </div>

                    <div className="space-y-12">
                        <section className="space-y-6">
                            <h4 className="text-xl font-bold text-slate-800 border-b border-slate-100 pb-2">Tratamientos activos</h4>
                            {isLoadingMedicacion ? (
                                <div className="py-20 text-center text-slate-300 animate-pulse font-bold tracking-wider uppercase text-xs">Sincronizando...</div>
                            ) : medicacionActiva.length === 0 ? (
                                <div className="border-2 border-dashed border-slate-200 rounded-3xl p-16 flex flex-col items-center justify-center text-slate-300 bg-white/50">
                                    <Pill size={48} className="mb-4 opacity-20" />
                                    <p className="text-sm font-bold uppercase tracking-wider opacity-60">No hay medicación activa</p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    {medicacionActiva.map(med => (
                                        <Card key={med.id} className="p-6 border-sky-100 bg-white relative group overflow-hidden shadow-sm hover:shadow-xl hover:shadow-sky-500/5 transition-all rounded-3xl">
                                            {!isReadOnly && (
                                                <div className="absolute top-0 right-0 p-4 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    <Button onClick={() => { setSelectedMedication(med); setIsSuspendModalOpen(true); }} variant="danger" size="icon" className="h-8 w-8 shadow-sm"><Ban size={14} /></Button>
                                                </div>
                                            )}
                                            <div className="flex items-center gap-3 mb-4">
                                                <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-500 flex items-center justify-center"><Pill size={18} /></div>
                                                <div>
                                                    <h5 className="font-bold text-slate-800 text-lg leading-tight">{med.medication_name}</h5>
                                                    <p className="type-meta text-sky-600">{med.route}</p>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-2 gap-4 bg-slate-50/50 p-4 rounded-2xl border border-slate-100/50">
                                                <div><p className="type-label mb-1 text-center">Dosis</p><p className="text-sm font-bold text-slate-700 text-center">{med.dosage}</p></div>
                                                <div><p className="type-label mb-1 text-center">Frecuencia</p><p className="text-sm font-bold text-slate-700 text-center">{med.frequency}</p></div>
                                            </div>
                                        </Card>
                                    ))}
                                </div>
                            )}
                        </section>

                        <section className="space-y-6">
                            <h4 className="text-xl font-bold text-slate-800 border-b border-slate-100 pb-2">Historial y suspendidas</h4>
                            {!isLoadingMedicacion && medicacionHistorial.length > 0 ? (
                                <div className="border border-slate-100 rounded-3xl overflow-hidden shadow-sm bg-white">
                                    <table className="w-full text-left">
                                        <thead className="bg-slate-50/50 border-b border-slate-100"><tr ><th className="px-6 py-4 type-label">Droga / Dosis</th><th className="px-6 py-4 type-label">Frecuencia</th><th className="px-6 py-4 type-label">Período</th></tr></thead>
                                        <tbody className="divide-y divide-slate-50 font-medium">
                                            {medicacionHistorial.map(med => (
                                                <tr key={med.id} className="hover:bg-slate-50/30 transition-colors">
                                                    <td className="px-6 py-4"><p className="font-bold text-slate-700 text-sm">{med.medication_name}</p><p className="type-meta">{med.dosage}</p></td>
                                                    <td className="px-6 py-4 text-sm text-slate-600">{med.frequency}</td>
                                                    <td className="px-6 py-4 text-sm text-slate-700">{formatDate(med.end_date)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                !isLoadingMedicacion && (
                                    <div className="border-2 border-dashed border-slate-200 rounded-3xl p-12 flex flex-col items-center justify-center text-slate-300 bg-white/50">
                                        <History size={40} className="mb-4 opacity-20" /><p className="text-sm font-bold uppercase tracking-wider opacity-60">No hay registros históricos</p>
                                    </div>
                                )
                            )}
                        </section>
                    </div>
                </Card>
            </div>

            {/* Agregar Medicación Modal */}
            <Dialog
                open={isAddMedModalOpen}
                onClose={() => setIsAddMedModalOpen(false)}
                title="Nueva Medicación"
            >
                <form onSubmit={handleSaveMedication} className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1.5 md:col-span-2">
                            <label className="type-label ml-1">Nombre de la Droga / Medicamento</label>
                            <Input
                                placeholder="Ej. Paracetamol 500mg, Enalapril..."
                                value={medicationForm.medication_name}
                                onChange={(e) => setMedicationForm({ ...medicationForm, medication_name: e.target.value })}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="type-label ml-1">Dosis (ej. 1 comprimido, 5ml)</label>
                            <Input
                                placeholder="Ej. 1 comprimido"
                                value={medicationForm.dosage}
                                onChange={(e) => setMedicationForm({ ...medicationForm, dosage: e.target.value })}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="type-label ml-1">Frecuencia (ej. cada 8 hs, 1 vez al día)</label>
                            <Input
                                placeholder="Ej. cada 12 hs"
                                value={medicationForm.frequency}
                                onChange={(e) => setMedicationForm({ ...medicationForm, frequency: e.target.value })}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="type-label ml-1">Vía de Administración</label>
                            <Select
                                value={medicationForm.route}
                                onChange={(e) => setMedicationForm({ ...medicationForm, route: e.target.value })}
                                options={[
                                    { value: "Oral", label: "Oral" },
                                    { value: "Intravenosa", label: "Intravenosa" },
                                    { value: "Subcutánea", label: "Subcutánea" },
                                    { value: "Inhalatoria", label: "Inhalatoria" },
                                    { value: "Tópica", label: "Tópica" },
                                    { value: "Oftálmica", label: "Oftálmica" },
                                    { value: "Inyectable", label: "Inyectable" },
                                    { value: "Otra", label: "Otra" }
                                ]}
                            />
                        </div>
                        <div className="space-y-1.5 md:col-span-2">
                            <label className="type-label ml-1">Observaciones / Notas</label>
                            <Textarea
                                className="h-24"
                                placeholder="Indicaciones adicionales, motivo del tratamiento, etc."
                                value={medicationForm.notes}
                                onChange={(e) => setMedicationForm({ ...medicationForm, notes: e.target.value })}
                            />
                        </div>
                    </div>
                    <div className="flex items-center justify-end gap-3 pt-4">
                        <Button type="button" variant="outline" size="sm" onClick={() => setIsAddMedModalOpen(false)}>Cancelar</Button>
                        <Button type="submit" variant="default">Cargar Medicación</Button>
                    </div>
                </form>
            </Dialog>

            {/* Suspender Medicación Modal */}
            <Dialog
                open={isSuspendModalOpen}
                onClose={() => setIsSuspendModalOpen(false)}
                title="Suspender Tratamiento"
                maxWidth="max-w-md"
            >
                <div className="space-y-6">
                    <div className="bg-amber-50 border border-amber-100 p-4 rounded-2xl flex gap-4">
                        <AlertCircle className="text-amber-500 shrink-0" size={20} />
                        <p className="text-xs text-amber-700 font-medium leading-relaxed">
                            Está por suspender la medicación: <span className="font-bold text-amber-900">{selectedMedication?.medication_name}</span>. Esta acción quedará registrada en el historial del paciente.
                        </p>
                    </div>

                    <div className="space-y-1.5">
                        <label className="type-label ml-1">Motivo de Suspensión</label>
                        <Textarea
                            className="h-24"
                            placeholder="Ej. Fin de tratamiento, Reacción adversa, Cambio de dosis..."
                            value={suspendReason}
                            onChange={(e) => setSuspendReason(e.target.value)}
                        />
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-4">
                        <Button variant="outline" size="sm" onClick={() => setIsSuspendModalOpen(false)}>Cancelar</Button>
                        <Button variant="danger" onClick={handleSuspendMedication}>
                            <Ban size={16} /> Confirmar Suspensión
                        </Button>
                    </div>
                </div>
            </Dialog>
        </>
    );
}
