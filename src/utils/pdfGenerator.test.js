import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateConsultationPDF, generateClinicalDocumentPDF, generateFullHCDPDF } from './pdfGenerator';
import { logAuditEvent } from '../lib/audit';
import { jsPDF } from 'jspdf';

// F-HCD-EXPORT.2: generateFullHCDPDF hace múltiples doc.addPage() (portada →
// resumen opcional → contenido clínico) y después consulta doc.getNumberOfPages()/
// doc.setPage() para el loop del footer — pageCount mantiene ambos mocks
// consistentes entre sí. Se resetea en el beforeEach de nivel de módulo abajo.
let pageCount = 1;

// Mock jsPDF instance methods
const mockInstance = {
    setDrawColor: vi.fn(),
    setLineWidth: vi.fn(),
    circle: vi.fn(),
    setFont: vi.fn(),
    setFontSize: vi.fn(),
    text: vi.fn(),
    line: vi.fn(),
    rect: vi.fn(),
    setTextColor: vi.fn(),
    splitTextToSize: vi.fn().mockReturnValue(['line1', 'line2']),
    addPage: vi.fn(() => { pageCount += 1; }),
    getNumberOfPages: vi.fn(() => pageCount),
    setPage: vi.fn(),
    getTextWidth: vi.fn().mockReturnValue(50),
    setLineDashPattern: vi.fn(),
    save: vi.fn(),
    internal: {
        pageSize: {
            width: 210,
            height: 297
        }
    }
};

vi.mock('jspdf', () => {
    return {
        jsPDF: vi.fn().mockImplementation(function() {
            return mockInstance;
        })
    };
});

vi.mock('jspdf-autotable', () => ({
    default: vi.fn().mockImplementation((doc) => {
        doc.lastAutoTable = { finalY: 150 };
    })
}));

// Mock audit log
vi.mock('../lib/audit', () => ({
    logAuditEvent: vi.fn().mockResolvedValue({ data: null, error: null })
}));

beforeEach(() => {
    pageCount = 1;
});

describe('pdfGenerator', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('smoke test: generateConsultationPDF exists', () => {
        expect(typeof generateConsultationPDF).toBe('function');
    });

    it('calls jsPDF and saves the file', async () => {
        const mockData = {
            paciente: { full_name: 'Juan Perez', dni: '12345678', birth_date: '1990-01-01', id: 'patient-123' },
            consulta: { id: 'consult-456', reason_for_visit: 'Dolor de cabeza', evolution_notes: 'Mejora con reposo', created_at: new Date().toISOString() },
            medico: { full_name: 'Dr. House' },
            clinica: { name: 'Princeton Plainsboro' },
            clinicId: 'clinic-789'
        };

        await generateConsultationPDF(mockData);

        expect(jsPDF).toHaveBeenCalled();
        expect(mockInstance.save).toHaveBeenCalled();
        expect(mockInstance.save.mock.calls[0][0]).toContain('Consulta_12345678');
    });

    it('logs an audit event after generation', async () => {
        const mockData = {
            paciente: { full_name: 'Juan Perez', dni: '12345678', id: 'patient-123' },
            consulta: { id: 'consult-456', appointment_id: 'appt-789' },
            medico: { full_name: 'Dr. House' },
            clinica: { name: 'Princeton Plainsboro' },
            clinicId: 'clinic-789'
        };

        await generateConsultationPDF(mockData);

        expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
            clinic_id: 'clinic-789',
            action: 'EXPORT',
            target_table: 'consultations',
            target_id: 'consult-456',
            metadata: expect.objectContaining({
                patient_id: 'patient-123',
                appointment_id: 'appt-789'
            })
        }));
    });

    it('handles missing data gracefully', async () => {
        const mockData = {
            paciente: null,
            consulta: null,
            medico: null,
            clinica: null,
            clinicId: 'clinic-789'
        };

        await expect(generateConsultationPDF(mockData)).resolves.not.toThrow();
        expect(mockInstance.save).toHaveBeenCalled();
    });

    it('keeps the original signature footer untouched (F-HCD-EXPORT.2 only redesigned the full-HCD-export footer, variant "hcd-full")', async () => {
        await generateConsultationPDF({
            paciente: { full_name: 'Juan Perez', dni: '12345678', id: 'patient-123' },
            consulta: { id: 'consult-456' },
            medico: { full_name: 'Dr. House', license_number: '123' },
            clinica: { name: 'Princeton Plainsboro' },
            clinicId: 'clinic-789',
        });

        const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
        expect(textCalls.some((v) => typeof v === 'string' && v.startsWith('Generado por NovaProc Turnos'))).toBe(true);
        expect(textCalls).toContain('Sello y Firma · M.P. 123');
    });
});

