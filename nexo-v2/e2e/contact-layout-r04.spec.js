import { expect, test } from '@playwright/test'

for (const width of [375, 1440, 1920]) {
  test(`contacto presenta sus acciones y temas sin desborde a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1031 })
    await page.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } }))
    await page.goto('/contacto')
    await expect(page.getByRole('heading', { name: '¿Qué podemos revisar contigo?' })).toBeVisible()
    const contact = page.getByRole('link', { name: 'Escribir a contacto@nexoklar.com', exact: true })
    await expect(contact).toBeVisible()
    await expect(contact).toHaveAttribute('href', 'mailto:contacto@nexoklar.com')
    await expect(page.locator('main')).not.toContainText('Crear empresa')
    await expect(page.getByText('Solicitar demostración', { exact: true })).toHaveCount(0)
    const intro = await page.locator('.nk-contact-intro').boundingBox()
    const topics = await page.locator('.nk-contact-topics').boundingBox()
    if (width >= 1440) expect(topics.x).toBeGreaterThan(intro.x + intro.width - 1)
    else expect(topics.y).toBeGreaterThan(intro.y)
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
