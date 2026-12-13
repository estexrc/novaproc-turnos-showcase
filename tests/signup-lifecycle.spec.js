import { test, expect } from '@playwright/test';
import { confirmEmail } from './e2e/helpers/mailpit';

// Alta de un paso (F-SIGNUP-LIFECYCLE). Corre LOGUEADO-AFUERA contra Supabase
// local (captcha + confirmación de email ON). La confirmación se hace por Mailpit.
// Override de storageState: NO usar la sesión admin del setup.
test.use({ storageState: { cookies: [], origins: [] } });

const CLINIC_E2E = 'e2e00000-0000-0000-0000-000000000001';

// Captcha ON (Turnstile test key): el botón queda disabled hasta que llega el
// token. Esperar a que esté habilitado evita la carrera (submit antes del token).
async function clickWhenEnabled(locator) {
  await expect(locator).toBeEnabled({ timeout: 15000 });
  await locator.click();
}

async function fillRegisterForm(page, { fullName, dni, birthDate, email, password }) {
  await page.getByPlaceholder('Juan Pérez').fill(fullName);
  await page.getByPlaceholder('Sin puntos, ej: 30123456').fill(dni);
  await page.locator('input[type="date"]').fill(birthDate);
  await page.getByPlaceholder('paciente@ejemplo.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  // Checkbox custom (div+label con onClick): tildar haciendo click en el label.
  await page.getByText('Acepto los términos y el tratamiento de mis datos de salud').click();
}

async function loginAsPatient(page, { email, password }) {
  // Tras confirmar, el link de verify puede dejar sesión: limpiar para probar el
  // login real con email + password.
  await page.context().clearCookies();
  await page.goto('/login');
  await page.evaluate(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* noop */ }
  });
  await page.goto('/login');

  await page.getByPlaceholder('admin@ejemplo.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await clickWhenEnabled(page.getByRole('button', { name: /Iniciar Sesión/i }));

  // HomeLoader redirige PACIENTE → /paciente/dashboard
  await page.waitForURL('**/paciente/**', { timeout: 20000 });
}

test.describe('Alta de un paso — auto-registro de pacientes', () => {
  test('NO-MATCH: paciente nuevo → crea ficha y entra sin Verificación de Identidad', async ({ page }) => {
    const ts = Date.now();
    const email = `e2e-nuevo-${ts}@test.local`;
    const password = 'E2ePass123!';
    const dni = '40222333'; // no matchea ningún pre-cargado de la clínica E2E

    await page.goto(`/register?c=${CLINIC_E2E}`);
    await fillRegisterForm(page, {
      fullName: 'Nuevo Paciente E2E',
      dni,
      birthDate: '1995-05-05',
      email,
      password,
    });
    await clickWhenEnabled(page.getByRole('button', { name: /Crear Cuenta/i }));

    // Confirmación ON → pantalla neutra "Confirmá tu email"
    await expect(page.getByText(/Confirmá tu email/i)).toBeVisible({ timeout: 15000 });

    await confirmEmail(page, email);
    await loginAsPatient(page, { email, password });

    // Mi Ficha muestra el DNI ingresado; NO hay gate de verificación.
    await page.goto('/paciente/perfil');
    await expect(page.getByText('Verificación de Identidad')).toHaveCount(0);
    await expect(page.getByText(dni, { exact: true })).toBeVisible({ timeout: 10000 });
  });

  test('MATCH: paciente pre-cargado → vincula ficha existente sin Verificación de Identidad', async ({ page }) => {
    const ts = Date.now();
    const email = `e2e-match-${ts}@test.local`;
    const password = 'E2ePass123!';
    const dni = '30111222'; // pre-cargado E2E (DNI + fecha que matchean)

    await page.goto(`/register?c=${CLINIC_E2E}`);
    await fillRegisterForm(page, {
      fullName: 'Ignorado En Match',
      dni,
      birthDate: '1990-01-01',
      email,
      password,
    });
    await clickWhenEnabled(page.getByRole('button', { name: /Crear Cuenta/i }));

    await expect(page.getByText(/Confirmá tu email/i)).toBeVisible({ timeout: 15000 });

    await confirmEmail(page, email);
    await loginAsPatient(page, { email, password });

    // Mi Ficha muestra los datos del PRE-CARGADO (nombre + DNI); NO hay gate.
    await page.goto('/paciente/perfil');
    await expect(page.getByText('Verificación de Identidad')).toHaveCount(0);
    await expect(page.getByText(dni, { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Precargado E2E')).toBeVisible({ timeout: 10000 });
  });
});
