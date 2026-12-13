import { logAuditEvent } from '../lib/audit';
import { formatDate, formatDateTime, formatDateLocal, isVitalRegistered } from '../lib/utils';
import { DOCUMENT_TYPE_LABELS } from '../schemas/clinicalDocuments.js';

// F-HCD-VERT.2e: mismo set InBody opcional que TabNutricion.jsx/ConsultasPrevias.jsx —
// se duplica acá (no se comparte) porque son puntos de render independientes.
const NUTRITION_OPTIONAL_FIELDS = [
    { key: 'masa_muscular_kg', label: 'Masa muscular', unit: 'kg' },
    { key: 'masa_grasa_kg', label: 'Masa grasa', unit: 'kg' },
    { key: 'grasa_corporal_pct', label: 'Grasa corporal', unit: '%' },
    { key: 'circ_cintura_cm', label: 'Circ. cintura', unit: 'cm' },
    { key: 'circ_cadera_cm', label: 'Circ. cadera', unit: 'cm' },
    { key: 'circ_brazo_cm', label: 'Circ. brazo', unit: 'cm' },
];

function calculateAge(birthday) {
    if (!birthday) return '-';
    const ageDifMs = Date.now() - new Date(birthday).getTime();
    const ageDate = new Date(ageDifMs);
    return Math.abs(ageDate.getUTCFullYear() - 1970);
}

function drawLine(doc, { margin, pageWidth, y }) {
    doc.setDrawColor(200, 200, 200);
    doc.setLineWidth(0.1);
    doc.line(margin, y, pageWidth - margin, y);
}

// Salto de página si currentY invade la zona del footer (fijo en y=270).
function ensurePageSpace(doc, currentY, margin, threshold = 250) {
    if (currentY > threshold) {
        doc.addPage();
        return margin;
    }
    return currentY;
}

/**
 * Crea el documento jsPDF e imprime el membrete: logo mock + nombre real de la
 * clínica + subtítulo + fecha de emisión + línea separadora.
 * Dueña de la inicialización de jsPDF (márgenes/pageWidth) para que ambos
 * generadores arranquen desde el mismo punto.
 */
