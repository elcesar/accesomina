import { test, expect } from '@playwright/test'

async function mockPortal(page, role = 'client_admin') {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'Administración QA', role }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa' }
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

for (const [label, path] of [
  ['+ Persona', '/app/trabajadores/nuevo'],
  ['+ Cliente', '/app/clientes/nuevo'],
  ['+ Contrato', '/app/contratos/nuevo'],
  ['+ Orden de servicio', '/app/servicios/nuevo'],
]) {
  test(`móvil: cerrar acciones al abrir ${label}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockPortal(page)
    await page.goto('/app')
    const toggle = page.getByRole('button', { name: 'Mostrar acciones de creación' })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(path + '$'))
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // El formulario puede mover el foco a su primer campo; ambos destinos deben ser visibles.
    await expect.poll(() => page.evaluate(() => {
      const focused = document.activeElement
      return focused !== document.body && focused.getBoundingClientRect().width > 0 && focused.getBoundingClientRect().height > 0
    })).toBe(true)
    await expect(page.getByRole('button', { name: label, exact: true })).not.toBeVisible()
    // Volver a seleccionar la acción en la misma ruta tampoco deja el menú abierto.
    await toggle.click()
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
}

test('móvil: cerrar acciones al navegar a alertas o retroceder', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockPortal(page)
  await page.goto('/app')
  const toggle = page.getByRole('button', { name: 'Mostrar acciones de creación' })
  await toggle.click()
  await page.getByRole('button', { name: 'Ir a alertas' }).click()
  await expect(page).toHaveURL(/\/app\/alertas$/)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await page.goBack()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('móvil: conserva el cliente de contexto al crear un contrato', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockPortal(page)
  await page.goto('/app/clientes/cliente-qa')
  const toggle = page.getByRole('button', { name: 'Mostrar acciones de creación' })
  await toggle.click()
  await page.getByRole('button', { name: '+ Contrato', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/contratos\/nuevo\?clienteId=cliente-qa$/)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('escritorio: conserva visibles los cuatro accesos', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockPortal(page)
  await page.goto('/app')
  for (const label of ['+ Persona', '+ Cliente', '+ Contrato', '+ Orden de servicio']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
})

test('móvil consulta: conserva el menú de sesión y lo cierra al navegar', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockPortal(page, 'consulta')
  await page.goto('/app')
  const toggle = page.getByRole('button', { name: 'Mostrar opciones de sesión' })
  await expect(toggle).toBeVisible()
  await expect(page.getByRole('button', { name: '+ Persona', exact: true })).toHaveCount(0)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('button', { name: 'Ir a alertas' }).click()
  await expect(page).toHaveURL(/\/app\/alertas$/)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
})
