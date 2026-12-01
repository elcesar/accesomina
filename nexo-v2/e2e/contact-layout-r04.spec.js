import { expect, test } from '@playwright/test'
for (const width of [375, 390, 768, 1440, 1920]) {
  test(`QA #101: Contacto layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1031 })
    await page.goto('/contacto')
    await expect(page.locator('.nk-contact-intro')).toBeVisible()
    await expect(page.getByRole('heading', { name: '¿Qué podemos revisar contigo?' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Solicitar demostración' })).toBeVisible()
    await expect(page.locator('#contacto').getByRole('button', { name: 'Crear empresa', exact: true })).toBeVisible()
    const intro = await page.locator('.nk-contact-intro').boundingBox()
    const topics = await page.locator('.nk-contact-topics').boundingBox()
    if (width >= 1440) expect(topics.x).toBeGreaterThanOrEqual(intro.x + intro.width - 1)
    if (width <= 700) expect(topics.y).toBeGreaterThanOrEqual(intro.y + intro.height - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
test('QA #101: occupancy and spacing at 1920 × 1031', async ({ page }) => {
  const width = 1920, height = 1031
  await page.setViewportSize({ width, height })
  await page.goto('/contacto')
  const metrics = await page.evaluate(() => {
    const bounds = selector => {
      const r = document.querySelector(selector).getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    }
    const main = bounds('.nk-public-site main')
    const intro = bounds('.nk-contact-intro')
    const topics = bounds('.nk-contact-topics')
    return {
      occupiedHeight: Math.max(intro.bottom, topics.bottom) - Math.min(intro.top, topics.top),
      topGap: Math.min(intro.top, topics.top) - main.top,
      bottomGap: main.bottom - Math.max(intro.bottom, topics.bottom),
      columnGap: topics.left - intro.right,
      documentWidth: document.documentElement.scrollWidth,
    }
  })
  expect(metrics.occupiedHeight / height).toBeGreaterThanOrEqual(0.40)
  expect(metrics.topGap).toBeGreaterThanOrEqual(-1)
  expect(metrics.bottomGap).toBeGreaterThanOrEqual(-1)
  expect(Math.abs(metrics.topGap - metrics.bottomGap)).toBeLessThanOrEqual(height * 0.15)
  expect(metrics.columnGap).toBeGreaterThanOrEqual(-1)
  expect(metrics.documentWidth).toBeLessThanOrEqual(width)
})
