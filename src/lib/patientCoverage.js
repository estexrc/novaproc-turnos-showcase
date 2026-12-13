// Resuelve el nombre de cobertura de un paciente: catálogo canónico
// (health_insurance_id → nombre) con fallback al texto legacy (obra_social).
// `catalog` es un array de filas de `health_insurances` ({ id, name, ... }).
export function resolvePatientCoverageName(patient, catalog) {
  if (!patient) return null;
  const list = Array.isArray(catalog) ? catalog : [];
  const match = patient.health_insurance_id
    ? list.find((o) => o.id === patient.health_insurance_id)
    : null;
  if (match) return match.name;
  return patient.obra_social || null;
}
