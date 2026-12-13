import { describe, it, expect } from 'vitest';
import { calculateIMC } from './clinical';

describe('calculateIMC', () => {

  // ── Smoke test ────────────────────────────────────────────────────────────
  it('smoke: la función existe y es callable', () => {
    expect(typeof calculateIMC).toBe('function');
  });

  // ── Casos normales ────────────────────────────────────────────────────────
  it('calcula correctamente IMC normal (70 kg, 175 cm → 22.9)', () => {
    expect(calculateIMC(70, 175)).toBe('22.9');
  });

  it('calcula correctamente IMC bajo peso (50 kg, 175 cm → 16.3)', () => {
    expect(calculateIMC(50, 175)).toBe('16.3');
  });

  it('calcula correctamente IMC obesidad (120 kg, 170 cm → 41.5)', () => {
    expect(calculateIMC(120, 170)).toBe('41.5');
  });

  it('devuelve 1 decimal exacto (68 kg, 172 cm)', () => {
    const result = calculateIMC(68, 172);
    expect(result).toMatch(/^\d+\.\d$/);   // formato "XX.X"
  });

  // ── Manejo de errores ─────────────────────────────────────────────────────
  it('lanza error cuando altura es 0', () => {
    expect(() => calculateIMC(70, 0)).toThrow();
  });

  it('lanza error cuando peso es 0', () => {
    expect(() => calculateIMC(0, 175)).toThrow();
  });

  it('lanza error cuando peso es negativo', () => {
    expect(() => calculateIMC(-10, 175)).toThrow();
  });

  it('lanza error cuando altura es negativa', () => {
    expect(() => calculateIMC(70, -5)).toThrow();
  });

  it('lanza error cuando peso es NaN', () => {
    expect(() => calculateIMC(NaN, 175)).toThrow();
  });

  it('lanza error cuando los valores no son números', () => {
    expect(() => calculateIMC('70', 175)).toThrow();
    expect(() => calculateIMC(70, '175')).toThrow();
  });

});
