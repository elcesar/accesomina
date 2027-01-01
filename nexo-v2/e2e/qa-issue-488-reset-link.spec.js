import { test, expect } from '@playwright/test'

const tenant = '12345678-1234-1234-1234-123456789abc'
const token = 'a'.repeat(43)
const path = `/restablecer-contrasena?tenant=${tenant}&token=${token}`

async function mockPreflight(page, { verdict = 'valid', failOnSubmit = false } = {}) {
  const calls = { verify: 0, reset: 0 }
  await page.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED' } })
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { registrationEnabled: false, mfaRequired: false } })
    if (url.pathname === '/api/auth/reset-password/verify') {
      calls.verify++
      if (verdict === 'network') return route.abort('failed')
      if (verdict === 'invalid') return route.fulfill({ status: 400, json: { error: 'RESET_TOKEN_INVALID' } })
      return route.fulfill({ json: { valid: true } })
    }
    if (url.pathname === '/api/auth/reset-password') {
      calls.reset++
      if (failOnSubmit) return route.fulfill({ status: 400, json: { error: 'RESET_TOKEN_INVALID' } })
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ json: {} })
  })
  return calls
}

test('enlace vigente muestra formulario solo después de verificar, y permite usarlo', async ({ page }) => {
  const calls = await mockPreflight(page)
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Crea una contraseña nueva' })).toBeVisible()
  await page.getByLabel('Nueva contraseña', { exact: true }).fill('ClaveSegura12345')
  await page.getByLabel('Repite la contraseña', { exact: true }).fill('ClaveSegura12345')
  await page.getByRole('button', { name: 'Guardar nueva contraseña' }).click()
  await expect(page).toHaveURL(/\/login/)
  expect(calls.verify).toBeGreaterThanOrEqual(1)
  expect(calls.reset).toBe(1)
})

test('enlace ya usado, vencido o inválido no muestra campos de contraseña', async ({ page }) => {
  const calls = await mockPreflight(page, { verdict: 'invalid' })
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Este enlace ya se usó o venció' })).toBeVisible()
  await expect(page.getByLabel('Nueva contraseña', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Recuperar contraseña' })).toHaveAttribute('href', '/recuperar-contrasena')
  expect(calls.reset).toBe(0)
})

test('enlace incompleto no inicia verificación ni expone formulario', async ({ page }) => {
  const calls = await mockPreflight(page)
  await page.goto('/restablecer-contrasena?tenant=' + tenant)
  await expect(page.getByRole('heading', { name: 'Enlace no válido' })).toBeVisible()
  await expect(page.getByLabel('Nueva contraseña', { exact: true })).toHaveCount(0)
  expect(calls.verify).toBe(0)
})

test('fallo de conexión permite reintento sin confundirlo con un enlace vencido', async ({ page }) => {
  const calls = await mockPreflight(page, { verdict: 'network' })
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'No pudimos verificar el enlace' })).toBeVisible()
  await expect(page.getByLabel('Nueva contraseña', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Reintentar verificación' })).toBeVisible()
  expect(calls.reset).toBe(0)
})

test('si el token vence entre la verificación y el guardado, no afirma éxito', async ({ page }) => {
  const calls = await mockPreflight(page, { failOnSubmit: true })
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Crea una contraseña nueva' })).toBeVisible()
  await page.getByLabel('Nueva contraseña', { exact: true }).fill('ClaveSegura12345')
  await page.getByLabel('Repite la contraseña', { exact: true }).fill('ClaveSegura12345')
  await page.getByRole('button', { name: 'Guardar nueva contraseña' }).click()
  await expect(page.getByRole('heading', { name: 'Este enlace ya se usó o venció' })).toBeVisible()
  expect(calls.reset).toBe(1)
})
