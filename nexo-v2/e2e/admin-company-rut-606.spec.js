import { test, expect } from '@playwright/test'
for (const width of [375, 1440]) {
  test(`alta de empresa informa RUT inválido antes de confirmar (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 })
    let writes = 0
    await page.route('**/api/**', route => {
      const req = route.request(), path = new URL(req.url()).pathname
      if (req.method() !== 'GET') writes++
      const reply = body => route.fulfill({ json: body })
      if (path === '/api/auth/me') return reply({ user: { id: 'qa', name: 'Admin QA', role: 'domian_admin', permissions: { modules: {} } }, tenant: { id: 'platform', name: 'QA' }, csrfToken: 'qa' })
      if (path === '/api/settings') return reply({ settings: { modules: {}, branding: { theme: 'light' } } })
      if (path === '/api/tenants' || path === '/api/tenants/erasure-cleanups') return reply([])
      if (path === '/api/subscriptions/admin/catalog') return reply({ plans: [{ code: 'FREE', name: 'Semilla', state: 'PUBLISHED', active: true, versionId: 'qa', trialMonths: 6 }], packages: [] })
      return reply({})
    })
    await page.goto('/app/administracion-clientes')
    const form = page.locator('form').filter({ has: page.locator('#new-company-rut') })
    await expect(form.getByLabel('Razón social (obligatorio)')).toBeVisible()
    await form.getByRole('button', { name: 'Crear empresa', exact: true }).click()
    await expect(form.getByLabel('Razón social (obligatorio)')).toBeFocused()
    await form.getByLabel('Razón social (obligatorio)').fill('Empresa QA ficticia')
    const rut = form.getByLabel('RUT de empresa (obligatorio)')
    await rut.fill('77.777.777-1')
    await form.getByLabel('Nombre del administrador (obligatorio)').fill('Administrador QA')
    await expect(rut).toHaveAttribute('aria-invalid', 'true')
    await expect(rut).toHaveAccessibleDescription('Ingresa un RUT de empresa válido.')
    await form.getByLabel('Correo del administrador (obligatorio)').fill('qa@ejemplo.test')
    await form.getByLabel('Teléfono (obligatorio)').fill('123456789')
    await form.getByRole('button', { name: 'Crear empresa', exact: true }).click()
    await expect(rut).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(writes).toBe(0)
    await rut.fill('11.111.111-1')
    await rut.blur()
    await expect(rut).not.toHaveAttribute('aria-invalid', 'true')
    await form.getByRole('button', { name: 'Crear empresa', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(writes).toBe(0)
  })
}
