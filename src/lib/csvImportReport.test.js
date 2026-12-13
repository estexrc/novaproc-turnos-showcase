import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RESULTADO,
  buildValidationReportRows,
  buildFullReportRows,
  generateReportCsv,
  buildReportFileName,
  downloadCsvReport,
} from './csvImportReport.js';
import { parseCsvPacientes } from './csvImport.js';
import { validateHeaders } from './csvImportTemplate.js';

const HEADER = 'dni;nombre;apellido;fecha_nacimiento;email;sin_portal;telefono;obra_social;numero_afiliado';

function rawRow(overrides = {}) {
  return {
    dni: '30111222',
    nombre: 'Juan',
    apellido: 'Pérez',
    fecha_nacimiento: '15/03/1985',
    email: 'juan@example.com',
    sin_portal: 'N',
    telefono: '341-555-1234',
    obra_social: 'OSDE',
    numero_afiliado: '123456',
    ...overrides,
  };
}

describe('buildValidationReportRows', () => {
  it('incluye solo filas rechazadas por validación o duplicadas en archivo', () => {
    const filasCrudas = new Map([
      [1, rawRow()],
      [2, rawRow({ dni: '999', fecha_nacimiento: '31/02/1990' })],
      [3, rawRow({ dni: '30111222' })],
    ]);
    const errores = [
      { fila: 2, campo: 'fecha_nacimiento', motivo: 'Fecha de nacimiento inválida (use DD/MM/AAAA o AAAA-MM-DD)' },
      { fila: 3, campo: 'dni', motivo: 'DNI duplicado dentro del archivo (ya presente en la fila 1)' },
    ];

    const rows = buildValidationReportRows({ filasCrudas, errores });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      dni: '999',
      resultado: RESULTADO.RECHAZADA_VALIDACION,
      detalle: 'Fecha de nacimiento inválida (use DD/MM/AAAA o AAAA-MM-DD)',
    });
    expect(rows[1]).toMatchObject({
      dni: '30111222',
      resultado: RESULTADO.DUPLICADA_EN_ARCHIVO,
      detalle: 'DNI duplicado dentro del archivo (ya presente en la fila 1)',
    });
  });

  it('concatena múltiples motivos de la misma fila con " | "', () => {
    const filasCrudas = new Map([[1, rawRow({ dni: 'x', sin_portal: 'Q' })]]);
    const errores = [
      { fila: 1, campo: 'dni', motivo: 'DNI inválido (7 u 8 dígitos)' },
      { fila: 1, campo: 'sin_portal', motivo: 'sin_portal inválido (use S o N)' },
    ];

    const rows = buildValidationReportRows({ filasCrudas, errores });

    expect(rows).toHaveLength(1);
    expect(rows[0].detalle).toBe('DNI inválido (7 u 8 dígitos) | sin_portal inválido (use S o N)');
  });

  it('no incluye filas válidas', () => {
    const filasCrudas = new Map([[1, rawRow()]]);
    const rows = buildValidationReportRows({ filasCrudas, errores: [] });
    expect(rows).toHaveLength(0);
  });
});

