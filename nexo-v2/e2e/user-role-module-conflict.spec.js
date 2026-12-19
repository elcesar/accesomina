import { test, expect } from '@playwright/test'

async function mockBackend(page, { conflict = true, stale = false } = {}) {
  const calls = []
  let user = { id: 'qa-user', full_name: 'Persona QA', email: 'qa@example.test', role: 'consulta', active: true,
    permissions: { modules: conflict ? { trabajadores: true, vehiculos: true, subcontratos: true } : { trabajadores: true } } }
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/users' && req.method() === 'GET') return json([user])
    if (path === '/api/users/qa-user' && req.method() === 'PATCH') {
      calls.push(req.postDataJSON())
      if (stale) return json({ error: 'MODULE_NOT_ALLOWED_FOR_ROLE' }, 400)
      user = { ...user, ...req.postDataJSON() }
      return json(user)
    }
    return json({})
  })
  return calls
}

for (const width of [375, 1440]) {
  test.describe(`cambio de permiso a ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })
    test('explica módulos incompatibles y mantiene el permiso sin enviar cambios', async ({ page }) => {
      const calls = await mockBackend(page)
      await page.goto('/app/usuarios')
      const select = page.getByLabel('Permiso de Persona QA (qa@example.test)')
      await select.selectOption('rrhh')
      const message = page.locator('.nk-form-message[role="alert"]')
      await expect(message).toContainText('Flota y equipos móviles')
      await expect(message).toContainText('Terceros y subcontratos')
      await expect(message).toContainText('Configuración de la empresa → Accesos por persona')
      await expect(select).toHaveValue('consulta')
      expect(calls).toEqual([])
    })
    test('permite cambiar un permiso compatible', async ({ page }) => {
      const calls = await mockBackend(page, { conflict: false })
      await page.goto('/app/usuarios')
      const select = page.getByLabel('Permiso de Persona QA (qa@example.test)')
      await select.selectOption('rrhh')
      await expect.poll(() => calls.length).toBe(1)
      await expect(select).toHaveValue('rrhh')
    })
    test('explica el rechazo del servidor si los accesos cambiaron', async ({ page }) => {
      const calls = await mockBackend(page, { conflict: false, stale: true })
      await page.goto('/app/usuarios')
      const select = page.getByLabel('Permiso de Persona QA (qa@example.test)')
      await select.selectOption('rrhh')
      await expect.poll(() => calls.length).toBe(1)
      await expect(page.locator('.nk-form-message[role="alert"]')).toContainText('Accesos por persona')
      await expect(select).toHaveValue('consulta')
    })
  })
}