describe('generateClinicalDocumentPDF', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const baseParams = {
        paciente: { full_name: 'Juan Perez', dni: '12345678', birth_date: '1990-01-01', id: 'patient-123' },
        clinica: { name: 'Princeton Plainsboro' },
        clinicId: 'clinic-789',
    };

    it('smoke test: generateClinicalDocumentPDF exists', () => {
        expect(typeof generateClinicalDocumentPDF).toBe('function');
    });

    it('renders each of the 5 document types and saves a file without throwing', async () => {
        const documentsByType = {
            REPOSO: {
                id: 'doc-1', document_type: 'REPOSO', firmante: 'Dr. House', matricula: '123',
                form_data: { diagnostico: 'Gripe', dias_reposo: 3, fecha_desde: '2026-07-20', fecha_hasta: '2026-07-23', observaciones: 'Reposo relativo' },
            },
            APTITUD_FISICA: {
                id: 'doc-2', document_type: 'APTITUD_FISICA', firmante: 'Dr. House', matricula: '123',
                form_data: { actividad_destino: 'Fútbol escolar', apto: true, salvedades: '', observaciones: '' },
            },
            CONSTANCIA_ATENCION: {
                id: 'doc-3', document_type: 'CONSTANCIA_ATENCION', firmante: 'Dr. House', matricula: '123',
                form_data: { fecha_atencion: '2026-07-21', hora_atencion: '10:30', observaciones: '' },
            },
            INTERCONSULTA: {
                id: 'doc-4', document_type: 'INTERCONSULTA', firmante: 'Dr. House', matricula: '123',
                form_data: { especialidad_destino: 'Cardiología', motivo: 'Soplo', urgencia: 'PRIORITARIA', resumen_clinico: 'Paciente con soplo sistólico' },
            },
            INFORME_MEDICO: {
                id: 'doc-5', document_type: 'INFORME_MEDICO', firmante: 'Dr. House', matricula: '123',
                form_data: { contenido: 'Informe de consulta puntual' },
            },
        };

        for (const documento of Object.values(documentsByType)) {
            await expect(generateClinicalDocumentPDF({ ...baseParams, documento })).resolves.not.toThrow();
        }
        expect(mockInstance.save).toHaveBeenCalledTimes(5);
    });

    it('includes the document type in the saved filename', async () => {
        await generateClinicalDocumentPDF({
            ...baseParams,
            documento: { id: 'doc-1', document_type: 'REPOSO', form_data: { diagnostico: 'Gripe', dias_reposo: 3, fecha_desde: '2026-07-20', fecha_hasta: '2026-07-23' } },
        });

        expect(mockInstance.save.mock.calls[0][0]).toContain('REPOSO');
        expect(mockInstance.save.mock.calls[0][0]).toContain('12345678');
    });

    it('logs an EXPORT audit event scoped to clinical_documents with IDs-only metadata', async () => {
        await generateClinicalDocumentPDF({
            ...baseParams,
            documento: { id: 'doc-1', document_type: 'REPOSO', form_data: { diagnostico: 'Gripe', dias_reposo: 3, fecha_desde: '2026-07-20', fecha_hasta: '2026-07-23' } },
        });

        expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
            clinic_id: 'clinic-789',
            action: 'EXPORT',
            target_table: 'clinical_documents',
            target_id: 'doc-1',
            metadata: {
                patient_id: 'patient-123',
                document_id: 'doc-1',
                document_type: 'REPOSO',
            },
        }));
    });

    it('renders an ANULADO banner for annulled documents but still saves the PDF', async () => {
        await expect(generateClinicalDocumentPDF({
            ...baseParams,
            documento: {
                id: 'doc-1', document_type: 'REPOSO', annulled_at: '2026-07-22T10:00:00Z',
                form_data: { diagnostico: 'Gripe', dias_reposo: 3, fecha_desde: '2026-07-20', fecha_hasta: '2026-07-23' },
            },
        })).resolves.not.toThrow();

        const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
        expect(textCalls.some((value) => typeof value === 'string' && value.includes('ANULADO'))).toBe(true);
        expect(mockInstance.save).toHaveBeenCalled();
    });

    it('uses the document author (documento.firmante) as the footer signer, not an override medico', async () => {
        await generateClinicalDocumentPDF({
            ...baseParams,
            documento: {
                id: 'doc-1', document_type: 'REPOSO', firmante: 'Dr. Original', matricula: '999',
                form_data: { diagnostico: 'Gripe', dias_reposo: 3, fecha_desde: '2026-07-20', fecha_hasta: '2026-07-23' },
            },
        });

        const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
        expect(textCalls).toContain('Dr. Original');
    });

    it('handles missing/null documento gracefully', async () => {
        await expect(generateClinicalDocumentPDF({ ...baseParams, documento: null })).resolves.not.toThrow();
        expect(mockInstance.save).toHaveBeenCalled();
    });
});

