import { expect, test } from '@playwright/test'

for (const width of [320, 375, 390, 768, 1440, 1920]) {
  test(`contacto presenta sus acciones y temas sin desborde a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1031 })
    await page.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } }))
    await page.goto('/contacto')
    await expect(page.getByRole('heading', { name: '¿Qué podemos revisar contigo?' })).toBeVisible()
    const contact = page.getByRole('link', { name: 'Escribir a contacto@nexoklar.com', exact: true })
    await expect(contact).toBeVisible()
    await expect(contact).toHaveAttribute('href', 'mailto:contacto@nexoklar.com')
    const phone = page.getByRole('link', { name: '+56 9 7649 0489', exact: true })
    await expect(phone).toBeVisible()
    await expect(phone).toHaveAttribute('href', 'tel:+56976490489')
    const whatsapp = page.getByRole('link', { name: 'Contactar por WhatsApp al +56 9 7649 0489' })
    await expect(whatsapp).toBeVisible()
    await expect(whatsapp).toHaveAttribute('href', 'https://wa.me/56976490489')
    await expect(whatsapp).toHaveAttribute('target', '_blank')
    await expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(page.locator('main')).not.toContainText('Crear empresa')
    await expect(page.getByText('Solicitar demostración', { exact: true })).toHaveCount(0)
    const intro = await page.locator('.nk-contact-intro').boundingBox()
    const topics = await page.locator('.nk-contact-topics').boundingBox()
    if (width >= 1440) expect(topics.x).toBeGreaterThanOrEqual(intro.x + intro.width - 1)
    if (width <= 700) expect(topics.y).toBeGreaterThanOrEqual(intro.y + intro.height - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const writes = []
    page.on('request', request => {
      if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/')) writes.push(request.url())
    })
    // Exercise the link without launching an external mail client or sending mail.
    await page.evaluate(() => document.addEventListener('click', event => {
      if (event.target.closest('a[href^="mailto:"]')) event.preventDefault()
    }, { capture: true, once: true }))
    await contact.click()
    expect(writes).toEqual([])
    await expect(page).toHaveURL(/\/contacto$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

test('QA #101: Contacto aprovecha el alto disponible a 1920 × 1031', async ({ page }) => {
  const width = 1920
  const height = 1031
  await page.setViewportSize({ width, height })
  await page.goto('/contacto')
  const intro = page.locator('.nk-contact-intro')
  const topics = page.locator('.nk-contact-topics')
  await expect(intro).toBeVisible()
  await expect(topics).toBeVisible()

  const metrics = await page.evaluate(() => {
    const bounds = selector => {
      const rect = document.querySelector(selector).getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height }
    }
    const main = bounds('.nk-public-site main')
    const introduction = bounds('.nk-contact-intro')
    const support = bounds('.nk-contact-topics')
    const contentTop = Math.min(introduction.top, support.top)
    const contentBottom = Math.max(introduction.bottom, support.bottom)
    return {
      occupiedHeight: contentBottom - contentTop,
      contentTop,
      contentBottom,
      mainTop: main.top,
      mainBottom: main.bottom,
      leftColumnRight: introduction.right,
      rightColumnLeft: support.left,
      documentWidth: document.documentElement.scrollWidth,
    }
  })

  // R04 measured only 36% viewport occupancy before the two-column composition.
  // Require a meaningful improvement, not simply two visible elements.
  expect(metrics.occupiedHeight / height).toBeGreaterThanOrEqual(0.40)
  // The composition must be distributed centrally, not leave most free space on one side.
  const topGap = metrics.contentTop - metrics.mainTop
  const bottomGap = metrics.mainBottom - metrics.contentBottom
  expect(topGap).toBeGreaterThanOrEqual(-1)
  expect(bottomGap).toBeGreaterThanOrEqual(-1)
  expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(height * 0.15)
  expect(metrics.rightColumnLeft).toBeGreaterThanOrEqual(metrics.leftColumnRight - 1)
  expect(metrics.documentWidth).toBeLessThanOrEqual(width)
})
