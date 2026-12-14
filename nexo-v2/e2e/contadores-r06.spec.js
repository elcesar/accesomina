import { test, expect } from '@playwright/test'

for (const count of [0, 1, 2]) test(`contadores concuerdan con ${count} registros`, async ({ page }) => {
  const state = {
    trabajadores: Array.from({ length: count }, (_, i) => ({ id: `worker-${i}`, nombre: `Persona QA ${i}` })),
    asignaciones: Array.from({ length: count }, (_, i) => ({ id: `assignment-${i}`, trabId: `worker-${i}`, estado: 'confirmado' })),
    mantenciones: Array.from({ length: count }, (_, i) => ({ id: `order-${i}`, nombre: `Orden QA ${i}`, estado: 'activa' })),
    capaActions: Array.from({ length: count }, (_, i) => ({ id: `action-${i}`, title: `Acción QA ${i}`, status: 'abierta' })),
    restricted: [], turnos: [], eppDeliveries: [],
  }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ status: 200, json: body })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
  await page.goto('/app')
  const singular = count === 1
  await expect(page.getByText(`${count} ${singular ? 'persona asignada o habilitada' : 'personas asignadas o habilitadas'}`, { exact: true })).toBeVisible()
  await expect(page.getByText(`${count} ${singular ? 'orden de servicio activa' : 'órdenes de servicio activas'}`, { exact: true })).toBeVisible()
  await page.goto('/app/operaciones')
  await page.getByRole('tab', { name: 'Acciones correctivas y preventivas' }).click()
  await expect(page.getByText(`${count} ${singular ? 'acción registrada' : 'acciones registradas'}.`, { exact: true })).toBeVisible()
})
