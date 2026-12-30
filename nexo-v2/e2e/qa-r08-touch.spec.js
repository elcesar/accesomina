import { test, expect } from '@playwright/test'

test('acciones de auditoría, habilitación y oportunidades tienen área táctil suficiente en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const state = {
    empresa: { nombre: 'Empresa ficticia QA' },
    minas: [{ id: 'c1', nombre: 'Cliente QA' }],
    trabajadores: [{ id: 'w1', nombre: 'Persona QA', rut: '11.111.111-1', mineras: ['c1'] }],
    mantenciones: [{ id: 'os1', codigo: 'QA-OS', minaId: 'c1', nombre: 'Orden QA' }],
    acreditacionesMandante: [{ id: 'acc_empresa_empresa_c1', tipo: 'empresa', refId: 'empresa', minaId: 'c1', estado: 'pendiente' }],
    prospectos: [{ id: 'p1', company: 'Oportunidad QA', stage: 'prospecto', type: 'nuevo_cliente' }],
    asignaciones: [],
  }
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ status: 200, json: body })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
  const assertTarget = async locator => {
    await expect(locator.first()).toBeAttached()
    const boxes = await locator.evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { width: box.width, height: box.height } }))
    for (const box of boxes) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44) }
  }
  await page.goto('/app/auditoria')
  await assertTarget(page.locator('.nk-audit-table-card tbody .nk-context-link'))
  await assertTarget(page.getByRole('link', { name: 'Ver ficha' }))
  await page.goto('/app/habilitacion-cliente')
  await assertTarget(page.locator('.nk-clientreq-table tbody td:nth-child(2) a'))
  await page.goto('/app/oportunidades')
  await assertTarget(page.locator('.nk-opportunity-table').getByRole('button', { name: 'Bitácora' }))
  await assertTarget(page.locator('.nk-opportunity-table').getByRole('button', { name: 'Abrir' }))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
