import { test, expect } from '@playwright/test';

test.describe('Flujo Clínico y Gestión de Pacientes', () => {
  test('debe permitir buscar un paciente y ver su ficha', async ({ page }) => {
    // 1. Ir a la raíz (usando la sesión guardada)
    await page.goto('/');

    // 2. Navegar a la sección de Pacientes
    // El Sidebar tiene un enlace a "Pacientes"
    await page.getByRole('link', { name: /Pacientes/i }).click();

    // 3. Verificar que cargó el directorio de pacientes
    await expect(page.getByText(/Directorio de Pacientes/i)).toBeVisible();

    // 4. Buscar un paciente por DNI (usando el valor de prueba del sistema)
    const searchInput = page.getByPlaceholder(/Buscar por nombre o DNI/i);
    await searchInput.fill('45667789');

    // 5. Verificar que el paciente aparece en la lista
    await expect(page.getByText(/Probando Ramirez/i)).toBeVisible();

    // 6. Abrir la ficha del paciente (Botón "Ver ficha" - icono Eye)
    // En la tabla, los botones están en el grupo hover del card.
    // Usamos el botón que tenga el título "Ver ficha" o el icono lucide-eye.
    const viewButton = page.locator('button[title="Ver ficha"]').first();
    await viewButton.click();

    // 7. Verificar que el Dialog de la ficha se abre y muestra el nombre
    await expect(page.getByRole('heading', { name: /Ficha:/i })).toBeVisible();
    await expect(page.getByText(/Probando Ramirez/i).last()).toBeVisible();
  });
});
