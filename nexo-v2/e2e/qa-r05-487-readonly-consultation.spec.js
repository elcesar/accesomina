import { test, expect } from '@playwright/test'

async function readOnlySession(page) {
  const person = { id: 'qa-person', nombre: 'Persona QA', rut: '11.111.111-1', especialidad: 'Operador/a', tipo: 'disponible', mineras: ['qa-client'] }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ json: body })
    if (path === '/api/auth/me') return json({
      user: { id: 'qa-user', name: 'Auditor QA', role: 'consulta', permissions: { modules: { trabajadores: true, minas: true, contratos: true, mantenciones: true, alertas: true, vehiculos: true } } },
      tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf',
    })
    if (path === '/api/settings') return json({ settings: { branding: {}, modules: {} } })
    if (path === '/api/state') return json({ state: {
      trabajadores: [person], minas: [{ id: 'qa-client', nombre: 'Cliente QA', estado: 'activo' }],
      mantenciones: [], proyectos: [], contratos: [], asignaciones: [], restricted: [], vehiculos: [],
    }, moduleVersions: {} })
    if (path === '/api/subscription') return json({ managed: false, canOperate: true })
    if (path === '/api/state/records/trabajadores/qa-person') return json({ record: person, revision: 'qa-revision' })
    return json({})
  })
}

for (const width of [390, 1440]) {
  test(`R05 #487: Solo lectura conserva búsqueda, filtros, pestañas, orden y ficha (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await readOnlySession(page)
    await page.goto('/app/trabajadores')
    await expect(page.getByText('Modo de solo lectura: puedes consultar la información disponible, pero no crear, modificar, importar ni eliminar registros.')).toBeVisible()
    const search = page.getByRole('textbox', { name: 'Buscar persona por nombre o RUT' })
    await expect(search).toBeEnabled()
    await search.fill('Persona QA')
    await page.getByRole('tab', { name: /Trabajador disponible/ }).click()
    await expect(page.getByRole('button', { name: 'Ficha', exact: true })).toBeEnabled()
    await expect(page.getByRole('combobox', { name: 'Filtrar por especialidad' })).toBeEnabled()
    await expect(page.getByRole('combobox', { name: 'Filtrar por disponibilidad' })).toBeEnabled()
    await expect(page.getByRole('combobox', { name: 'Filtrar por cliente' })).toBeEnabled()
    await expect(page.getByRole('button', { name: /Más filtros/ })).toBeEnabled()
    await expect(page.locator('.nk-people-sort-button').first()).toBeEnabled()
    await page.getByRole('button', { name: 'Ficha', exact: true }).click()
    await expect(page).toHaveURL(/\/app\/trabajadores\/qa-person$/)
    await expect(page.getByRole('button', { name: 'Mostrar acciones de creación' })).toHaveCount(0)
    await page.goto('/app/usuarios')
    await expect(page.getByRole('heading', { name: 'No tienes permiso para acceder' })).toBeVisible()
  })
}

test('R05 #487: acciones de escritura permanecen bloqueadas sin bloquear navegación', async ({ page }) => {
  await readOnlySession(page)
  await page.goto('/app/bodegas')
  await expect(page.getByRole('button', { name: 'Crear bodega' })).toBeDisabled()
  await page.goto('/app/clientes')
  await expect(page.getByRole('textbox', { name: 'Buscar cliente' })).toBeEnabled()
  await expect(page.getByRole('combobox', { name: 'Filtrar clientes por estado' })).toBeEnabled()
  await page.goto('/app/servicios')
  await expect(page.getByRole('textbox', { name: 'Buscar orden de servicio' })).toBeEnabled()
  await expect(page.getByRole('combobox', { name: 'Filtrar por estado' })).toBeEnabled()
})

for (const width of [390, 1440]) {
  test(`#416: módulo deshabilitado orienta a Consulta a su administrador (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await readOnlySession(page)
    await page.route('**/api/settings', route => route.fulfill({
      json: { settings: { branding: {}, modules: { libroObra: false } } },
    }))
    await page.goto('/app/libro-obra')
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Módulo no habilitado')
    await expect(alert).toContainText('solicita ayuda al administrador de tu empresa')
    await expect(alert).not.toContainText('desde Configuración')
  })
}
