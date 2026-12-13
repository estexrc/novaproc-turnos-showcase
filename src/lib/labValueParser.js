/**
 * Parser tolerante de valores de laboratorio (F-LAB-EVOLUCION.2, D7).
 *
 * `lab_order_items.valor` es `text` libre (sin CHECK en DB, ver
 * docs/audits/AUDIT-F-LAB-EVOLUCION-as-is.md §a) — puede traer números limpios,
 * calificadores ("<0.01"), texto cualitativo ("Reactivo") o basura de tipeo.
 *
 * Criterio ESTRICTO (D7): solo parsea strings que son ENTERAMENTE un número.
 * Cualquier carácter extra devuelve null — preferimos no graficar un punto
 * antes que graficarlo mal. Regla de separador (ambigüedad "12.000"): un único
 * "." o "," con dígitos a ambos lados siempre se interpreta como decimal,
 * nunca como separador de miles.
 */

const INTEGER_RE = /^-?\d+$/;
const DECIMAL_RE = /^-?\d+[.,]\d+$/;

export function parseLabValue(raw) {
  if (raw === null || raw === undefined) return null;

  const trimmed = String(raw).trim();
  if (trimmed === '') return null;

  if (INTEGER_RE.test(trimmed)) {
    return parseInt(trimmed, 10);
  }

  if (DECIMAL_RE.test(trimmed)) {
    return parseFloat(trimmed.replace(',', '.'));
  }

  return null;
}
