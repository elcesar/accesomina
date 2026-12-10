import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const response = path === '/api/auth/me'
      ? { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state: {
        minas: [], contratos: [], mantenciones: [], asignaciones: [], restricted: [],
        trabajadores: [
          { id: 'qa-a', nombre: 'Persona Uno', rut: '11.111.111-1', tipo: 'permanente', especialidad: 'Mecánico Industrial', disponibilidad: 'disponible', workerItems: [] },
          { id: 'qa-b', nombre: 'Persona Dos', rut: '14.567.890-0', tipo: 'permanente', especialidad: 'Especialidad propia QA', disponibilidad: 'disponible', workerItems: [] },
        ],
      }, moduleVersions: { trabajadores: 1 } }
      : {}
    return route.fulfill({ json: response })
  })
})

for (const width of [375, 1440]) test(`rótulos no alteran filtro ni exportación de valores históricos (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/app/trabajadores')
  const specialty = page.getByLabel('Filtrar por especialidad')
  await expect(specialty.locator('option[value="Mecánico Industrial"]')).toHaveText('Mecánico/a industrial')
  await expect(specialty.locator('option[value="Especialidad propia QA"]')).toHaveText('Especialidad propia QA')
  await specialty.selectOption('Mecánico Industrial')
  await expect(page.locator('.nk-people-row')).toHaveCount(1)
  await expect(page.locator('.nk-people-row')).toContainText('Mecánico/a industrial')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar', exact: true }).click()
  const csv = await readFile(await (await downloadPromise).path(), 'utf8')
  expect(csv).toContain('Mecánico Industrial')
})

test('la guía muestra tanto el rótulo como el valor compatible con CSV', async ({ page }) => {
  await page.goto('/app/transferencia')
  const guide = page.getByRole('region', { name: 'Guía de plantilla de Personas' })
  await guide.getByText('Ver valores admitidos', { exact: true }).click()
  await expect(guide).toContainText('Mecánico/a industrial')
  await expect(guide).toContainText('Mecánico Industrial')
})
