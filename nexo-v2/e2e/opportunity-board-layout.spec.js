import { test, expect } from '@playwright/test'

async function mockPortal(page, { empty = false } = {}) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state: { prospectos: empty ? [] : [{ id: 'qa-oportunidad', company: 'EmpresaFicticiaOperacionalDePruebaSinEspacios', service: 'Servicio de prueba', stage: 'prospecto' }], minas: [], contratos: [], trabajadores: [], mantenciones: [] }, moduleVersions: { prospectos: 1 } })
    return json({})
  })
}

for (const width of [375, 768, 1024, 1440]) {
  test(`tablero de oportunidades mantiene mensajes y controles legibles a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockPortal(page)
    await page.goto('/app/oportunidades')
    await expect(page.getByRole('heading', { name: 'Prospectos y oportunidades', exact: true })).toBeVisible()
    const board = page.locator('.nk-kanban')
    const columns = board.locator('.nk-kanban-column')
    await expect(columns).toHaveCount(8)
    await expect(columns.first()).toContainText('EmpresaFicticiaOperacionalDePruebaSinEspacios')
    await expect(board.locator('.nk-empty-state')).toHaveCount(7)
    const problems = await columns.evaluateAll(nodes => nodes.flatMap(column => {
      const bounds = column.getBoundingClientRect()
      return [...column.querySelectorAll('header strong, header span, .nk-empty-state h3, .nk-empty-state p, article > strong, article button')].flatMap(el => {
        const rect = el.getBoundingClientRect()
        const clipped = rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || el.scrollWidth > el.clientWidth + 1
        const tooSmall = el.matches('button') && rect.height < 44
        return clipped || tooSmall ? [{ text: el.textContent, clipped, tooSmall }] : []
      })
    }))
    expect(problems).toEqual([])
    const firstColumn = columns.first()
    await expect(firstColumn.getByRole('button', { name: 'Bitácora' })).toBeVisible()
    await expect(firstColumn.getByRole('button', { name: 'Avanzar' })).toBeVisible()
  })
}


test('tablero vacío informa el desplazamiento y se puede recorrer con teclado', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 })
  await mockPortal(page, { empty: true })
  await page.goto('/app/oportunidades')
  const board = page.getByRole('region', { name: 'Etapas del embudo comercial' })
  await expect(board.locator('.nk-empty-state')).toHaveCount(8)
  await expect(board).toHaveAttribute('tabindex', '0')
  await expect(board).toHaveAttribute('aria-describedby', 'nk-kanban-overflow-hint')
  await expect(page.getByText('Desplázate horizontalmente para ver todas las etapas.')).toBeVisible()
  await board.focus()
  await expect(board).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => board.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  await page.setViewportSize({ width: 2560, height: 900 })
  await expect(page.getByText('Desplázate horizontalmente para ver todas las etapas.')).toHaveCount(0)
  await expect(board).not.toHaveAttribute('aria-describedby', 'nk-kanban-overflow-hint')
})
