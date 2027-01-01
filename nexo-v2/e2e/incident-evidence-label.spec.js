import { test, expect } from '@playwright/test'

async function mock(page, role) {
  const writes = []
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${path}`)
    const body = path === '/api/auth/me' ? { user: { id: 'qa', role }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa' }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/subscription' ? { legacy: true, canOperate: true }
      : path === '/api/state' ? { state: { trabajadores: [], minas: [], mantenciones: [], incidentes: [] }, moduleVersions: {} } : {}
    return route.fulfill({ json: body })
  })
  return writes
}

for (const width of [375, 1440]) {
  test(`el enlace de evidencia se agrega y se puede editar sin guardar a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const writes = await mock(page, 'client_admin')
    await page.goto('/app/incidentes')
    await page.getByRole('button', { name: 'Registrar incidente', exact: true }).click()
    const editor = page.locator('.nk-incident-editor')
    page.once('dialog', dialog => dialog.accept('https://ejemplo.test/evidencia-qa'))
    await editor.getByRole('button', { name: 'Agregar enlace', exact: true }).click()
    await expect(editor.getByRole('link', { name: 'Ver respaldo' })).toHaveAttribute('href', 'https://ejemplo.test/evidencia-qa')
    page.once('dialog', dialog => dialog.dismiss())
    await editor.getByRole('button', { name: 'Editar enlace', exact: true }).click()
    await expect(editor.getByRole('link', { name: 'Ver respaldo' })).toHaveAttribute('href', 'https://ejemplo.test/evidencia-qa')
    expect(writes).toEqual([])
  })
}
test('solo lectura no permite abrir el formulario de escritura', async ({ page }) => {
  const writes = await mock(page, 'consulta')
  await page.goto('/app/incidentes')
  await expect(page.getByRole('button', { name: 'Registrar incidente', exact: true })).toBeDisabled()
  expect(writes).toEqual([])
})
