import { test, expect } from '@playwright/test'
import { moduleForPath, moduleIsEnabled } from '../src/services/module-access.js'
import { pageDomain } from '../src/config/page-domains.js'

const routes = [
  { old: '/app/personal-contratista', current: '/app/personas-empresas-colaboradoras', label: 'Personas de empresas colaboradoras' },
  { old: '/app/habilitaciones-contratistas', current: '/app/habilitaciones-empresas-colaboradoras', label: 'Habilitaciones y cumplimiento' },
]

async function mockApi(page, { role = 'client_admin', modules = {}, authenticated = true } = {}) {
  const writes = []
  await page.route('**/api/**', route => {
    const request = route.request()
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me' && !authenticated) return route.fulfill({ status: 401, json: { error: 'No autorizado' } })
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'Persona QA', role }, tenant: { id: 'qa-company', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: { modules } }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : {}
    return route.fulfill({ json: data })
  })
  return writes
}

for (const item of routes) {
  test(`${item.label}: equivalencia de política y dominio para ambas rutas`, () => {
    for (const path of [item.old, item.current]) {
      expect(moduleForPath(path)).toBe('subcontratos')
      expect(pageDomain(path)).toBe('Terceros')
      expect(moduleIsEnabled({}, moduleForPath(path), {}, 'client_admin')).toBe(true)
      expect(moduleIsEnabled({}, moduleForPath(path), {}, 'rrhh')).toBe(false)
      expect(moduleIsEnabled({ subcontratos: false }, moduleForPath(path), {}, 'client_admin')).toBe(false)
    }
  })

  test(`${item.label}: vínculo anterior conserva parámetros y abre el módulo`, async ({ page }) => {
    const writes = await mockApi(page)
    await page.goto(`${item.old}?empresa=qa%201&estado=vigente#detalle`)
    await expect(page).toHaveURL(new RegExp(`${item.current}\\?empresa=qa%201&estado=vigente#detalle$`))
    await expect(page.locator('.nk-app-main h1')).toBeVisible()
    await expect(page.locator('.nk-app-main')).toHaveAttribute('data-page-domain', 'Terceros')
    await expect(page.getByRole('link', { name: item.label })).toHaveAttribute('href', item.current)
    expect(writes).toEqual([])
  })

  test(`${item.label}: ni la ruta nueva ni la anterior omiten la política de rol`, async ({ page }) => {
    await mockApi(page, { role: 'rrhh' })
    for (const path of [item.old, item.current]) {
      await page.goto(path)
      await expect(page.getByText('Módulo no habilitado')).toBeVisible()
      await expect(page.locator('.nk-contractor-page')).toHaveCount(0)
    }
  })

  test(`${item.label}: módulo deshabilitado para empresa bloquea ambas rutas`, async ({ page }) => {
    await mockApi(page, { modules: { subcontratos: false } })
    for (const path of [item.old, item.current]) {
      await page.goto(path)
      await expect(page.getByText('Módulo no habilitado')).toBeVisible()
      await expect(page.locator('.nk-contractor-page')).toHaveCount(0)
    }
  })

  test(`${item.label}: consulta permite refrescar sin operaciones de escritura`, async ({ page }) => {
    const writes = await mockApi(page, { role: 'consulta' })
    for (const path of [item.old, item.current]) {
      await page.goto(path)
      await expect(page.getByText('Modo de solo lectura:', { exact: false })).toBeVisible()
      await expect(page.locator('.nk-contractor-page')).toBeVisible()
      const refresh = page.locator('.nk-contractor-page').getByRole('button', { name: 'Actualizar' })
      await expect(refresh).toBeEnabled()
      await refresh.click()
      expect(writes, `El refresco de ${path} no debe ejecutar escrituras`).toEqual([])
    }
  })

  test(`${item.label}: acceso directo exige autenticación`, async ({ page }) => {
    await mockApi(page, { authenticated: false })
    for (const path of [item.old, item.current]) {
      await page.goto(path)
      await expect(page).toHaveURL(/\/login$/)
    }
  })
}
