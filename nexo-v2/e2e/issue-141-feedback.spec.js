import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const body = path === '/api/auth/me'
      ? { user: { id: 'qa', role: 'client_admin', permissions: { modules: {} } }, tenant: { id: 'qa', name: 'QA' } }
      : path === '/api/settings'
        ? (request.method() === 'PUT' ? { ...request.postDataJSON(), tenantId: 'qa' } : { tenantId: 'qa', settings: { modules: {}, branding: {}, alerts: { warningDays: 30, criticalDays: 7 }, catalogs: {} } })
        : path === '/api/users' ? [] : path === '/api/state' ? { state: {}, moduleVersions: {} } : {}
    await route.fulfill({ status: request.headers()['x-qa-fail'] ? 503 : 200, json: body })
  })
})

test('Configuración usa una sola confirmación local, accesible y sin duplicado global', async ({ page }) => {
  await page.goto('/app/configuracion')
  await page.getByRole('button', { name: 'Guardar configuración', exact: true }).click()
  await expect(page.locator('.nk-form-message[role="status"]')).toContainText('Configuración guardada correctamente.')
  await expect(page.locator('.nk-operation-feedback')).toHaveCount(0)
  await page.goto('/app/turnos')
  await expect(page.locator('.nk-form-message')).toHaveCount(0)
})

test('Una mutación explícita de jornadas anuncia un solo éxito y lo limpia al navegar', async ({ page }) => {
  await page.goto('/app/turnos')
  await expect(page.getByRole('heading', { name: 'Turnos y asistencia' })).toBeVisible()
  await page.evaluate(async () => {
    const { api } = await import('/src/services/api.js')
    await api.put('/state/modules', { changes: {}, reason: 'QA feedback' }, {
      feedback: true,
      successMessage: 'Jornada guardada correctamente.',
    })
  })
  const notification = page.locator('.nk-operation-feedback[role="status"]')
  await expect(notification).toHaveCount(1)
  await expect(notification).toContainText('Jornada guardada correctamente.')
  await page.goto('/app/configuracion')
  await expect(page.locator('.nk-operation-feedback')).toHaveCount(0)
})

test('Una operación fallida no anuncia éxito anterior ni nuevo', async ({ page }) => {
  await page.route('**/api/state/modules', route => route.fulfill({ status: 503, json: { error: 'SERVER_ERROR' } }))
  await page.goto('/app/turnos')
  await expect(page.getByRole('heading', { name: 'Turnos y asistencia' })).toBeVisible()
  await page.evaluate(async () => {
    const { api } = await import('/src/services/api.js')
    try { await api.put('/state/modules', {}, { feedback: true, successMessage: 'Jornada guardada correctamente.' }) }
    catch { /* El error pertenece al formulario; no debe publicarse éxito global. */ }
  })
  await expect(page.locator('.nk-operation-feedback[role="status"]')).toHaveCount(0)
})

test('Issue #479: restablecer acceso confirma una sola vez, sin éxito genérico', async ({ page }) => {
  const resetRequests = []
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'admin-qa', role: 'client_admin' }, tenant: { id: 'tenant-qa', name: 'Empresa QA' }, csrfToken: 'qa-token' } })
    if (path === '/api/users' && request.method() === 'GET') return route.fulfill({ json: [{ id: 'user-qa', full_name: 'Persona QA', email: 'persona@ejemplo.test', role: 'consulta', active: true, invitation: { status: 'accepted' } }] })
    if (path === '/api/users/user-qa/reset-password') {
      resetRequests.push(request.method())
      return route.fulfill({ json: { message: 'Se envió un enlace de restablecimiento al correo del usuario. Vence en 30 minutos y es de un solo uso.' } })
    }
    return route.fulfill({ json: {} })
  })

  await page.goto('/app/usuarios')
  await page.getByRole('button', { name: 'Restablecer acceso', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Restablecer acceso', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Restablecer acceso', exact: true }).click()

  await expect(dialog).toBeHidden()
  await expect(page.locator('.nk-form-message[role="status"]')).toContainText('Se envió un enlace de restablecimiento')
  await expect(page.locator('.nk-form-message[role="status"]')).toHaveCount(1)
  await expect(page.locator('.nk-operation-feedback')).toHaveCount(0)
  await expect(page.getByText('Información guardada correctamente.')).toHaveCount(0)
  expect(resetRequests).toEqual(['POST'])
})
