import { test, expect } from '@playwright/test'

const state = {
  trabajadores: [{ id: 'p-qa', nombre: 'Persona QA', rut: '11.111.111-1', workerItems: [{ id: 'exam-qa', type: 'examen', name: 'Examen QA' }, { id: 'course-qa', type: 'curso', name: 'Curso QA' }] }],
  mantenciones: [{ id: 'order-qa', nombre: 'Servicio QA', codigo: 'ORD-001', estado: 'activo' }],
  asignaciones: [{ id: 'assignment-qa', trabId: 'p-qa', mantId: 'order-qa', estado: 'activo' }],
  inventoryItems: [{ id: 'asset-qa', name: 'Activo QA', category: 'maquinaria' }],
  assetMaintenanceRecords: [{ id: 'maintenance-qa', assetId: 'asset-qa', date: '2026-11-27', type: 'Preventivo', cost: 1 }],
  minas: [], contratos: [], restricted: [], incidentes: [], alertas: [],
}

test.describe('R04 — nombres de órdenes de servicio', () => {
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const body = path === '/api/auth/me' ? { user: { id: 'qa', name: 'Persona QA', role: 'client_admin' }, tenant: { id: 'tenant-qa', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state, moduleVersions: {} }
      : path === '/api/subscription' ? { legacy: true, canOperate: true }
      : ['/api/audit', '/api/users', '/api/work-books/entries'].includes(path) ? [] : {}
    return route.fulfill({ json: body })
  })
})

for (const width of [1440, 375]) test(`textos y filtros de órdenes de servicio en escritorio y móvil (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/app')
  await expect(page.getByText('Órdenes de servicio activas', { exact: true })).toBeVisible()

  await page.goto('/app/alertas')
  await expect(page.getByText('Orden de servicio: Servicio QA', { exact: false }).first()).toBeVisible()

  for (const path of ['/app/examenes', '/app/incidentes']) {
    await page.goto(path)
    const orderFilter = page.getByLabel('Filtrar por orden de servicio')
    await expect(orderFilter).toBeVisible()
    await expect(orderFilter.locator('option').first()).toHaveText('Todas las órdenes de servicio')
    await orderFilter.selectOption('order-qa')
    await expect(orderFilter).toHaveValue('order-qa')
  }

  await page.goto('/app/mantenimiento')
  await expect(page.getByRole('columnheader', { name: 'Orden de servicio / observación' })).toBeVisible()
  await expect(page.getByText('Sin orden de servicio', { exact: true }).first()).toBeVisible()

  await page.goto('/app/auditoria')
  await expect(page.getByRole('heading', { name: 'Auditoría', exact: true })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Sin OS')

  await page.goto('/app/cursos')
  await page.getByText('Más filtros', { exact: false }).click()
  await expect(page.getByLabel('Orden de servicio')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Orden de servicio', exact: true })).toBeVisible()

  await page.goto('/app/movimientos-inventario')
  await expect(page.getByPlaceholder('Buscar recurso, persona, orden de servicio o referencia...')).toBeVisible()
})
})
