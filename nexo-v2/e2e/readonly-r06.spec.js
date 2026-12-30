import { test, expect } from '@playwright/test'

const worker = { id: 'qa-persona', nombre: 'Persona ficticia QA', rut: '11.111.111-1', tipo: 'disponible', especialidad: 'Otro', workerItems: [] }
const state = {
  minas: [{ id: 'qa-cliente', nombre: 'Cliente ficticio QA' }],
  contratos: [{ id: 'qa-contrato', numero: 'QA-001', minaId: 'qa-cliente' }],
  mantenciones: [{ id: 'qa-orden', nombre: 'Orden ficticia QA', minaId: 'qa-cliente', contratoId: 'qa-contrato' }],
  trabajadores: [worker], asignaciones: [], restricted: [], eppDeliveries: [], acreditacionesMandante: [],
}

async function mockApi(page, role = 'consulta') {
  const writes = []
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (!['GET', 'HEAD'].includes(request.method())) { writes.push(`${request.method()} ${path}`); return json({ error: 'FORBIDDEN' }, 403) }
    if (path === '/api/auth/me') return json({ user: { id: 'qa-usuario', nombre: 'Consulta QA', role }, tenant: { id: 'qa-tenant', name: 'Empresa ficticia QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    if (path === '/api/state/records/trabajadores/qa-persona') return json({ record: worker, revision: 1 })
    return json({})
  })
  return writes
}

test('consulta permite usar los filtros reportados en las cinco pantallas', async ({ page }) => {
  const writes = await mockApi(page)
  const cases = [
    ['/app/epp', ['#nk-proteccionepp-17', '#nk-proteccionepp-18']],
    ['/app/salud', ['#nk-saludocupacional-7']],
    ['/app/bloqueados', ['#nk-restringidos-7']],
    ['/app/reclutamiento', ['select[aria-label^="Seleccionar orden de servicio"]', 'select[aria-label^="Asignados y libres"]']],
  ]
  for (const [url, selectors] of cases) {
    await page.goto(url)
    for (const selector of selectors) {
      const select = page.locator(selector)
      await expect(select).toBeEnabled()
      const value = await select.locator('option').last().getAttribute('value')
      await select.selectOption(value)
      await expect(select).toHaveValue(value)
    }
  }
  await page.goto('/app/cursos')
  await page.getByText('Más filtros').click()
  for (const selector of ['select[aria-label="Cliente"]', '#nk-formacion-7', '#nk-formacion-8', '#nk-formacion-9', '#nk-formacion-10']) {
    const select = page.locator(selector)
    await expect(select).toBeEnabled()
    const value = await select.locator('option').last().getAttribute('value')
    await select.selectOption(value)
    await expect(select).toHaveValue(value)
  }
  expect(writes).toEqual([])
})

test('consulta mantiene visibles y bloqueadas las acciones de escritura señaladas', async ({ page }) => {
  const writes = await mockApi(page)
  await page.goto('/app/trabajadores/qa-persona')
  await expect(page.getByRole('button', { name: 'Convertir en fijo' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'No habilitar' })).toBeDisabled()
  await expect(page.locator('select[data-readonly-edit]')).toBeDisabled()
  await page.goto('/app/habilitacion-cliente')
  await expect(page.getByRole('button', { name: 'Cargar' }).first()).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Agregar enlace' }).first()).toBeDisabled()
  await expect(page.getByRole('combobox', { name: 'Filtrar por clientes' })).toBeEnabled()
  expect(writes).toEqual([])
})

test('una persona administradora conserva las acciones de escritura', async ({ page }) => {
  await mockApi(page, 'client_admin')
  await page.goto('/app/trabajadores/qa-persona')
  await expect(page.getByRole('button', { name: 'Convertir en fijo' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'No habilitar' })).toBeEnabled()
  await expect(page.locator('select[data-readonly-edit]')).toBeEnabled()
  await page.goto('/app/habilitacion-cliente')
  await expect(page.getByRole('button', { name: 'Cargar' }).first()).toBeEnabled()
})
