import { test, expect } from '@playwright/test'

for (const width of [375, 1440]) {
  test(`registration closed is clear before entering data at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.route('**/api/auth/config', route => route.fulfill({ json: { registrationEnabled: false } }))
    await page.goto('/crear-empresa')
  await expect(page.getByText('Las condiciones comerciales de nuevas cuentas se informarán tras la revisión y aprobación correspondiente.')).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'El registro está cerrado temporalmente' })).toBeVisible()
    await expect(page.locator('#registration-companyName')).toHaveCount(0)
    await expect(page.locator('.nk-access-card a[href="mailto:contacto@nexoklar.com"]')).toBeVisible()
    await expect(page.locator('.nk-access-card button[type=submit]')).toHaveCount(0)
  })
}

test('registration enabled retains invitation form and validation', async ({ page }) => {
  await page.route('**/api/auth/config', route => route.fulfill({ json: { registrationEnabled: true } }))
  await page.goto('/crear-empresa')
  await expect(page.getByText('Las condiciones comerciales de nuevas cuentas se informarán tras la revisión y aprobación correspondiente.')).toBeVisible()
  const submit = page.getByRole('button', { name: 'Crear sitio privado vacío' })
  await expect(submit).toBeEnabled()
  await expect(page.locator('#registration-inviteCode')).toBeVisible()
  await submit.click()
  await expect(page.locator('#registration-companyName')).toHaveAttribute('aria-invalid', 'true')
})

test('an unavailable configuration does not misrepresent registration as closed', async ({ page }) => {
  await page.route('**/api/auth/config', route => route.abort())
  await page.goto('/crear-empresa')
  await expect(page.getByText('Las condiciones comerciales de nuevas cuentas se informarán tras la revisión y aprobación correspondiente.')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'No pudimos verificar' })).toBeVisible()
  await expect(page.locator('#registration-companyName')).toHaveCount(0)
  await expect(page.locator('.nk-access-card a[href="mailto:contacto@nexoklar.com"]')).toBeVisible()
})
