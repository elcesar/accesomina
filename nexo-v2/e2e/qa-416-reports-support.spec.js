import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function setup(page, { role = 'rrhh', bookStatus = 403, licensed = false, failState = false, companyBookAllowed = false } = {}) {
  let currentBookStatus = bookStatus
  let stateFails = failState
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-user', role, permissions: { modules: {} } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: { branding: {}, modules: { libroObra: companyBookAllowed } } })
    if (path === '/api/subscription') return json(licensed ? { managed: true, canOperate: true, separateServices: { libroObra: { enabled: true, hasContractReference: true } } } : { managed: false, canOperate: true })
    if (path === '/api/subscriptions/admin/access') return json({ capabilities: ['read'] })
    if (path === '/api/state') {
      if (stateFails) return json({ error: 'SERVER_ERROR' }, 500)
      return json({ state: { trabajadores: [{ id: 'qa-person', nombre: 'Persona QA' }], minas: [{ id: 'qa-client', nombre: 'Cliente QA' }], contratos: [], mantenciones: [], restricted: [], asignaciones: [] } })
    }
    if (path === '/api/work-books/entries') {
      if (currentBookStatus !== 200) return json({ error: currentBookStatus === 403 ? 'MODULE_PERMISSION_DENIED' : 'SERVER_ERROR' }, currentBookStatus)
      return json([{ id: 'qa-book', subject: 'Registro QA' }])
    }
    return json({})
  })
  return { recoverBook: () => { currentBookStatus = 200 }, recoverState: () => { stateFails = false } }
}