async function drawClinicHeader({ clinicaNombre, subtitle }) {
    // jsPDF se carga on-demand: ~core jspdf queda fuera del chunk inicial y
    // solo se descarga al exportar un PDF (dynamic import dentro de la función,
    // nunca estático — regla INEFFECTIVE_DYNAMIC_IMPORT).
    const { jsPDF } = await import('jspdf');

    const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
    });

    const margin = 20;
    const pageWidth = doc.internal.pageSize.width;
    let currentY = margin;

    // Mock Logo (iniciales fijas — sin carga de logo_url real, ver AUDIT-F-LAB-ORDERS)
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.5);
    doc.circle(margin + 5, currentY + 5, 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('NP', margin + 2.5, currentY + 8.5);

    // Clinic Info
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(clinicaNombre || 'NovaProc Turnos', margin + 15, currentY + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(subtitle, margin + 15, currentY + 11);

    const dateStr = formatDateTime(new Date());
    doc.text(`Fecha de emisión: ${dateStr}`, pageWidth - margin, currentY + 6, { align: 'right' });

    currentY += 20;
    drawLine(doc, { margin, pageWidth, y: currentY });
    currentY += 10;

    return { doc, margin, pageWidth, currentY, dateStr };
}

/**
 * Bloque "DATOS DEL PACIENTE": tabla (nombre/DNI, fecha nac./edad, NHC/cobertura)
 * vía autoTable + línea separadora. 100% genérico entre consulta y orden de lab.
 */
async function drawPatientTable(doc, { margin, pageWidth, currentY, paciente, showNhc = true }) {
    const { default: autoTable } = await import('jspdf-autotable');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text('DATOS DEL PACIENTE', margin, currentY);
    let y = currentY + 5;

    const patientTable = [
        ['Nombre:', paciente?.full_name || '-', 'DNI:', paciente?.dni || '-'],
        ['Fecha Nac.:', paciente?.birth_date ? formatDate(paciente.birth_date) : '-', 'Edad:', `${calculateAge(paciente?.birth_date)} años`],
        showNhc
            ? ['NHC:', paciente?.nhc || '-', 'Cobertura:', paciente?.obra_social || '-']
            : ['Cobertura:', paciente?.obra_social || '-', '', ''],
    ];

    autoTable(doc, {
        startY: y,
        body: patientTable,
        theme: 'plain',
        styles: { fontSize: 9, cellPadding: 2, textColor: [50, 50, 50] },
        columnStyles: {
            0: { fontStyle: 'bold', width: 25 },
            1: { width: 60 },
            2: { fontStyle: 'bold', width: 20 },
            3: { width: 50 }
        },
        margin: { left: margin }
    });

    y = doc.lastAutoTable.finalY + 10;
    drawLine(doc, { margin, pageWidth, y });
    y += 10;

    return y;
}

/**
 * Línea punteada + nombre del firmante + "Sello y Firma" (+ matrícula si está)
 * — bloque común a ambos PDFs, el médico/profesional firma y sella a mano, no
 * hay firma digital. Debajo de la firma, el bloque inferior depende de
 * `variant`:
 * - 'hcd' (default, PDF de consulta — retrocompatible con el footer de
 *   siempre): disclaimer de confidencialidad de historia clínica +
 *   "Generado por NovaProc Turnos - {dateStr}".
 * - 'orden' (PDF de orden de laboratorio, D14-B): un pie neutro de una línea
 *   (`footerLine`) — la orden es un pedido en blanco para el laboratorio, no
 *   un registro clínico, así que NO lleva el disclaimer de HCD.
 * - 'hcd-full' (F-HCD-EXPORT.2, exclusivo de generateFullHCDPDF): mismo
 *   espíritu que 'hcd' pero con matrícula en línea propia (se omite sin dejar
 *   hueco si no hay), más aire antes del texto legal y sin la línea
 *   "Generado por...". Variant separado a propósito — 'hcd' también lo usa
 *   generateConsultationPDF y ese footer no debe cambiar.
 */
function drawSignatureFooter(doc, { margin, pageWidth, firmante, matricula, dateStr, variant = 'hcd', footerLine }) {
    const footerY = 270;
    doc.setDrawColor(150, 150, 150);
    doc.setLineDashPattern([1, 1], 0);

    if (variant === 'hcd-full') {
        doc.line(pageWidth - margin - 60, footerY - 15, pageWidth - margin, footerY - 15);
        doc.setLineDashPattern([], 0);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text(firmante || 'Firma del Profesional', pageWidth - margin - 30, footerY - 10, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        let selloY = footerY - 5;
        if (matricula) {
            doc.text(`M.P. ${matricula}`, pageWidth - margin - 30, footerY - 6, { align: 'center' });
            selloY = footerY - 2;
        }
        doc.text('Sello y Firma', pageWidth - margin - 30, selloY, { align: 'center' });

        doc.setFontSize(7);
        doc.setTextColor(150, 150, 150);
        const disclaimer = 'Este documento es un registro oficial de la historia clínica digital del paciente. Su contenido es confidencial y está protegido por las leyes de protección de datos personales de salud.';
        doc.text(disclaimer, margin, footerY + 8, { maxWidth: pageWidth - margin * 2 });
        return;
    }

    doc.line(pageWidth - margin - 60, footerY - 10, pageWidth - margin, footerY - 10);
    doc.setLineDashPattern([], 0); // Reset

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(firmante || 'Firma del Profesional', pageWidth - margin - 30, footerY - 5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(
        matricula ? `Sello y Firma · M.P. ${matricula}` : 'Sello y Firma',
        pageWidth - margin - 30,
        footerY - 2,
        { align: 'center' }
    );

    doc.setFontSize(7);
    doc.setTextColor(150, 150, 150);
    if (variant === 'orden') {
        doc.text(footerLine || '', margin, footerY, { maxWidth: pageWidth - margin * 2 });
    } else {
        const disclaimer = 'Este documento es un registro oficial de la historia clínica digital del paciente. Su contenido es confidencial y está protegido por las leyes de protección de datos personales de salud.';
        doc.text(disclaimer, margin, footerY, { maxWidth: pageWidth - margin * 2 });
        doc.text(`Generado por NovaProc Turnos - ${dateStr}`, margin, footerY + 5);
    }
}

/**
 * Generates a minimalist, linear PDF for a medical consultation.
 *
 * @param {Object} params
 * @param {Object} params.paciente - Patient data (full_name, dni, birth_date, nhc, etc.)
 * @param {Object} params.consulta - Consultation data (reason_for_visit, evolution_notes, vitals, etc.)
 * @param {Object} params.medico - Doctor data (full_name, license/matrícula)
 * @param {Object} params.clinica - Clinic data (name, address, logo placeholder)
 * @param {string} params.clinicId - For audit logging
 * @param {Array} [params.nutricion] - Mediciones de nutrition_measurements atadas a esta consulta (consultation_id), si existen
 */
export const generateConsultationPDF = async ({ paciente, consulta, medico, clinica, clinicId, nutricion }) => {
    const { doc, margin, pageWidth, currentY: y0, dateStr } = await drawClinicHeader({
        clinicaNombre: clinica?.name,
        subtitle: 'Protocolo de Consulta Médica Digital',
    });
    let currentY = y0;

    currentY = await drawPatientTable(doc, { margin, pageWidth, currentY, paciente });

    // --- CONSULTATION INFO ---
    const { default: autoTable } = await import('jspdf-autotable');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text('DETALLE DE LA CONSULTA', margin, currentY);
    currentY += 5;

    const consultInfo = [
        ['Fecha:', consulta?.appointment_date ? formatDate(consulta.appointment_date) : formatDateTime(consulta?.created_at || new Date(), { withTime: false }), 'Profesional:', medico?.full_name || '-']
    ];

    autoTable(doc, {
        startY: currentY,
        body: consultInfo,
        theme: 'plain',
        styles: { fontSize: 9, cellPadding: 2, textColor: [50, 50, 50] },
        columnStyles: {
            0: { fontStyle: 'bold', width: 25 },
            1: { width: 60 },
            2: { fontStyle: 'bold', width: 25 },
            3: { width: 60 }
        },
        margin: { left: margin }
    });

    currentY = doc.lastAutoTable.finalY + 5;

    // --- VITAL SIGNS ---
    // D-A opción 1: presión/F.C./temp/sat. no tienen equivalente en nutrición, se
    // conservan siempre del núcleo. Peso/talla/IMC los aporta nutrición cuando
    // existe una medición atada a esta consulta (más confiable: numeric validado
    // vs. text libre del núcleo) — ver docs/audits/AUDIT-F-HCD-VERT-vitales-origen.md.
    const medicionPrincipal = nutricion?.[0];
    const vitalsData = [
        ['Altura', 'Peso', 'IMC', 'Presión', 'F.C.', 'Temp.', 'Sat. O2'],
        [
            medicionPrincipal ? `${Number(medicionPrincipal.talla_cm).toFixed(1)} cm` : (consulta?.height ? `${consulta.height} cm` : '-'),
            medicionPrincipal ? `${Number(medicionPrincipal.peso_kg).toFixed(1)} kg` : (consulta?.weight ? `${consulta.weight} kg` : '-'),
            medicionPrincipal ? Number(medicionPrincipal.imc).toFixed(1) : (consulta?.bmi || '-'),
            consulta?.blood_pressure || '-',
            consulta?.heart_rate ? `${consulta.heart_rate} lpm` : '-',
            consulta?.temperature ? `${consulta.temperature} °C` : '-',
            consulta?.oxygen_saturation ? `${consulta.oxygen_saturation}%` : '-'
        ]
    ];

    autoTable(doc, {
        startY: currentY,
        head: [vitalsData[0]],
        body: [vitalsData[1]],
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2, halign: 'center' },
        headStyles: { fillColor: [245, 245, 245], textColor: [100, 100, 100], lineWidth: 0.1 },
        margin: { left: margin }
    });

    currentY = doc.lastAutoTable.finalY + 10;

    // --- NUTRICIÓN (F-HCD-VERT.2e / .2e-fix) ---
    // Bloque se SUMA (no reemplaza) al de signos vitales, que ya conserva peso/talla/IMC
    // (aportados por nutrición) UNA sola vez (ver bloque anterior). Acá solo van los campos
    // SIN equivalente en el núcleo: set InBody opcional + notas. Si una medición no tiene
    // ninguno de esos campos extra, no genera ninguna salida (nada de filas vacías ni bloque
    // "NUTRICIÓN" sin contenido).
    const medicionesConExtra = (nutricion || []).filter((m) => {
        const tieneCampoOpcional = NUTRITION_OPTIONAL_FIELDS.some((f) => isVitalRegistered(m[f.key]));
        return tieneCampoOpcional || isVitalRegistered(m.notas);
    });

    if (medicionesConExtra.length > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(0, 0, 0);
        doc.text('NUTRICIÓN', margin, currentY);
        currentY += 5;

        medicionesConExtra.forEach((m) => {
            const camposOpcionales = NUTRITION_OPTIONAL_FIELDS.filter((f) => isVitalRegistered(m[f.key]));

            if (camposOpcionales.length > 0) {
                autoTable(doc, {
                    startY: currentY,
                    head: [camposOpcionales.map((f) => f.label)],
                    body: [camposOpcionales.map((f) => `${m[f.key]} ${f.unit}`)],
                    theme: 'grid',
                    styles: { fontSize: 8, cellPadding: 2, halign: 'center' },
                    headStyles: { fillColor: [245, 245, 245], textColor: [100, 100, 100], lineWidth: 0.1 },
                    margin: { left: margin }
                });

                currentY = doc.lastAutoTable.finalY + 3;
            }

            if (m.notas) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(100, 100, 100);
                const notasLines = doc.splitTextToSize(`Notas: ${m.notas}`, pageWidth - margin * 2);
                doc.text(notasLines, margin, currentY);
                currentY += (notasLines.length * 4) + 3;
            }
        });

        currentY += 5;
    }

    // --- NOTES ---
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('MOTIVO DE CONSULTA', margin, currentY);
    currentY += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const reasonLines = doc.splitTextToSize(consulta?.reason_for_visit || 'No registrado', pageWidth - margin * 2);
    doc.text(reasonLines, margin, currentY);
    currentY += (reasonLines.length * 5) + 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('EVOLUCIÓN Y EXAMEN FÍSICO', margin, currentY);
    currentY += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const evolutionLines = doc.splitTextToSize(consulta?.evolution_notes || 'No registrado', pageWidth - margin * 2);
    doc.text(evolutionLines, margin, currentY);

    currentY += (evolutionLines.length * 5) + 20;

    currentY = ensurePageSpace(doc, currentY, margin);

    // --- SIGNATURE & FOOTER ---
    drawSignatureFooter(doc, { margin, pageWidth, firmante: medico?.full_name, matricula: medico?.license_number, dateStr });

    // Save PDF
    const filename = `Consulta_${paciente?.dni || 'SinDNI'}_${new Date().toISOString().split('T')[0]}.pdf`;
    doc.save(filename);

    // Audit Log
    if (clinicId && consulta?.id) {
        logAuditEvent({
            clinic_id: clinicId,
            action: 'EXPORT',
            target_table: 'consultations',
            target_id: consulta.id,
            metadata: {
                patient_id: paciente?.id,
                appointment_id: consulta?.appointment_id
            }
        });
    }
};

// Ancho de página reservado para drawSignatureFooter (arranca en footerY-10=260,
// hasta footerY+5=275). Mismo umbral conservador que el default de ensurePageSpace.
const FOOTER_ZONE_Y = 250;
const DET_ROW_HEIGHT = 7;
const DET_COL_GAP = 10;

// Trunca con ellipsis si el nombre de la determinación no entra en el ancho de
// columna (ej. "PTOG - Curva de glucemia (P75)") — nunca pisa la columna vecina.
function truncateToWidth(doc, text, maxWidth) {
    if (doc.getTextWidth(text) <= maxWidth) return text;
    const ELLIPSIS = '…';
    let truncated = text;
    while (truncated.length > 1 && doc.getTextWidth(truncated + ELLIPSIS) > maxWidth) {
        truncated = truncated.slice(0, -1);
    }
    return truncated + ELLIPSIS;
}

/**
 * Lista de determinaciones (recuadro/checkbox + nombre, sin valores) en 2
 * columnas. Estrategia: columna izquierda de arriba hacia abajo hasta el
 * límite útil de la página (reservando FOOTER_ZONE_Y), después la derecha —
 * con eso el corte de página siempre cae en una grilla completa (rowsPerPage
 * por columna). Pagina con addPage() cuando faltan ítems, repitiendo el
 * título con "(cont.)" en cada página nueva; el título se dibuja siempre,
 * incluso con 0 ítems, para no perder la sección.
 */
function drawDeterminationsList(doc, { margin, pageWidth, currentY, items }) {
    const colWidth = (pageWidth - margin * 2 - DET_COL_GAP) / 2;
    const textMaxWidth = colWidth - 8;

    let index = 0;
    let pageNum = 0;

    while (index < items.length || pageNum === 0) {
        if (pageNum > 0) {
            doc.addPage();
            currentY = margin;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(0, 0, 0);
        doc.text(pageNum === 0 ? 'DETERMINACIONES SOLICITADAS' : 'DETERMINACIONES SOLICITADAS (cont.)', margin, currentY);
        currentY += 8;

        // rowsPerPage se calcula contra el alto útil REAL de esta página (no un
        // número fijo): lo que queda entre currentY y la zona reservada al footer.
        const rowsPerPage = Math.max(1, Math.floor((FOOTER_ZONE_Y - currentY) / DET_ROW_HEIGHT));
        const pageItems = items.slice(index, index + rowsPerPage * 2);
        const leftCount = Math.min(pageItems.length, rowsPerPage);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(30, 30, 30);
        doc.setDrawColor(80, 80, 80);
        doc.setLineWidth(0.3);

        pageItems.forEach((item, i) => {
            const col = i < leftCount ? 0 : 1;
            const row = i < leftCount ? i : i - leftCount;
            const x = margin + col * (colWidth + DET_COL_GAP);
            const y = currentY + row * DET_ROW_HEIGHT;
            doc.rect(x, y - 3.2, 4, 4);
            doc.text(truncateToWidth(doc, item?.nombre || '-', textMaxWidth), x + 8, y);
        });

        index += pageItems.length;
        pageNum += 1;
    }
}

/**
 * Generates the printable request slip for a lab order (INTERNA): clinic
 * letterhead + patient data + list of requested determinations (no values —
 * this is the request, not the results) + requesting doctor + signature
 * block. The doctor signs and stamps by hand, no digital signature.
 *
 * @param {Object} params
 * @param {Object} params.paciente - Patient data (full_name, dni, birth_date, nhc, etc.)
 * @param {Object} params.orden - Lab order detail (study_date, solicitante, matricula, items[])
 * @param {Object} params.clinica - Clinic data (name)
 * @param {string} params.clinicId - For audit logging
 */
export const generateLabOrderPDF = async ({ paciente, orden, clinica, clinicId }) => {
    const { doc, margin, pageWidth, currentY: y0, dateStr } = await drawClinicHeader({
        clinicaNombre: clinica?.name,
        subtitle: 'Orden de Laboratorio',
    });
    let currentY = y0;

    currentY = await drawPatientTable(doc, { margin, pageWidth, currentY, paciente });

    // --- TÍTULO ---
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    doc.text('ORDEN DE LABORATORIO', pageWidth / 2, currentY, { align: 'center' });
    currentY += 10;

    // --- FECHA DE LA ORDEN + SOLICITANTE ---
    const fechaOrdenTexto = orden?.study_date ? formatDate(orden.study_date) : '-';
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(50, 50, 50);
    doc.text(`Fecha: ${fechaOrdenTexto}`, margin, currentY);
    const solicitanteTexto = orden?.solicitante
        ? `Solicitante: ${orden.solicitante}${orden.matricula ? ` (M.P. ${orden.matricula})` : ''}`
        : 'Solicitante: -';
    doc.text(solicitanteTexto, pageWidth - margin, currentY, { align: 'right' });
    currentY += 10;

    // --- DETERMINACIONES (con checkbox, sin valores — es el pedido, no el resultado) ---
    // 2 columnas, pagina sola si no entran; ver drawDeterminationsList.
    drawDeterminationsList(doc, { margin, pageWidth, currentY, items: orden?.items || [] });

    // --- SIGNATURE & FOOTER (en TODAS las páginas generadas, no solo la última) ---
    // D14-B: pie neutro propio (sin disclaimer de HCD — esto es un pedido en
    // blanco para el laboratorio, no un registro clínico).
    const footerLine = `Orden de laboratorio · ${clinica?.name || 'NovaProc Turnos'} · ${fechaOrdenTexto}`;
    const totalPages = doc.getNumberOfPages();
    for (let page = 1; page <= totalPages; page++) {
        doc.setPage(page);
        drawSignatureFooter(doc, {
            margin,
            pageWidth,
            firmante: orden?.solicitante,
            matricula: orden?.matricula,
            dateStr,
            variant: 'orden',
            footerLine,
        });
    }

    // Save PDF
    const fecha = orden?.study_date || formatDateLocal(new Date());
    const filename = `Orden_Lab_${paciente?.dni || 'SinDNI'}_${fecha}.pdf`;
    doc.save(filename);

    // Audit Log
    if (clinicId && orden?.id) {
        logAuditEvent({
            clinic_id: clinicId,
            action: 'PRINT',
            target_table: 'lab_orders',
            target_id: orden.id,
            metadata: { patient_id: paciente?.id },
        });
    }
};

// Bloque "label bold + valor wrapped" — mismo estilo visual que los bloques
// MOTIVO DE CONSULTA/EVOLUCIÓN de generateConsultationPDF, reusado acá para
// los campos de form_data (varían por document_type, ver renderDocumentBody).
function drawField(doc, { margin, pageWidth, currentY, label, value }) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text(label, margin, currentY);
    currentY += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(50, 50, 50);
    const lines = doc.splitTextToSize(String(value ?? '-'), pageWidth - margin * 2);
    doc.text(lines, margin, currentY);
    currentY += (lines.length * 5) + 8;

    return currentY;
}

/**
 * Cuerpo específico por document_type — layout fijo por tipo (catálogo
 * hardcodeado de 5, F-HCD-DOCS.2, mismo criterio que el schema de form_data
 * en src/schemas/clinicalDocuments.js). `form_data` llega tal cual se
 * persistió (jsonb), sin transformación adicional acá.
 *
 * `footerZoneY` es opcional (default 250, el mismo umbral de siempre) — lo
 * pasa explícitamente generateFullHCDPDF (F-HCD-EXPORT.2) porque su footer
 * nuevo ('hcd-full') es más alto y reserva más espacio; generateClinicalDocumentPDF
 * no lo pasa, así que su paginación no cambia.
 */
function renderDocumentBody(doc, { margin, pageWidth, currentY, documento, footerZoneY = 250 }) {
    const formData = documento?.form_data || {};
    let y = currentY;

    switch (documento?.document_type) {
        case 'REPOSO': {
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Diagnóstico / motivo', value: formData.diagnostico });
            y = ensurePageSpace(doc, y, margin, footerZoneY);
            y = drawField(doc, {
                margin, pageWidth, currentY: y, label: 'Período de reposo',
                value: `${formData.dias_reposo ?? '-'} día(s) — desde ${formData.fecha_desde ? formatDate(formData.fecha_desde) : '-'} hasta ${formData.fecha_hasta ? formatDate(formData.fecha_hasta) : '-'}`,
            });
            if (formData.observaciones) {
                y = ensurePageSpace(doc, y, margin, footerZoneY);
                y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Observaciones', value: formData.observaciones });
            }
            break;
        }
        case 'APTITUD_FISICA': {
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Actividad / destino', value: formData.actividad_destino });
            y = ensurePageSpace(doc, y, margin, footerZoneY);
            const resultadoBase = formData.apto ? 'APTO' : 'NO APTO';
            const resultado = formData.salvedades ? `${resultadoBase} — ${formData.salvedades}` : resultadoBase;
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Resultado', value: resultado });
            if (formData.observaciones) {
                y = ensurePageSpace(doc, y, margin, footerZoneY);
                y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Observaciones', value: formData.observaciones });
            }
            break;
        }
        case 'CONSTANCIA_ATENCION': {
            y = drawField(doc, {
                margin, pageWidth, currentY: y, label: 'Fecha y hora de atención',
                value: `${formData.fecha_atencion ? formatDate(formData.fecha_atencion) : '-'} · ${formData.hora_atencion || '-'} hs`,
            });
            if (formData.observaciones) {
                y = ensurePageSpace(doc, y, margin, footerZoneY);
                y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Observaciones', value: formData.observaciones });
            }
            break;
        }
        case 'INTERCONSULTA': {
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Especialidad destino', value: formData.especialidad_destino });
            y = ensurePageSpace(doc, y, margin, footerZoneY);
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Urgencia', value: formData.urgencia === 'PRIORITARIA' ? 'PRIORITARIA' : 'Normal' });
            y = ensurePageSpace(doc, y, margin, footerZoneY);
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Motivo', value: formData.motivo });
            y = ensurePageSpace(doc, y, margin, footerZoneY);
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Resumen clínico', value: formData.resumen_clinico });
            break;
        }
        case 'INFORME_MEDICO': {
            y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Informe', value: formData.contenido });
            break;
        }
        default:
            break;
    }

    return y;
}

/**
 * Generates the PDF for a clinical document issued from HCD (certificados/
 * constancias/solicitudes, F-HCD-DOCS). Sin persistencia (D1/D2): se
 * regenera 100% desde `documento` en cada llamada — la fila de
 * `clinical_documents` (inmutable post-emisión) es la única fuente de
 * verdad, así que reimprimir un documento de hace 6 meses produce el mismo
 * contenido exacto que se emitió (D11). El firmante que va al pie es el
 * autor REAL del documento (`documento.firmante`/`documento.matricula`,
 * vienen del embed doctor_id -> profiles del servicio) — `medico` es un
 * override opcional, no la fuente por defecto: quien reimprime no tiene por
 * qué ser quien lo emitió.
 *
 * @param {Object} params
 * @param {Object} params.paciente - Patient data (full_name, dni, birth_date, nhc, etc.)
 * @param {Object} params.documento - Fila normalizada de clinicalDocumentsService.getById()
 * @param {Object} [params.medico] - Override del firmante (rara vez necesario, ver arriba)
 * @param {Object} params.clinica - Clinic data (name)
 * @param {string} params.clinicId - For audit logging
 */
export const generateClinicalDocumentPDF = async ({ paciente, documento, medico, clinica, clinicId }) => {
    const title = DOCUMENT_TYPE_LABELS[documento?.document_type] || 'Documento Clínico';

    const { doc, margin, pageWidth, currentY: y0, dateStr } = await drawClinicHeader({
        clinicaNombre: clinica?.name,
        subtitle: 'Documento Clínico Digital',
    });
    let currentY = y0;

    currentY = await drawPatientTable(doc, { margin, pageWidth, currentY, paciente, showNhc: false });

    // --- TÍTULO ---
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    doc.text(title.toUpperCase(), pageWidth / 2, currentY, { align: 'center' });
    currentY += 6;

    // --- BANNER DE ANULACIÓN (D1/D11: inmutable, pero un anulado debe quedar
    // inequívocamente marcado como tal si se reimprime — no puede circular
    // como si fuera un documento vigente) ---
    if (documento?.annulled_at) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(190, 30, 30);
        doc.text(`DOCUMENTO ANULADO — ${formatDateTime(documento.annulled_at)}`, pageWidth / 2, currentY, { align: 'center' });
        doc.setTextColor(0, 0, 0);
        currentY += 8;
    }

    currentY = ensurePageSpace(doc, currentY, margin);

    // --- CUERPO (varía por document_type) ---
    currentY = renderDocumentBody(doc, { margin, pageWidth, currentY, documento });

    currentY = ensurePageSpace(doc, currentY, margin);

    // --- SIGNATURE & FOOTER --- (variant 'orden': pie neutro, sin disclaimer
    // de confidencialidad de HC — post-smoke, ver PROGRESO.md correcciones).
    const firmante = medico?.full_name ?? documento?.firmante;
    const matricula = medico?.license_number ?? documento?.matricula;
    const footerLine = `${title} · ${clinica?.name || 'NovaProc Turnos'} · ${dateStr}`;
    drawSignatureFooter(doc, { margin, pageWidth, firmante, matricula, dateStr, variant: 'orden', footerLine });

    // Save PDF
    const filename = `${documento?.document_type || 'Documento'}_${paciente?.dni || 'SinDNI'}_${formatDateLocal(new Date())}.pdf`;
    doc.save(filename);

    // Audit Log — reimpresión/exportación (F3): EXPORT, mismo criterio que
    // generateConsultationPDF, metadata acotada a IDs + tipo (nunca form_data).
    if (clinicId && documento?.id) {
        logAuditEvent({
            clinic_id: clinicId,
            action: 'EXPORT',
            target_table: 'clinical_documents',
            target_id: documento.id,
            metadata: {
                patient_id: paciente?.id,
                document_id: documento.id,
                document_type: documento.document_type,
            },
        });
    }
};

