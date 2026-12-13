import { useState, useEffect, Suspense, lazy } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { logAuditEvent } from "../lib/audit";
import {
    BarChart2, CalendarDays, Users,
    ArrowLeft, Save, User, Activity, Thermometer,
    Droplet, Weight, Ruler, Heart, Percent, AlertCircle,
    Check, Plus, History, Download
} from "lucide-react";
import { generateConsultationPDF, generateFullHCDPDF } from "../utils/pdfGenerator";
import { toast } from "../components/ui/Toaster.jsx";
import { Sidebar } from "../components/layout/Sidebar";
import { Button, Dialog, Input, StateView, Textarea } from "../components/ui/index.jsx";
import { cn, formatDate, formatDateTime, formatDateLocal } from "../lib/utils";
import { consultationsService } from '../lib/consultations';
import { patientService } from '../lib/patientService';
import { resolvePatientCoverageName } from '../lib/patientCoverage';
import { labOrdersService } from '../lib/labOrders';
import { fetchFullHCD, HCD_EXPORT_SECTIONS } from '../lib/hcdExport';
import { vitalsSchema, medicationSchema, backgroundsSchema, BACKGROUND_FIELDS } from "../schemas/clinical.js";
import { nutritionMeasurementSchema } from "../schemas/nutricion.js";
import { ConsultaHoy } from "../components/hcd/core/ConsultaHoy.jsx";
import { Antecedentes } from "../components/hcd/core/Antecedentes.jsx";
import { ConsultasPrevias } from "../components/hcd/core/ConsultasPrevias.jsx";
import { Medicacion } from "../components/hcd/core/Medicacion.jsx";
import { VERTICAL_REGISTRY, getVerticalTab } from "../components/hcd/verticals/registry.js";

const EstudiosResultados = lazy(() =>
    import("../components/hcd/core/EstudiosResultados.jsx").then((m) => ({ default: m.EstudiosResultados }))
);

const Documentos = lazy(() =>
    import("../components/hcd/core/Documentos.jsx").then((m) => ({ default: m.Documentos }))
);

const TABS_MEDICO = [
    { id: "evolucion", label: "Consulta de Hoy" },
    { id: "antecedentes", label: "Antecedentes Clínicos" },
    { id: "medicacion", label: "Medicación" },
    { id: "consultas", label: "Consultas Previas" },
    { id: "estudios", label: "Estudios y Resultados" },
    { id: "documentos", label: "Documentos" },
];

// Heurística: si turno ATENDIDO y no recibimos la consultation,
// significa que existe pero RLS la oculta (está restringida y no
// somos el autor). Validado por invariante: ATENDIDO siempre tiene
// fila en consultations.
function isHiddenByRestriction(c) {
    return c.status === 'ATENDIDO' && (!c.consultations || c.consultations.length === 0);
}

