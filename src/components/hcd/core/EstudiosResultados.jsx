import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, Download, FlaskConical, Plus, Search, TrendingUp, X } from 'lucide-react';
import { Badge, Button, Card, Checkbox, DatePicker, FormField, Input, Select, StateView, Skeleton } from '../../ui/index.jsx';
import { toast } from '../../ui/Toaster.jsx';
import { formatDate, formatDateLocal } from '../../../lib/utils';
import { labOrdersService } from '../../../lib/labOrders.js';
import { labOrderCreateSchema, labResultsSaveSchema } from '../../../schemas/laboratorio.js';
import { patientService } from '../../../lib/patientService.js';
import { generateLabOrderPDF } from '../../../utils/pdfGenerator.js';
import { CurvaEvolucion } from '../shared/CurvaEvolucion.jsx';

// F-LAB-EVOLUCION.3: cantidad de decimales de un número ya parseado (para el
// prop `decimals` de CurvaEvolucion) — a partir del string más corto que
// representa el valor, no de la resta de floats (evita artefactos de punto
// flotante). Enteros -> 0.
function countDecimals(value) {
    const str = String(value);
    const dotIndex = str.indexOf('.');
    return dotIndex === -1 ? 0 : str.length - dotIndex - 1;
}

function EstadoBadge({ estado }) {
    if (estado === 'COMPLETA') {
        return (
            <Badge className="gap-1 bg-emerald-50 text-emerald-600 border border-emerald-100">
                <CheckCircle2 size={12} /> Completa
            </Badge>
        );
    }
    return (
        <Badge className="gap-1 bg-amber-50 text-amber-600 border border-amber-100">
            <Clock size={12} /> Solicitada
        </Badge>
    );
}

