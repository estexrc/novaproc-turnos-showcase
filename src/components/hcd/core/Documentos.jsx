import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Ban, CheckCircle2, Download, FileText, Plus } from 'lucide-react';
import { Badge, Button, Card, DatePicker, Dialog, FormField, Input, Select, StateView, Skeleton, Textarea, TimePicker } from '../../ui/index.jsx';
import { toast } from '../../ui/Toaster.jsx';
import { formatDateTime, formatDateLocal } from '../../../lib/utils';
import { clinicalDocumentsService } from '../../../lib/clinicalDocuments.js';
import { labOrdersService } from '../../../lib/labOrders.js';
import { patientService } from '../../../lib/patientService.js';
import { generateClinicalDocumentPDF } from '../../../utils/pdfGenerator.js';
import { DOCUMENT_TYPES, DOCUMENT_TYPE_LABELS, FORM_SCHEMA_BY_TYPE } from '../../../schemas/clinicalDocuments.js';

function nowTimeHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Valores iniciales por tipo — CONSTANCIA_ATENCION precarga fecha/hora actuales
// (editables); INFORME_MEDICO precarga motivo/evolución de la consulta activa
// del shell SI existe (spec F4, prop `informeMedicoPrefill` — best-effort, la
// emisión de documentos no depende de que haya turno activo).
function defaultFormValues(documentType, informeMedicoPrefill) {
    switch (documentType) {
        case 'REPOSO':
            return { diagnostico: '', dias_reposo: '', fecha_desde: formatDateLocal(new Date()), fecha_hasta: formatDateLocal(new Date()), observaciones: '' };
        case 'APTITUD_FISICA':
            return { actividad_destino: '', apto: 'SI', salvedades: '', observaciones: '' };
        case 'CONSTANCIA_ATENCION':
            return { fecha_atencion: formatDateLocal(new Date()), hora_atencion: nowTimeHHMM(), observaciones: '' };
        case 'INTERCONSULTA':
            return { especialidad_destino: '', motivo: '', urgencia: 'NORMAL', resumen_clinico: '' };
        case 'INFORME_MEDICO':
            return { contenido: informeMedicoPrefill || '' };
        default:
            return {};
    }
}

// APTITUD_FISICA guarda `apto` como string 'SI'/'NO' en el form local (para el
// Select) — se convierte a boolean acá, justo antes de validar contra el schema
// Zod (que espera boolean, mismo shape que se persiste en form_data).
function buildFormDataPayload(documentType, values) {
    if (documentType === 'APTITUD_FISICA') {
        return { ...values, apto: values.apto === 'SI' };
    }
    return values;
}

function EstadoBadge({ annulled }) {
    if (annulled) {
        return (
            <Badge className="gap-1 bg-slate-100 text-slate-500 border border-slate-200">
                <Ban size={12} /> Anulado
            </Badge>
        );
    }
    return (
        <Badge className="gap-1 bg-emerald-50 text-emerald-600 border border-emerald-100">
            <CheckCircle2 size={12} /> Vigente
        </Badge>
    );
}

