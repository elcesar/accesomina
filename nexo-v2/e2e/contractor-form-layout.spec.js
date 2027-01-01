import { test, expect } from '@playwright/test'

async function mockApi(page) {
  const writes = []
  const state = {
    subcontratos: [{ id: 'empresa-qa', razon: 'Empresa colaboradora QA' }],
    trabajadores: [{ id: 'persona-qa', nombre: 'Persona de prueba QA', rut: '11.111.111-1' }],
    habilitaciones: [], personalContratista: [],
  }
  await page.route('**/api/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() !== 'GET') writes.push({ path, body: req.postDataJSON() })
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', role: 'client_admin' }, tenant: { id: 'tenant', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/subscription' ? { legacy: true, canOperate: true }
      : path === '/api/state' ? { state, moduleVersions: {} }
      : {}
    return route.fulfill({ json: data })
  })
  return writes
}

async function assertNoOverlaps(form) {
  const fields = form.locator('.nk-contractor-form-grid > .nk-field')
  const elements = []
  for (const field of await fields.all()) {
    const control = field.locator('input, select, textarea')
    const fieldRect = await field.boundingBox()
    const rect = await control.boundingBox()
    expect(rect.x).toBeGreaterThanOrEqual(fieldRect.x - 0.5)
    expect(rect.x + rect.width).toBeLessThanOrEqual(fieldRect.x + fieldRect.width + 0.5)
    elements.push(rect)
  }
  for (const [index, a] of elements.entries()) {
    for (const b of elements.slice(index + 1)) {
      const overlapWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const overlapHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      expect(overlapWidth > 0.5 && overlapHeight > 0.5).toBe(false)
    }
  }
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
}

for (const width of [375, 768, 1440]) {
  test(`formularios de terceros legibles a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const writes = await mockApi(page)
    await page.goto('/app/habilitaciones-empresas-colaboradoras')
    await page.getByRole('button', { name: 'Nueva habilitación' }).click()
    let dialog = page.locator('.nk-dialog').filter({ has: page.getByRole('heading', { name: 'Nueva habilitación' }) })
    await expect(dialog).toBeVisible()
    await assertNoOverlaps(dialog)
    await dialog.getByLabel('Empresa', { exact: true }).selectOption('empresa-qa')
    await dialog.getByLabel('Vencimiento').fill('2027-01-20')
    await dialog.getByLabel('Responsable').fill('Responsable QA')
    await dialog.getByRole('button', { name: 'Guardar' }).click()
    await expect(dialog).toHaveCount(0)
    expect(writes).toHaveLength(1)
    expect(writes[0].body.changes.habilitaciones.data[0]).toMatchObject({
      subcontratoId: 'empresa-qa', vence: '2027-01-20', responsable: 'Responsable QA',
    })

    await page.goto('/app/personas-empresas-colaboradoras')
    await page.getByRole('button', { name: 'Asociar persona' }).click()
    dialog = page.locator('.nk-dialog').filter({ has: page.getByRole('heading', { name: 'Asociar persona' }) })
    await expect(dialog).toBeVisible()
    await assertNoOverlaps(dialog)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    expect(writes).toHaveLength(1)
  })
}