// Self-contained (D11, patrón TabNutricion.jsx): fetch propio de la pestaña,
// contrato de props chico, sin estado lifted al shell de HistoriaClinica.jsx.
export function EstudiosResultados({ patientId, clinicId, doctorId }) {
    // view: 'list' | 'create' | 'detail' | 'evolucion'
    const [view, setView] = useState('list');
    const [createMode, setCreateMode] = useState('INTERNA');

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [orders, setOrders] = useState([]);
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);

    const [catalog, setCatalog] = useState([]);
    const [catalogLoading, setCatalogLoading] = useState(false);
    const [catalogError, setCatalogError] = useState(false);
    const [catalogSearch, setCatalogSearch] = useState('');
    const [selectedCatalogIds, setSelectedCatalogIds] = useState(new Set());

    const [detailOrderId, setDetailOrderId] = useState(null);
    const [detailOrder, setDetailOrder] = useState(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState(false);
    const [drafts, setDrafts] = useState({});
    const [detailLaboratorioOrigen, setDetailLaboratorioOrigen] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [savingValores, setSavingValores] = useState(false);
    const [marcandoCompleta, setMarcandoCompleta] = useState(false);

    const [clinica, setClinica] = useState(null);
    const [generandoPdf, setGenerandoPdf] = useState(false);

    const [freeTextInput, setFreeTextInput] = useState('');
    const [freeTextItems, setFreeTextItems] = useState([]);

    const [laboratorioOrigen, setLaboratorioOrigen] = useState('');
    const [studyDate, setStudyDate] = useState(() => formatDateLocal(new Date()));
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // F-LAB-EVOLUCION.3: panel self-contained (D11, mismo patrón que el resto
    // de las vistas de este componente) — determinaciones graficables +
    // historial de la determinación seleccionada.
    const [evolucionLoading, setEvolucionLoading] = useState(false);
    const [evolucionError, setEvolucionError] = useState(false);
    const [determinaciones, setDeterminaciones] = useState([]);
    const [evolucionCatalogId, setEvolucionCatalogId] = useState(null);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState(false);
    const [history, setHistory] = useState({ points: [], omitidos: 0 });

    const fetchOrders = async () => {
        setLoading(true);
        setError(false);
        try {
            const result = await labOrdersService.getOrdersByPatient({ patientId, clinicId, offset: 0 });
            setOrders(result.rows);
            setTotal(result.total);
            setOffset(result.rows.length);
            setHasMore(result.hasMore);
        } catch (err) {
            console.error('[EstudiosResultados] fetchOrders', err);
            setError(true);
        } finally {
            setLoading(false);
        }
    };

    const fetchCatalog = async () => {
        setCatalogLoading(true);
        setCatalogError(false);
        try {
            const items = await labOrdersService.getCatalog();
            setCatalog(items);
        } catch (err) {
            // No bloquea la carga: el fallback de texto libre sigue operativo sin
            // catálogo. Sí se avisa (banner + Reintentar) — antes fallaba en silencio.
            console.error('[EstudiosResultados] fetchCatalog', err);
            setCatalogError(true);
        } finally {
            setCatalogLoading(false);
        }
    };

    // Fetch propio de la pestaña (mismo patrón que TabNutricion.jsx): su error es
    // de sección (StateView acá), no el hcdLoadError de página completa del shell.
    useEffect(() => {
        if (!patientId || !clinicId) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        fetchOrders();
        fetchCatalog();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, clinicId]);

    const loadMore = async () => {
        setLoadingMore(true);
        try {
            const result = await labOrdersService.getOrdersByPatient({ patientId, clinicId, offset });
            setOrders((prev) => [...prev, ...result.rows]);
            setOffset((prev) => prev + result.rows.length);
            setHasMore(result.hasMore);
        } catch (err) {
            console.error('[EstudiosResultados] loadMore', err);
            toast('No pudimos cargar más órdenes', 'error');
        } finally {
            setLoadingMore(false);
        }
    };

    const fetchOrderDetail = async (orderId) => {
        setDetailLoading(true);
        setDetailError(false);
        try {
            const order = await labOrdersService.getOrderById({ orderId, clinicId });
            setDetailOrder(order);
            const nextDrafts = {};
            order.items.forEach((item) => { nextDrafts[item.id] = item.valor ?? ''; });
            setDrafts(nextDrafts);
            setDetailLaboratorioOrigen(order.laboratorio_origen ?? '');
            setConfirming(false);
        } catch (err) {
            console.error('[EstudiosResultados] fetchOrderDetail', err);
            setDetailError(true);
        } finally {
            setDetailLoading(false);
        }
    };

    const openDetail = (orderId) => {
        setDetailOrderId(orderId);
        setView('detail');
        fetchOrderDetail(orderId);
    };

    const backToList = () => {
        setView('list');
        setDetailOrderId(null);
        setDetailOrder(null);
        fetchOrders();
    };

    const fetchHistory = async (catalogId) => {
        if (!catalogId) return;
        setHistoryLoading(true);
        setHistoryError(false);
        try {
            const result = await labOrdersService.getResultHistory(patientId, clinicId, catalogId);
            setHistory(result);
        } catch (err) {
            console.error('[EstudiosResultados] fetchHistory', err);
            setHistoryError(true);
        } finally {
            setHistoryLoading(false);
        }
    };

    const fetchDeterminaciones = async () => {
        setEvolucionLoading(true);
        setEvolucionError(false);
        try {
            const items = await labOrdersService.getDeterminacionesGraficables(patientId, clinicId);
            setDeterminaciones(items);
            if (items.length > 0) {
                setEvolucionCatalogId(items[0].catalog_id);
                await fetchHistory(items[0].catalog_id);
            } else {
                setEvolucionCatalogId(null);
            }
        } catch (err) {
            console.error('[EstudiosResultados] fetchDeterminaciones', err);
            setEvolucionError(true);
        } finally {
            setEvolucionLoading(false);
        }
    };

    const openEvolucion = () => {
        setView('evolucion');
        setDeterminaciones([]);
        setEvolucionCatalogId(null);
        setHistory({ points: [], omitidos: 0 });
        fetchDeterminaciones();
    };

    const handleChangeEvolucionCatalogId = (e) => {
        const catalogId = e.target.value;
        setEvolucionCatalogId(catalogId);
        fetchHistory(catalogId);
    };

    const openCreate = (mode) => {
        setCreateMode(mode);
        setSelectedCatalogIds(new Set());
        setFreeTextItems([]);
        setFreeTextInput('');
        setCatalogSearch('');
        setLaboratorioOrigen('');
        setStudyDate(formatDateLocal(new Date()));
        setFormError('');
        setView('create');
    };

    const catalogByCategoria = useMemo(() => {
        const term = catalogSearch.trim().toLowerCase();
        const filtered = term ? catalog.filter((c) => c.nombre.toLowerCase().includes(term)) : catalog;
        const groups = new Map();
        for (const item of filtered) {
            const key = item.categoria || 'Otros';
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(item);
        }
        return groups;
    }, [catalog, catalogSearch]);

    const toggleCatalogItem = (id) => {
        setSelectedCatalogIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const toggleCategoria = (ids) => {
        setSelectedCatalogIds((prev) => {
            const allSelected = ids.every((id) => prev.has(id));
            const next = new Set(prev);
            ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
            return next;
        });
    };

    const addFreeTextItem = () => {
        const value = freeTextInput.trim();
        if (!value) return;
        setFreeTextItems((prev) => [...prev, value]);
        setFreeTextInput('');
    };

    const removeFreeTextItem = (index) => {
        setFreeTextItems((prev) => prev.filter((_, i) => i !== index));
    };

    const selectedItemsCount = selectedCatalogIds.size + freeTextItems.length;

    const handleSubmit = async () => {
        setFormError('');
        const items = [
            ...Array.from(selectedCatalogIds, (catalog_id) => ({ catalog_id })),
            ...freeTextItems.map((nombre_libre) => ({ nombre_libre })),
        ];

        const payload = {
            origen_tipo: createMode,
            study_date: createMode === 'EXTERNA' ? studyDate : formatDateLocal(new Date()),
            doctor_id: createMode === 'INTERNA' ? doctorId : undefined,
            laboratorio_origen: createMode === 'EXTERNA' ? laboratorioOrigen : undefined,
            items,
        };

        const parsed = labOrderCreateSchema.safeParse(payload);
        if (!parsed.success) {
            setFormError(parsed.error.issues[0]?.message || 'Revisá los datos de la orden');
            return;
        }

        setSubmitting(true);
        try {
            const newOrderId = await labOrdersService.crearOrden({ patientId, ...payload });
            if (createMode === 'EXTERNA') {
                toast('Orden creada — cargá los resultados', 'success');
                openDetail(newOrderId);
            } else {
                toast('Orden de laboratorio creada', 'success');
                setView('list');
                fetchOrders();
            }
        } catch (err) {
            console.error('[EstudiosResultados] crearOrden', err);
            toast('No pudimos crear la orden. Reintentá.', 'error');
        } finally {
            setSubmitting(false);
        }
    };

    const vaciosCount = detailOrder
        ? detailOrder.items.filter((item) => !String(drafts[item.id] ?? '').trim()).length
        : 0;

    // F-LAB-EVOLUCION.3: derivados del panel de evolución — unit con fallback
    // a la primera unidad no nula de los points (D8: el catálogo puede no traer
    // unidad_sugerida) y decimals acotado a 2 aunque la serie traiga más.
    const evolucionDeterminacion = determinaciones.find((d) => d.catalog_id === evolucionCatalogId) ?? null;
    const curvaPoints = history.points.map((p) => ({ value: p.value, dateLabel: formatDate(p.study_date) }));
    const curvaUnit = evolucionDeterminacion?.unidad_sugerida || history.points.find((p) => p.unidad)?.unidad || '';
    const curvaDecimals = history.points.length > 0
        ? Math.min(2, Math.max(...history.points.map((p) => countDecimals(p.value))))
        : 0;
    const curvaLabel = evolucionDeterminacion?.nombre ?? '';

    const handleGuardarValores = async () => {
        if (!detailOrder) return;
        const payload = {
            items: detailOrder.items.map((item) => ({ id: item.id, valor: drafts[item.id] ?? '' })),
            marcar_completa: false,
            laboratorio_origen: detailOrder.origen_tipo === 'EXTERNA' ? detailLaboratorioOrigen : undefined,
        };
        const parsed = labResultsSaveSchema.safeParse(payload);
        if (!parsed.success) {
            toast(parsed.error.issues[0]?.message || 'Revisá los valores cargados', 'error');
            return;
        }

        setSavingValores(true);
        try {
            await labOrdersService.guardarResultados({ orderId: detailOrder.id, ...payload });
            toast('Valores guardados', 'success');
        } catch (err) {
            console.error('[EstudiosResultados] guardarResultados', err);
            toast('No pudimos guardar los valores. Reintentá.', 'error');
        } finally {
            setSavingValores(false);
        }
    };

    const handleMarcarCompleta = async () => {
        if (!detailOrder) return;
        if (vaciosCount > 0 && !confirming) {
            setConfirming(true);
            return;
        }

        const payload = {
            items: detailOrder.items.map((item) => ({ id: item.id, valor: drafts[item.id] ?? '' })),
            marcar_completa: true,
            completada_el: formatDateLocal(new Date()),
            laboratorio_origen: detailOrder.origen_tipo === 'EXTERNA' ? detailLaboratorioOrigen : undefined,
        };
        const parsed = labResultsSaveSchema.safeParse(payload);
        if (!parsed.success) {
            toast(parsed.error.issues[0]?.message || 'Revisá los valores cargados', 'error');
            return;
        }

        setMarcandoCompleta(true);
        try {
            await labOrdersService.guardarResultados({ orderId: detailOrder.id, ...payload });
            toast('Orden marcada como completa', 'success');
            setConfirming(false);
            backToList();
        } catch (err) {
            console.error('[EstudiosResultados] guardarResultados (marcar completa)', err);
            toast('No pudimos marcar la orden como completa. Reintentá.', 'error');
        } finally {
            setMarcandoCompleta(false);
        }
    };

    // Solo para órdenes INTERNAS (la EXTERNA no lleva pedido imprimible, ya
    // se cargó el informe del laboratorio externo). Clínica cacheada en
    // estado local — un solo fetch por sesión de la pestaña.
    const handleGenerarPdf = async () => {
        if (!detailOrder) return;
        setGenerandoPdf(true);
        try {
            const clinicaData = clinica ?? await labOrdersService.getClinicById({ clinicId });
            if (!clinica) setClinica(clinicaData);

            const paciente = await patientService.getById(patientId, clinicId);

            await generateLabOrderPDF({
                paciente,
                orden: detailOrder,
                clinica: clinicaData,
                clinicId,
            });
        } catch (err) {
            console.error('[EstudiosResultados] generarPdf', err);
            toast('No pudimos generar el PDF. Reintentá.', 'error');
        } finally {
            setGenerandoPdf(false);
        }
    };

    const renderList = () => (
        <div className="space-y-6">
            <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={openEvolucion}>
                    <TrendingUp size={15} /> Evolución
                </Button>
                <Button variant="outline" size="sm" onClick={() => openCreate('EXTERNA')}>
                    <FlaskConical size={15} /> Cargar lab. externo
                </Button>
                <Button variant="default" size="sm" onClick={() => openCreate('INTERNA')}>
                    <Plus size={15} /> Nueva orden
                </Button>
            </div>

            {loading ? (
                <div className="space-y-3">
                    <Skeleton className="h-20 w-full rounded-2xl" />
                    <Skeleton className="h-20 w-full rounded-2xl" />
                </div>
            ) : error ? (
                <StateView
                    variant="error"
                    title="No pudimos cargar las órdenes"
                    description="Hubo un problema al cargar los estudios de laboratorio del paciente. Reintentá."
                    action={{ label: 'Reintentar', onClick: fetchOrders }}
                />
            ) : orders.length === 0 ? (
                <StateView
                    variant="empty"
                    title="Sin órdenes de laboratorio"
                    description="Todavía no se cargó ninguna orden para este paciente."
                />
            ) : (
                <>
                    <div className="space-y-3">
                        {orders.map((order) => (
                            <div
                                key={order.id}
                                className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-100 bg-white px-5 py-4 shadow-sm"
                            >
                                <div className="w-24 shrink-0 border-r border-slate-100 pr-4">
                                    <p className="type-label mb-1">Fecha</p>
                                    <p className="type-value tabular-nums">{formatDate(order.study_date)}</p>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2 mb-1">
                                        <EstadoBadge estado={order.estado} />
                                        {order.origen_tipo === 'EXTERNA' && (
                                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
                                                Externo
                                            </span>
                                        )}
                                    </div>
                                    <p className="type-meta truncate">
                                        {order.origen_tipo === 'EXTERNA'
                                            ? `Origen: ${order.laboratorio_origen || 'sin especificar'}`
                                            : `Solicitó: ${order.solicitante || '—'}`}
                                        {' · '}
                                        {order.itemsCount} determinaci{order.itemsCount === 1 ? 'ón' : 'ones'}
                                    </p>
                                </div>
                                <Button variant="outline" size="sm" onClick={() => openDetail(order.id)}>
                                    Abrir
                                </Button>
                            </div>
                        ))}
                    </div>
                    {hasMore && (
                        <div className="flex justify-center pt-1">
                            <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                                {loadingMore ? 'Cargando…' : `Cargar más (${orders.length} de ${total})`}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </div>
    );

    const renderCreate = () => (
        <div className="space-y-6">
            <button
                type="button"
                onClick={() => setView('list')}
                className="inline-flex items-center gap-1 type-meta hover:text-slate-700"
            >
                <ArrowLeft size={15} /> Volver
            </button>

            <div>
                <h4 className="text-lg font-bold text-slate-800 tracking-tight leading-none mb-1.5">
                    {createMode === 'EXTERNA' ? 'Cargar laboratorio externo' : 'Nueva orden de laboratorio'}
                </h4>
                <p className="type-meta mt-1">
                    {createMode === 'EXTERNA'
                        ? 'Seleccioná las determinaciones que trae el informe.'
                        : 'Seleccioná las determinaciones a solicitar.'}
                </p>
            </div>

            {createMode === 'EXTERNA' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField label="Laboratorio de origen (opcional)">
                        <Input
                            value={laboratorioOrigen}
                            onChange={(e) => setLaboratorioOrigen(e.target.value)}
                            placeholder="Ej: Laboratorio Central Rosario"
                        />
                    </FormField>
                    <FormField label="Fecha del informe">
                        <DatePicker value={studyDate} onChange={setStudyDate} />
                    </FormField>
                </div>
            )}

            {catalogError && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                    <p className="flex items-center gap-2 text-sm text-amber-800">
                        <AlertCircle size={16} className="shrink-0" /> No se pudo cargar el catálogo de determinaciones.
                    </p>
                    <Button variant="outline" size="sm" onClick={fetchCatalog}>Reintentar</Button>
                </div>
            )}

            {catalog.length > 0 && (
                <div className="space-y-4">
                    <p className="type-section">Catálogo</p>
                    <div className="relative">
                        <Input
                            value={catalogSearch}
                            onChange={(e) => setCatalogSearch(e.target.value)}
                            placeholder="Buscar determinación… ej: glucemia, TSH"
                        />
                        <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    </div>
                    <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                        {Array.from(catalogByCategoria.entries()).map(([categoria, items]) => {
                            const ids = items.map((i) => i.id);
                            const allSelected = ids.every((id) => selectedCatalogIds.has(id));
                            return (
                                <Card key={categoria} className="p-5 rounded-2xl border-slate-100 shadow-sm">
                                    <div className="flex items-center justify-between mb-3">
                                        <p className="type-section">{categoria}</p>
                                        <button
                                            type="button"
                                            onClick={() => toggleCategoria(ids)}
                                            className="text-xs font-semibold text-sky-600 hover:underline"
                                        >
                                            {allSelected ? 'Quitar todas' : 'Seleccionar todas'}
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                                        {items.map((item) => (
                                            <Checkbox
                                                key={item.id}
                                                id={`lab-cat-${item.id}`}
                                                label={item.unidad_sugerida ? `${item.nombre} (${item.unidad_sugerida})` : item.nombre}
                                                checked={selectedCatalogIds.has(item.id)}
                                                onChange={() => toggleCatalogItem(item.id)}
                                            />
                                        ))}
                                    </div>
                                </Card>
                            );
                        })}
                        {catalogByCategoria.size === 0 && (
                            <p className="type-meta text-center py-6">Sin resultados para "{catalogSearch}".</p>
                        )}
                    </div>
                </div>
            )}

            <div className="space-y-3">
                <p className="type-section">Ítems de texto libre</p>
                <p className="type-meta">Para determinaciones fuera del catálogo. Siempre disponible.</p>
                <div className="flex gap-2">
                    <Input
                        value={freeTextInput}
                        onChange={(e) => setFreeTextInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); addFreeTextItem(); }
                        }}
                        placeholder="Ej: Perfil tiroideo ampliado"
                    />
                    <Button type="button" variant="outline" onClick={addFreeTextItem} disabled={!freeTextInput.trim()}>
                        <Plus size={16} /> Agregar
                    </Button>
                </div>
                {freeTextItems.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                        {freeTextItems.map((nombre, idx) => (
                            <span
                                key={`${nombre}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 border border-sky-100 pl-3 pr-1.5 py-1 text-xs font-semibold text-sky-700"
                            >
                                {nombre}
                                <button
                                    type="button"
                                    onClick={() => removeFreeTextItem(idx)}
                                    className="rounded-full p-0.5 hover:bg-sky-100 text-sky-500"
                                >
                                    <X size={12} />
                                </button>
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {formError && <p className="text-sm font-medium text-rose-600">{formError}</p>}

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-100">
                <p className="type-meta">
                    <strong className="text-slate-700">{selectedItemsCount}</strong> ítem{selectedItemsCount === 1 ? '' : 's'} seleccionado{selectedItemsCount === 1 ? '' : 's'}
                </p>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setView('list')}>Cancelar</Button>
                    <Button variant="default" onClick={handleSubmit} disabled={selectedItemsCount === 0 || submitting}>
                        {submitting ? 'Creando…' : (createMode === 'EXTERNA' ? 'Registrar orden externa' : 'Crear orden')}
                    </Button>
                </div>
            </div>
        </div>
    );

    const renderDetail = () => {
        if (detailLoading) {
            return (
                <div className="space-y-3">
                    <Skeleton className="h-6 w-40" />
                    <Skeleton className="h-16 w-full rounded-2xl" />
                    <Skeleton className="h-48 w-full rounded-2xl" />
                </div>
            );
        }

        if (detailError) {
            return (
                <StateView
                    variant="error"
                    title="No pudimos cargar la orden"
                    description="Hubo un problema al cargar el detalle de esta orden. Reintentá."
                    action={{ label: 'Reintentar', onClick: () => fetchOrderDetail(detailOrderId) }}
                />
            );
        }

        if (!detailOrder) return null;

        const editable = detailOrder.estado === 'SOLICITADA';

        return (
            <div className="space-y-6">
                <button
                    type="button"
                    onClick={backToList}
                    className="inline-flex items-center gap-1 type-meta hover:text-slate-700"
                >
                    <ArrowLeft size={15} /> Volver
                </button>

                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h4 className="text-lg font-bold text-slate-800 tracking-tight leading-none tabular-nums">
                                {formatDate(detailOrder.study_date)}
                            </h4>
                            <EstadoBadge estado={detailOrder.estado} />
                        </div>
                        <p className="type-meta">
                            {detailOrder.origen_tipo === 'EXTERNA'
                                ? `Origen: ${detailOrder.laboratorio_origen || 'sin especificar'}`
                                : `Solicitó: ${detailOrder.solicitante || '—'}`}
                            {detailOrder.estado === 'COMPLETA' && detailOrder.completada_el && (
                                <> {' · completada el '}
                                    <span className="tabular-nums">{formatDate(detailOrder.completada_el)}</span>
                                </>
                            )}
                        </p>
                    </div>
                    {detailOrder.origen_tipo !== 'EXTERNA' && (
                        <Button variant="outline" size="sm" onClick={handleGenerarPdf} disabled={generandoPdf}>
                            <Download size={15} /> {generandoPdf ? 'Generando…' : 'Generar PDF'}
                        </Button>
                    )}
                </div>

                {detailOrder.origen_tipo === 'EXTERNA' && (
                    <FormField label="Laboratorio de origen">
                        <Input
                            value={detailLaboratorioOrigen}
                            onChange={(e) => setDetailLaboratorioOrigen(e.target.value)}
                            disabled={!editable}
                            placeholder="Ej: Laboratorio Central Rosario"
                        />
                    </FormField>
                )}

                {editable && (
                    <div className="flex items-start gap-2.5 rounded-2xl border border-sky-100 bg-sky-50 px-4 py-3">
                        <AlertCircle size={16} className="mt-0.5 shrink-0 text-sky-600" />
                        <p className="text-xs font-medium leading-relaxed text-sky-700">
                            Formato de valores: miles sin separador (12000) · decimales con punto o coma (12,5). Otros formatos se guardan igual, pero no se grafican en Evolución.
                        </p>
                    </div>
                )}

                <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
                    <div className="grid grid-cols-12 border-b border-slate-100 bg-slate-50 px-4 py-2 type-label">
                        <div className="col-span-6">Determinación</div>
                        <div className="col-span-2">Unidad</div>
                        <div className="col-span-4">Resultado</div>
                    </div>
                    {detailOrder.items.map((item) => (
                        <div
                            key={item.id}
                            className="grid grid-cols-12 items-center border-b border-slate-50 px-4 py-2 last:border-b-0"
                        >
                            <div className="col-span-6 type-value">{item.nombre}</div>
                            <div className="col-span-2 type-meta">{item.unidad || '—'}</div>
                            <div className="col-span-4">
                                {editable ? (
                                    <Input
                                        value={drafts[item.id] ?? ''}
                                        onChange={(e) => setDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                                        placeholder="Valor (número o texto)"
                                    />
                                ) : (
                                    <span className="text-sm font-semibold tabular-nums text-slate-800">
                                        {String(item.valor ?? '').trim() || (
                                            <span className="font-normal text-slate-300">sin resultado</span>
                                        )}
                                    </span>
                                )}
                            </div>
                        </div>
                    ))}
                </div>

                {editable && confirming && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                        <p className="text-sm text-amber-800">
                            Quedan <strong className="tabular-nums">{vaciosCount}</strong> determinaciones sin resultado.
                            ¿Marcar la orden como completa igual?
                        </p>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
                                Seguir cargando
                            </Button>
                            <Button variant="warning" size="sm" onClick={handleMarcarCompleta} disabled={marcandoCompleta}>
                                {marcandoCompleta ? 'Marcando…' : 'Sí, marcar completa'}
                            </Button>
                        </div>
                    </div>
                )}

                {editable && (
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" onClick={handleGuardarValores} disabled={savingValores || marcandoCompleta}>
                            {savingValores ? 'Guardando…' : 'Guardar valores'}
                        </Button>
                        <Button variant="default" onClick={handleMarcarCompleta} disabled={savingValores || marcandoCompleta}>
                            {marcandoCompleta ? 'Marcando…' : 'Marcar completa'}
                        </Button>
                    </div>
                )}
            </div>
        );
    };

    // F-LAB-EVOLUCION.3: self-contained (D11, mismo patrón que las otras 3
    // vistas) — fetch propio al entrar (openEvolucion), StateView de sección
    // para error/vacío (nunca el error de página completa del shell).
    const renderEvolucion = () => (
        <div className="space-y-6">
            <button
                type="button"
                onClick={backToList}
                className="inline-flex items-center gap-1 type-meta hover:text-slate-700"
            >
                <ArrowLeft size={15} /> Volver al listado
            </button>

            <div>
                <p className="type-section">Evolución por determinación</p>
            </div>

            {evolucionLoading ? (
                <div className="space-y-3">
                    <Skeleton className="h-11 w-72 rounded-xl" />
                    <Skeleton className="h-64 w-full rounded-2xl" />
                </div>
            ) : evolucionError ? (
                <StateView
                    variant="error"
                    title="No pudimos cargar las determinaciones"
                    description="Hubo un problema al cargar el historial de laboratorio del paciente. Reintentá."
                    action={{ label: 'Reintentar', onClick: fetchDeterminaciones }}
                />
            ) : determinaciones.length === 0 ? (
                <StateView
                    variant="empty"
                    title="Este paciente no tiene determinaciones con historial suficiente para graficar"
                    description="Se necesitan al menos 2 resultados numéricos de una misma determinación."
                />
            ) : (
                <>
                    <div className="flex flex-wrap items-end gap-4">
                        <div className="min-w-[260px]">
                            <FormField label="Determinación">
                                <Select
                                    value={evolucionCatalogId ?? ''}
                                    onChange={handleChangeEvolucionCatalogId}
                                    options={determinaciones.map((d) => ({
                                        value: d.catalog_id,
                                        label: d.unidad_sugerida ? `${d.nombre} — ${d.unidad_sugerida}` : d.nombre,
                                    }))}
                                />
                            </FormField>
                        </div>
                        <p className="type-meta ml-auto pb-3">
                            {history.points.length} resultado{history.points.length === 1 ? '' : 's'}
                            {history.omitidos > 0 && (
                                <>, {history.omitidos} no numérico{history.omitidos === 1 ? '' : 's'} omitido{history.omitidos === 1 ? '' : 's'}</>
                            )}
                        </p>
                    </div>

                    {historyLoading ? (
                        <Skeleton className="h-64 w-full rounded-2xl" />
                    ) : historyError ? (
                        <StateView
                            variant="error"
                            title="No pudimos cargar el historial"
                            description="Hubo un problema al cargar la evolución de esta determinación. Reintentá."
                            action={{ label: 'Reintentar', onClick: () => fetchHistory(evolucionCatalogId) }}
                        />
                    ) : (
                        <div className="relative w-full">
                            <CurvaEvolucion
                                points={curvaPoints}
                                unit={curvaUnit}
                                decimals={curvaDecimals}
                                label={curvaLabel}
                            />
                        </div>
                    )}

                    <div className="flex items-start gap-2.5 rounded-2xl border border-sky-100 bg-sky-50 px-4 py-3">
                        <AlertCircle size={16} className="mt-0.5 shrink-0 text-sky-600" />
                        <p className="text-xs font-medium leading-relaxed text-sky-700">
                            Se grafican solo determinaciones del catálogo con al menos 2 resultados numéricos. Los cualitativos y el texto libre quedan fuera. Sin rangos de referencia en esta versión.
                        </p>
                    </div>
                </>
            )}
        </div>
    );

    return (
        <div className="animate-fade-in pb-20">
            <Card className="max-w-5xl mx-auto p-10 border-0 bg-white shadow-2xl shadow-slate-200/60 rounded-[2.5rem]">
                <div className="flex items-center gap-5 mb-10">
                    <div className="w-14 h-14 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center border border-sky-100 shadow-sm shrink-0">
                        <FlaskConical size={24} />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 tracking-tight leading-none mb-1.5">Estudios y Resultados</h3>
                        <p className="type-meta">Órdenes de laboratorio del paciente</p>
                    </div>
                    {catalogLoading && <span className="type-meta ml-auto">Cargando catálogo…</span>}
                </div>

                {view === 'list'
                    ? renderList()
                    : view === 'create'
                        ? renderCreate()
                        : view === 'evolucion'
                            ? renderEvolucion()
                            : renderDetail()}
            </Card>
        </div>
    );
}
