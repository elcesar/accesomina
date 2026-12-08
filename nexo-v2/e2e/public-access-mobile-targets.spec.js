import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } })
    return route.fulfill({ json: path === '/api/auth/config' ? { registrationEnabled: true } : {} })
  })
})

async function minimumTarget(locator) {
  await expect(locator).toBeVisible()
  const rect = await locator.boundingBox()
  expect(rect.width).toBeGreaterThanOrEqual(44)
  expect(rect.height).toBeGreaterThanOrEqual(44)
}

for (const width of [320, 375, 480]) {
  test(`acceso, recuperación y consentimiento ofrecen objetivos de 44 px en ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/login')
    for (const id of ['login-rut', 'login-email', 'login-password']) await minimumTarget(page.locator(`#${id}`))
    await minimumTarget(page.getByRole('button', { name: 'Ingresar', exact: true }))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    await page.goto('/recuperar-contrasena')
    for (const input of await page.locator('.nk-recovery-form input').all()) await minimumTarget(input)
    await minimumTarget(page.getByRole('button', { name: 'Enviar enlace seguro' }))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    await page.goto('/crear-empresa')
    const consent = page.locator('label:has(#registration-acceptedTerms)')
    const checkbox = page.locator('#registration-acceptedTerms')
    await minimumTarget(consent)
    await consent.click({ position: { x: 4, y: 22 } })
    await expect(checkbox).toBeChecked()
    await checkbox.focus()
    await checkbox.press('Space')
    await expect(checkbox).not.toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
