import { test, expect } from '@playwright/test'

for (const width of [375, 1440]) {
  test(`la pausa impide borrar empresas y reintentar limpiezas a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const calls = []
    await page.route('**/api/**', async route => {
      const req = route.request()
      const pathname = new URL(req.url()).pathname
      if (req.method() !== 'GET') calls.push({ path: pathname, method: req.method() })
      const reply = body => route.fulfill({ json: body })
      if (pathname === '/api/auth/me') return reply({ user: { id: 'global-qa', role: 'domian_admin' }, tenant: { id: 'tenant-global', name: 'QA' }, csrfToken: 'test' })
      if (pathname === '/api/settings') return reply({ settings: {} })
      if (pathname === '/api/health') return reply({ version: 'test' })
      if (pathname === '/api/tenants') return reply([{ id: 'tenant-qa', company_name: 'Empresa ficticia QA', rut: '76.123.456-0', status: 'suspended' }])
      if (pathname === '/api/tenants/erasure-cleanups') return reply([{ erasureId: 'a'.repeat(64), deletedAt: '2026-10-29T10:00:00Z', reasonCode: 'cuenta_prueba', filesPending: 1 }])
      return reply({})
    })
    await page.goto('/app/administracion-clientes')
    await expect(page.getByRole('status').filter({ hasText: 'temporalmente suspendidos' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Eliminar datos', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Reintentar limpieza', exact: true })).toBeDisabled()
    // Incluso tras recargar o intentar activar los controles nativos, la
    // interfaz no debe iniciar solicitudes que modifiquen datos.
    await page.getByRole('button', { name: 'Eliminar datos', exact: true }).evaluate(button => button.click())
    await page.getByRole('button', { name: 'Reintentar limpieza', exact: true }).evaluate(button => button.click())
    await page.reload()
    await expect(page.getByRole('status').filter({ hasText: 'temporalmente suspendidos' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Eliminar datos', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Reintentar limpieza', exact: true })).toBeDisabled()
    expect(calls).toEqual([])
  })
}
