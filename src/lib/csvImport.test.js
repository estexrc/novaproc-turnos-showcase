import { describe, it, expect } from 'vitest';
import { parseCsvPacientes } from './csvImport.js';

const HEADER = 'dni;nombre;apellido;fecha_nacimiento;email;sin_portal;telefono;obra_social;numero_afiliado';

function csvBytes(text) {
  return new TextEncoder().encode(text);
}

describe('parseCsvPacientes — filasCrudas (F14.4)', () => {
  it('devuelve un Map con los valores originales (sin normalizar) de una fila válida', () => {
    const csv = `${HEADER}\n30111222;Juan;Pérez;15/03/1985;juan@example.com;N;341-555-1234;OSDE;123456\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.filasCrudas).toBeInstanceOf(Map);
    expect(result.filasCrudas.get(1)).toEqual({
      dni: '30111222',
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

  it('retiene el valor crudo (no el normalizado) — dni con puntos queda con puntos', () => {
    const csv = `${HEADER}\n40.444.555;Ana;Díaz;05/07/1975;ana@example.com;n;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.filasCrudas.get(1).dni).toBe('40.444.555');
  });

  it('cubre filas que fallan la validación Zod (fecha inválida)', () => {
    const csv = `${HEADER}\n30111222;Juan;Pérez;31/02/1990;juan@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.errores.length).toBeGreaterThan(0);
    expect(result.filasCrudas.get(1)).toMatchObject({ dni: '30111222', fecha_nacimiento: '31/02/1990' });
  });

  it('cubre filas descartadas por duplicado intra-archivo', () => {
    const csv =
      `${HEADER}\n` +
      `30555666;Lucia;Fernandez;01/01/1990;lucia@example.com;N;;;\n` +
      `30555666;Lucia;F.;02/02/1991;lucia2@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.filasValidas).toHaveLength(1);
    expect(result.filasCrudas.get(2)).toMatchObject({ dni: '30555666', apellido: 'F.' });
  });

  it('devuelve un Map vacío cuando el archivo no matchea el template (error de headers)', () => {
    const csv = 'dni;nombre\n30111222;Juan\n';
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.errorArchivo).not.toBeNull();
    expect(result.filasCrudas).toBeInstanceOf(Map);
    expect(result.filasCrudas.size).toBe(0);
  });
});

describe('parseCsvPacientes — filas vacías (F14.5, D18)', () => {
  it('ignora una fila estructuralmente vacía intermedia sin afectar la numeración de las siguientes', () => {
    const csv =
      `${HEADER}\n` +
      `30111222;Juan;Pérez;15/03/1985;juan@example.com;N;;;\n` +
      `;;;;;;;;\n` +
      `30222333;Maria;Gonzalez;01/01/1990;maria@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.resumen.filasVacias).toBe(1);
    expect(result.resumen.total).toBe(2);
    expect(result.resumen.validas).toBe(2);
    expect(result.errores).toHaveLength(0);
    // La fila 3 del archivo original sigue siendo "fila: 3" — no se renumera a 2
    // por haber saltado la fila vacía intermedia (fila 2).
    expect(result.filasValidas.map((f) => f.fila)).toEqual([1, 3]);
    expect(result.filasCrudas.has(2)).toBe(false);
    expect(result.filasCrudas.get(3)).toMatchObject({ dni: '30222333' });
  });

  it('ignora una fila con campos solo de espacios en blanco (equivalente a vacía tras trim)', () => {
    const csv = `${HEADER}\n ; ; ; ; ; ; ; ; \n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.resumen.filasVacias).toBe(1);
    expect(result.resumen.total).toBe(0);
    expect(result.filasCrudas.size).toBe(0);
  });

  it('no ignora una fila con al menos un campo no vacío', () => {
    const csv = `${HEADER}\n;;;;;;;;123\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.resumen.filasVacias).toBe(0);
    expect(result.resumen.total).toBe(1);
  });

  it('reporta filasVacias: 0 cuando el archivo no matchea el template', () => {
    const csv = 'dni;nombre\n30111222;Juan\n';
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');
    expect(result.resumen.filasVacias).toBe(0);
  });
});

describe('parseCsvPacientes — rango de fecha_nacimiento (F14.5, D19)', () => {
  it('rechaza una fecha de nacimiento futura', () => {
    const csv = `${HEADER}\n30111222;Juan;Pérez;31/12/2099;juan@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.filasValidas).toHaveLength(0);
    expect(result.errores).toContainEqual(
      expect.objectContaining({ fila: 1, campo: 'fecha_nacimiento' })
    );
    expect(result.errores[0].motivo).toMatch(/futura/i);
  });

  it('rechaza una fecha de nacimiento anterior a 1900', () => {
    const csv = `${HEADER}\n30111222;Juan;Pérez;01/01/1899;juan@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.filasValidas).toHaveLength(0);
    expect(result.errores).toContainEqual(
      expect.objectContaining({ fila: 1, campo: 'fecha_nacimiento' })
    );
    expect(result.errores[0].motivo).toMatch(/1900/);
  });

  it('acepta el límite exacto 1900-01-01', () => {
    const csv = `${HEADER}\n30111222;Juan;Pérez;01/01/1900;juan@example.com;N;;;\n`;
    const result = parseCsvPacientes(csvBytes(csv), 'test.csv');

    expect(result.errores).toHaveLength(0);
    expect(result.filasValidas).toHaveLength(1);
  });
});