describe('generateFullHCDPDF', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const emptyData = {
        backgrounds: null,
        consultations: [],
        restrictedPlaceholders: [],
        medications: [],
        nutrition: [],
        studies: [],
        documents: [],
        recordCounts: {},
    };

    const baseParams = {
        clinica: { name: 'Princeton Plainsboro' },
        paciente: { full_name: 'Juan Perez', dni: '12345678', birth_date: '1990-01-01', nhc: 'NHC-1', obra_social: 'OSDE' },
        data: emptyData,
        emitidoPor: { full_name: 'Dr. House', role: 'MEDICO', license_number: '123' },
    };

    it('smoke test: generateFullHCDPDF exists', () => {
        expect(typeof generateFullHCDPDF).toBe('function');
    });

    it('draws a dedicated cover page (clinic name, title, patient block) before any clinical content', async () => {
        await generateFullHCDPDF(baseParams);

        const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
        expect(textCalls).toContain('Princeton Plainsboro');
        expect(textCalls).toContain('Juan Perez');
        expect(mockInstance.splitTextToSize).toHaveBeenCalledWith(
            'Copia Completa de Historia Clínica Digital',
            expect.any(Number)
        );
    });

    it('saves the file with the patient NHC in the filename', async () => {
        await generateFullHCDPDF(baseParams);
        expect(mockInstance.save.mock.calls[0][0]).toContain('NHC-1');
    });

    it('does not call logAuditEvent — the caller (HistoriaClinica.jsx) fires the HCD_FULL_EXPORT event after this returns', async () => {
        await generateFullHCDPDF(baseParams);
        expect(logAuditEvent).not.toHaveBeenCalled();
    });

    it('handles missing/null paciente, clinica and data gracefully', async () => {
        await expect(
            generateFullHCDPDF({ clinica: null, paciente: null, data: null, emitidoPor: null })
        ).resolves.not.toThrow();
        expect(mockInstance.save).toHaveBeenCalled();
    });

    describe('footer redesign (variant "hcd-full", exclusive to this generator)', () => {
        it('renders the matrícula on its own line and drops the "Generado por..." line', async () => {
            await generateFullHCDPDF(baseParams);

            const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
            expect(textCalls).toContain('Sello y Firma');
            expect(textCalls).toContain('M.P. 123');
            expect(textCalls).not.toContain('Sello y Firma · M.P. 123');
            expect(textCalls.some((v) => typeof v === 'string' && v.startsWith('Generado por NovaProc Turnos'))).toBe(false);
        });

        it('omits the matrícula line without leaving a gap when license_number is missing', async () => {
            await generateFullHCDPDF({
                ...baseParams,
                emitidoPor: { full_name: 'Dr. House', role: 'MEDICO' },
            });

            const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
            expect(textCalls).toContain('Sello y Firma');
            expect(textCalls.some((v) => typeof v === 'string' && v.startsWith('M.P.'))).toBe(false);
        });
    });

    describe('resumen del profesional (modal opcional, nunca persiste)', () => {
        it('adds only the cover page before clinical content when no resumen is given', async () => {
            await generateFullHCDPDF(baseParams);

            expect(mockInstance.addPage).toHaveBeenCalledTimes(1);
            expect(mockInstance.getNumberOfPages()).toBe(2);

            const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
            expect(textCalls).not.toContain('RESUMEN');
        });

        it('adds a dedicated resumen page with the firmante signature when resumen is given', async () => {
            await generateFullHCDPDF({
                ...baseParams,
                resumen: 'Paciente estable, sin cambios relevantes en el período evaluado.',
            });

            expect(mockInstance.addPage).toHaveBeenCalledTimes(2);
            expect(mockInstance.getNumberOfPages()).toBe(3);

            const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
            expect(textCalls).toContain('RESUMEN');
        });

        it('skips the resumen page entirely for a blank/whitespace-only resumen', async () => {
            await generateFullHCDPDF({ ...baseParams, resumen: '   ' });

            expect(mockInstance.addPage).toHaveBeenCalledTimes(1);
            const textCalls = mockInstance.text.mock.calls.map((call) => call[0]);
            expect(textCalls).not.toContain('RESUMEN');
        });
    });
});