export function HistoriaClinica() {
    const { patientId } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const { currentTurno } = location.state || {};
    const { profile } = useAuth();

    // F-HCD-VERT.2b: pestaña vertical del profesional QUE ATIENDE (no del
    // paciente). specialty del doctor logueado ya viene flateada en `profile`
    // (fetchProfile embebe `doctors!doctors_id_fkey(*)` en AuthContext) — no
    // requiere un fetch nuevo acá.
    // - Si el doctor actual ES del vertical: pestaña primera + activa por
    //   defecto + editable.
    // - Si NO es del vertical pero hay al menos un vertical cableado: pestaña
    //   al final, solo lectura (visibilidad multidisciplinaria, igual que
    //   medicación — cualquier staff de la clínica puede revisarla).
    // - Si no hay ningún vertical cableado: barra igual que antes de .2b.
    const verticalSpecialties = Object.keys(VERTICAL_REGISTRY);
    const isOwnVertical = getVerticalTab(profile?.specialty) !== null;
    const verticalSpecialtyToShow = isOwnVertical ? profile.specialty : (verticalSpecialties[0] ?? null);
    // Lectura directa del registry (no vía getVerticalTab): el componente usado
    // como tag JSX debe resolverse por acceso a propiedad, no por llamada a
    // función, o el linter de React lo marca como "creado durante el render".
    const VerticalTabComponent = verticalSpecialtyToShow ? VERTICAL_REGISTRY[verticalSpecialtyToShow] : null;
    const verticalTab = VerticalTabComponent
        ? { id: verticalSpecialtyToShow, label: verticalSpecialtyToShow }
        : null;
    const TABS = verticalTab
        ? (isOwnVertical ? [verticalTab, ...TABS_MEDICO] : [...TABS_MEDICO, verticalTab])
        : TABS_MEDICO;

    const [currentDoctorId, setCurrentDoctorId] = useState(null);
    const [activeTab, setActiveTab] = useState(() => (isOwnVertical && verticalTab) ? verticalTab.id : "evolucion");
    const [paciente, setPaciente] = useState(null);
    const [coberturaCatalog, setCoberturaCatalog] = useState([]);
    const [clinica, setClinica] = useState(null);
    const [isLoadingPatient, setIsLoadingPatient] = useState(true);
    // D2/D3 (híbrido): error de carga a nivel PÁGINA (no flags por sección).
    const [hcdLoadError, setHcdLoadError] = useState(false);
    const [antecedentes, setAntecedentes] = useState({
        personal_illnesses: '', surgeries: '', hospitalizations: '', allergies: '', chronic_meds: '',
        family_history: '', habits_smoking: '', habits_alcohol: '', habits_physical: '', habits_diet: ''
    });
    const [isHistorialOpen, setIsHistorialOpen] = useState(false);
    const [historialVitals, setHistorialVitals] = useState([]);
    const [historialNutrition, setHistorialNutrition] = useState({});
    const [vitalsVerTodas, setVitalsVerTodas] = useState(false);

    const [consultasPrevias, setConsultasPrevias] = useState([]);
    const [isLoadingConsultas, setIsLoadingConsultas] = useState(false);
    const [consultasVerTodas, setConsultasVerTodas] = useState(false);
    const [restrictModal, setRestrictModal] = useState(null);
    const [restrictReason, setRestrictReason] = useState('');
    const [restrictLoading, setRestrictLoading] = useState(false);
    const [unrestrictModal, setUnrestrictModal] = useState(null);
    const [unrestrictLoading, setUnrestrictLoading] = useState(false);
    const [isExportingHCD, setIsExportingHCD] = useState(false);
    const [isExportResumenModalOpen, setIsExportResumenModalOpen] = useState(false);
    const [resumenExportHCD, setResumenExportHCD] = useState('');

    const isOrphan = !currentTurno;
    const isFinished = currentTurno?.status === 'ATENDIDO' || currentTurno?.estado === 'ATENDIDO';
    const isReadOnly = isOrphan || isFinished;

    // Medication States
    const [medicacionActiva, setMedicacionActiva] = useState([]);
    const [medicacionHistorial, setMedicacionHistorial] = useState([]);
    const [isLoadingMedicacion, setIsLoadingMedicacion] = useState(false);
    const [isAddMedModalOpen, setIsAddMedModalOpen] = useState(false);
    const [isSuspendModalOpen, setIsSuspendModalOpen] = useState(false);
    const [selectedMedication, setSelectedMedication] = useState(null);
    const [suspendReason, setSuspendReason] = useState("");
    const [medicationForm, setMedicationForm] = useState({
        medication_name: "",
        dosage: "",
        frequency: "",
        route: "Oral",
        notes: ""
    });

    // States for section editing
    const [isEditingPersonales, setIsEditingPersonales] = useState(false);
    const [isEditingFamiliares, setIsEditingFamiliares] = useState(false);
    const [isEditingHabitos, setIsEditingHabitos] = useState(false);

    // Global Vitals State (Lifted Up)
    const [signosVitales, setSignosVitales] = useState({
        altura: null, peso: null, imc: null, presion: null, frecCardiaca: null, temperatura: null, saturacion: null
    });

    // Consultation Notes State
    const [consultaActual, setConsultaActual] = useState({
        reason_for_visit: "",
        evolution_notes: ""
    });

    // F-HCD-VERT.2d (modelo A): medición de nutrición pendiente, en memoria,
    // mientras dura la atención. Se persiste recién en handleGuardarConsulta,
    // heredando el consultation_id recién creado — no hay insert propio desde
    // la pestaña vertical.
    const [nutritionDraft, setNutritionDraft] = useState(null);

    // F-HCD-VERT.2e: nutrición atada a `consultaActual` (consulta finalizada de
    // hoy), para el bloque "Nutrición" del PDF exportado desde el botón
    // "Exportar" (líneas ~907-919). Fetch propio (no extiende fetchConsultaData
    // ni el fetch del shell), mismo patrón acotado por consultation_id + clinic_id
    // que fetchNutritionForTimeline en ConsultasPrevias.jsx.
    const [consultaActualNutricion, setConsultaActualNutricion] = useState([]);

    // Details Modal State
    const [selectedConsultaDetail, setSelectedConsultaDetail] = useState(null);
    const [selectedConsultaFecha, setSelectedConsultaFecha] = useState(null);
    const [isConsultaDetailOpen, setIsConsultaDetailOpen] = useState(false);
    const [isLoadingDetail, setIsLoadingDetail] = useState(false);
    const [isVitalsModalOpen, setIsVitalsModalOpen] = useState(false);

    // Local Form State for Vitals
    const [vitalsForm, setVitalsForm] = useState({
        altura: '',
        peso: '',
        presion: '',
        frec_cardiaca: '',
        temperatura: '',
        saturacion_o2: ''
    });

    useEffect(() => {
        if (['MEDICO', 'OWNER'].includes(profile?.role)) {
            supabase.from('doctors').select('id').eq('id', profile.id).eq('clinic_id', profile?.clinic_id).maybeSingle()
                .then(({ data, error }) => {
                    if (error) {
                        console.error('Error fetching current doctor id:', error);
                        setHcdLoadError(true);
                        return;
                    }
                    setCurrentDoctorId(data?.id);
                });
        }
    }, [profile]);

    // Nombre real de la clínica para el membrete del PDF (antes: profile?.clinic_name,
    // columna inexistente — el PDF siempre caía al fallback 'NovaProc').
    useEffect(() => {
        if (!profile?.clinic_id) return;
        labOrdersService.getClinicById({ clinicId: profile.clinic_id })
            .then(setClinica)
            .catch((err) => console.error('Error fetching clinic data:', err));
    }, [profile?.clinic_id]);

    // F14.6b: fetch mínimo (1 fila, columnas explícitas) del catálogo canónico
    // de cobertura, solo cuando el paciente tiene health_insurance_id seteado.
    useEffect(() => {
        if (!paciente?.health_insurance_id) return;
        supabase
            .from('health_insurances')
            .select('id, name')
            .eq('id', paciente.health_insurance_id)
            .maybeSingle()
            .then(({ data, error }) => {
                if (error) {
                    console.error('Error fetching health insurance:', error);
                    return;
                }
                setCoberturaCatalog(data ? [data] : []);
            });
    }, [paciente?.health_insurance_id]);

    // F14.6b: el PDF de consulta no fetchea — recibe el nombre ya resuelto.
    const coberturaNombre = resolvePatientCoverageName(paciente, coberturaCatalog);
    const pacienteParaPdf = paciente ? { ...paciente, obra_social: coberturaNombre } : paciente;

    useEffect(() => {
        if (patientId) {
            fetchPatientData();
            fetchBackgrounds();
            fetchLatestVitals();
            fetchHistorialVitals();
            fetchConsultasPrevias();
            fetchMedications();
            if (isFinished && currentTurno?.id) {
                fetchConsultaData();
            }
        }
    }, [patientId, isFinished, currentTurno]);

    // D3 (Ley 26.529): UN único toast consolidado cuando falla CUALQUIER fetch de la
    // página. El flag booleano evita spamear: solo dispara en la transición false→true.
    useEffect(() => {
        if (hcdLoadError) {
            toast('No se pudo cargar parte de la historia clínica', 'error');
        }
    }, [hcdLoadError]);

    useEffect(() => {
        if (!consultasPrevias?.length || !profile?.clinic_id) return;

        const STORAGE_KEY = 'novaproc:restriction_blocked_logged';

        let loggedIds;
        try {
            const stored = sessionStorage.getItem(STORAGE_KEY);
            loggedIds = stored ? new Set(JSON.parse(stored)) : new Set();
        } catch {
            loggedIds = new Set();
        }

        let updated = false;

        consultasPrevias.forEach((c) => {
            if (isHiddenByRestriction(c) && !loggedIds.has(c.id)) {
                loggedIds.add(c.id);
                updated = true;
                consultationsService.logRestrictionBlocked({
                    clinicId: profile.clinic_id,
                    appointmentId: c.id,
                });
            }
        });

        if (updated) {
            try {
                sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(loggedIds)));
            } catch {
                // sessionStorage lleno o deshabilitado — no es bloqueante.
            }
        }
    }, [consultasPrevias, profile?.clinic_id]);

    // F-HCD-VERT.2f: mismo patrón que fetchNutritionForTimeline de ConsultasPrevias.jsx —
    // fetch acotado a los consultation_id ya presentes en historialVitals, propio de este
    // modal (NO extiende el fetch/useEffect principal del shell).
    const fetchHistorialNutrition = async (ids, clinicId) => {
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
            setHistorialNutrition(grouped);
        } catch (err) {
            console.error('Error fetching nutrition measurements for historial vitals:', err);
        }
    };

    useEffect(() => {
        const ids = historialVitals.map((row) => row.id).filter(Boolean);
        if (ids.length > 0 && profile?.clinic_id) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            fetchHistorialNutrition(ids, profile.clinic_id);
        } else {
            setHistorialNutrition({});
        }
    }, [historialVitals, profile?.clinic_id]);

    const fetchConsultaData = async () => {
        const { data, error } = await supabase
            .from('consultations')
            .select('*')
            .eq('appointment_id', currentTurno.id)
            .maybeSingle();
        if (error) {
            console.error("Error fetching consulta data:", error);
            setHcdLoadError(true);
            return;
        }
        if (data) {
            setConsultaActual(data);
        }
    };

    // F-HCD-VERT.2e: mismo patrón que fetchNutritionForTimeline (ConsultasPrevias.jsx),
    // acotado a un único consultation_id en vez de `.in(...)`.
    const fetchConsultaActualNutricion = async (consultationId, clinicId) => {
        try {
            const { data, error } = await supabase
                .from('nutrition_measurements')
                .select('*')
                .eq('consultation_id', consultationId)
                .eq('clinic_id', clinicId);
            if (error) throw error;
            setConsultaActualNutricion(data || []);
        } catch (err) {
            console.error('Error fetching nutrition measurements for consulta actual:', err);
        }
    };

    useEffect(() => {
        if (consultaActual?.id && profile?.clinic_id) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            fetchConsultaActualNutricion(consultaActual.id, profile.clinic_id);
        } else {
            setConsultaActualNutricion([]);
        }
    }, [consultaActual?.id, profile?.clinic_id]);

    // Vista rápida = 10 consultas más recientes. "Ver todas" (verTodas=true) trae el historial
    // completo bajo demanda (Ley 26.529: no se recorta el dato permanentemente).
    const fetchConsultasPrevias = async (verTodas = consultasVerTodas) => {
        try {
            setIsLoadingConsultas(true);
            let q = supabase
                .from('appointments')
                .select(`
 id,
 appointment_date,
 status,
 cancellation_reason,
 doctor_id,
 doctor:doctor_id(profile:profiles!doctors_id_fkey(full_name)),
 consultations!consultations_appointment_id_fkey(id, is_private)
 `)
                .eq('patient_id', patientId)
                .eq('clinic_id', profile?.clinic_id)
                .in('status', ['ATENDIDO', 'FALTÓ', 'CANCELADO'])
                .order('appointment_date', { ascending: false });

            if (!verTodas) q = q.limit(10);

            const { data, error } = await q;
            if (error) throw error;
            setConsultasPrevias(data || []);
        } catch (err) {
            console.error("Error fetching consultas previas:", err);
            setHcdLoadError(true);
        } finally {
            setIsLoadingConsultas(false);
        }
    };

    const handleConfirmRestrict = async () => {
        if (!restrictModal || !profile?.id) return;
        setRestrictLoading(true);
        try {
            await consultationsService.toggleRestriction({
                consultationId: restrictModal.consultationId,
                restrict: true,
                reason: restrictReason.trim() || null,
                restrictedBy: profile.id,
            });
            toast('Visibilidad actualizada', 'success');
            setRestrictModal(null);
            setRestrictReason('');
            await fetchConsultasPrevias();
        } catch (err) {
            console.error('[Restrict] Error:', err.message);
            toast('No se pudo actualizar la visibilidad', 'error');
        } finally {
            setRestrictLoading(false);
        }
    };

    const handleConfirmUnrestrict = async () => {
        if (!unrestrictModal || !profile?.id) return;
        setUnrestrictLoading(true);
        try {
            await consultationsService.toggleRestriction({
                consultationId: unrestrictModal.consultationId,
                restrict: false,
                reason: null,
                restrictedBy: profile.id,
            });
            toast('Visibilidad restablecida', 'success');
            setUnrestrictModal(null);
            await fetchConsultasPrevias();
        } catch (err) {
            console.error('[Unrestrict] Error:', err.message);
            toast('No se pudo quitar la restricción', 'error');
        } finally {
            setUnrestrictLoading(false);
        }
    };

    const fetchMedications = async () => {
        try {
            setIsLoadingMedicacion(true);
            const { data, error } = await supabase
                .from('medications')
                .select('*')
                .eq('patient_id', patientId)
                .eq('clinic_id', profile?.clinic_id)
                .order('created_at', { ascending: false });

            if (error) throw error;

            const activa = (data || []).filter(m => m.status === 'ACTIVA');
            const historial = (data || []).filter(m => m.status === 'SUSPENDIDA');

            setMedicacionActiva(activa);
            setMedicacionHistorial(historial);
        } catch (err) {
            console.error("Error fetching medications:", err);
            setHcdLoadError(true);
        } finally {
            setIsLoadingMedicacion(false);
        }
    };

    const handleSaveMedication = async (e) => {
        e.preventDefault();

        const parsed = medicationSchema.safeParse(medicationForm);
        if (!parsed.success) {
            toast(parsed.error.issues[0].message, "error");
            return;
        }
        const med = parsed.data;

        try {
            const { error } = await supabase
                .from('medications')
                .insert([{
                    patient_id: patientId,
                    clinic_id: profile?.clinic_id,
                    medication_name: med.medication_name,
                    dosage: med.dosage,
                    frequency: med.frequency,
                    route: med.route,
                    notes: med.notes,
                    status: 'ACTIVA',
                    start_date: formatDateLocal(new Date())
                }]);

            if (error) throw error;
            toast("Medicación agregada", "success");
            setIsAddMedModalOpen(false);
            setMedicationForm({ medication_name: "", dosage: "", frequency: "", route: "Oral", notes: "" });
            fetchMedications();
        } catch (err) {
            toast("Error al agregar medicación", "error");
        }
    };

    const handleSuspendMedication = async () => {
        if (!suspendReason.trim()) {
            toast("Indique el motivo de suspensión", "error");
            return;
        }

        try {
            const { error } = await supabase
                .from('medications')
                .update({
                    status: 'SUSPENDIDA',
                    suspend_reason: suspendReason,
                    end_date: formatDateLocal(new Date())
                })
                .eq('id', selectedMedication.id)
                .eq('clinic_id', profile?.clinic_id);

            if (error) throw error;
            toast("Medicación suspendida", "success");
            setIsSuspendModalOpen(false);
            setSuspendReason("");
            setSelectedMedication(null);
            fetchMedications();
        } catch (err) {
            toast("Error al suspender medicación", "error");
        }
    };

    const fetchPatientData = async () => {
        try {
            setIsLoadingPatient(true);
            setHcdLoadError(false);
            const paciente = await patientService.getById(patientId, profile.clinic_id);
            setPaciente(paciente);
        } catch (err) {
            console.error("Error fetching patient data:", err);
            setHcdLoadError(true);
        } finally {
            setIsLoadingPatient(false);
        }
    };

    const fetchBackgrounds = async () => {
        const { data, error } = await supabase.from('patient_backgrounds').select('*').eq('patient_id', patientId).maybeSingle();
        if (error) {
            console.error("Error fetching backgrounds:", error);
            setHcdLoadError(true);
            return;
        }
        if (data) {
            const normalized = { ...data };
            for (const field of BACKGROUND_FIELDS) {
                normalized[field] = data[field] ?? '';
            }
            setAntecedentes(normalized);
        }
    };

    const fetchLatestVitals = async () => {
        const { data, error } = await supabase
            .from('consultations')
            .select('*')
            .eq('patient_id', patientId)
            .eq('clinic_id', profile?.clinic_id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) {
            console.error("Error fetching latest vitals:", error);
            setHcdLoadError(true);
            return;
        }
        if (data) {
            const displayVitals = {
                altura: data.height ? `${data.height} cm` : null,
                peso: data.weight ? `${data.weight} kg` : null,
                imc: data.bmi || null,
                presion: data.blood_pressure || null,
                frecCardiaca: data.heart_rate ? `${data.heart_rate} lpm` : null,
                temperatura: data.temperature ? `${data.temperature} °C` : null,
                saturacion: data.oxygen_saturation ? `${data.oxygen_saturation}%` : null
            };
            setSignosVitales(displayVitals);
            // F-HCD-VERT.2g: un doctor del vertical (ej. Nutrición) no mide SV del
            // núcleo — no se precargan en vitalsForm para que no quede ningún
            // camino por el que lleguen al insert de handleGuardarConsulta.
            setVitalsForm(isOwnVertical
                ? { altura: '', peso: '', presion: '', frec_cardiaca: '', temperatura: '', saturacion_o2: '' }
                : {
                    altura: data.height || '',
                    peso: data.weight || '',
                    presion: data.blood_pressure || '',
                    frec_cardiaca: data.heart_rate || '',
                    temperatura: data.temperature || '',
                    saturacion_o2: data.oxygen_saturation || ''
                });
        }
    };

    // Vista rápida = 10 registros de signos vitales más recientes; "Ver todas" trae el resto.
    const fetchHistorialVitals = async (verTodas = vitalsVerTodas) => {
        let q = supabase
            .from('consultations')
            .select('*, doctors(profile:profiles!doctors_id_fkey(full_name))')
            .eq('patient_id', patientId)
            .eq('clinic_id', profile?.clinic_id)
            .order('created_at', { ascending: false });

        if (!verTodas) q = q.limit(10);

        const { data, error } = await q;
        if (error) {
            console.error("Error fetching historial vitals:", error);
            setHcdLoadError(true);
            return;
        }
        if (data) setHistorialVitals(data);
    };

    // F-HCD-EXPORT.1: export completo de la HCD en un solo PDF (D3: solo
    // staff MEDICO/OWNER, gateado también en el render del botón). Nunca
    // vuelca contenido clínico a consola/toast/Sentry — solo IDs y nombres
    // de sección (D7, mismo criterio que el resto del archivo).
    // F-HCD-EXPORT.2: `resumen` viene del modal opcional (ver isExportResumenModalOpen
    // más abajo) — texto libre que solo vive en el PDF de esta emisión, nunca se
    // persiste (ni acá ni en generateFullHCDPDF).
    const handleExportFullHCD = async (resumen = null) => {
        if (!patientId || !profile?.clinic_id) return;
        setIsExportingHCD(true);
        try {
            const data = await fetchFullHCD({ patientId, clinicId: profile.clinic_id });
            await generateFullHCDPDF({
                clinica,
                paciente: pacienteParaPdf,
                data,
                emitidoPor: { full_name: profile?.full_name, role: profile?.role, license_number: profile?.license_number },
                resumen,
            });
            logAuditEvent({
                clinic_id: profile.clinic_id,
                action: 'HCD_FULL_EXPORT',
                target_table: 'patient_hcd',
                target_id: patientId,
                metadata: {
                    patient_id: patientId,
                    sections: HCD_EXPORT_SECTIONS,
                    record_counts: data.recordCounts,
                },
            });
        } catch {
            console.error('[HCD Export] Error exportando la historia clínica completa');
            toast('No se pudo exportar la historia clínica completa', 'error');
        } finally {
            setIsExportingHCD(false);
            setResumenExportHCD('');
        }
    };

    // Acción del banner de error: re-dispara todos los fetches de la página.
    const retryHcdLoad = () => {
        setHcdLoadError(false);
        fetchPatientData();
        fetchBackgrounds();
        fetchLatestVitals();
        fetchHistorialVitals();
        fetchConsultasPrevias();
        fetchMedications();
        if (isFinished && currentTurno?.id) fetchConsultaData();
    };

    const guardarAntecedentes = async () => {
        const parsed = backgroundsSchema.safeParse(antecedentes);
        if (!parsed.success) {
            toast(parsed.error.issues[0].message, "error");
            return;
        }

        try {
            const { error } = await supabase.from('patient_backgrounds').upsert({
                ...antecedentes,
                patient_id: patientId,
                clinic_id: profile?.clinic_id,
                updated_at: new Date().toISOString()
            });
            if (error) throw error;
            toast("Antecedentes guardados", "success");
        } catch (err) {
            console.error("Error saving backgrounds:", err);
            toast("Error al guardar antecedentes", "error");
        }
    };

    const handleGuardarConsulta = async () => {
        try {
            if (!patientId) return;

            // 1. Save Consultation record
            const doctorIdParaInsert = currentTurno?.doctor_id || currentDoctorId;
            if (!doctorIdParaInsert) {
                toast('No se pudo identificar al médico tratante. Recargá la página e intentá de nuevo.', 'error');
                return;
            }

            const parsedVitals = vitalsSchema.safeParse(vitalsForm);
            if (!parsedVitals.success) {
                toast(parsedVitals.error.issues[0].message, 'error');
                return;
            }
            const vitals = parsedVitals.data;

            // F-HCD-VERT.2d (modelo A): validar el draft de nutrición ANTES de
            // tocar la DB — si es inválido, se bloquea todo el guardado (no se
            // guarda la consulta a medias, sin su medición).
            let nutritionData = null;
            if (nutritionDraft) {
                if (!currentDoctorId) {
                    toast('No se pudo identificar al médico tratante de Nutrición. Recargá la página e intentá de nuevo.', 'error');
                    return;
                }
                const parsedNutrition = nutritionMeasurementSchema.safeParse(nutritionDraft);
                if (!parsedNutrition.success) {
                    toast(parsedNutrition.error.issues[0].message, 'error');
                    return;
                }
                nutritionData = parsedNutrition.data;
            }

            const heightVal = parseFloat(vitalsForm.altura) || null;
            const weightVal = parseFloat(vitalsForm.peso) || null;
            const imcVal = (heightVal > 0 && weightVal > 0)
                ? (weightVal / ((heightVal / 100) ** 2)).toFixed(1)
                : null;

            // F-HCD-VERT.2g: un doctor del vertical (ej. Nutrición) no mide SV del
            // núcleo — se insertan NULL sin importar lo que traiga vitalsForm. El
            // dato antropométrico de esa consulta lo aporta nutrition_measurements.
            const nucleoVitals = isOwnVertical
                ? { height: null, weight: null, bmi: null, blood_pressure: null, heart_rate: null, temperature: null, oxygen_saturation: null }
                : {
                    height: vitals.altura,
                    weight: vitals.peso,
                    bmi: imcVal,
                    blood_pressure: vitals.presion,
                    heart_rate: vitals.frec_cardiaca,
                    temperature: vitals.temperatura,
                    oxygen_saturation: vitals.saturacion_o2,
                };

            const { data: consultaGuardada, error: consultError } = await supabase.from('consultations').insert([{
                patient_id: patientId,
                clinic_id: profile?.clinic_id,
                appointment_id: currentTurno?.id || null,
                doctor_id: doctorIdParaInsert,
                ...nucleoVitals,
                reason_for_visit: consultaActual.reason_for_visit,
                evolution_notes: consultaActual.evolution_notes,
                created_at: new Date().toISOString()
            }]).select('id').single();

            if (consultError) throw consultError;

            // La medición hereda el consultation_id recién creado.
            if (nutritionData) {
                const { error: nutritionError } = await supabase.from('nutrition_measurements').insert([{
                    ...nutritionData,
                    patient_id: patientId,
                    clinic_id: profile?.clinic_id,
                    doctor_id: currentDoctorId,
                    consultation_id: consultaGuardada.id,
                }]);
                if (nutritionError) throw nutritionError;
            }

            // 2. Update Appointment status if exists
            if (currentTurno?.id) {
                const { error: apptError } = await supabase
                    .from('appointments')
                    .update({ status: 'ATENDIDO' })
                    .eq('id', currentTurno.id)
                    .eq('clinic_id', profile?.clinic_id);

                if (apptError) throw apptError;
            }

            toast("Consulta guardada exitosamente", "success");
            setNutritionDraft(null);
            navigate('/medico');
        } catch (err) {
            console.error("Error saving consultation:", err);
            toast("Error al guardar consulta", "error");
        }
    };

    const handleUpdateVitals = async () => {
        try {
            const doctorIdParaInsert = currentTurno?.doctor_id || currentDoctorId;
            if (!doctorIdParaInsert) {
                toast('No se pudo identificar al médico tratante. Recargá la página e intentá de nuevo.', 'error');
                return;
            }

            const parsedVitals = vitalsSchema.safeParse(vitalsForm);
            if (!parsedVitals.success) {
                toast(parsedVitals.error.issues[0].message, 'error');
                return;
            }
            const vitals = parsedVitals.data;

            const heightVal = parseFloat(vitalsForm.altura);
            const weightVal = parseFloat(vitalsForm.peso);
            const imcVal = (heightVal > 0 && weightVal > 0)
                ? (weightVal / ((heightVal / 100) ** 2)).toFixed(1)
                : null;

            const { error } = await supabase.from('consultations').insert([{
                patient_id: patientId,
                clinic_id: profile?.clinic_id,
                appointment_id: null,           // ← null, no currentTurno?.id
                doctor_id: doctorIdParaInsert,
                height: vitals.altura,
                weight: vitals.peso,
                bmi: imcVal,
                blood_pressure: vitals.presion,
                heart_rate: vitals.frec_cardiaca,
                temperature: vitals.temperatura,
                oxygen_saturation: vitals.saturacion_o2
            }]);

            if (error) throw error;
            toast("Signos vitales actualizados", "success");
            setIsVitalsModalOpen(false);   // cerrar SOLO en éxito, tras el INSERT OK
            fetchLatestVitals();
            fetchHistorialVitals();
        } catch (err) {
            console.error("Error updating vitals:", err);
            toast("Error al actualizar signos vitales", "error");
        }
    };

    const fetchConsultationDetail = async (appointmentId) => {
        if (!appointmentId) {
            console.warn("fetchConsultationDetail received invalid ID:", appointmentId);
            return;
        }

        try {
            setSelectedConsultaDetail(null);
            setIsLoadingDetail(true);
            setIsConsultaDetailOpen(true);

            const { data, error } = await supabase
                .from('consultations')
                .select(`
        *,
        doctors (
          profile:profiles!doctors_id_fkey (
            full_name
          )
        )
      `)
                .eq('appointment_id', appointmentId)
                .eq('clinic_id', profile?.clinic_id)
                .order('created_at', { ascending: false })  // la más reciente primero
                .limit(1);                                   // reemplaza .maybeSingle()

            if (error) throw error;
            setSelectedConsultaDetail(data?.[0] || null);  // tomar el primer elemento del array

            // Audit log: registrar acceso de lectura a la evolución clínica
            if (data?.[0]) {
                logAuditEvent({
                    clinic_id:    profile?.clinic_id,
                    action:       'VIEW',
                    target_table: 'consultations',
                    target_id:    data[0].id,
                    metadata:     { appointment_id: appointmentId },
                });
            }
        } catch (err) {
            console.error("Error fetching consultation detail:", err);
            toast("No se encontró el detalle clínico de esta consulta", "error");
        } finally {
            setIsLoadingDetail(false);
        }
    };

    // Show spinner while fetching patient
    if (isLoadingPatient) {
        return (
            <div className="h-screen flex items-center justify-center bg-slate-50">
                <div className="flex flex-col items-center gap-4">
                    <div className="w-10 h-10 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
                    <p className="type-section animate-pulse">Cargando Historia Clínica...</p>
                </div>
            </div>
        );
    }

    // Error de red al cargar la HCD: estado de error con reintento, distinto del
    // "no encontrado" legítimo. Sin este caso, un fallo de red (getById ahora lanza →
    // fetchPatientData prende hcdLoadError y deja paciente=null) se mostraría
    // engañosamente como "Paciente no encontrado".
    if (patientId && paciente === null && hcdLoadError) {
        return (
            <div className="h-screen flex items-center justify-center bg-slate-50 p-8">
                <StateView
                    variant="error"
                    title="No pudimos cargar la historia clínica"
                    description="Hubo un problema al cargar los datos del paciente. Reintentá."
                    action={{ label: "Reintentar", onClick: retryHcdLoad }}
                />
            </div>
        );
    }

    // Only show error after loading completes and profile is still null (y sin error de red)
    if (patientId && paciente === null && !hcdLoadError) {
        return (
            <div className="h-screen flex items-center justify-center bg-slate-50">
                <div className="text-center p-8 max-w-sm">
                    <div className="w-16 h-16 bg-rose-50 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-rose-100">
                        <AlertCircle size={28} className="text-rose-400" />
                    </div>
                    <h3 className="font-bold text-slate-800 text-lg">Paciente no encontrado</h3>
                    <p className="text-sm text-slate-500 mt-2">No se pudo cargar el perfil del paciente. Es posible que la política de acceso no permita ver este registro.</p>
                    <Button onClick={() => navigate(-1)} variant="default" className="mt-6">
                        Volver a la Agenda
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="h-screen w-full flex bg-slate-50 overflow-hidden ">
                {/* App Sidebar Collapsed */}
                <Sidebar collapsed={true} businessName="NovaProc Turnos" />

                {/* NEW ERGONOMIC LAYOUT: 2 Columns */}
                <div className="flex-1 flex overflow-hidden">

                    {/* SIDEBAR IZQUIERDO: Contexto del Paciente (Rebalanceado) */}
                    <aside className="w-[340px] bg-white border-r border-slate-100 flex flex-col shrink-0 sticky top-0 h-full overflow-hidden">
                        <div className="p-6 flex flex-col h-full justify-between">
                            {/* Bloque 1: Perfil (Relajado) */}
                            <div className="flex flex-col items-center text-center">
                                <div className="w-24 h-24 rounded-[2rem] bg-slate-50 border-2 border-white shadow-xl shadow-slate-200 flex items-center justify-center mb-4 overflow-hidden relative group transition-transform hover:scale-105">
                                    {paciente?.avatar_url ? (
                                        <img src={paciente.avatar_url} alt={paciente.full_name} className="w-full h-full object-cover" />
                                    ) : (
                                        <div className="w-full h-full gradient-brand flex items-center justify-center text-white font-bold text-3xl">
                                            {paciente?.full_name ? paciente.full_name[0].toUpperCase() : <User size={32} />}
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <h2 className="text-2xl font-bold text-slate-800 tracking-tight leading-tight px-2">{paciente?.full_name || "Sin nombre"}</h2>
                                    <p className="text-sm font-bold text-slate-500">DNI: {paciente?.dni || "-"}</p>
                                    <div className="pt-1">
                                        <p className="type-meta text-sky-600 bg-sky-50 inline-block px-2.5 py-1 rounded-xl border border-sky-100">
                                            NHC: {paciente?.nhc || '-'}
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Bloque 2: Grilla 2x2 (Bio) */}
                            <div className="grid grid-cols-2 gap-6 w-full py-6 border-y border-slate-50">
                                <div className="text-center space-y-1">
                                    <p className="type-meta leading-none">Nacimiento</p>
                                    <p className="text-xs font-bold text-slate-700">
                                        {paciente?.birth_date ? formatDate(paciente.birth_date) : "-"}
                                    </p>
                                </div>
                                <div className="text-center space-y-1">
                                    <p className="type-meta leading-none">Sexo</p>
                                    <p className="text-xs font-bold text-slate-700">{paciente?.biological_sex || "-"}</p>
                                </div>
                                <div className="text-center space-y-1">
                                    <p className="type-meta leading-none">Género</p>
                                    <p className="text-xs font-bold text-slate-700">{paciente?.gender || "-"}</p>
                                </div>
                                <div className="text-center space-y-1">
                                    <p className="type-meta leading-none">Ocupación</p>
                                    <p className="text-xs font-bold text-slate-700 truncate px-2">{paciente?.ocupacion || "-"}</p>
                                </div>
                            </div>

                            {/* Bloque 3: Cobertura Médica */}
                            <div className="py-2">
                                <div className="flex items-center gap-3 mb-2.5">
                                    <span className="type-meta shrink-0">Cobertura</span>
                                    <div className="h-px bg-slate-50 flex-1" />
                                </div>
                                <div className="space-y-1 text-xs px-1">
                                    <p className="font-semibold text-slate-700">OS: {resolvePatientCoverageName(paciente, coberturaCatalog) || "-"}</p>
                                    <div className="flex justify-between items-center text-slate-500 font-medium">
                                        <span>Plan: {paciente?.plan_obra_social || "-"}</span>
                                        <span className="type-value bg-slate-50 px-2.5 py-0.5 rounded border border-slate-100 italic">
                                            #{paciente?.numero_afiliado || "-"}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* Bloque 4: Contacto de Emergencia */}
                            <div className="py-2">
                                <div className="flex items-center gap-3 mb-2.5">
                                    <span className="type-meta shrink-0">Contacto de Emergencia</span>
                                    <div className="h-px bg-slate-50 flex-1" />
                                </div>
                                <div className="space-y-1 text-xs px-1">
                                    <p className="font-semibold text-slate-700">{paciente?.emergency_contact || "-"}</p>
                                </div>
                            </div>

                            <div className="space-y-3 pt-1 border-t border-slate-50/50">
                                <div className="flex items-center justify-between">
                                    <span className="type-meta">Signos Vitales</span>
                                    <Button
                                        onClick={() => setIsHistorialOpen(true)}
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 text-slate-400 bg-slate-50 hover:text-sky-500 hover:bg-sky-50"
                                        title="Ver Historial"
                                    >
                                        <History size={14} />
                                    </Button>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    {/* D3 (F-HCD-VERT.2b): altura/peso/IMC pasan a ser dato del
                                        vertical Nutrición — se ocultan del núcleo solo para el
                                        doctor que atiende Y es del vertical. */}
                                    {!isOwnVertical && (
                                        <>
                                            <VitalItem icon={Ruler} label="Altura" value={signosVitales.altura} />
                                            <VitalItem icon={Weight} label="Peso" value={signosVitales.peso} />
                                            <VitalItem icon={Activity} label="IMC" value={signosVitales.imc} />
                                        </>
                                    )}
                                    <VitalItem icon={Heart} label="Presión" value={signosVitales.presion} />
                                    <VitalItem icon={Activity} label="F.C." value={signosVitales.frecCardiaca} />
                                    <VitalItem icon={Thermometer} label="Temp." value={signosVitales.temperatura} />
                                    <div className="col-span-2">
                                        <VitalItem icon={Droplet} label="Saturación O2" value={signosVitales.saturacion} />
                                    </div>
                                </div>

                                {!isReadOnly && !isOwnVertical && (
                                    <Button
                                        onClick={() => setIsVitalsModalOpen(true)}
                                        variant="default"
                                        className="w-full mt-4"
                                    >
                                        <Plus size={16} /> Cargar Valores
                                    </Button>
                                )}
                            </div>
                        </div>
                    </aside>

                    {/* PANEL PRINCIPAL: Lienzo Clínico (72%) */}
                    <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                        {/* Header Superior */}
                        <header className="h-20 bg-white border-b border-slate-100 flex items-center justify-between px-10 shrink-0">
                            <div className="flex items-center gap-6">
                                <Button
                                    onClick={() => navigate(-1)}
                                    variant="outline"
                                    size="icon"
                                    className="text-slate-400 border-slate-100 shadow-sm"
                                >
                                    <ArrowLeft size={18} />
                                </Button>
                                {['MEDICO', 'OWNER'].includes(profile?.role) && (
                                    <Button
                                        onClick={() => setIsExportResumenModalOpen(true)}
                                        variant="outline"
                                        className="bg-white"
                                        disabled={isExportingHCD}
                                    >
                                        <Download size={16} /> {isExportingHCD ? 'Generando…' : 'Exportar HC completa'}
                                    </Button>
                                )}
                                {!isReadOnly && (
                                    <Button
                                        onClick={handleGuardarConsulta}
                                        variant="default"
                                    >
                                        <Save size={18} />
                                        <span>Guardar Consulta</span>
                                    </Button>
                                )}
                                {isFinished && (
                                    <div className="flex items-center gap-2">
                                        <div className="px-5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl flex items-center gap-2 shadow-sm">
                                            <Check size={16} className="text-slate-500" />
                                            <span className="text-xs font-bold text-slate-500 tracking-wider">Consulta finalizada</span>
                                        </div>
                                        <Button
                                            onClick={() => generateConsultationPDF({
                                                paciente: pacienteParaPdf,
                                                consulta: { ...consultaActual, appointment_date: currentTurno?.fecha },
                                                medico: { full_name: profile?.full_name },
                                                clinica,
                                                clinicId: profile?.clinic_id,
                                                nutricion: consultaActualNutricion
                                            })}
                                            variant="outline"
                                            className="bg-white"
                                        >
                                            <Download size={16} /> Exportar
                                        </Button>
                                    </div>
                                )}
                            </div>

                            <div className="text-right">
                                <p className="type-section mb-1">
                                    {isFinished ? 'Estado de Consulta' : (isOrphan ? 'Modo Visualización' : 'Atención en Curso')}
                                </p>
                                <div className="flex items-center gap-3 justify-end">
                                    {!isReadOnly && <div className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />}
                                    {isReadOnly && <div className="h-2 w-2 rounded-full bg-slate-300" />}
                                    <p className="text-sm font-bold text-slate-700">
                                        {currentTurno ? `${currentTurno.hora} hs — ${formatDate(currentTurno.fecha)}` : 'Sin Turno Activo'}
                                    </p>
                                </div>
                            </div>
                        </header>

                        {/* Navegación de Pestañas (Sticky) */}
                        <nav className="bg-white border-b border-slate-100 px-10 flex gap-16 shrink-0 overflow-x-auto no-scrollbar">
                            {TABS.map((tab) => (
                                <button
                                    key={tab.id}
                                    onClick={() => setActiveTab(tab.id)}
                                    className={cn(
                                        "py-4 text-xs font-bold tracking-wider transition-all relative",
                                        activeTab === tab.id
                                            ? "text-sky-600"
                                            : "text-slate-400 hover:text-slate-600"
                                    )}
                                >
                                    {tab.label}
                                    {activeTab === tab.id && (
                                        <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-sky-500 rounded-t-full shadow-[0_-2px_6px_rgba(14,165,233,0.3)]" />
                                    )}
                                </button>
                            ))}
                        </nav>

                        {/* Área de Trabajo Despejada */}
                        <main className="flex-1 overflow-y-auto p-12 bg-slate-50/30 no-scrollbar">
                            {hcdLoadError && (
                                <div className="max-w-5xl mx-auto mb-8 flex items-start gap-4 p-5 rounded-2xl bg-rose-50 border border-rose-200 shadow-sm animate-in fade-in slide-in-from-top-2">
                                    <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
                                        <AlertCircle className="text-rose-500" size={20} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-bold text-rose-800">No se pudo cargar parte de la historia clínica</p>
                                        <p className="text-xs text-rose-600 mt-1 leading-relaxed">La información mostrada puede estar incompleta. Reintentá.</p>
                                    </div>
                                    <Button
                                        variant="outline"
                                        onClick={retryHcdLoad}
                                        className="shrink-0 border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                    >
                                        Reintentar
                                    </Button>
                                </div>
                            )}
                            {activeTab === "evolucion" && (
                                <ConsultaHoy
                                    isFinished={isFinished}
                                    isOrphan={isOrphan}
                                    consultaActual={consultaActual}
                                    setConsultaActual={setConsultaActual}
                                />
                            )}
                            {/* Modal Carga de Signos Vitales */}
                            <Dialog
                                open={isVitalsModalOpen}
                                onClose={() => setIsVitalsModalOpen(false)}
                                title="Actualizar Signos Vitales"
                                maxWidth="max-w-3xl"
                            >
                                <div className="space-y-8">
                                    <div className="bg-sky-50 border border-sky-100 p-6 rounded-3xl flex gap-4">
                                        <Activity className="text-sky-500 shrink-0" size={24} />
                                        <div>
                                            <p className="text-sm font-bold text-sky-900 leading-tight">Registro de Parámetros Fisiológicos</p>
                                            <p className="text-xs text-sky-600 font-medium mt-1 leading-relaxed">
                                                Ingrese los valores actuales del paciente. Estos datos se utilizarán para calcular tendencias y el IMC actual.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Altura (cm)</label>
                                            <Input
                                                placeholder="175"
                                                value={vitalsForm.altura}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, altura: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Peso (kg)</label>
                                            <Input
                                                placeholder="78"
                                                value={vitalsForm.peso}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, peso: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Presión Art.</label>
                                            <Input
                                                placeholder="120/80"
                                                value={vitalsForm.presion}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, presion: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Frec. Card.</label>
                                            <Input
                                                placeholder="72"
                                                value={vitalsForm.frec_cardiaca}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, frec_cardiaca: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Temp (°C)</label>
                                            <Input
                                                placeholder="36.5"
                                                value={vitalsForm.temperatura}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, temperatura: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="type-label ml-1">Sat. O2 (%)</label>
                                            <Input
                                                placeholder="98"
                                                value={vitalsForm.saturacion_o2}
                                                onChange={(e) => setVitalsForm({ ...vitalsForm, saturacion_o2: e.target.value })}
                                            />
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-50">
                                        <Button variant="outline" size="sm" onClick={() => setIsVitalsModalOpen(false)}>Cancelar</Button>
                                        <Button variant="default" onClick={handleUpdateVitals}>
                                            <Save size={16} /> Guardar Cambios
                                        </Button>
                                    </div>
                                </div>
                            </Dialog>

                            {/* Modal Resumen del Profesional (F-HCD-EXPORT.2) */}
                            <Dialog
                                open={isExportResumenModalOpen}
                                onClose={() => setIsExportResumenModalOpen(false)}
                                title="Resumen de la Historia Clínica — opcional"
                                maxWidth="max-w-2xl"
                            >
                                <div className="space-y-6">
                                    <p className="text-sm text-slate-500 leading-relaxed">
                                        Este texto se incluye como página aparte en el PDF de esta exportación.
                                        No se guarda en ningún lado — solo vive en el documento que se genere ahora.
                                    </p>
                                    <Textarea
                                        rows={10}
                                        placeholder="Escribí un resumen de la historia clínica del paciente…"
                                        value={resumenExportHCD}
                                        onChange={(e) => setResumenExportHCD(e.target.value)}
                                        className="min-h-[220px]"
                                    />
                                    <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-50">
                                        <Button variant="outline" size="sm" onClick={() => setIsExportResumenModalOpen(false)}>
                                            Cancelar
                                        </Button>
                                        <Button
                                            variant="outline"
                                            disabled={isExportingHCD}
                                            onClick={() => {
                                                setIsExportResumenModalOpen(false);
                                                handleExportFullHCD(null);
                                            }}
                                        >
                                            Generar sin resumen
                                        </Button>
                                        <Button
                                            variant="default"
                                            disabled={isExportingHCD || !resumenExportHCD.trim()}
                                            onClick={() => {
                                                setIsExportResumenModalOpen(false);
                                                handleExportFullHCD(resumenExportHCD);
                                            }}
                                        >
                                            Generar con resumen
                                        </Button>
                                    </div>
                                </div>
                            </Dialog>

                            {activeTab === "antecedentes" && (
                                <Antecedentes
                                    antecedentes={antecedentes}
                                    setAntecedentes={setAntecedentes}
                                    isReadOnly={isReadOnly}
                                    isEditingPersonales={isEditingPersonales}
                                    setIsEditingPersonales={setIsEditingPersonales}
                                    isEditingFamiliares={isEditingFamiliares}
                                    setIsEditingFamiliares={setIsEditingFamiliares}
                                    isEditingHabitos={isEditingHabitos}
                                    setIsEditingHabitos={setIsEditingHabitos}
                                    guardarAntecedentes={guardarAntecedentes}
                                />
                            )}

                            {activeTab === "consultas" && (
                                <ConsultasPrevias
                                    consultasVerTodas={consultasVerTodas}
                                    setConsultasVerTodas={setConsultasVerTodas}
                                    fetchConsultasPrevias={fetchConsultasPrevias}
                                    isLoadingConsultas={isLoadingConsultas}
                                    consultasPrevias={consultasPrevias}
                                    currentDoctorId={currentDoctorId}
                                    isHiddenByRestriction={isHiddenByRestriction}
                                    setUnrestrictModal={setUnrestrictModal}
                                    setRestrictModal={setRestrictModal}
                                    setRestrictReason={setRestrictReason}
                                    setSelectedConsultaFecha={setSelectedConsultaFecha}
                                    fetchConsultationDetail={fetchConsultationDetail}
                                    isConsultaDetailOpen={isConsultaDetailOpen}
                                    setIsConsultaDetailOpen={setIsConsultaDetailOpen}
                                    isLoadingDetail={isLoadingDetail}
                                    selectedConsultaDetail={selectedConsultaDetail}
                                    selectedConsultaFecha={selectedConsultaFecha}
                                    paciente={pacienteParaPdf}
                                    profile={profile}
                                    clinica={clinica}
                                    restrictModal={restrictModal}
                                    restrictReason={restrictReason}
                                    restrictLoading={restrictLoading}
                                    handleConfirmRestrict={handleConfirmRestrict}
                                    unrestrictModal={unrestrictModal}
                                    unrestrictLoading={unrestrictLoading}
                                    handleConfirmUnrestrict={handleConfirmUnrestrict}
                                />
                            )}

                            {activeTab === "medicacion" && (
                                <Medicacion
                                    isReadOnly={isReadOnly}
                                    isLoadingMedicacion={isLoadingMedicacion}
                                    medicacionActiva={medicacionActiva}
                                    medicacionHistorial={medicacionHistorial}
                                    setSelectedMedication={setSelectedMedication}
                                    isAddMedModalOpen={isAddMedModalOpen}
                                    setIsAddMedModalOpen={setIsAddMedModalOpen}
                                    handleSaveMedication={handleSaveMedication}
                                    medicationForm={medicationForm}
                                    setMedicationForm={setMedicationForm}
                                    isSuspendModalOpen={isSuspendModalOpen}
                                    setIsSuspendModalOpen={setIsSuspendModalOpen}
                                    selectedMedication={selectedMedication}
                                    suspendReason={suspendReason}
                                    setSuspendReason={setSuspendReason}
                                    handleSuspendMedication={handleSuspendMedication}
                                />
                            )}

                            {activeTab === "estudios" && (
                                <Suspense fallback={
                                    <div className="flex items-center justify-center h-full type-meta">Cargando vertical...</div>
                                }>
                                    <EstudiosResultados
                                        patientId={patientId}
                                        clinicId={profile?.clinic_id}
                                        doctorId={currentDoctorId}
                                    />
                                </Suspense>
                            )}

                            {activeTab === "documentos" && (
                                <Suspense fallback={
                                    <div className="flex items-center justify-center h-full type-meta">Cargando vertical...</div>
                                }>
                                    <Documentos
                                        patientId={patientId}
                                        clinicId={profile?.clinic_id}
                                        doctorId={currentDoctorId}
                                        informeMedicoPrefill={
                                            !isOrphan && (consultaActual.reason_for_visit || consultaActual.evolution_notes)
                                                ? [consultaActual.reason_for_visit, consultaActual.evolution_notes].filter(Boolean).join('\n\n')
                                                : ''
                                        }
                                    />
                                </Suspense>
                            )}

                            {verticalTab && activeTab === verticalTab.id && (
                                <Suspense fallback={
                                    <div className="flex items-center justify-center h-full type-meta">Cargando vertical...</div>
                                }>
                                    <VerticalTabComponent
                                        patientId={patientId}
                                        clinicId={profile?.clinic_id}
                                        doctorId={currentDoctorId}
                                        readOnly={!isOwnVertical}
                                        canSaveConsulta={!isReadOnly}
                                        draft={nutritionDraft}
                                        onDraftChange={setNutritionDraft}
                                    />
                                </Suspense>
                            )}

                            {!["evolucion", "antecedentes", "consultas", "medicacion", "estudios", "documentos", ...(verticalTab ? [verticalTab.id] : [])].includes(activeTab) && (
                                <div className="flex flex-col items-center justify-center h-full text-slate-300">
                                    <Activity size={48} className="mb-4 opacity-20" />
                                    <p className="text-sm font-bold uppercase tracking-wider opacity-40 text-center">Sección en desarrollo: {TABS.find(t => t.id === activeTab)?.label}</p>
                                </div>
                            )}
                        </main>
                    </div>
                </div>
            </div>

            {/* Historial Vitals Modal */}
            <Dialog
                open={isHistorialOpen}
                onClose={() => setIsHistorialOpen(false)}
                title="Historial de signos vitales"
                maxWidth="max-w-4xl"
            >
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className="border-b border-slate-100">
                                <th className="pb-4 type-label text-center">Fecha</th>
                                <th className="pb-4 type-label text-center">Médico</th>
                                <th className="pb-4 type-label text-center">Altura</th>
                                <th className="pb-4 type-label text-center">P. Art.</th>
                                <th className="pb-4 type-label text-center">Frec. Cardíaca</th>
                                <th className="pb-4 type-label text-center">Peso</th>
                                <th className="pb-4 type-label text-center">Temp.</th>
                                <th className="pb-4 type-label text-center">Sat. O2</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {historialVitals.map((row, i) => {
                                // F-HCD-VERT.2f (D-A opción 1): si la consulta tiene medición de
                                // nutrición vinculada, Altura/Peso salen de ahí (no del núcleo).
                                const nutricion = historialNutrition[row.id]?.[0];
                                return (
                                    <tr key={i} className="group hover:bg-slate-50 transition-colors">
                                        <td className="py-4 text-slate-700 font-bold text-center">{formatDateTime(row.created_at, { withTime: false })}</td>
                                        <td className="py-4 text-slate-500 font-medium text-center">{row.doctors?.profile?.full_name || "Sistema"}</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{nutricion ? Number(nutricion.talla_cm).toFixed(1) : (row.height || '-')} cm</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{row.blood_pressure || '-'}</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{row.heart_rate ? `${row.heart_rate} lpm` : '-'}</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{nutricion ? Number(nutricion.peso_kg).toFixed(1) : row.weight} kg</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{row.temperature ? `${row.temperature} °C` : '-'}</td>
                                        <td className="py-4 text-slate-700 font-bold text-center">{row.oxygen_saturation ? `${row.oxygen_saturation}%` : '-'}</td>
                                    </tr>
                                );
                            })}
                            {historialVitals.length === 0 && (
                                <tr>
                                    <td colSpan={8} className="py-10 text-center text-slate-400 font-medium">No hay registros de signos vitales.</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                <div className="mt-8 flex items-center justify-end gap-3">
                    {!vitalsVerTodas && historialVitals.length >= 10 && (
                        <Button variant="outline" size="sm" onClick={() => { setVitalsVerTodas(true); fetchHistorialVitals(true); }}>Ver todas</Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setIsHistorialOpen(false)}>Cerrar</Button>
                </div>
            </Dialog>
        </>
    );
}

export default HistoriaClinica;

function VitalItem({ icon: Icon, label, value }) {
    return (
        <div className="flex items-center gap-2 p-2 rounded-lg border border-slate-100 bg-white/50 shadow-sm hover:shadow-md transition-all group overflow-hidden">
            <div className="w-8 h-8 rounded-full bg-slate-50 flex items-center justify-center text-slate-400 group-hover:bg-sky-50 group-hover:text-sky-500 transition-colors shrink-0">
                <Icon size={14} />
            </div>
            <div className="min-w-0 flex flex-col justify-center">
                <span className="type-meta leading-none mb-1 truncate">{label}</span>
                <span className="text-xs font-bold text-slate-800 leading-none truncate">{value || '--'}</span>
            </div>
        </div>
    );
}

