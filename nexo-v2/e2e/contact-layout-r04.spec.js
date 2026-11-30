import { expect, test } from '@playwright/test'

for (const width of [375, 1440, 1920]) {
  test(`contacto presenta sus acciones y temas sin desborde a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1031 })
    await page.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } }))
    await page.goto('/contacto')
    await expect(page.getByRole('heading', { name: '¿Qué podemos revisar contigo?' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Crear empresa', exact: true }).last()).toBeVisible()
    const intro = await page.locator('.nk-contact-intro').boundingBox()
    const topics = await page.locator('.nk-contact-topics').boundingBox()
    if (width >= 1440) expect(topics.x).toBeGreaterThan(intro.x + intro.width - 1)
    else expect(topics.y).toBeGreaterThan(intro.y)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.getByRole('button', { name: 'Solicitar demostración', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })
}
