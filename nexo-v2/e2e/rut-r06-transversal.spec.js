import { test, expect } from '@playwright/test'

async function mockPortal(page, rut = '111111111') {
  const worker = { id: 'worker-qa', nombre: 'Persona ficticia QA', rut, disponibilidad: 'disponible' }
  const order = { id: 'order-qa', nombre: 'Orden ficticia QA', estado: 'abierta', personalReq: 1 }
  const state = {
    trabajadores: [worker], mantenciones: [order], asignaciones: [], restricted: [],
    minas: [], contratos: [], eppDeliveries: [],
    turnos: [{ id: 'shift-qa', trabId: worker.id, mantId: order.id, fecha: '2026-12-11', turno: 'dia', asistencia: 'presente' }],
  }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ status: 200, json: body })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa ficticia QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: { modules: {}, branding: { theme: 'light' } } })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: { turnos: 1 } })
    return json({})
  })
}

for (const width of [375, 1440]) {
  for (const [path, selector] of [
    ['/app/turnos', '.nk-turnos-person-rut'],
    ['/app/epp', '.nk-epp-person-rut'],
    ['/app/reclutamiento', '.nk-staffing-table tbody'],
    ['/app/alertas', '.nk-alert-group'],
  ]) {
    test(`RUT ficticio formateado en ${path} a ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await mockPortal(page)
      await page.goto(path)
      await expect(page.locator(selector).filter({ hasText: '11.111.111-1' }).first()).toBeVisible()
    })

    test(`RUT histórico sin modificar en ${path} a ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await mockPortal(page, 'SIN RUT HISTÓRICO')
      await page.goto(path)
      await expect(page.locator(selector).filter({ hasText: 'SIN RUT HISTÓRICO' }).first()).toBeVisible()
    })
  }
}