// F-HCD-EXPORT.1: export completo de la HCD (art. 14 Ley 26.529). Documento
// largo y de secciones heterogéneas (texto libre + tablas) — a diferencia de
// drawDeterminationsList (layout fijo de 2 columnas sin autoTable), acá se
// generaliza la paginación apoyándose en los hooks NATIVOS de autoTable
// (cada tabla pagina sola si excede la página) en vez de reimplementar el
// cálculo manual de rowsPerPage sección por sección — más robusto para 3
// tablas de ancho/alto variable (medicación, laboratorio, nutrición).
//
// F-HCD-EXPORT.2: zona de paginación reservada EXCLUSIVA de este generador —
// el footer nuevo (variant 'hcd-full', ver drawSignatureFooter) es más alto
// que el resto (matrícula en línea propia + más aire antes del texto legal),
// así que reserva más espacio que la FOOTER_ZONE_Y compartida (usada por
// drawDeterminationsList/generateLabOrderPDF, que no cambia). Todas las
// tablas/ensurePageSpace de este generador usan HCD_FULL_FOOTER_ZONE_Y.
const HCD_FULL_FOOTER_ZONE_Y = 245;
const HCD_EXPORT_ROLE_LABELS = { MEDICO: 'Médico/a', OWNER: 'Titular' };
const STUDY_TYPE_LABELS = { LABORATORIO: 'Laboratorio', IMAGEN: 'Imagen', OTRO: 'Otro' };

