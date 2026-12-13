/**
 * Utilidades clínicas puras — sin dependencias de UI ni de Supabase.
 * Extraídas de HistoriaClinica.jsx para permitir testing unitario.
 */

/**
 * Calcula el Índice de Masa Corporal.
 *
 * @param {number} weightKg  - Peso en kilogramos (> 0)
 * @param {number} heightCm  - Altura en centímetros (> 0)
 * @returns {string}         - IMC con 1 decimal (ej: "22.9")
 * @throws {Error}           - Si los valores son inválidos
 */
export function calculateIMC(weightKg, heightCm) {
  if (
    typeof weightKg !== 'number' || typeof heightCm !== 'number' ||
    !isFinite(weightKg) || !isFinite(heightCm) ||
    weightKg <= 0 || heightCm <= 0
  ) {
    throw new Error('calculateIMC: peso y altura deben ser números positivos');
  }

  const heightM = heightCm / 100;
  return (weightKg / (heightM ** 2)).toFixed(1);
}
