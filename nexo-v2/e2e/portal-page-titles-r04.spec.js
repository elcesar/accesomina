import { expect, test } from '@playwright/test'

test.setTimeout(180_000)

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'QA', role: 'domian_admin' }, tenant: { id: 'qa', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: { modules: {}, branding: {} } }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : path === '/api/subscription' ? { legacy: true, canOperate: true }
      : {}
    return route.fulfill({ json: data })
  })
})

test('cada módulo usa su nombre de navegación como título de pestaña', async ({ page }) => {
  await page.goto('/app')
  const navigation = page.getByRole('navigation', { name: 'Navegación principal' })
  await expect(navigation).toBeVisible()
  // The navigation shell renders before the asynchronous company-module settings.
  // Wait for the full administrator menu (including the initially collapsed groups).
  await expect(navigation.getByRole('button', { name: 'Gestión y Administración', exact: true })).toBeVisible()
  await expect(navigation.locator('.nk-side-group-title')).toHaveCount(11)
  const closedGroups = navigation.locator('.nk-side-group-title[aria-expanded="false"]')
  while (await closedGroups.count()) await closedGroups.first().click()
  await expect(closedGroups).toHaveCount(0)
  const links = await page.locator('.nk-sidebar a.nk-side-link').evaluateAll(elements =>
    elements.map(el => ({ href: el.getAttribute('href'), label: el.querySelector('.nk-side-link-label')?.textContent?.trim() }))
  )
  expect(links.length).toBeGreaterThanOrEqual(40)
  for (const link of links) {
    await page.goto(link.href)
    await expect(page, link.href).toHaveTitle(`Nexo Klar · ${link.label}`)
  }
})

test('el título de altas es específico y una ruta inexistente conserva su 404', async ({ page }) => {
  for (const [path, title] of [
    ['/app/trabajadores/nuevo', 'Nueva persona'],
    ['/app/clientes/nuevo', 'Nuevo cliente'],
    ['/app/contratos/nuevo', 'Nuevo contrato'],
    ['/app/servicios/nuevo', 'Nueva orden de servicio'],
  ]) {
    await page.goto(path)
    await expect(page).toHaveTitle(`Nexo Klar · ${title}`)
  }
  // Existing secondary create route must never inherit the title of the previous page.
  await page.goto('/app/llamados/nuevo')
  await expect(page).toHaveTitle('Nexo Klar · Nueva convocatoria')
    await page.goto('/app/ruta-inexistente-qa')
  await expect(page).toHaveTitle('Nexo Klar · Página no encontrada')
})

test('navegación interna, regreso y acceso directo mantienen títulos correctos sin datos del tenant', async ({ page }) => {
  await page.goto('/app')
  await expect(page).toHaveTitle('Nexo Klar · Panel de control')
  const personas = page.locator('a.nk-side-link[href="/app/trabajadores"]')
  await personas.click()
  await expect(page).toHaveTitle('Nexo Klar · Personas')

  await page.goBack()
  await expect(page).toHaveTitle('Nexo Klar · Panel de control')
  await page.goForward()
  await expect(page).toHaveTitle('Nexo Klar · Personas')

  for (const [path, expected] of [
    ['/app/llamados/nuevo', 'Nueva convocatoria'],
    ['/app/trabajadores/nuevo', 'Nueva persona'],
    ['/app/clientes/qa-id', 'Ficha de cliente'],
    ['/app/contratos/qa-id', 'Ficha de contrato'],
    ['/app/servicios/qa-id', 'Orden de servicio'],
  ]) {
    await page.goto(path)
    await expect(page).toHaveTitle(`Nexo Klar · ${expected}`)
    expect(await page.title()).not.toContain('Empresa QA')
  }

  await page.goto('/app/ruta-inexistente-qa')
  await expect(page).toHaveTitle('Nexo Klar · Página no encontrada')
})