describe('buildFullReportRows', () => {
  const filasCrudas = new Map([
    [1, rawRow({ dni: '10000001' })], // insertada
    [2, rawRow({ dni: '10000002', obra_social: 'Sin Match SA' })], // insertada_con_warning
    [3, rawRow({ dni: '10000003', fecha_nacimiento: '31/02/1990' })], // rechazada_validacion
    [4, rawRow({ dni: '10000004' })], // duplicada_en_archivo
    [5, rawRow({ dni: '10000005' })], // duplicada_existente
    [6, rawRow({ dni: '10000006' })], // rechazada_import
  ]);

  const errores = [
    { fila: 3, campo: 'fecha_nacimiento', motivo: 'Fecha de nacimiento inválida (use DD/MM/AAAA o AAAA-MM-DD)' },
    { fila: 4, campo: 'dni', motivo: 'DNI duplicado dentro del archivo (ya presente en la fila 1)' },
  ];

  const reporte = {
    total: 4,
    insertadas: 1,
    duplicadas: [{ fila: 5, dni: '10000005' }],
    rechazadas: [{ fila: 6, motivo: 'null value in column "birth_date" violates not-null constraint' }],
    warnings: [{ fila: 2, tipo: 'sin_match_cobertura' }],
  };

  it('clasifica cada fila del archivo con su resultado final', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows.map((r) => r.resultado)).toEqual([
      RESULTADO.INSERTADA,
      RESULTADO.INSERTADA_CON_WARNING,
      RESULTADO.RECHAZADA_VALIDACION,
      RESULTADO.DUPLICADA_EN_ARCHIVO,
      RESULTADO.DUPLICADA_EXISTENTE,
      RESULTADO.RECHAZADA_IMPORT,
    ]);
  });

  it('detalle vacío para insertada limpia', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows[0].detalle).toBe('');
  });

  it('detalle de insertada_con_warning usa el label legible del warning', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows[1].detalle).toMatch(/obra social/i);
  });

  it('detalle de duplicada_existente menciona el DNI', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows[4].detalle).toContain('10000005');
  });

  it('detalle de rechazada_import es el motivo crudo del RPC', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows[5].detalle).toBe('null value in column "birth_date" violates not-null constraint');
  });

  it('cada fila trae las 9 columnas del template con los valores crudos', () => {
    const rows = buildFullReportRows({ filasCrudas, errores, reporte });
    expect(rows[0]).toMatchObject({
      dni: '10000001',
      nombre: 'Juan',
      apellido: 'Pérez',
      fecha_nacimiento: '15/03/1985',
      email: 'juan@example.com',
      sin_portal: 'N',
      telefono: '341-555-1234',
      obra_social: 'OSDE',
      numero_afiliado: '123456',
    });
  });
});

