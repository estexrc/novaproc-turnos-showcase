import { expect } from '@playwright/test';

/**
 * Loguea a un usuario via UI. Soporta 'admin' por ahora.
 * Después del login, espera el redirect a /admin (HomeLoader resuelve por rol).
 */
export async function loginAs(page, role) {
  const credentials = {
    admin: {
      email: process.env.TEST_ADMIN_EMAIL,
      password: process.env.TEST_ADMIN_PASSWORD,
      expectedRedirect: '/admin',
    },
  };

  const creds = credentials[role];
  if (!creds?.email || !creds?.password) {
    throw new Error(`Credenciales no configuradas para role=${role}. Revisar .env.test`);
  }

  await page.goto(`${process.env.TEST_BASE_URL}/login`);

  // Selectores: el componente Input no tiene name ni id, usar placeholders
  await page.getByPlaceholder('admin@ejemplo.com').fill(creds.email);
  await page.getByPlaceholder('••••••••').fill(creds.password);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();

  // Esperar redirect a /admin (HomeLoader)
  await page.waitForURL(`**${creds.expectedRedirect}`, { timeout: 15000 });
}

/**
 * Crea un paciente de prueba via UI desde /admin/pacientes.
 * IMPORTANTE: usar siempre simulator addresses de Resend (delivered@resend.dev, etc).
 *
 * Devuelve null — el test busca al paciente por email cuando lo necesita.
 */
export async function createTestPatient(page, { email, fullName, dni }) {
  await page.goto(`${process.env.TEST_BASE_URL}/admin/pacientes`);

  // Esperar a que la vista de pacientes esté lista
  await expect(page.getByRole('button', { name: 'Nuevo paciente' })).toBeVisible({ timeout: 10000 });

  // Abrir modal
  await page.getByRole('button', { name: 'Nuevo paciente' }).click();

  // Esperar a que el dialog esté visible
  await expect(page.getByText('Nuevo registro de paciente')).toBeVisible({ timeout: 5000 });

  // Llenar formulario por placeholders (los inputs no tienen name)
  await page.getByPlaceholder('Ej. Juan Pérez').fill(fullName);
  await page.getByPlaceholder('correo@ejemplo.com').fill(email);
  await page.getByPlaceholder('Sin puntos ni guiones').fill(dni);

  // Submit (botón type=button, dispara handleSubmit via onClick)
  await page.getByRole('button', { name: 'Registrar paciente' }).click();

  // Escuchar AMBOS toasts posibles: éxito o error. Sonner toasts son transitorios
  // pero suficientemente persistentes (~4s default) para que Playwright los atrape.
  const successToast = page.getByText('Paciente registrado exitosamente');
  const errorToast = page.getByText(/Error al registrar paciente/i);

  await expect(successToast.or(errorToast)).toBeVisible({ timeout: 15000 });

  // Si apareció el toast de error, fallar con el mensaje real de Supabase
  // para que el debug sea inmediato (en vez de un timeout opaco).
  if (await errorToast.isVisible().catch(() => false)) {
    const errorText = await errorToast.textContent();
    throw new Error(`createTestPatient: el paciente no se pudo crear. Toast: "${errorText}"`);
  }

  return null;
}
