// globalSetup de Playwright: re-siembra los fixtures E2E en Supabase LOCAL antes
// de cada corrida. Cierra el footgun del caso MATCH (single-use): el pre-cargado
// queda fresco en cada `playwright test`, sin tener que correr `npm run seed:e2e`
// a mano.
//
// El guard local-only vive en seedE2E(): si la URL resuelta no es local, lanza y
// la suite falla claro (no se escribe nada).
import { seedE2E } from '../../scripts/seed-e2e.mjs';

export default async function globalSetup() {
  console.log('[global-setup] Sembrando fixtures E2E (local)...');
  await seedE2E();
  console.log('[global-setup] Fixtures listos.');
}
