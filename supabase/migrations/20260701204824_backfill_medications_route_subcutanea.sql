-- T-COPY-POLISH (#26): backfill de medications.route con el typo "Sutcutánea".
-- El value del <option> se corrigió en el front (HistoriaClinica.jsx) a "Subcutánea";
-- esta migración normaliza las filas históricas ya persistidas con el typo.
-- Idempotente, expand-safe, no destructiva: solo datos, sin cambios de schema.

UPDATE public.medications
SET route = 'Subcutánea'
WHERE route = 'Sutcutánea';
