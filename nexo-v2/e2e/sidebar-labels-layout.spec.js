import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'QA', role: 'domian_admin' }, tenant: { id: 'qa', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: { modules: {}, branding: {} } }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : path === '/api/subscription' ? { legacy: true, canOperate: true }
      : {}
    return route.fulfill({ json: data })
  })
})

for (const width of [375, 390, 768, 1024, 1440]) {
  test(`el menú presenta etiquetas largas sin recortar y permite navegar a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/app')
    if (width < 1024) await page.getByRole('button', { name: 'Abrir navegación', exact: true }).click()
    const sidebar = page.locator('#nk-primary-sidebar')
    const group = sidebar.getByRole('button', { name: 'Activos, Equipos e Inventario', exact: true })
    await expect(group).toBeVisible()
    if (await group.getAttribute('aria-expanded') !== 'true') {
      await group.focus()
      await page.keyboard.press('Space')
    }
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    const link = sidebar.getByRole('link', { name: 'Inventario de equipos de protección personal', exact: true })
    const label = link.locator('.nk-side-link-label')
    await expect(label).toBeVisible()
    await expect(label).toHaveCSS('white-space', 'normal')
    const result = await label.evaluate(el => {
      const nav = el.closest('.nk-sidebar-nav')
      const link = el.closest('.nk-side-link')
      const a = el.getBoundingClientRect(), b = link.getBoundingClientRect()
      return { labelWidth: el.clientWidth, textWidth: el.scrollWidth,
        left: a.left, right: a.right, linkLeft: b.left, linkRight: b.right,
        navWidth: nav.clientWidth, navScrollWidth: nav.scrollWidth }
    })
    expect(result.textWidth).toBeLessThanOrEqual(result.labelWidth + 1)
    expect(result.left).toBeGreaterThanOrEqual(result.linkLeft - 1)
    expect(result.right).toBeLessThanOrEqual(result.linkRight + 1)
    expect(result.navScrollWidth).toBeLessThanOrEqual(result.navWidth + 1)
    await link.focus()
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/app\/epp-inventario$/)
    if (width < 1024) await expect(sidebar).not.toBeVisible()
  })
}

for (const width of [375, 1440]) {
  test(`todos los grupos mantienen sus textos dentro del menú a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/app')
    if (width < 1024) await page.getByRole('button', { name: 'Abrir navegación', exact: true }).click()
    const nav = page.getByRole('navigation', { name: 'Navegación principal' })
    await expect(nav.getByRole('button', { name: 'Gestión y Administración', exact: true })).toBeVisible()
    const closed = nav.locator('.nk-side-group-title[aria-expanded="false"]')
    while (await closed.count()) await closed.first().click()
    const metrics = await nav.evaluate(el => {
      const items = [...el.querySelectorAll('.nk-side-link-label, .nk-side-group-title > span')]
      return { count: items.length, overflow: items.filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.textContent.trim()),
        navClient: el.clientWidth, navScroll: el.scrollWidth }
    })
    expect(metrics.count).toBeGreaterThan(40)
    expect(metrics.overflow).toEqual([])
    expect(metrics.navScroll).toBeLessThanOrEqual(metrics.navClient + 1)
  })
}