for (const width of [390, 1440]) {
  test(`Reportes conserva datos si Libro de Obra está restringido (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await setup(page)
    await page.goto('/app/reportes')
    await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
    await page.getByRole('tab', { name: /Reportes de trabajadores/ }).click()
    await expect(page.locator('.nk-report-card').filter({ has: page.getByText('Personas', { exact: true }) }).locator('strong')).toHaveText('1')
    await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
    await expect(page.locator('.nk-report-card').filter({ hasText: 'Clientes' }).locator('strong')).toHaveText('1')
    await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('No disponible')
    await expect(page.getByTitle('Descargar Libro de obra')).toBeDisabled()
    await expect(page.getByText('Registros disponibles (parcial)')).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'su descarga excluyen Libro de Obra' })).toBeVisible()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Descargar categoría parcial' }).click()
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv).toContain('qa-client')
    expect(csv).not.toContain('qa-book')
  })
}

test('error técnico de Libro de Obra se informa y permite reintentar sin ocultar otros reportes', async ({ page }) => {
  const fixture = await setup(page, { role: 'client_admin', bookStatus: 500, companyBookAllowed: true })
  await page.goto('/app/reportes')
  await expect(page.getByRole('alert').filter({ hasText: 'No fue posible cargar Libro de Obra' })).toBeVisible()
  await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Clientes' }).locator('strong')).toHaveText('1')
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('No disponible')
  await expect(page.getByRole('button', { name: 'Descargar categoría parcial' })).toBeVisible()
  fixture.recoverBook()
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('1')
  await expect(page.getByRole('button', { name: 'Descargar categoría', exact: true })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'No fue posible cargar Libro de Obra' })).toHaveCount(0)
})

test('error de datos principales se comunica y permite recuperar los reportes', async ({ page }) => {
  const fixture = await setup(page, { bookStatus: 200, failState: true })
  await page.goto('/app/reportes')
  await expect(page.getByRole('alert').filter({ hasText: 'Ocurrió un problema' })).toBeVisible()
  fixture.recoverState()
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
  await page.getByRole('tab', { name: /Reportes de trabajadores/ }).click()
  await expect(page.locator('.nk-report-card').filter({ has: page.getByText('Personas', { exact: true }) }).locator('strong')).toHaveText('1')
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

test('un rol con permiso individual no accede si no consta contratación legacy', async ({ page }) => {
  await setup(page, { role: 'rrhh', bookStatus: 200 })
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { id: 'qa-user', role: 'rrhh', permissions: { modules: { libroObra: true } } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } } }))
  await page.route('**/api/settings', route => route.fulfill({ json: { settings: { branding: {}, modules: { libroObra: true } } } }))
  await page.goto('/app/libro-obra')
  await expect(page.getByRole('heading', { name: 'Este servicio requiere contratación independiente' })).toBeVisible()
})

test('un rol con permiso individual no accede si falta referencia contractual', async ({ page }) => {
  await setup(page, { role: 'rrhh', bookStatus: 200 })
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { id: 'qa-user', role: 'rrhh', permissions: { modules: { libroObra: true } } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } } }))
  await page.route('**/api/settings', route => route.fulfill({ json: { settings: { branding: {}, modules: { libroObra: true } } } }))
  await page.route('**/api/subscription', route => route.fulfill({ json: { managed: false, canOperate: true, separateServices: { libroObra: { enabled: true } } } }))
  await page.goto('/app/libro-obra')
  await expect(page.getByRole('heading', { name: 'Este servicio requiere contratación independiente' })).toBeVisible()
})

test('un rol autorizado accede usando el indicador sin recibir la referencia contractual', async ({ page }) => {
  await setup(page, { role: 'rrhh', bookStatus: 200, licensed: true })
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { id: 'qa-user', role: 'rrhh', permissions: { modules: { libroObra: true } } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } } }))
  await page.route('**/api/settings', route => route.fulfill({ json: { settings: { branding: {}, modules: { libroObra: true } } } }))
  await page.goto('/app/libro-obra')
  await expect(page.getByRole('heading', { name: 'Libro de obra', level: 1 })).toBeVisible()
  await expect(page.getByText('Este servicio requiere contratación independiente')).toHaveCount(0)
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

test('administración global puede registrar contratación independiente de empresa legacy sin cambiar su plan', async ({ page }) => {
  await setup(page, { role: 'domian_admin', bookStatus: 200 })
  let saved
  const company = { id: 'qa-legacy', name: 'Empresa legacy QA', rut: '00.000.000-0', managed: false }
  await page.route('**/api/subscriptions/admin/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ json: body })
    if (path.endsWith('/access')) return json({ capabilities: ['read', 'services.manage'] })
    if (path.endsWith('/companies')) return json({ companies: [company] })
    if (path.endsWith('/catalog')) return json({ plans: [], packages: [] })
    if (path.endsWith('/requests')) return json({ requests: [], commercialRequests: [] })
    if (path.endsWith('/companies/qa-legacy/services')) {
      saved = route.request().postDataJSON()
      return json({ separateServices: saved.services })
    }
    if (path.endsWith('/companies/qa-legacy')) return json({ legacy: true, managed: false, contract: null, packages: [], requests: [], separateServices: {} })
    return json({ events: [], items: [] })
  })
  await page.goto('/app/administracion-planes?empresa=qa-legacy')
  await page.getByText('Contrataciones independientes', { exact: true }).click()
  const book = page.getByRole('group', { name: 'Libro de Obra' })
  await book.getByRole('checkbox', { name: 'Contratación habilitada' }).check()
  await book.getByLabel('Referencia del acuerdo').fill('Contrato QA')
  await page.getByLabel('Motivo del cambio *').fill('Contrato verificado QA')
  expect(saved).toBeUndefined()
  await page.getByRole('button', { name: 'Guardar contrataciones independientes' }).click()
  await expect.poll(() => saved?.services?.libroObra?.enabled).toBe(true)
  expect(saved.services.libroObra.reference).toBe('Contrato QA')
  expect(saved.reason).toBe('Contrato verificado QA')
  expect(saved).not.toHaveProperty('planCode')
})

test('un administrador de empresa no accede al editor comercial global', async ({ page }) => {
  await setup(page, { role: 'client_admin', bookStatus: 200 })
  await page.goto('/app/administracion-planes?empresa=qa-legacy')
  await expect(page.getByRole('heading', { name: 'Acceso reservado a Nexo Klar' })).toBeVisible()
  await expect(page.getByText('Contrataciones independientes', { exact: true })).toHaveCount(0)
})


test('distingue módulo de empresa deshabilitado de falta de acceso personal', async ({ page }) => {
  await setup(page, { role: 'consulta', bookStatus: 403 })
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    user: { id: 'qa-user', role: 'consulta', permissions: { modules: { libroObra: false } } },
    tenant: { id: 'qa-tenant', name: 'Empresa ficticia QA' },
  } }))
  await page.goto('/app/libro-obra')
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Este módulo no está habilitado para tu empresa.')
  await expect(alert).toContainText('solicita ayuda al administrador de tu empresa')

  await page.route('**/api/settings', route => route.fulfill({ json: {
    settings: { branding: {}, modules: { libroObra: true } },
  } }))
  await page.reload()
  await expect(alert).toContainText('Este módulo no está asignado a tu cuenta o tu perfil no permite el acceso.')
  await expect(alert).toContainText('solicita ayuda al administrador de tu empresa')
  await expect(alert).not.toContainText('no está habilitado para tu empresa')
})
