import { test, expect } from '@playwright/test'

test('la ficha identifica comuna y AFP de forma independiente y conserva la selección por región', async ({ page }) => {
  const worker = { id: 'qa', nombre: 'Persona QA', rut: '11.111.111-1', workerItems: [] }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const response = path === '/api/auth/me' ? { user: { role: 'client_admin' }, tenant: { id: 'qa' } }
      : path === '/api/settings' ? { settings: {} }
        : path === '/api/state' ? { state: {}, moduleVersions: {} }
          : path === '/api/state/records/trabajadores/qa' ? { record: worker, revision: 'qa-revision' } : {}
    return route.fulfill({ json: response })
  })

  await page.goto('/app/trabajadores/qa')
  const city = page.getByRole('combobox', { name: 'Ciudad / comuna', exact: true })
  const afp = page.getByRole('combobox', { name: 'Seleccionar AFP — Ficha Trabajador', exact: true })
  await expect(city).toHaveCount(1)
  await expect(afp).toHaveCount(1)
  await expect(city).toBeDisabled()
  await page.getByRole('combobox', { name: 'Seleccionar región — Ficha Trabajador' }).selectOption('Los Lagos')
  await expect(city).toBeEnabled()
  await city.selectOption('Puerto Montt')
  await expect(city).toHaveValue('Puerto Montt')
  await expect(afp).toHaveValue('')
})
