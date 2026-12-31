import { test, expect } from '@playwright/test'

const state = {
  empresa: { nombre: 'Empresa ficticia QA' },
  minas: [{ id: 'c1', nombre: 'Cliente ficticio QA con nombre largo' }],
  trabajadores: [{ id: 'w1', nombre: 'Persona ficticia QA de nombre largo', rut: '11.111.111-1', mineras: ['c1'], tipo: 'permanente' }],
  inventoryItems: [{ id: 'i1', name: 'Guantes de protección personal QA', type: 'EPP', stock: 2, warehouseId: 'b1', code: 'QA-EPP', location: 'Bodega ficticia' }],
  warehouses: [{ id: 'b1', name: 'Bodega ficticia QA' }],
}

async function mockPortal(page) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ json: body })
    if (!['GET', 'HEAD'].includes(route.request().method())) return route.fulfill({ status: 405, json: { error: 'READ_ONLY' } })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'domian_admin', full_name: 'Administración ficticia QA' }, tenant: { id: 'qa', name: 'Empresa ficticia QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
}

for (const width of [390, 768, 1024, 1440, 1920]) {
  test(`Auditoría mantiene «Ver ficha» dentro de su celda a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockPortal(page)
    await page.goto('/app/auditoria')
    const button = page.getByRole('link', { name: 'Ver ficha' }).first()
    await expect(button).toBeVisible()
    const person = page.getByRole('link', { name: 'Persona ficticia QA de nombre largo' })
    const client = page.getByRole('link', { name: 'Cliente ficticio QA con nombre largo' })
    await expect(person).toHaveAttribute('href', '/app/trabajadores/w1')
    await expect(client).toHaveAttribute('href', '/app/clientes/c1')
    for (const link of [person, client]) {
      const style = await link.evaluate(el => ({ whiteSpace: getComputedStyle(el).whiteSpace, overflow: getComputedStyle(el).overflow, scrollWidth: el.scrollWidth, width: el.clientWidth }))
      expect(style.whiteSpace).toBe('normal')
      expect(style.overflow).toBe('visible')
      expect(style.scrollWidth).toBeLessThanOrEqual(style.width + 1)
    }
    const audit = await button.evaluate(el => {
      const b = el.getBoundingClientRect(), cell = el.closest('td').getBoundingClientRect()
      const r = document.createRange(); r.selectNodeContents(el)
      return { left:b.left-cell.left, right:cell.right-b.right, text:[...r.getClientRects()].map(t => ({ left:t.left-b.left, right:b.right-t.right })) }
    })
    expect(audit.left).toBeGreaterThanOrEqual(-1)
    expect(audit.right).toBeGreaterThanOrEqual(-1)
    for (const rect of audit.text) { expect(rect.left).toBeGreaterThanOrEqual(-1); expect(rect.right).toBeGreaterThanOrEqual(-1) }
  })

  test(`Inventario EPP muestra siete encabezados legibles a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockPortal(page)
    await page.goto('/app/epp-inventario')
    const table = page.locator('.nk-invcat-table--epp')
    await expect(table.locator('tbody tr').first()).toContainText('Guantes')
    const measurements = await table.evaluate(el => {
      const header = el.querySelector('thead').getBoundingClientRect()
      const cells = [...el.querySelectorAll('thead th')]
      const seventh = cells[6].getBoundingClientRect()
      const r = document.createRange(); r.selectNodeContents(cells[6]);
      return { count:cells.length, height:header.height, width:seventh.width, seventhText:cells[6].textContent, fragments:[...r.getClientRects()].map(t => ({left:t.left-seventh.left,right:seventh.right-t.right})) }
    })
    expect(measurements.count).toBe(7)
    expect(measurements.seventhText).toContain('Bodega')
    expect(measurements.height).toBeLessThan(120)
    expect(measurements.width).toBeGreaterThan(70)
    for (const rect of measurements.fragments) { expect(rect.left).toBeGreaterThanOrEqual(-1); expect(rect.right).toBeGreaterThanOrEqual(-1) }
    const scroller = table.locator('..')
    await scroller.scrollIntoViewIfNeeded()
    await scroller.evaluate(el => { el.scrollLeft = el.scrollWidth })
    await expect(table.getByRole('columnheader', { name:'Bodega / ubicación' })).toBeInViewport()
  })

  test(`Documentación de la empresa muestra nombre, origen y área a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockPortal(page)
    await page.goto('/app/acreditacion-empresa')
    const row = page.getByRole('row').filter({ hasText: 'Certificado F30 obligaciones laborales y previsionales' })
    await expect(row).toBeVisible()
    for (const content of [row.locator('.nk-compliance-doc strong'), row.locator('.nk-compliance-doc span'), row.locator('.nk-compliance-area')]) {
      await expect(content).toBeVisible()
      const style = await content.evaluate(el => ({ whiteSpace: getComputedStyle(el).whiteSpace, display: getComputedStyle(el).display, scrollWidth: el.scrollWidth, width: el.clientWidth }))
      expect(style.display).not.toBe('none')
      expect(style.whiteSpace).toBe('normal')
      expect(style.scrollWidth).toBeLessThanOrEqual(style.width + 1)
    }
  })
}