// Self-contained (D11, patrón EstudiosResultados.jsx): fetch propio de la
// pestaña, contrato de props chico. `informeMedicoPrefill` es la única
// excepción — motivo/evolución de la consulta activa del shell, si existe.
export function Documentos({ patientId, clinicId, doctorId, informeMedicoPrefill }) {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [documentos, setDocumentos] = useState([]);
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);

    const [reprintingId, setReprintingId] = useState(null);

    const [annulTarget, setAnnulTarget] = useState(null);
    const [annulReason, setAnnulReason] = useState('');
    const [annulling, setAnnulling] = useState(false);

    const [newDocOpen, setNewDocOpen] = useState(false);
    const [newDocStep, setNewDocStep] = useState('select-type'); // 'select-type' | 'form'
    const [selectedType, setSelectedType] = useState(null);
    const [formValues, setFormValues] = useState({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const fetchDocumentos = async () => {
        setLoading(true);
        setError(false);
        try {
            const result = await clinicalDocumentsService.listByPatient({ patientId, clinicId, offset: 0 });
            setDocumentos(result.rows);
            setTotal(result.total);
            setOffset(result.rows.length);
            setHasMore(result.hasMore);
        } catch (err) {
            console.error('[Documentos] fetchDocumentos', err);
            setError(true);
        } finally {
            setLoading(false);
        }
    };

    // Fetch propio de la pestaña (mismo patrón que EstudiosResultados.jsx).
    useEffect(() => {
        if (!patientId || !clinicId) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        fetchDocumentos();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, clinicId]);

    const loadMore = async () => {
        setLoadingMore(true);
        try {
            const result = await clinicalDocumentsService.listByPatient({ patientId, clinicId, offset });
            setDocumentos((prev) => [...prev, ...result.rows]);
            setOffset((prev) => prev + result.rows.length);
            setHasMore(result.hasMore);
        } catch (err) {
            console.error('[Documentos] loadMore', err);
            toast('No pudimos cargar más documentos', 'error');
        } finally {
            setLoadingMore(false);
        }
    };

    const openNewDoc = () => {
        setNewDocStep('select-type');
        setSelectedType(null);
        setFormValues({});
        setFormError('');
        setNewDocOpen(true);
    };

    const closeNewDoc = () => setNewDocOpen(false);

    const chooseType = (type) => {
        setSelectedType(type);
        setFormValues(defaultFormValues(type, informeMedicoPrefill));
        setFormError('');
        setNewDocStep('form');
    };

    const backToTypeSelect = () => {
        setNewDocStep('select-type');
        setSelectedType(null);
        setFormError('');
    };

    const setField = (key, value) => {
        setFormValues((prev) => ({ ...prev, [key]: value }));
    };

    const handleSubmit = async () => {
        if (!selectedType) return;
        setFormError('');

        const schema = FORM_SCHEMA_BY_TYPE[selectedType];
        const payload = buildFormDataPayload(selectedType, formValues);
        const parsed = schema.safeParse(payload);
        if (!parsed.success) {
            setFormError(parsed.error.issues[0]?.message || 'Revisá los datos del documento');
            return;
        }

        setSubmitting(true);
        try {
            await clinicalDocumentsService.create({
                patientId,
                clinicId,
                doctorId,
                documentType: selectedType,
                formData: parsed.data,
            });
            toast('Documento emitido', 'success');
            setNewDocOpen(false);
            fetchDocumentos();
        } catch (err) {
            console.error('[Documentos] create', err);
            toast('No pudimos emitir el documento. Reintentá.', 'error');
        } finally {
            setSubmitting(false);
        }
    };

    // Reimpresión: fetch fresco de detalle + clínica + paciente (mismo patrón
    // que EstudiosResultados.handleGenerarPdf) — nunca cachea entre reimpresiones,
    // así que un cambio de datos del paciente/clínica se refleja de inmediato.
    const handleReimprimir = async (documento) => {
        setReprintingId(documento.id);
        try {
            const [detalle, clinica, paciente] = await Promise.all([
                clinicalDocumentsService.getById({ documentId: documento.id, clinicId }),
                labOrdersService.getClinicById({ clinicId }),
                patientService.getById(patientId, clinicId),
            ]);
            await generateClinicalDocumentPDF({ paciente, documento: detalle, clinica, clinicId });
        } catch (err) {
            console.error('[Documentos] reimprimir', err);
            toast('No pudimos generar el PDF. Reintentá.', 'error');
        } finally {
            setReprintingId(null);
        }
    };

    const openAnular = (documento) => {
        setAnnulTarget(documento);
        setAnnulReason('');
    };

    const closeAnular = () => {
        setAnnulTarget(null);
        setAnnulReason('');
    };

    // `annulReason` es puramente de UX local (confirmación) — nunca se envía a
    // annul()/logAuditEvent. La spec F4 es explícita: "motivo NO persistido en
    // metadata de audit".
    const confirmAnular = async () => {
        if (!annulTarget) return;
        setAnnulling(true);
        try {
            await clinicalDocumentsService.annul({
                documentId: annulTarget.id,
                clinicId,
                annulledBy: doctorId,
                patientId,
                documentType: annulTarget.document_type,
            });
            toast('Documento anulado', 'success');
            closeAnular();
            fetchDocumentos();
        } catch (err) {
            console.error('[Documentos] annul', err);
            if (err?.code === 'ANNUL_NO_ROWS_AFFECTED') {
                toast('Solo el profesional que emitió el documento puede anularlo.', 'error');
            } else {
                toast('No pudimos anular el documento. Reintentá.', 'error');
            }
        } finally {
            setAnnulling(false);
        }
    };

    const renderTypeForm = () => {
        switch (selectedType) {
            case 'REPOSO':
                return (
                    <div className="space-y-4">
                        <FormField label="Diagnóstico / motivo">
                            <Textarea rows={3} value={formValues.diagnostico || ''} onChange={(e) => setField('diagnostico', e.target.value)} placeholder="Ej: Síndrome gripal" />
                        </FormField>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <FormField label="Días de reposo">
                                <Input type="number" min="1" value={formValues.dias_reposo || ''} onChange={(e) => setField('dias_reposo', e.target.value)} placeholder="3" />
                            </FormField>
                            <FormField label="Desde">
                                <DatePicker value={formValues.fecha_desde} onChange={(v) => setField('fecha_desde', v)} />
                            </FormField>
                            <FormField label="Hasta">
                                <DatePicker value={formValues.fecha_hasta} onChange={(v) => setField('fecha_hasta', v)} />
                            </FormField>
                        </div>
                        <FormField label="Observaciones (opcional)">
                            <Textarea rows={2} value={formValues.observaciones || ''} onChange={(e) => setField('observaciones', e.target.value)} />
                        </FormField>
                    </div>
                );
            case 'APTITUD_FISICA':
                return (
                    <div className="space-y-4">
                        <FormField label="Actividad / destino">
                            <Input value={formValues.actividad_destino || ''} onChange={(e) => setField('actividad_destino', e.target.value)} placeholder="Ej: Actividad deportiva escolar" />
                        </FormField>
                        <FormField label="Resultado">
                            <Select
                                value={formValues.apto ?? 'SI'}
                                onChange={(e) => setField('apto', e.target.value)}
                                options={[{ value: 'SI', label: 'Apto' }, { value: 'NO', label: 'No apto' }]}
                            />
                        </FormField>
                        <FormField label="Salvedades (opcional)">
                            <Input value={formValues.salvedades || ''} onChange={(e) => setField('salvedades', e.target.value)} placeholder="Ej: sin actividades de contacto" />
                        </FormField>
                        <FormField label="Observaciones (opcional)">
                            <Textarea rows={2} value={formValues.observaciones || ''} onChange={(e) => setField('observaciones', e.target.value)} />
                        </FormField>
                    </div>
                );
            case 'CONSTANCIA_ATENCION':
                return (
                    <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <FormField label="Fecha de atención">
                                <DatePicker value={formValues.fecha_atencion} onChange={(v) => setField('fecha_atencion', v)} />
                            </FormField>
                            <FormField label="Hora de atención">
                                <TimePicker value={formValues.hora_atencion} onChange={(v) => setField('hora_atencion', v)} />
                            </FormField>
                        </div>
                        <FormField label="Observaciones (opcional)">
                            <Textarea rows={2} value={formValues.observaciones || ''} onChange={(e) => setField('observaciones', e.target.value)} />
                        </FormField>
                    </div>
                );
            case 'INTERCONSULTA':
                return (
                    <div className="space-y-4">
                        <FormField label="Especialidad destino">
                            <Input value={formValues.especialidad_destino || ''} onChange={(e) => setField('especialidad_destino', e.target.value)} placeholder="Ej: Cardiología" />
                        </FormField>
                        <FormField label="Urgencia">
                            <Select
                                value={formValues.urgencia ?? 'NORMAL'}
                                onChange={(e) => setField('urgencia', e.target.value)}
                                options={[{ value: 'NORMAL', label: 'Normal' }, { value: 'PRIORITARIA', label: 'Prioritaria' }]}
                            />
                        </FormField>
                        <FormField label="Motivo">
                            <Textarea rows={2} value={formValues.motivo || ''} onChange={(e) => setField('motivo', e.target.value)} />
                        </FormField>
                        <FormField label="Resumen clínico breve">
                            <Textarea rows={3} value={formValues.resumen_clinico || ''} onChange={(e) => setField('resumen_clinico', e.target.value)} />
                        </FormField>
                    </div>
                );
            case 'INFORME_MEDICO':
                return (
                    <div className="space-y-4">
                        <FormField label="Contenido del informe">
                            <Textarea rows={8} value={formValues.contenido || ''} onChange={(e) => setField('contenido', e.target.value)} />
                        </FormField>
                    </div>
                );
            default:
                return null;
        }
    };

    return (
        <div className="animate-fade-in pb-20">
            <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                <div className="flex items-center gap-5 mb-10">
                    <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                        <FileText size={24} />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Documentos</h3>
                        <p className="type-meta">Certificados, constancias y solicitudes emitidos</p>
                    </div>
                    <div className="ml-auto">
                        <Button variant="default" size="sm" onClick={openNewDoc} disabled={!doctorId}>
                            <Plus size={15} /> Nuevo documento
                        </Button>
                    </div>
                </div>

                {!doctorId && (
                    <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                        <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                        <p className="text-xs font-medium leading-relaxed text-amber-700">
                            Tu usuario no tiene ficha de profesional habilitada — no podés emitir documentos.
                        </p>
                    </div>
                )}

                {loading ? (
                    <div className="space-y-3">
                        <Skeleton className="h-20 w-full rounded-2xl" />
                        <Skeleton className="h-20 w-full rounded-2xl" />
                    </div>
                ) : error ? (
                    <StateView
                        variant="error"
                        title="No pudimos cargar los documentos"
                        description="Hubo un problema al cargar los documentos clínicos del paciente. Reintentá."
                        action={{ label: 'Reintentar', onClick: fetchDocumentos }}
                    />
                ) : documentos.length === 0 ? (
                    <StateView
                        variant="empty"
                        title="Sin documentos emitidos"
                        description="Todavía no se emitió ningún documento para este paciente."
                    />
                ) : (
                    <>
                        <div className="space-y-3">
                            {documentos.map((documento) => {
                                const anulado = Boolean(documento.annulled_at);
                                return (
                                    <div
                                        key={documento.id}
                                        className={`flex flex-wrap items-center gap-4 rounded-2xl border border-slate-100 bg-white px-5 py-4 shadow-sm ${anulado ? 'opacity-60' : ''}`}
                                    >
                                        <div className="w-28 shrink-0 border-r border-slate-100 pr-4">
                                            <p className="type-label mb-1">Fecha</p>
                                            <p className="type-value tabular-nums">{formatDateTime(documento.issued_at)}</p>
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2 mb-1">
                                                <p className={`type-value font-semibold ${anulado ? 'line-through text-slate-400' : ''}`}>
                                                    {DOCUMENT_TYPE_LABELS[documento.document_type] || documento.document_type}
                                                </p>
                                                <EstadoBadge annulled={anulado} />
                                            </div>
                                            <p className="type-meta truncate">
                                                {documento.firmante ? `Emitió: ${documento.firmante}` : 'Emitió: —'}
                                            </p>
                                        </div>
                                        <div className="flex gap-2">
                                            <Button variant="outline" size="sm" onClick={() => handleReimprimir(documento)} disabled={reprintingId === documento.id}>
                                                <Download size={15} /> {reprintingId === documento.id ? 'Generando…' : 'Descargar PDF'}
                                            </Button>
                                            {!anulado && (
                                                <Button variant="outline" size="sm" onClick={() => openAnular(documento)}>
                                                    <Ban size={15} /> Anular
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        {hasMore && (
                            <div className="flex justify-center pt-4">
                                <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                                    {loadingMore ? 'Cargando…' : `Cargar más (${documentos.length} de ${total})`}
                                </Button>
                            </div>
                        )}
                    </>
                )}
            </Card>

            <Dialog
                open={newDocOpen}
                onClose={closeNewDoc}
                title={newDocStep === 'select-type' ? 'Nuevo documento' : DOCUMENT_TYPE_LABELS[selectedType]}
                footer={newDocStep === 'form' ? (
                    <div className="flex justify-between w-full">
                        <Button variant="outline" onClick={backToTypeSelect}>
                            <ArrowLeft size={15} /> Volver
                        </Button>
                        <div className="flex gap-2">
                            <Button variant="outline" onClick={closeNewDoc}>Cancelar</Button>
                            <Button variant="default" onClick={handleSubmit} disabled={submitting}>
                                {submitting ? 'Emitiendo…' : 'Emitir documento'}
                            </Button>
                        </div>
                    </div>
                ) : null}
            >
                {newDocStep === 'select-type' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {DOCUMENT_TYPES.map((type) => (
                            <button
                                key={type}
                                type="button"
                                onClick={() => chooseType(type)}
                                className="text-left rounded-2xl border border-slate-100 bg-white px-4 py-3 shadow-sm hover:border-sky-200 hover:bg-sky-50/50 transition-colors"
                            >
                                <p className="type-value font-semibold">{DOCUMENT_TYPE_LABELS[type]}</p>
                            </button>
                        ))}
                    </div>
                ) : (
                    <div className="space-y-4">
                        {renderTypeForm()}
                        {formError && <p className="text-sm font-medium text-rose-600">{formError}</p>}
                    </div>
                )}
            </Dialog>

            <Dialog
                open={Boolean(annulTarget)}
                onClose={closeAnular}
                title="Anular documento"
                footer={(
                    <div className="flex justify-end gap-2 w-full">
                        <Button variant="outline" onClick={closeAnular}>Cancelar</Button>
                        <Button variant="warning" onClick={confirmAnular} disabled={annulling}>
                            {annulling ? 'Anulando…' : 'Sí, anular'}
                        </Button>
                    </div>
                )}
            >
                <div className="space-y-4">
                    <p className="text-sm text-slate-600">
                        Esta acción no se puede deshacer. El documento queda marcado como anulado (sigue visible en el
                        listado, tachado) — si necesitás uno corregido, emitilo de nuevo.
                    </p>
                    <FormField label="Motivo (opcional, no se guarda)">
                        <Textarea
                            rows={2}
                            value={annulReason}
                            onChange={(e) => setAnnulReason(e.target.value)}
                            placeholder="Solo para tu referencia al confirmar — no se persiste en ningún lado"
                        />
                    </FormField>
                </div>
            </Dialog>
        </div>
    );
}
