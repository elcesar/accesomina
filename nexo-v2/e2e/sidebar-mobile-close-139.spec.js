import { test, expect } from '@playwright/test'

async function mockSession(page) {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'sidebar-qa', nombre: 'QA', role: 'client_admin' }, tenant: { id: 'sidebar-tenant', name: 'Empresa QA' }, csrfToken: 'sidebar-qa-csrf' }
      : path === '/api/settings'
        ? { settings: { branding: { theme: 'light' }, modules: {} }, integrations: [] }
        : path === '/api/state'
          ? { state: { minas: [], clientes: [], trabajadores: [], contratos: [], mantenciones: [], alertas: [] } }
          : path === '/api/subscription'
            ? { legacy: true, canOperate: true }
            : {}
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
  })
}

test('NK-R01-067: cerrar menú solo existe cuando el cajón móvil está abierto', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockSession(page)
  await page.goto('/app')
  const sidebar = page.locator('#nk-primary-sidebar')
  const close = sidebar.getByRole('button', { name: 'Cerrar menú' })
  const toggle = page.getByRole('button', { name: 'Abrir navegación' })

  await expect(close).toHaveCount(0)
  await toggle.click()
  await expect(sidebar).toHaveClass(/nk-sidebar-mobile-open/)
  await expect(close).toBeVisible()
  await expect(close).toBeFocused()
  await close.click()
  await expect(sidebar).not.toHaveClass(/nk-sidebar-mobile-open/)
  await expect(close).toHaveCount(0)
  await expect(toggle).toBeFocused()

  await toggle.click()
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(close).toHaveCount(0)
  await expect(toggle).toBeFocused()
})

test('NK-R01-067: escritorio no muestra botón X al lado del logo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockSession(page)
  await page.goto('/app')
  await expect(page.locator('#nk-primary-sidebar')).toBeVisible()
  await expect(page.locator('.nk-sidebar-brand-link')).toBeVisible()
  await expect(page.locator('.nk-sidebar-mobile-close')).toHaveCount(0)
})

for (const motion of ['no-preference', 'reduce']) {
  test(`el menú móvil mantiene y devuelve el foco (movimiento: ${motion})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: motion })
    await mockSession(page)
    await page.goto('/app')
    const toggle = page.getByRole('button', { name: 'Abrir navegación' })
    const sidebar = page.locator('#nk-primary-sidebar')
    const close = sidebar.getByRole('button', { name: 'Cerrar menú' })
    const brand = sidebar.getByRole('link', { name: 'Ir al Panel de control' })

    await toggle.click()
    await expect(close).toBeFocused()
    await page.keyboard.press('Tab')
    await expect.poll(() => sidebar.evaluate(el => el.contains(document.activeElement))).toBe(true)
    await brand.focus()
    const last = sidebar.locator('a[href], button:not([disabled])').filter({ visible: true }).last()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(brand).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
    await expect(close).toHaveCount(0)

    await toggle.click()
    await expect(close).toBeFocused()
    await page.locator('.nk-mobile-backdrop').click({ position: { x: 380, y: 500 } })
    await expect(toggle).toBeFocused()
    await expect(close).toHaveCount(0)
  })
}
