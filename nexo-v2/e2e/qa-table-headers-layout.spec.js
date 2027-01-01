import { test, expect } from '@playwright/test'

async function mockPortal(page) {
  const state = {
    empresa: { nombre: 'Empresa ficticia QA' },
    minas: [{ id: 'c1', nombre: 'Cliente ficticio QA' }],
    trabajadores: [{ id: 'w1', nombre: 'Persona ficticia QA', rut: '11.111.111-1', mineras: ['c1'], epp: { casco: 'Talla única' } }],
    mantenciones: [{ id: 'os1', codigo: 'QA-OS-01', minaId: 'c1', nombre: 'Orden ficticia QA' }],
    acreditacionesMandante: [{ id: 'acc_empresa_empresa_c1', tipo: 'empresa', refId: 'empresa', minaId: 'c1', estado: 'pendiente', responsable: 'Responsable QA', fileId: 'qa-file', evidenceName: 'evidencia-qa.pdf' }],
    inventoryItems: [{ id: 'item1', name: 'Herramienta ficticia QA', type: 'Herramienta', stock: 2, warehouseId: 'warehouse1', code: 'QA-HERR' }],
    warehouses: [{ id: 'warehouse1', name: 'Bodega ficticia QA' }],
    inventoryMovements: [{ id: 'move1', type: 'prestamo', itemId: 'item1', workerId: 'w1', projectId: 'os1', warehouseId: 'warehouse1', qty: 1, status: 'activo', expectedReturnAt: '2027-01-01' }],
    asignaciones: [],
  }
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
}

const cases = [
  ['/app/habilitacion-cliente', 'Habilitación del cliente', '.nk-clientreq-table'],
  ['/app/auditoria', 'Auditoría', '.nk-audit-table-card .nk-audit-table'],
  ['/app/herramientas', 'Herramientas', '.nk-invcat-table--tools'],
  ['/app/asignaciones-prestamos', 'Asignaciones y préstamos', '.nk-assign-table'],
]
for (const width of [375, 768, 1024, 1440, 1920]) {
  for (const [url, title, selector] of cases) {
    test(`${title}: encabezados y evidencia no se superponen a ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await mockPortal(page)
      await page.goto(url)
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
      const table = page.locator(selector)
      await expect(table.locator('tbody tr').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      const issues = await table.locator('thead th').evaluateAll(headers => headers.flatMap(th => {
        const box = th.getBoundingClientRect()
        if (!th.textContent.trim()) return []
        const range = document.createRange()
        range.selectNodeContents(th)
        const bounds = [...range.getClientRects()]
        const clipped = box.width < 30 || bounds.some(rect => rect.left < box.left - 1 || rect.right > box.right + 1)
        return clipped ? [{ heading: th.textContent, columnWidth: box.width, textWidth: range.getBoundingClientRect().width }] : []
      }))
      expect(issues).toEqual([])
      if (title === 'Habilitación del cliente') {
        // The helmet column was added in #505: all eight columns need usable space.
        await expect(table.locator('thead th')).toHaveCount(8)
        await expect(table.locator('thead th').nth(4)).toHaveText('Casco')
        await expect(table.locator('thead th').nth(7)).toHaveText('Evidencia')
        const widths = await table.locator('thead th').evaluateAll(headers => headers.map(th => th.getBoundingClientRect().width))
        expect(widths.every(columnWidth => columnWidth >= 100)).toBe(true)
        const workerRow = table.locator('tbody tr').filter({ hasText: 'Persona ficticia QA' })
        const helmetCell = workerRow.locator('td').nth(4)
        await expect(helmetCell).toContainText('Casco pendiente de definir')
        const historicalDetail = helmetCell.locator('small')
        await expect(historicalDetail).toHaveText('Dato histórico: Talla única.')
        expect(await historicalDetail.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13)
        const helmetFit = await helmetCell.evaluate(td => {
          const cell = td.getBoundingClientRect()
          return [...td.querySelectorAll('.nk-badge,small')].every(item => {
            const range = document.createRange()
            range.selectNodeContents(item)
            return [...range.getClientRects()].every(rect => rect.left >= cell.left - 1 && rect.right <= cell.right + 1)
          })
        })
        expect(helmetFit).toBe(true)
        const badge = helmetCell.locator('.nk-badge')
        expect(await badge.evaluate(el => {
          const box = el.getBoundingClientRect(), range = document.createRange()
          range.selectNodeContents(el)
          return [...range.getClientRects()].every(rect => rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1)
        })).toBe(true)
        const firstRow = table.locator('tbody tr').first()
        const responsible = firstRow.getByRole('textbox', { name: 'Responsable', exact: true })
        await expect(responsible).toHaveValue('Responsable QA')
        const responsibleBox = await responsible.boundingBox()
        const dateBox = await firstRow.locator('input[type="date"]').boundingBox()
        expect(responsibleBox.width).toBeGreaterThanOrEqual(130)
        expect(dateBox.y).toBeGreaterThanOrEqual(responsibleBox.y + responsibleBox.height)
        const evidence = table.locator('tbody tr').first().locator('td').last()
        const button = evidence.getByRole('button', { name: 'Cargar' })
        await button.scrollIntoViewIfNeeded()
        await expect(button).toBeVisible()
        const wrapper = table.locator('..')
        await wrapper.evaluate(el => { el.scrollLeft = el.scrollWidth })
        const wrapperBounds = await wrapper.boundingBox()
        const buttonBounds = await button.boundingBox()
        expect(buttonBounds.x).toBeGreaterThanOrEqual(wrapperBounds.x - 1)
        expect(buttonBounds.x + buttonBounds.width).toBeLessThanOrEqual(wrapperBounds.x + wrapperBounds.width + 1)
        const box = await evidence.evaluate(td => {
          const cell = td.getBoundingClientRect()
          return [...td.querySelectorAll('a,button')].map(control => {
            const r = control.getBoundingClientRect()
            return { left: r.left >= cell.left - 1, right: r.right <= cell.right + 1 }
          })
        })
        expect(box.every(({ left, right }) => left && right)).toBe(true)
      }
    })
  }
}
