import { test, expect } from '@playwright/test';

test.describe('Autenticación y Dashboard', () => {
  test('debe cargar el dashboard correctamente usando la sesión guardada', async ({ page }) => {
    // Ir a la raíz, debería redirigir al dashboard correspondiente
    await page.goto('/');

    // Verificar que el Sidebar esté presente (indicador de que estamos logueados)
    await expect(page.getByRole('navigation')).toBeVisible();

    // Verificar que el título de la página o un encabezado de bienvenida sea visible
    // El Sidebar tiene el nombre de la clínica o "NovaTurnos"
    await expect(page.getByText(/NovaTurnos/i).first()).toBeVisible();
  });
});
