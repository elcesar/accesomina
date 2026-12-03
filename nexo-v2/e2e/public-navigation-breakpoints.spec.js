import { test, expect } from '@playwright/test'

for (const width of [320, 375, 768, 1024, 1025, 1440]) {
  test(`public navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 600 })
    await page.goto('/')
    const toggle = page.getByRole('button', { name: 'Abrir menú de secciones' })
    if (width > 1024) {
      await expect(toggle).toBeHidden()
      await expect(page.locator('.nk-public-section-tabs')).toBeVisible()
    } else {
      await expect(toggle).toBeVisible()
      await toggle.click()
      await expect(page.getByRole('button', { name: 'Cerrar menú de secciones' })).toHaveAttribute('aria-expanded', 'true')
      const menu = page.locator('.nk-public-mobile-menu')
      await expect(menu.locator('a:visible').first()).toBeVisible()
      expect(await menu.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(601)
      await page.getByRole('button', { name: 'Cerrar menú de secciones' }).click()
      await expect(menu).toBeHidden()
    }
  })
}
