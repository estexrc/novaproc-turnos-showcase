import { test as setup, expect } from '@playwright/test';

const authFile = 'playwright/.auth/user.json';

setup('authenticate', async ({ page }) => {
  // Ir a la página de login
  await page.goto('/login');

  // Completar el formulario de login con las credenciales proporcionadas
  await page.getByPlaceholder('admin@ejemplo.com').fill('admin@example.com');
  await page.getByPlaceholder('••••••••').fill(process.env.TEST_ADMIN_PASSWORD);
  
  // Click en Iniciar Sesión.
  // Captcha ON (Turnstile test key): el botón queda disabled hasta que llega el
  // token. Esperar a que esté habilitado evita la carrera (submit antes del token).
  const submitBtn = page.getByRole('button', { name: /Iniciar Sesión/i });
  await expect(submitBtn).toBeEnabled({ timeout: 15000 });
  await submitBtn.click();

  // Esperar a ser redirigido (el Dashboard suele tener el texto "Dashboard" o "NovaProc")
  // Dependiendo del rol, puede ir a /admin o /medico. 
  // Verificamos que la URL no sea /login y que haya cargado el perfil.
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 10000 });

  // Verificar que estamos dentro (buscando un elemento común del layout post-login)
  // Por ejemplo, el Sidebar o un mensaje de bienvenida.
  await expect(page.getByRole('navigation')).toBeVisible({ timeout: 10000 });

  // Guardar el estado de autenticación
  await page.context().storageState({ path: authFile });
});
