import { describe, it, expect } from 'vitest';
import { resolvePatientCoverageName } from './patientCoverage.js';

const CATALOG = [
  { id: 'hi-1', name: 'Avalian' },
  { id: 'hi-2', name: 'Swiss Medical' },
];

describe('resolvePatientCoverageName', () => {
  it('resuelve por catálogo canónico cuando health_insurance_id matchea', () => {
    const patient = { health_insurance_id: 'hi-1', obra_social: 'texto legacy ignorado' };
    expect(resolvePatientCoverageName(patient, CATALOG)).toBe('Avalian');
  });

  it('cae al texto legacy si no hay health_insurance_id', () => {
    const patient = { health_insurance_id: null, obra_social: 'OSDE (legacy)' };
    expect(resolvePatientCoverageName(patient, CATALOG)).toBe('OSDE (legacy)');
  });

  it('cae al texto legacy si el id no matchea ninguna fila del catálogo', () => {
    const patient = { health_insurance_id: 'hi-desconocido', obra_social: 'PAMI' };
    expect(resolvePatientCoverageName(patient, CATALOG)).toBe('PAMI');
  });

  it('devuelve null sin cobertura (ni canónica ni legacy)', () => {
    const patient = { health_insurance_id: null, obra_social: null };
    expect(resolvePatientCoverageName(patient, CATALOG)).toBeNull();
  });

  it('tolera catálogo vacío o no cargado aún', () => {
    const patient = { health_insurance_id: 'hi-1', obra_social: null };
    expect(resolvePatientCoverageName(patient, [])).toBeNull();
    expect(resolvePatientCoverageName(patient, undefined)).toBeNull();
  });

  it('devuelve null si patient es null/undefined', () => {
    expect(resolvePatientCoverageName(null, CATALOG)).toBeNull();
    expect(resolvePatientCoverageName(undefined, CATALOG)).toBeNull();
  });
});
