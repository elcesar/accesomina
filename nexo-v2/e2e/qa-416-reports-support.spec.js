import { test, expect } from '@playwright/test'

async function setup(page, { role = 'rrhh', bookStatus = 403, licensed = false, failState = false } = {}) {
  let firstBookRequest = true
  let firstStateRequest = true
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-user', role, permissions: { modules: {} } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: { branding: {}, modules: { libroObra: false } } })
    if (path === '/api/subscription') return json(licensed ? { managed: true, canOperate: true, separateServices: { libroObra: { enabled: true } } } : { managed: false, canOperate: true })
    if (path === '/api/subscriptions/admin/access') return json({ capabilities: ['read'] })
    if (path === '/api/state') {
      if (failState && firstStateRequest) { firstStateRequest = false; return json({ error: 'SERVER_ERROR' }, 500) }
      return json({ state: { trabajadores: [{ id: 'qa-person', nombre: 'Persona QA' }], minas: [{ id: 'qa-client', nombre: 'Cliente QA' }], contratos: [], mantenciones: [], restricted: [], asignaciones: [] } })
    }
    if (path === '/api/work-books/entries') {
      if (firstBookRequest && bookStatus !== 200) { firstBookRequest = false; return json({ error: bookStatus === 403 ? 'MODULE_PERMISSION_DENIED' : 'SERVER_ERROR' }, bookStatus) }
      return json([{ id: 'qa-book', subject: 'Registro QA' }])
    }
    return json({})
  })
}

for (const width of [390, 1440]) {
  test(`Reportes conserva datos si Libro de Obra está restringido (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await setup(page)
    await page.goto('/app/reportes')
    await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
    await page.getByRole('tab', { name: /Reportes de trabajadores/ }).click()
    await expect(page.locator('.nk-report-card').filter({ hasText: 'Personas' }).locator('strong')).toHaveText('1')
    await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
    await expect(page.locator('.nk-report-card').filter({ hasText: 'Clientes' }).locator('strong')).toHaveText('1')
    await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('No disponible')
    await expect(page.getByTitle('Descargar Libro de obra')).toBeDisabled()
  })
}

test('error técnico de Libro de Obra se informa y permite reintentar sin ocultar otros reportes', async ({ page }) => {
  await setup(page, { role: 'client_admin', bookStatus: 500 })
  await page.goto('/app/reportes')
  await expect(page.getByRole('alert')).toContainText('No fue posible cargar Libro de Obra')
  await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Clientes' }).locator('strong')).toHaveText('1')
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('No disponible')
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('1')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('error de datos principales se comunica y permite recuperar los reportes', async ({ page }) => {
  await setup(page, { bookStatus: 200, failState: true })
  await page.goto('/app/reportes')
  await expect(page.getByRole('alert')).toContainText('Ocurrió un problema')
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
  await page.getByRole('tab', { name: /Reportes de trabajadores/ }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Personas' }).locator('strong')).toHaveText('1')
})

test('soporte accede al módulo contratado con límite de empresa deshabilitado', async ({ page }) => {
  await setup(page, { role: 'domian_admin', bookStatus: 200, licensed: true })
  await page.goto('/app/libro-obra')
  await expect(page.getByText('Módulo no habilitado')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Libro de obra', level: 1 })).toBeVisible()
})

test('soporte no elude la contratación independiente', async ({ page }) => {
  await setup(page, { role: 'domian_admin', bookStatus: 200, licensed: true })
  await page.route('**/api/subscription', route => route.fulfill({ json: { managed: true, canOperate: true, separateServices: {} } }))
  await page.goto('/app/libro-obra')
  await expect(page.getByRole('heading', { name: 'Este servicio requiere contratación independiente' })).toBeVisible()
})

test('administrador puede asignar expresamente Libro de Obra a los tres perfiles', async ({ page }) => {
  await setup(page, { role: 'client_admin', bookStatus: 200 })
  await page.route('**/api/settings', route => route.fulfill({ json: { settings: { branding: {}, modules: { libroObra: true } } } }))
  await page.route('**/api/users', route => route.fulfill({ json: [] }))
  await page.goto('/app/usuarios')
  await page.getByRole('button', { name: 'Dar acceso', exact: true }).click()
  for (const role of ['rrhh', 'prevencion', 'acreditacion']) {
    await page.getByLabel('Permiso', { exact: true }).selectOption(role)
    const option = page.getByRole('checkbox', { name: 'Libro de obra' })
    await expect(option).toBeEnabled()
    await expect(option).not.toBeChecked()
    await option.check()
    await expect(option).toBeChecked()
    await option.uncheck()
  }
})