function drawSectionTitle(doc, { margin, pageWidth, currentY, title }) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    doc.text(title, margin, currentY);
    const y = currentY + 3;
    drawLine(doc, { margin, pageWidth, y });
    return y + 7;
}

function drawEmptySectionNote(doc, { margin, currentY, text }) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(130, 130, 130);
    doc.text(text, margin, currentY);
    return currentY + 10;
}

// Fusiona consultas accesibles + placeholders restringidos en una sola
// línea de tiempo ascendente por appointment_date (string ISO 'YYYY-MM-DD'
// — comparación lexicográfica, nunca Date(), mismo criterio que
// labOrdersService.getResultHistory). Ambos arrays ya llegan ordenados
// ASC desde hcdExport.fetchFullHCD; el sort acá es lo que efectivamente
// los intercala en su posición cronológica real (D2).
function buildConsultasTimeline(consultations, restrictedPlaceholders) {
    return [...(consultations || []), ...(restrictedPlaceholders || [])]
        .sort((a, b) => (a.appointment_date || '').localeCompare(b.appointment_date || ''));
}

function drawConsultaAccesible(doc, { margin, pageWidth, currentY, item }) {
    let y = currentY;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(0, 0, 0);
    doc.text(`${formatDate(item.appointment_date)} — ${item.doctor_name || 'Profesional no disponible'}`, margin, y);
    y += 5;

    const vitalsParts = [];
    if (isVitalRegistered(item.height)) vitalsParts.push(`Altura: ${item.height} cm`);
    if (isVitalRegistered(item.weight)) vitalsParts.push(`Peso: ${item.weight} kg`);
    if (isVitalRegistered(item.bmi)) vitalsParts.push(`IMC: ${item.bmi}`);
    if (isVitalRegistered(item.blood_pressure)) vitalsParts.push(`Presión: ${item.blood_pressure}`);
    if (isVitalRegistered(item.heart_rate)) vitalsParts.push(`F.C.: ${item.heart_rate} lpm`);
    if (isVitalRegistered(item.temperature)) vitalsParts.push(`Temp.: ${item.temperature} °C`);
    if (isVitalRegistered(item.oxygen_saturation)) vitalsParts.push(`Sat. O2: ${item.oxygen_saturation}%`);

    if (vitalsParts.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 100, 100);
        doc.text(vitalsParts.join(' · '), margin, y);
        y += 5;
    }

    y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Motivo', value: item.reason_for_visit });
    y = ensurePageSpace(doc, y, margin, HCD_FULL_FOOTER_ZONE_Y);
    y = drawField(doc, { margin, pageWidth, currentY: y, label: 'Evolución', value: item.evolution_notes });

    drawLine(doc, { margin, pageWidth, y });
    return y + 6;
}

