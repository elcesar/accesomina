import { test, expect } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`Nuevo tercero muestra el formulario en pantalla y permite registrar en ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    const rows = Array.from({ length: 24 }, (_, index) => ({ id: `qa-${index}`, razon: `Tercero QA ${index}`, rut: '11.111.111-1', estado: 'vigente' }))
    let saved = null
    await page.route('**/api/**', route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' } })
      if (path === '/api/state/modules' && request.method() === 'PUT') { saved = request.postDataJSON(); return route.fulfill({ json: { moduleVersions: { subcontratos: 2 } } }) }
      if (path === '/api/state') return route.fulfill({ json: { state: { subcontratos: rows, contratos: [] }, moduleVersions: { subcontratos: 1 } } })
      if (path === '/api/settings') return route.fulfill({ json: { settings: { branding: {}, modules: {} }, integrations: [] } })
      if (path === '/api/subscription') return route.fulfill({ json: { legacy: true, canOperate: true } })
      return route.fulfill({ json: {} })
    })
    await page.goto('/app/subcontratos')
    await expect(page.getByText('Tercero QA 23')).toBeVisible()
    await page.getByRole('button', { name: 'Nuevo tercero', exact: true }).click()
    const field = page.getByLabel('Razón social', { exact: true })
    await expect(field).toBeVisible()
    await expect(field).toBeInViewport()
    await expect(field).toBeFocused()
    await field.fill('QA Tercero ficticio')
    // Reopening the already visible editor must return to it without erasing
    // work already entered.
    await page.getByRole('button', { name: 'Nuevo tercero', exact: true }).click()
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('QA Tercero ficticio')
    await page.getByLabel('RUT', { exact: true }).fill('111111111')
    await page.getByRole('button', { name: 'Registrar tercero', exact: true }).click()
    await expect.poll(() => saved?.changes?.subcontratos?.data?.at(-1)?.razon).toBe('QA Tercero ficticio')
    await expect(page.getByRole('heading', { name: 'QA Tercero ficticio' })).toBeVisible()
  })
}
