import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } })
    return route.fulfill({ json: path === '/api/auth/config' ? { registrationEnabled: true } : {} })
  })
})

async function minimumTarget(locator, label) {
  await expect(locator, label).toBeVisible()
  const box = await locator.boundingBox()
  expect(box, label).not.toBeNull()
  expect(box.height, `${label}: height`).toBeGreaterThanOrEqual(44)
  expect(box.width, `${label}: width`).toBeGreaterThanOrEqual(44)
}

for (const width of [375, 390, 480]) {
  test(`QA #102: public mobile touch targets at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    await minimumTarget(page.locator('#inicio').getByRole('link', { name: 'Escribir a contacto@nexoklar.com' }), 'Inicio - correo')
    await minimumTarget(page.locator('#inicio').getByRole('button', { name: 'Ver cómo funciona' }), 'Inicio - producto')
    await minimumTarget(page.locator('.nk-public-topbar').getByRole('button', { name: 'Abrir menú de secciones' }), 'Menú')
    await minimumTarget(page.locator('footer').getByRole('link', { name: 'Volver al inicio' }), 'Footer - Inicio')
    await minimumTarget(page.locator('footer').getByRole('link', { name: 'contacto@nexoklar.com' }), 'Footer - correo')
    await page.getByRole('button', { name: 'Abrir menú de secciones' }).click()
    await minimumTarget(page.locator('#public-section-menu').getByRole('link', { name: 'Producto' }), 'Menú móvil - Producto')
    await minimumTarget(page.locator('#public-section-menu').getByRole('button', { name: 'Crear empresa' }), 'Menú móvil - crear empresa')

    await page.goto('/contacto')
    await minimumTarget(page.locator('#contacto').getByRole('link', { name: 'Escribir a contacto@nexoklar.com' }), 'Contacto - correo')
    await minimumTarget(page.locator('#contacto').getByRole('link', { name: '+56 9 7649 0489', exact: true }), 'Contacto - teléfono')
    await minimumTarget(page.locator('#contacto').getByRole('link', { name: 'Contactar por WhatsApp al +56 9 7649 0489' }), 'Contacto - WhatsApp')

    await page.goto('/crear-empresa')
    for (const id of ['companyName', 'rut', 'phone', 'adminName', 'email', 'emailConfirmation', 'password', 'inviteCode']) {
      await minimumTarget(page.locator(`#registration-${id}`), `Crear empresa - ${id}`)
    }
    await minimumTarget(page.getByRole('button', { name: 'Crear sitio privado vacío' }), 'Crear empresa - enviar')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

for (const width of [375, 1440]) {
  test(`QA #102: 404, recuperación y login conservan objetivos >=44px a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/ruta-inexistente-qa')
    await minimumTarget(page.getByRole('link', { name: 'Ir al inicio' }), '404 - volver al inicio')
    await page.goto('/recuperar-contrasena')
    await minimumTarget(page.getByRole('link', { name: /Volver al acceso/ }), 'Recuperar - volver al acceso')
    await page.goto('/login')
    await minimumTarget(page.getByRole('button', { name: 'Mostrar contraseña' }), 'Login - mostrar contraseña')
    const showPassword = page.getByRole('button', { name: 'Mostrar contraseña' })
    await showPassword.focus()
    await expect(showPassword).toBeFocused()
    await showPassword.press('Enter')
    await expect(page.getByRole('button', { name: 'Ocultar contraseña' })).toBeVisible()
  })
}