function drawConsultaRestringida(doc, { margin, pageWidth, currentY, item }) {
    let y = currentY;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(190, 120, 30);
    const lines = doc.splitTextToSize(
        `Consulta del ${formatDate(item.appointment_date)} con acceso restringido — solicitar al médico autor.`,
        pageWidth - margin * 2
    );
    doc.text(lines, margin, y);
    y += lines.length * 5;

    if (item.doctor_name) {
        doc.setFontSize(8);
        doc.setTextColor(120, 120, 120);
        doc.text(`Profesional: ${item.doctor_name}`, margin, y);
        y += 5;
    }

    doc.setTextColor(0, 0, 0);
    drawLine(doc, { margin, pageWidth, y });
    return y + 6;
}

// F-HCD-EXPORT.2: portada dedicada (página 1), sin contenido clínico —
// nombre de clínica arriba, título en el tercio superior/medio, datos del
// paciente centrados, y al pie fecha de emisión + emisor + leyenda legal.
// Sin firma acá (D del Arquitecto: "sin footer de firma en la portada").
// No reusa drawClinicHeader/drawPatientTable a propósito: esos helpers son
// compartidos con los otros 3 generadores y su layout (membrete + tabla
// alineada a la izquierda) no es el de una portada formal centrada.
function drawFullHCDCoverPage(doc, { margin, pageWidth, pageHeight, clinica, paciente, emitidoPor, dateStr }) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(0, 0, 0);
    doc.text(clinica?.name || 'NovaProc Turnos', pageWidth / 2, margin + 10, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    const titleLines = doc.splitTextToSize('Copia Completa de Historia Clínica Digital', pageWidth - margin * 2 - 30);
    let y = pageHeight * 0.38;
    titleLines.forEach((line) => {
        doc.text(line, pageWidth / 2, y, { align: 'center' });
        y += 9;
    });

    y += 18;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(0, 0, 0);
    doc.text(paciente?.full_name || '-', pageWidth / 2, y, { align: 'center' });
    y += 8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(60, 60, 60);
    const patientLines = [
        `DNI: ${paciente?.dni || '-'}`,
        `Fecha de nacimiento: ${paciente?.birth_date ? formatDate(paciente.birth_date) : '-'} (${calculateAge(paciente?.birth_date)} años)`,
        `NHC: ${paciente?.nhc || '-'}`,
        `Cobertura: ${paciente?.obra_social || '-'}`,
    ];
    patientLines.forEach((line) => {
        doc.text(line, pageWidth / 2, y, { align: 'center' });
        y += 6;
    });

    let footerY = pageHeight - 45;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(80, 80, 80);
    doc.text(`Fecha de emisión: ${dateStr}`, pageWidth / 2, footerY, { align: 'center' });
    footerY += 6;

    const roleLabel = emitidoPor?.role ? (HCD_EXPORT_ROLE_LABELS[emitidoPor.role] || emitidoPor.role) : null;
    doc.text(`Emitido por: ${emitidoPor?.full_name || '-'}${roleLabel ? ` (${roleLabel})` : ''}`, pageWidth / 2, footerY, { align: 'center' });
    footerY += 8;

    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text('Copia de Historia Clínica emitida conforme al art. 14 de la Ley 26.529.', pageWidth / 2, footerY, {
        align: 'center',
        maxWidth: pageWidth - margin * 2,
    });
}