describe('generateReportCsv', () => {
  it('genera header con las 9 columnas + resultado + detalle, separadas por ;', () => {
    const csv = generateReportCsv([]);
    expect(csv).toBe(
      'dni;nombre;apellido;fecha_nacimiento;email;sin_portal;telefono;obra_social;numero_afiliado;resultado;detalle'
    );
  });

  it('serializa filas en el mismo orden de columnas', () => {
    const csv = generateReportCsv([
      {
        dni: '123',
        nombre: 'Ana',
        apellido: 'Diaz',
        fecha_nacimiento: '2000-01-01',
        email: 'a@a.com',
        sin_portal: 'N',
        telefono: '',
        obra_social: '',
        numero_afiliado: '',
        resultado: 'insertada',
        detalle: '',
      },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe('123;Ana;Diaz;2000-01-01;a@a.com;N;;;;insertada;');
  });

  it('escapa campos que contienen el delimitador o comillas', () => {
    const csv = generateReportCsv([
      {
        dni: '123',
        nombre: 'Ana',
        apellido: 'Diaz',
        fecha_nacimiento: '',
        email: '',
        sin_portal: '',
        telefono: '',
        obra_social: '',
        numero_afiliado: '',
        resultado: 'rechazada_validacion',
        detalle: 'Motivo con "comillas" y ; punto y coma',
      },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain('"Motivo con ""comillas"" y ; punto y coma"');
  });
});

describe('generateReportCsv — CSV/formula injection (C1)', () => {
  it.each(['=', '+', '-', '@', '\t'])(
    'antepone apóstrofe cuando una celda verbatim empieza con %j',
    (trigger) => {
      const csv = generateReportCsv([
        {
          dni: '123',
          nombre: 'Ana',
          apellido: 'Diaz',
          fecha_nacimiento: '',
          email: '',
          sin_portal: '',
          telefono: '',
          obra_social: `${trigger}HYPERLINK("http://evil.tld")`,
          numero_afiliado: '',
          resultado: 'insertada',
          detalle: '',
        },
      ]);
      const lines = csv.split('\r\n');
      expect(lines[1]).toContain(`'${trigger}HYPERLINK`);
    }
  );

  it.each(['=', '+', '-', '@', '\t'])(
    'antepone apóstrofe cuando el detalle (motivo del RPC) empieza con %j',
    (trigger) => {
      const csv = generateReportCsv([
        {
          dni: '123',
          nombre: 'Ana',
          apellido: 'Diaz',
          fecha_nacimiento: '',
          email: '',
          sin_portal: '',
          telefono: '',
          obra_social: '',
          numero_afiliado: '',
          resultado: 'rechazada_import',
          detalle: `${trigger}cmd|' /C calc'!A1`,
        },
      ]);
      const lines = csv.split('\r\n');
      expect(lines[1]).toContain(`'${trigger}cmd`);
    }
  );

  it('neutraliza nombre/telefono/numero_afiliado con payload de fórmula (=1+1)', () => {
    const csv = generateReportCsv([
      {
        dni: '123',
        nombre: '=1+1',
        apellido: 'Diaz',
        fecha_nacimiento: '',
        email: '',
        sin_portal: '',
        telefono: '+54341555',
        obra_social: '',
        numero_afiliado: '-99',
        resultado: 'insertada',
        detalle: '',
      },
    ]);
    const lines = csv.split('\r\n');
    const cols = lines[1].split(';');
    expect(cols[1]).toBe("'=1+1"); // nombre
    expect(cols[6]).toBe("'+54341555"); // telefono
    expect(cols[8]).toBe("'-99"); // numero_afiliado
  });

  it('no altera valores normales sin carácter disparador', () => {
    const csv = generateReportCsv([
      {
        dni: '123',
        nombre: 'Ana',
        apellido: 'Diaz',
        fecha_nacimiento: '2000-01-01',
        email: 'a@a.com',
        sin_portal: 'N',
        telefono: '341-555-1234',
        obra_social: 'OSDE',
        numero_afiliado: '456',
        resultado: 'insertada',
        detalle: '',
      },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe('123;Ana;Diaz;2000-01-01;a@a.com;N;341-555-1234;OSDE;456;insertada;');
  });

  it('sigue escapando RFC4180 después del guard de fórmula (comillas/; dentro del valor)', () => {
    const csv = generateReportCsv([
      {
        dni: '123',
        nombre: 'Ana',
        apellido: 'Diaz',
        fecha_nacimiento: '',
        email: '',
        sin_portal: '',
        telefono: '',
        obra_social: '',
        numero_afiliado: '',
        resultado: 'rechazada_import',
        detalle: '=HYPERLINK("http://evil.tld";"x")',
      },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain('"\'=HYPERLINK(""http://evil.tld"";""x"")"');
  });

  it('round-trip: el archivo anotado (9 col + resultado/detalle) NO pasa validateHeaders — no es re-importable por el pipeline canónico', () => {
    const rows = [
      {
        dni: '123',
        nombre: 'Ana',
        apellido: 'Diaz',
        fecha_nacimiento: '2000-01-01',
        email: '',
        sin_portal: 'N',
        telefono: '',
        obra_social: '',
        numero_afiliado: '',
        resultado: 'insertada',
        detalle: '',
      },
    ];
    const csv = generateReportCsv(rows);
    const rawHeaders = csv.split('\r\n')[0].split(';');
    const { ok, unknown } = validateHeaders(rawHeaders);
    expect(ok).toBe(false);
    expect(unknown).toEqual(['resultado', 'detalle']);
  });
});

describe('buildReportFileName', () => {
  it('arma el nombre con clínica slugificada y fecha local AAAA-MM-DD', () => {
    const date = new Date(2026, 6, 20); // 20/07/2026 (mes 0-indexed)
    const fileName = buildReportFileName({ clinicName: 'Clínica Rosario Centro', date });
    expect(fileName).toBe('reporte-importacion-clinica-rosario-centro-2026-07-20.csv');
  });

  it('usa un fallback cuando no hay nombre de clínica', () => {
    const date = new Date(2026, 6, 20);
    const fileName = buildReportFileName({ clinicName: '', date });
    expect(fileName).toBe('reporte-importacion-clinica-2026-07-20.csv');
  });
});

describe('buildFullReportRows — filas vacías (F14.5, D18)', () => {
  it('excluye filas vacías del reporte sin ningún cambio adicional (se apoya en filasCrudas)', () => {
    const csv =
      `${HEADER}\n` +
      `30111222;Juan;Pérez;15/03/1985;juan@example.com;N;;;\n` +
      `;;;;;;;;\n` +
      `30222333;Maria;Gonzalez;01/01/1990;maria@example.com;N;;;\n`;
    const { filasCrudas, errores } = parseCsvPacientes(new TextEncoder().encode(csv), 'test.csv');

    const rows = buildFullReportRows({ filasCrudas, errores, reporte: null });

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.dni)).toEqual(['30111222', '30222333']);
    expect(rows.every((r) => r.resultado === RESULTADO.INSERTADA)).toBe(true);
  });
});

describe('downloadCsvReport', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
  });

  it('crea un Blob con BOM UTF-8, dispara la descarga y revoca la URL', () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadCsvReport('dni;nombre\r\n123;Ana', 'reporte.csv');

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(blob).toBeInstanceOf(Blob);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');

    clickSpy.mockRestore();
  });
});
