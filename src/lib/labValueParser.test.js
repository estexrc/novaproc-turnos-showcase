import { describe, it, expect } from 'vitest';
import { parseLabValue } from './labValueParser';

describe('parseLabValue', () => {

  // ── Smoke test ────────────────────────────────────────────────────────────
  it('smoke: la función existe y es callable', () => {
    expect(typeof parseLabValue).toBe('function');
  });

  // ── Vacío / nulo ──────────────────────────────────────────────────────────
  it('devuelve null para null, undefined, vacío o solo espacios', () => {
    expect(parseLabValue(null)).toBeNull();
    expect(parseLabValue(undefined)).toBeNull();
    expect(parseLabValue('')).toBeNull();
    expect(parseLabValue('   ')).toBeNull();
  });

  // ── Enteros ───────────────────────────────────────────────────────────────
  it('parsea enteros sin separador de miles', () => {
    expect(parseLabValue('92')).toBe(92);
    expect(parseLabValue('12000')).toBe(12000);
  });

  it('trimea espacios alrededor de un número limpio', () => {
    expect(parseLabValue(' 92 ')).toBe(92);
  });

  // ── Decimales (punto o coma, D7) ──────────────────────────────────────────
  it('parsea decimal con punto', () => {
    expect(parseLabValue('12.5')).toBe(12.5);
    expect(parseLabValue('0.88')).toBe(0.88);
  });

  it('parsea decimal con coma (convención AR)', () => {
    expect(parseLabValue('12,5')).toBe(12.5);
    expect(parseLabValue('0,88')).toBe(0.88);
  });

  it('D7: un único separador con dígitos a ambos lados es SIEMPRE decimal, nunca miles ("12.000" → 12)', () => {
    expect(parseLabValue('12.000')).toBe(12);
  });

  // ── Signo negativo ────────────────────────────────────────────────────────
  it('acepta signo negativo inicial (determinaciones como exceso de base)', () => {
    expect(parseLabValue('-2.5')).toBe(-2.5);
    expect(parseLabValue('-5')).toBe(-5);
  });

  // ── Todo lo demás → null (criterio estricto) ─────────────────────────────
  it('devuelve null ante multi-separador o formato mixto', () => {
    expect(parseLabValue('1.234,56')).toBeNull();
    expect(parseLabValue('1,234.56')).toBeNull();
  });

  it('devuelve null ante calificadores de límite de detección', () => {
    expect(parseLabValue('<0.01')).toBeNull();
    expect(parseLabValue('>500')).toBeNull();
  });

  it('devuelve null ante valor + calificador anexo', () => {
    expect(parseLabValue('1.2 (limítrofe)')).toBeNull();
  });

  it('devuelve null ante texto cualitativo puro', () => {
    expect(parseLabValue('Reactivo')).toBeNull();
    expect(parseLabValue('No reactivo')).toBeNull();
    expect(parseLabValue('O positivo')).toBeNull();
  });

  it('devuelve null ante rango de texto libre', () => {
    expect(parseLabValue('70-110')).toBeNull();
  });

  it('devuelve null ante separador sin dígitos a ambos lados', () => {
    expect(parseLabValue('12.')).toBeNull();
    expect(parseLabValue(',5')).toBeNull();
  });

});