// F-HCD-EXPORT.2: reparte las líneas del resumen (ya wrappeadas por
// splitTextToSize) entre páginas. Todas las páginas salvo la última solo
// reservan un margen inferior estético (capacityNoFirma); la última además
// reserva el bloque de firma al pie (capacityWithFirma, más chico). El caso
// límite es cuando el resto entra en una página sin firma pero NO en una
// con firma: ahí se retiene la cantidad justa para que la firma entre en la
// página siguiente en vez de forzarla a compartir espacio con el texto.
function paginateResumenLines(lines, capacityNoFirma, capacityWithFirma) {
    const pages = [];
    let i = 0;
    while (i < lines.length) {
        const remaining = lines.length - i;
        let take;
        let isLast;
        if (remaining <= capacityWithFirma) {
            take = remaining;
            isLast = true;
        } else if (remaining <= capacityNoFirma) {
            take = remaining - capacityWithFirma;
            isLast = false;
        } else {
            take = capacityNoFirma;
            isLast = false;
        }
        pages.push({ lines: lines.slice(i, i + take), startIndex: i, isLast });
        i += take;
    }
    return pages;
}

// F-HCD-EXPORT.2: página(s) de resumen del profesional — texto libre del
// modal de exportación en HistoriaClinica.jsx, NUNCA persistido (ni DB ni
// Storage), solo vive en el PDF de esta emisión. Título "RESUMEN", cuerpo
// centrado verticalmente y justificado horizontalmente (la última línea del
// resumen completo se deja sin justificar — convención tipográfica habitual
// para el remate de un párrafo justificado), firma (nombre + matrícula, sin
// "Sello y Firma" ni texto legal) solo en la última página del resumen.
function drawResumenPages(doc, { margin, pageWidth, pageHeight, resumen, emitidoPor }) {
    const contentWidth = pageWidth - margin * 2;
    const bodyFontSize = 11;
    const lineHeight = 6;
    const titleY = margin + 15;
    const contentTop = titleY + 15;
    const contentBottomNoFirma = pageHeight - (margin + 10);
    const firmaReservedHeight = 45;
    const contentBottomWithFirma = pageHeight - firmaReservedHeight;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodyFontSize);
    const lines = doc.splitTextToSize(resumen, contentWidth);

    const capacityNoFirma = Math.max(1, Math.floor((contentBottomNoFirma - contentTop) / lineHeight));
    const capacityWithFirma = Math.max(1, Math.floor((contentBottomWithFirma - contentTop) / lineHeight));
    const pages = paginateResumenLines(lines, capacityNoFirma, capacityWithFirma);

    pages.forEach((page, idx) => {
        if (idx > 0) doc.addPage();

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.setTextColor(0, 0, 0);
        doc.text('RESUMEN', pageWidth / 2, titleY, { align: 'center' });

        const contentBottom = page.isLast ? contentBottomWithFirma : contentBottomNoFirma;
        const blockHeight = page.lines.length * lineHeight;
        const startY = contentTop + Math.max(0, (contentBottom - contentTop - blockHeight) / 2) + lineHeight;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(30, 30, 30);
        page.lines.forEach((line, i) => {
            const isVeryLastLine = page.startIndex + i === lines.length - 1;
            doc.text(line, margin, startY + i * lineHeight, {
                maxWidth: contentWidth,
                align: isVeryLastLine ? 'left' : 'justify',
            });
        });

        if (page.isLast) {
            const firmaY = contentBottomWithFirma + 15;
            doc.setDrawColor(150, 150, 150);
            doc.setLineDashPattern([1, 1], 0);
            doc.line(pageWidth / 2 - 30, firmaY - 5, pageWidth / 2 + 30, firmaY - 5);
            doc.setLineDashPattern([], 0);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(0, 0, 0);
            doc.text(emitidoPor?.full_name || 'Firma del Profesional', pageWidth / 2, firmaY, { align: 'center' });

            if (emitidoPor?.license_number) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(50, 50, 50);
                doc.text(`M.P. ${emitidoPor.license_number}`, pageWidth / 2, firmaY + 5, { align: 'center' });
            }
        }
    });
}

