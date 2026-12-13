/**
 * F-BUG4 — Validación end-to-end post-fixes
 * Verifica: unicode legible, banner en ambas tabs de Turnos y en Calendario,
 * y que desaparece en todos los lugares post-guardado de ficha médica.
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE_URL = 'http://localhost:5173';
const EMAIL = 'owner-final-check@novaproc.com';
const PASSWORD = 'Test1234!';
const SCREENSHOT_DIR = path.join(__dirname, '..', 'screenshots-f-bug4-v2');

function shot(page, name) {
  return page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: false });
}

function log(symbol, label, detail = '') {
  console.log(`${symbol} ${label}${detail ? ': ' + detail : ''}`);
}

/** Banner de TURNOS: div amber con <p> dentro */
async function getTurnosBanner(page) {
  const el = page.locator('div.bg-amber-50 p').first();
  const visible = await el.isVisible().catch(() => false);
  return visible ? el.textContent() : null;
}

/** Banner de CALENDARIO: <p class="type-meta text-slate-500"> con texto de ficha */
async function getCalendarioBanner(page) {
  // El banner defensivo en Calendario es un <p> sin wrapper amber;
  // lo distinguimos por el texto que contiene "ficha médica"
  const el = page.locator('p.type-meta.text-slate-500').filter({ hasText: /ficha/i }).first();
  const visible = await el.isVisible().catch(() => false);
  return visible ? el.textContent() : null;
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: false, slowMo: 300 });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  // ─── PASO 1: Login ─────────────────────────────────────────────────────────
  console.log('\n── PASO 1: Login ──');
  await page.goto(`${BASE_URL}/login`);
  await page.waitForLoadState('networkidle');
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/owner/, { timeout: 15000 });
  log('✅', 'Login OK', `URL: ${page.url()}`);

  // ─── PASO 2: /owner/calendario ─────────────────────────────────────────────
  console.log('\n── PASO 2: /owner/calendario ──');
  await page.goto(`${BASE_URL}/owner/calendario`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);

  const calBannerText = await getCalendarioBanner(page);
  await shot(page, '02-calendario-pre');

  if (calBannerText) {
    log('✅', 'Banner en /owner/calendario visible');
    log('   ', 'Texto literal', JSON.stringify(calBannerText));
    log(calBannerText.includes('\\u00') ? '❌' : '✅',
        calBannerText.includes('\\u00') ? 'UNICODE GARBLED' : 'Texto sin unicode garbled');
  } else {
    log('❌', 'Banner NO visible en /owner/calendario');
  }

  // ─── PASO 3: /owner/turnos — ambas tabs ────────────────────────────────────
  console.log('\n── PASO 3: /owner/turnos ──');
  await page.goto(`${BASE_URL}/owner/turnos`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);

  // Tab "Agenda Hoy" (por defecto)
  const agendaBanner = await getTurnosBanner(page);
  await shot(page, '03a-turnos-agenda-hoy-pre');

  if (agendaBanner) {
    log('✅', 'Banner en Turnos / "Agenda Hoy" visible');
    log('   ', 'Texto literal', JSON.stringify(agendaBanner));
    log(agendaBanner.includes('\\u00') ? '❌' : '✅',
        agendaBanner.includes('\\u00') ? 'UNICODE GARBLED' : 'Texto sin unicode garbled');
  } else {
    log('❌', 'Banner NO visible en Turnos / "Agenda Hoy"');
  }

  // Tab "Historial Turnos"
  await page.click('button:has-text("Historial Turnos")');
  await page.waitForTimeout(600);
  const historialBanner = await getTurnosBanner(page);
  await shot(page, '03b-turnos-historial-pre');

  if (historialBanner) {
    log('✅', 'Banner en Turnos / "Historial Turnos" visible');
    log('   ', 'Texto literal', JSON.stringify(historialBanner));
  } else {
    log('❌', 'Banner NO visible en Turnos / "Historial Turnos"');
  }

  // ─── PASO 4: Guardar ficha médica ─────────────────────────────────────────
  console.log('\n── PASO 4: Guardar ficha médica ──');
  await page.goto(`${BASE_URL}/owner/ajustes`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);

  // Scroll hasta la sección "Ficha Médica"
  const fichaHeading = page.locator('text=Ficha Médica').first();
  if (await fichaHeading.isVisible().catch(() => false)) {
    await fichaHeading.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  }
  await shot(page, '04a-ajustes-antes');

  const specialtyInput = page.locator('input[placeholder="Ej: Kinesiología"]');
  await specialtyInput.waitFor({ state: 'visible', timeout: 6000 });
  await specialtyInput.clear();
  await specialtyInput.fill('Clínica Médica');
  log('✅', 'specialty rellenado');

  const licenseInput = page.locator('input[placeholder="Ej: MP 12345"]');
  await licenseInput.waitFor({ state: 'visible', timeout: 6000 });
  await licenseInput.clear();
  await licenseInput.fill('MP 88001');   // license única
  log('✅', 'license_number rellenado: MP 88001');

  await shot(page, '04b-ajustes-rellenado');

  const saveBtn = page.locator('button[type="submit"]:has-text("Guardar ficha")');
  await saveBtn.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(400);

  if (await saveBtn.isDisabled()) {
    log('❌', 'Botón "Guardar ficha" disabled — revisar validación');
    await shot(page, '04c-error-disabled');
    await browser.close();
    return;
  }

  await saveBtn.click();
  log('✅', 'Click "Guardar ficha" OK');
  await page.waitForTimeout(3000);
  await shot(page, '04c-ajustes-post-save');

  // Detectar toast antes de que desaparezca
  const toastEl = page.locator('[data-sonner-toast]').first();
  const toastText = await toastEl.textContent().catch(() => null);
  if (toastText) {
    log('✅', 'Toast detectado', toastText.trim());
  } else {
    log('⚠️', 'Toast no capturado (pudo desaparecer antes del check)');
  }

  // ─── PASO 5: F5 ─────────────────────────────────────────────────────────────
  console.log('\n── PASO 5: F5 (reload) ──');
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);
  log('✅', 'Recarga completada');

  // ─── PASO 6: /owner/calendario post-ficha ──────────────────────────────────
  console.log('\n── PASO 6: /owner/calendario post-ficha ──');
  await page.goto(`${BASE_URL}/owner/calendario`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2500);

  const calPost = await getCalendarioBanner(page);
  await shot(page, '06-calendario-post');

  if (calPost) {
    log('❌', 'Banner TODAVÍA visible en /owner/calendario post-ficha', JSON.stringify(calPost));
  } else {
    log('✅', 'Banner desapareció en /owner/calendario');
  }

  const agendaSpan = page.locator('span.type-meta:has-text("Agenda de")');
  if (await agendaSpan.isVisible().catch(() => false)) {
    log('✅', 'Span "Agenda de ..." visible', (await agendaSpan.textContent()).trim());
  } else {
    log('⚠️', 'Span "Agenda de ..." no detectado (puede estar en dropdown)');
  }

  // ─── PASO 7: /owner/turnos post-ficha ─────────────────────────────────────
  console.log('\n── PASO 7: /owner/turnos post-ficha ──');
  await page.goto(`${BASE_URL}/owner/turnos`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2500);

  const turnosAgendaPost = await getTurnosBanner(page);
  await shot(page, '07a-turnos-agenda-hoy-post');

  log(turnosAgendaPost ? '❌' : '✅',
      turnosAgendaPost
        ? 'Banner TODAVÍA visible en Turnos / "Agenda Hoy" post-ficha'
        : 'Banner desapareció en Turnos / "Agenda Hoy"');

  await page.click('button:has-text("Historial Turnos")');
  await page.waitForTimeout(600);
  const turnosHistPost = await getTurnosBanner(page);
  await shot(page, '07b-turnos-historial-post');

  log(turnosHistPost ? '❌' : '✅',
      turnosHistPost
        ? 'Banner TODAVÍA visible en Turnos / "Historial Turnos" post-ficha'
        : 'Banner desapareció en Turnos / "Historial Turnos"');

  console.log(`\n── FIN — Screenshots: ${SCREENSHOT_DIR} ──\n`);
  await browser.close();
}

main().catch(err => {
  console.error('\nSCRIPT ERROR:', err.message);
  process.exit(1);
});
