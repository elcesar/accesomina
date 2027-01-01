import { test, expect } from '@playwright/test'

async function setup(page, { role = 'rrhh', companyEnabled = true, grant = false, managed = false, book = null, bookStatus = 200 } = {}) {
  let calls = 0
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-user', role, permissions: { modules: grant ? { libroObra: true } : {} } }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: { branding: {}, modules: { libroObra: companyEnabled } } })
    if (path === '/api/subscription') return json({ managed, canOperate: true, separateServices: book ? { libroObra: book } : {} })
    if (path === '/api/state') return json({ state: { trabajadores: [{ id: 'qa-person', nombre: 'Persona QA' }], minas: [], contratos: [], mantenciones: [], restricted: [], asignaciones: [] } })
    if (path === '/api/work-books/entries') { calls++; return bookStatus === 200 ? json([{ id: 'qa-entry', subject: 'Entrada QA' }]) : json({ error: 'DENIED' }, bookStatus) }
    return json({})
  })
  return { calls: () => calls }
}

for (const role of ['rrhh', 'prevencion', 'acreditacion']) {
  test(`${role}: Reportes no solicita Libro de obra sin permiso individual`, async ({ page }) => {
    const fixture = await setup(page, { role, companyEnabled: true, book: { enabled: true, hasContractReference: true } })
    await page.goto('/app/reportes')
    await expect(page.getByRole('heading', { name: 'Reportes', exact: true })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
    expect(fixture.calls()).toBe(0)
    await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
    expect(fixture.calls()).toBe(0)
  })
}

test('perfil autorizado y servicio contratado consulta Libro de obra', async ({ page }) => {
  const fixture = await setup(page, { role: 'rrhh', grant: true, book: { enabled: true, hasContractReference: true } })
  await page.goto('/app/reportes')
  await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('1')
  expect(fixture.calls()).toBeGreaterThan(0)
})

test('sin contratación vigente no consulta, aunque el permiso individual exista', async ({ page }) => {
  const fixture = await setup(page, { role: 'rrhh', grant: true, book: { enabled: true, hasContractReference: false } })
  await page.goto('/app/reportes')
  await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
  expect(fixture.calls()).toBe(0)
})

test('la API conserva la autoridad si rechaza una consulta que parecía permitida', async ({ page }) => {
  const fixture = await setup(page, { role: 'rrhh', grant: true, book: { enabled: true, hasContractReference: true }, bookStatus: 403 })
  await page.goto('/app/reportes')
  await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
  expect(fixture.calls()).toBeGreaterThan(0)
})

test('la vista de módulo no asignado tiene un único encabezado principal', async ({ page }) => {
  await setup(page, { role: 'rrhh' })
  await page.goto('/app/vehiculos')
  await expect(page.getByRole('heading', { level: 1, name: 'Módulo no habilitado' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
})

test('empresa con módulo deshabilitado no consulta Libro de obra', async ({ page }) => {
  const fixture = await setup(page, { role: 'client_admin', companyEnabled: false })
  await page.goto('/app/reportes')
  await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
  expect(fixture.calls()).toBe(0)
})

test('servicio vencido no se consulta aunque tenga permiso individual', async ({ page }) => {
  const fixture = await setup(page, { role: 'rrhh', grant: true, book: { enabled: true, hasContractReference: true, endsAt: '2000-01-01T00:00:00Z' } })
  await page.goto('/app/reportes')
  await expect(page.getByRole('status').filter({ hasText: 'Los demás reportes siguen disponibles' })).toBeVisible()
  expect(fixture.calls()).toBe(0)
})

test('soporte global conserva acceso al servicio contratado aunque la empresa lo deshabilite', async ({ page }) => {
  const fixture = await setup(page, { role: 'domian_admin', companyEnabled: false, managed: true, book: { enabled: true, hasContractReference: true } })
  await page.goto('/app/reportes')
  await page.getByRole('tab', { name: /Reportes de clientes, contratos y proyectos/ }).click()
  await expect(page.locator('.nk-report-card').filter({ hasText: 'Libro de obra' }).locator('strong')).toHaveText('1')
  expect(fixture.calls()).toBeGreaterThan(0)
})