/**
 * Genera el PDF de copia completa de la Historia Clínica Digital de un
 * paciente (F-HCD-EXPORT, art. 14 Ley 26.529). Regenerado 100% desde DB en
 * cada emisión (D5, sin persistencia — mismo principio que
 * clinical_documents). Estructura de páginas (F-HCD-EXPORT.2): portada
 * dedicada (página 1, sin contenido clínico) → resumen del profesional si
 * se proveyó (página(s) propia(s), opcional, nunca persiste) → contenido
 * clínico desde la página siguiente (antecedentes → consultas → medicación
 * → estudios y resultados → nutrición si hay filas → documentos emitidos).
 * Cada página clínica lleva el pie de firma nuevo (variant 'hcd-full':
 * matrícula en línea propia, sin "Generado por...", más aire antes del
 * texto legal) — la portada y el resumen NO llevan ese pie (drawSignatureFooter
 * solo se invoca desde la primera página clínica en adelante).
 *
 * A diferencia de los otros 3 generadores, este NO llama a logAuditEvent —
 * la auditoría ('HCD_FULL_EXPORT', D7) la dispara el caller (UI) después de
 * que esta función retorna, porque necesita datos que solo la UI tiene
 * (record_counts/sections calculados sobre `data`, ya en su scope).
 *
 * @param {Object} params
 * @param {Object} params.clinica - Datos de la clínica (name)
 * @param {Object} params.paciente - Datos del paciente (full_name, dni, birth_date, nhc, obra_social, etc.)
 * @param {Object} params.data - Retorno de fetchFullHCD (hcdExport.js): { backgrounds, consultations, restrictedPlaceholders, medications, nutrition, studies, documents }
 * @param {Object} params.emitidoPor - Quien emite: { full_name, role, license_number }
 * @param {string} [params.resumen] - Texto libre opcional del modal de exportación (F-HCD-EXPORT.2). Nunca se persiste — solo vive en el PDF de esta emisión.
 */
