import fs from 'node:fs/promises'
import { test, expect } from '@playwright/test'

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

async function installApi(page, result) {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/data-transfer/import/trabajadores') return json(route, result.current.body, result.current.status)
    if (path === '/api/auth/me') return json(route, { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json(route, { settings: {} })
    if (path === '/api/state') return json(route, { state: result.state || {}, moduleVersions: {} })
    if (path === '/api/subscription') return json(route, {})
    return json(route, {})
  })
}

for (const width of [375, 1440]) test(`restaurar respaldo exige confirmación y envía una sola solicitud (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await installApi(page, { current: { status: 200, body: {} } })
  let calls = 0, release
  const paused = new Promise(resolve => { release = resolve })
  await page.route('**/api/data-transfer/import/backup', async route => {
    calls++
    await paused
    await json(route, { imported: 1 })
  })
  await page.goto('/app/transferencia')
  await page.getByLabel('Tipo de archivo').selectOption('backup')
  const opener = page.getByRole('button', { name: 'Restaurar respaldo', exact: true })
  await expect(opener).toBeDisabled()
  await page.locator('input[type="file"]').setInputFiles({ name: 'respaldo-qa.json', mimeType: 'application/json', buffer: Buffer.from('{}') })

  await opener.click()
  let dialog = page.getByRole('alertdialog', { name: 'Restaurar respaldo' })
  await expect(dialog).toContainText('reemplazará la información actual')
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(calls).toBe(0)

  await opener.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(calls).toBe(0)

  await opener.click()
  dialog = page.getByRole('alertdialog', { name: 'Restaurar respaldo' })
  await dialog.getByRole('button', { name: 'Restaurar respaldo', exact: true }).evaluate(element => { element.click(); element.click() })
  await expect.poll(() => calls).toBe(1)
  await expect(dialog.getByRole('button', { name: 'Procesando…' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  release()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Respaldo restaurado correctamente.' })).toBeVisible()
  expect(calls).toBe(1)
})

test('si la restauración falla no muestra éxito ni afirma que no hubo cambios', async ({ page }) => {
  await installApi(page, { current: { status: 200, body: {} } })
  await page.route('**/api/data-transfer/import/backup', route => json(route, { error: 'SERVER_ERROR' }, 503))
  await page.goto('/app/transferencia')
  await page.getByLabel('Tipo de archivo').selectOption('backup')
  await page.locator('input[type="file"]').setInputFiles({ name: 'respaldo-qa.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await page.getByRole('button', { name: 'Restaurar respaldo', exact: true }).click()
  await page.getByRole('alertdialog', { name: 'Restaurar respaldo' }).getByRole('button', { name: 'Restaurar respaldo', exact: true }).click()
  await expect(page.getByText('No se pudo confirmar si la importación se completó.', { exact: false })).toBeVisible()
  await expect(page.getByText('Respaldo restaurado correctamente.')).toHaveCount(0)
  await expect(page.getByText('No se guardó ningún registro:', { exact: false })).toHaveCount(0)
})

test('si cambia el archivo mientras se confirma, no restaura el archivo anterior', async ({ page }) => {
  await installApi(page, { current: { status: 200, body: {} } })
  let calls = 0
  await page.route('**/api/data-transfer/import/backup', route => { calls++; return json(route, {}) })
  await page.goto('/app/transferencia')
  await page.getByLabel('Tipo de archivo').selectOption('backup')
  const input = page.locator('input[type="file"]')
  await input.setInputFiles({ name: 'original-qa.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await page.getByRole('button', { name: 'Restaurar respaldo', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Restaurar respaldo' })
  await input.setInputFiles({ name: 'otro-qa.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await dialog.getByRole('button', { name: 'Restaurar respaldo', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('La selección o el estado del plan cambió')
  expect(calls).toBe(0)
})


test('CSV validation shows each supplied cell error, a safe report and the imported count', async ({ page }) => {
  const result = {
    current: {
      status: 400,
      body: {
        error: 'IMPORT_VALIDATION_FAILED',
        persisted: false,
        totalIssues: 2,
        truncated: false,
        issues: [
          { row: 2, column: 'rut', value: '\u00A0\t=1+1', code: 'INVALID_RUT', message: 'El RUT no tiene un dígito verificador válido.', suggestion: 'Corrige el RUT chileno y vuelve a cargar el archivo.' },
          { row: 3, column: 'nombre', value: '', code: 'REQUIRED', message: 'Este dato es obligatorio.', suggestion: 'Completa el valor antes de volver a cargar el archivo.' },
        ],
      },
    },
  }
  await installApi(page, result)
  await page.goto('/app/transferencia')
  await page.locator('input[type="file"]').setInputFiles({ name: 'personas-qa.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,rut\nQA,=1+1\n,11.111.111-1') })
  await page.getByRole('button', { name: 'Validar e importar' }).click()

  const report = page.getByRole('region', { name: 'Informe de validación' })
  await expect(report).toBeFocused()
  await expect(report.getByRole('table')).toContainText('Fila 2')
  await expect(report.getByRole('table')).toContainText('rut')
  await expect(report.getByRole('table')).toContainText('El RUT no tiene un dígito verificador válido.')
  await expect(report.getByRole('table')).toContainText('Completa el valor antes de volver a cargar el archivo.')
  await expect(page.getByText('No se guardó ningún registro: corrige el archivo y vuelve a validarlo.')).toBeVisible()

  // A retry can return the same number of issues. The report still needs to
  // receive focus so keyboard and screen-reader users hear the new result.
  await page.getByRole('button', { name: 'Validar e importar' }).click()
  await expect(report).toBeFocused()

  const downloadPromise = page.waitForEvent('download')
  await report.getByRole('button', { name: 'Descargar informe de errores' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('informe-validacion-importacion.csv')
  const savedPath = await download.path()
  expect(savedPath).not.toBeNull()
  const csv = await fs.readFile(savedPath, 'utf8')
  expect(csv).toContain("\"'\u00A0\t=1+1\"")

  await page.setViewportSize({ width: 375, height: 760 })
  await expect(report.getByRole('table')).toBeVisible()

  result.current = { status: 200, body: { imported: 2, rows: 2, mode: 'append' } }
  await page.getByRole('button', { name: 'Validar e importar' }).click()
  await expect(page.getByRole('status')).toContainText('Importación completada: se agregaron 2 registros.')
  await expect(page.getByRole('region', { name: 'Informe de validación' })).toHaveCount(0)
})

test('an uncertain import never claims that no records were saved', async ({ page }) => {
  const result = { current: { status: 503, body: { error: 'SERVER_ERROR' } } }
  await installApi(page, result)
  await page.goto('/app/transferencia')
  await page.locator('input[type="file"]').setInputFiles({ name: 'personas-qa.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,rut\nQA,11.111.111-1') })
  await page.getByRole('button', { name: 'Validar e importar' }).click()
  await expect(page.getByText('No se pudo confirmar si la importación se completó. Revisa los registros antes de volver a intentarlo para evitar duplicados.')).toBeVisible()
  await expect(page.getByText('No se guardó ningún registro: corrige el archivo y vuelve a validarlo.')).toHaveCount(0)
})

test('worker import guide documents canonical values and shows a row-level type correction', async ({ page }) => {
  const result = {
    current: {
      status: 400,
      body: {
        error: 'IMPORT_VALIDATION_FAILED',
        persisted: false,
        totalIssues: 1,
        truncated: false,
        issues: [{
          row: 2,
          column: 'tipo',
          value: 'contratista',
          code: 'INVALID_WORKER_TYPE',
          message: 'El tipo de persona no está reconocido.',
          suggestion: 'Usa permanente, esporadico o disponible.',
        }],
      },
    },
  };
  await installApi(page, result);
  await page.goto('/app/transferencia');

  const guide = page.getByRole('region', { name: 'Guía de plantilla de Personas' });
  await expect(guide).toContainText('nombre');
  await expect(guide).toContainText('nacimiento');
  await expect(guide).toContainText('region');
  await expect(guide).toContainText('comuna');
  await expect(guide).toContainText('Nunca se convierte un valor desconocido en “disponible”.');
  await guide.getByText('Ver valores admitidos', { exact: true }).click();
  await expect(guide).toContainText('Trabajador por proyecto');
  await expect(guide).toContainText('AFP Capital');
  await expect(guide).toContainText('Fonasa');
  await expect(guide).toContainText('Los Lagos');
  await expect(page.locator('input[type="file"]')).toHaveAttribute('aria-describedby', /worker-import-guide/);

  await page.locator('input[type="file"]').setInputFiles({
    name: 'personas-tipo-invalido.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('nombre,rut,tipo\nPersona QA,11.111.111-1,contratista'),
  });
  await page.getByRole('button', { name: 'Validar e importar' }).click();
  const report = page.getByRole('region', { name: 'Informe de validación' });
  await expect(report.getByRole('table')).toContainText('tipo');
  await expect(report.getByRole('table')).toContainText('El tipo de persona no está reconocido.');

  await page.setViewportSize({ width: 375, height: 760 });
  await expect(guide).toBeVisible();
});


test('an imported project worker remains visible under its lifecycle without fabricating an assignment', async ({ page }) => {
  const result = {
    current: { status: 200, body: {} },
    state: {
      trabajadores: [{
        id: 'worker-project-qa',
        nombre: 'Persona QA proyecto',
        rut: '11.111.111-1',
        tipo: 'esporadico',
        employmentProfile: 'esporadico',
        disponibilidad: 'disponible',
      }],
      asignaciones: [],
      mantenciones: [],
      restricted: [],
      minas: [],
      contratos: [],
    },
  };
  await installApi(page, result);
  await page.goto('/app/trabajadores');

  await page.getByRole('tab', { name: /Trabajador por proyecto/ }).click();
  const projectRow = page.getByRole('row').filter({ hasText: 'Persona QA proyecto' });
  await expect(projectRow).toBeVisible();
  await expect(projectRow.getByText('Disponible', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: /Trabajador disponible/ }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Persona QA proyecto' })).toHaveCount(0);
});
