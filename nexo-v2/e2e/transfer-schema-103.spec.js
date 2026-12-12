import { test, expect } from '@playwright/test'

test('las descargas de vehículos y alojamientos usan columnas actuales y conservan los demás formatos', async ({ page }) => {
  const downloads = []
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/data-transfer/')) {
      downloads.push(url.pathname + url.search)
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="qa.csv"' }, body: 'nombre,clientes\nQA,Cliente QA' })
    }
    const response = url.pathname === '/api/auth/me'
      ? { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' }
      : url.pathname === '/api/settings' ? { settings: {} }
        : url.pathname === '/api/state' ? { state: {}, moduleVersions: {} } : {}
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) })
  })
  await page.goto('/app/transferencia')
  for (const type of ['vehiculos', 'hoteles', 'trabajadores', 'minas', 'contratos', 'mantenciones', 'credenciales', 'oportunidades']) {
    await page.getByLabel('Contenido').selectOption(type)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Descargar archivo' }).click()
    await download
    await page.getByLabel('Tipo de archivo').selectOption(type)
    const template = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Descargar plantilla' }).click()
    await template
  }
  expect(downloads).toEqual([
    '/api/data-transfer/export/vehiculos?version=2', '/api/data-transfer/template/vehiculos?version=2',
    '/api/data-transfer/export/hoteles?version=2', '/api/data-transfer/template/hoteles?version=2',
    '/api/data-transfer/export/trabajadores?version=2', '/api/data-transfer/template/trabajadores?version=2',
    '/api/data-transfer/export/minas?version=2', '/api/data-transfer/template/minas?version=2',
    '/api/data-transfer/export/contratos?version=2', '/api/data-transfer/template/contratos?version=2',
    '/api/data-transfer/export/mantenciones?version=2', '/api/data-transfer/template/mantenciones?version=2',
    '/api/data-transfer/export/credenciales?version=2', '/api/data-transfer/template/credenciales?version=2',
    '/api/data-transfer/export/oportunidades?version=2', '/api/data-transfer/template/oportunidades?version=2',
  ])
})

test('si una relación histórica impide exportar, muestra un aviso claro sin descargar', async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/data-transfer/export/hoteles') {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'CSV_MISSING_CLIENT_REFERENCE' }) })
    }
    const response = url.pathname === '/api/auth/me'
      ? { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' }
      : url.pathname === '/api/settings' ? { settings: {} }
        : url.pathname === '/api/state' ? { state: {}, moduleVersions: {} } : {}
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) })
  })
  await page.goto('/app/transferencia')
  await page.getByLabel('Contenido').selectOption('hoteles')
  await page.getByRole('button', { name: 'Descargar archivo' }).click()
  await expect(page.getByRole('alert')).toContainText('hay relaciones de clientes que necesitan revisión')
  await expect(page.getByRole('button', { name: 'Descargar archivo' })).toBeEnabled()
})