export const generateFullHCDPDF = async ({ clinica, paciente, data, emitidoPor, resumen }) => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const margin = 20;
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;
    const dateStr = formatDateTime(new Date());

    drawFullHCDCoverPage(doc, { margin, pageWidth, pageHeight, clinica, paciente, emitidoPor, dateStr });

    doc.addPage();

    const resumenTrimmed = resumen?.trim();
    if (resumenTrimmed) {
        drawResumenPages(doc, { margin, pageWidth, pageHeight, resumen: resumenTrimmed, emitidoPor });
        doc.addPage();
    }

    const firstClinicalPage = doc.getNumberOfPages();
    let currentY = margin;

    const { default: autoTable } = await import('jspdf-autotable');
    const tableMargin = { left: margin, right: margin, bottom: pageHeight - HCD_FULL_FOOTER_ZONE_Y };

    // --- ANTECEDENTES CLÍNICOS ---
    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
    currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'ANTECEDENTES CLÍNICOS' });
    if (data?.backgrounds) {
        const bg = data.backgrounds;
        const backgroundFields = [
            ['personal_illnesses', 'Enfermedades Previas'],
            ['surgeries', 'Cirugías'],
            ['hospitalizations', 'Internaciones'],
            ['allergies', 'Alergias'],
            ['chronic_meds', 'Medicación Crónica'],
            ['family_history', 'Enfermedades hereditarias relevantes'],
            ['habits_smoking', 'Tabaquismo'],
            ['habits_alcohol', 'Alcohol'],
            ['habits_physical', 'Actividad Física'],
            ['habits_diet', 'Alimentación'],
        ];
        for (const [key, label] of backgroundFields) {
            currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
            currentY = drawField(doc, { margin, pageWidth, currentY, label, value: bg[key] || 'No registrado' });
        }
    } else {
        currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin antecedentes registrados.' });
    }

    // --- CONSULTAS ---
    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
    currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'CONSULTAS' });
    const timeline = buildConsultasTimeline(data?.consultations, data?.restrictedPlaceholders);
    if (timeline.length === 0) {
        currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin consultas registradas.' });
    } else {
        for (const item of timeline) {
            currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
            currentY = item.is_restricted
                ? drawConsultaRestringida(doc, { margin, pageWidth, currentY, item })
                : drawConsultaAccesible(doc, { margin, pageWidth, currentY, item });
        }
    }

    // --- MEDICACIÓN ---
    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
    currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'MEDICACIÓN' });
    if (!data?.medications || data.medications.length === 0) {
        currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin medicación registrada.' });
    } else {
        autoTable(doc, {
            startY: currentY,
            head: [['Medicamento', 'Dosis', 'Frecuencia', 'Vía', 'Estado', 'Inicio', 'Fin']],
            body: data.medications.map((m) => [
                m.medication_name || '-',
                m.dosage || '-',
                m.frequency || '-',
                m.route || '-',
                m.status === 'ACTIVA' ? 'Activa' : 'Suspendida',
                m.start_date ? formatDate(m.start_date) : '-',
                m.end_date ? formatDate(m.end_date) : '-',
            ]),
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2 },
            headStyles: { fillColor: [245, 245, 245], textColor: [100, 100, 100], lineWidth: 0.1 },
            margin: tableMargin,
        });
        currentY = doc.lastAutoTable.finalY + 10;
    }

    // --- ESTUDIOS Y RESULTADOS ---
    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
    currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'ESTUDIOS Y RESULTADOS' });
    if (!data?.studies || data.studies.length === 0) {
        currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin estudios registrados.' });
    } else {
        for (const study of data.studies) {
            currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(0, 0, 0);
            const studyLabel = STUDY_TYPE_LABELS[study.study_type] || study.study_type || 'Estudio';
            doc.text(`${studyLabel} — ${study.study_date ? formatDate(study.study_date) : 'sin fecha'}`, margin, currentY);
            currentY += 6;

            if (study.study_type === 'LABORATORIO' && study.lab_order) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(80, 80, 80);
                doc.text(
                    `Estado: ${study.lab_order.estado === 'COMPLETA' ? 'Completa' : 'Solicitada'} · Solicitó: ${study.lab_order.solicitante || '-'}`,
                    margin, currentY
                );
                currentY += 6;

                if (study.lab_order.items.length > 0) {
                    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
                    autoTable(doc, {
                        startY: currentY,
                        head: [['Determinación', 'Valor', 'Unidad']],
                        body: study.lab_order.items.map((it) => [
                            it.nombre || '-',
                            String(it.valor ?? '').trim() || 'Sin resultado',
                            it.unidad || '-',
                        ]),
                        theme: 'grid',
                        styles: { fontSize: 8, cellPadding: 2 },
                        headStyles: { fillColor: [245, 245, 245], textColor: [100, 100, 100], lineWidth: 0.1 },
                        margin: tableMargin,
                    });
                    currentY = doc.lastAutoTable.finalY + 8;
                } else {
                    currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin determinaciones cargadas.' });
                }
            } else {
                currentY = drawField(doc, { margin, pageWidth, currentY, label: 'Resultado', value: study.results_notes });
            }
        }
    }

    // --- NUTRICIÓN (solo si hay filas) ---
    if (data?.nutrition && data.nutrition.length > 0) {
        currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
        currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'NUTRICIÓN' });

        const usedOptionalFields = NUTRITION_OPTIONAL_FIELDS.filter((f) =>
            data.nutrition.some((m) => isVitalRegistered(m[f.key]))
        );
        const hasNotas = data.nutrition.some((m) => isVitalRegistered(m.notas));

        autoTable(doc, {
            startY: currentY,
            head: [[
                'Fecha', 'Peso (kg)', 'Talla (cm)', 'IMC',
                ...usedOptionalFields.map((f) => `${f.label} (${f.unit})`),
                ...(hasNotas ? ['Notas'] : []),
            ]],
            body: data.nutrition.map((m) => [
                formatDateTime(m.created_at, { withTime: false }),
                Number(m.peso_kg).toFixed(1),
                Number(m.talla_cm).toFixed(1),
                Number(m.imc).toFixed(1),
                ...usedOptionalFields.map((f) => (isVitalRegistered(m[f.key]) ? `${m[f.key]} ${f.unit}` : '-')),
                ...(hasNotas ? [m.notas || '-'] : []),
            ]),
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2 },
            headStyles: { fillColor: [245, 245, 245], textColor: [100, 100, 100], lineWidth: 0.1 },
            margin: tableMargin,
        });
        currentY = doc.lastAutoTable.finalY + 10;
    }

    // --- DOCUMENTOS EMITIDOS ---
    currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
    currentY = drawSectionTitle(doc, { margin, pageWidth, currentY, title: 'DOCUMENTOS EMITIDOS' });
    if (!data?.documents || data.documents.length === 0) {
        currentY = drawEmptySectionNote(doc, { margin, currentY, text: 'Sin documentos emitidos.' });
    } else {
        for (const documento of data.documents) {
            currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(0, 0, 0);
            const docLabel = DOCUMENT_TYPE_LABELS[documento.document_type] || documento.document_type;
            doc.text(`${docLabel} — ${formatDateTime(documento.issued_at)}`, margin, currentY);
            if (documento.annulled_at) {
                doc.setTextColor(190, 30, 30);
                doc.text('  (ANULADO)', margin + doc.getTextWidth(`${docLabel} — ${formatDateTime(documento.issued_at)}`), currentY);
                doc.setTextColor(0, 0, 0);
            }
            currentY += 6;

            currentY = renderDocumentBody(doc, { margin, pageWidth, currentY, documento, footerZoneY: HCD_FULL_FOOTER_ZONE_Y });
            currentY = ensurePageSpace(doc, currentY, margin, HCD_FULL_FOOTER_ZONE_Y);
            drawLine(doc, { margin, pageWidth, y: currentY });
            currentY += 6;
        }
    }

    // --- SIGNATURE & FOOTER (solo páginas clínicas — portada y resumen ya
    // tienen su propio pie o ninguno) ---
    const totalPages = doc.getNumberOfPages();
    for (let page = firstClinicalPage; page <= totalPages; page++) {
        doc.setPage(page);
        drawSignatureFooter(doc, {
            margin, pageWidth,
            firmante: emitidoPor?.full_name,
            matricula: emitidoPor?.license_number,
            dateStr,
            variant: 'hcd-full',
        });
    }

    // Save PDF
    const filename = `HCD_${paciente?.nhc || paciente?.dni || 'SinNHC'}_${formatDateLocal(new Date())}.pdf`;
    doc.save(filename);
};
