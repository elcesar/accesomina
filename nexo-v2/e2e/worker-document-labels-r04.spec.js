import { test, expect } from '@playwright/test'

test('la ficha presenta tipos específicos y el nombre de CV coherente sin modificar históricos', async ({ page }) => {
  const worker = {
    id: 'qa-labels', nombre: 'Persona QA', rut: '11.111.111-1',
    workerItems: [
      { id: 'old-cv', type: 'cv', name: 'CV actualizado', fileId: 'qa-cv' },
      { id: 'old-id', type: 'documento', name: 'Cédula de identidad', vence: '2099-01-01', files: [{ side: 'front', fileId: 'qa-front' }, { side: 'back', fileId: 'qa-back' }] },
      { id: 'custom-cv', type: 'cv', name: 'CV actualizado de Persona QA', fileId: 'qa-custom' },
    ],
  }
  const writes = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push({ path, method: request.method() })
    const data = path === '/api/auth/me' ? { user: { role: 'client_admin' }, tenant: { id: 'qa' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : path === '/api/state/records/trabajadores/qa-labels' ? { record: worker, revision: 'qa-rev' } : {}
    return route.fulfill({ json: data })
  })

  await page.goto('/app/trabajadores/qa-labels')
  await page.getByRole('button', { name: 'Documentos y aptitudes', exact: true }).click()
  await page.getByLabel('Tipo', { exact: true }).selectOption('CV')
  await expect(page.getByLabel('Nombre / referencia')).toHaveValue('Currículum vitae')

  const requirements = page.locator('section.nk-person-card').filter({ hasText: 'Requisitos de documentos y aptitudes' })
  const requirement = requirements.locator('tbody tr').filter({ hasText: 'Currículum vitae' })
  await expect(requirement).toHaveCount(1)
  await expect(requirement).toContainText('Vigente')

  const documents = page.locator('section.nk-person-card').filter({ hasText: 'Documentos cargados (3)' })
  const cvRow = documents.locator('tbody tr').filter({ has: page.locator('a[href="/api/files/qa-cv"]') })
  await expect(cvRow.locator('td').nth(0)).toHaveText('Currículum vitae')
  await expect(cvRow.locator('td').nth(1)).toContainText('Currículum vitae')
  const identityRow = documents.locator('tbody tr').filter({ has: page.locator('a[href="/api/files/qa-front"]') })
  await expect(identityRow.locator('td').nth(0)).toHaveText('Cédula de identidad')
  const customRow = documents.locator('tbody tr').filter({ has: page.locator('a[href="/api/files/qa-custom"]') })
  await expect(customRow.locator('td').nth(0)).toHaveText('Currículum vitae')
  await expect(customRow.locator('td').nth(1)).toContainText('CV actualizado de Persona QA')
  expect(worker.workerItems[0].name).toBe('CV actualizado')
  expect(writes).toEqual([])
})

test('la confirmación de eliminación documental permanece al menos cinco segundos', async ({ page }) => {
  const worker = { id: 'qa-clock', nombre: 'Persona ficticia QA', rut: '11.111.111-1',
    workerItems: [{ id: 'doc-qa', type: 'cv', name: 'CV ficticio', fileId: 'archivo-qa' }] }
  await page.clock.install()
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me' ? { user: { role: 'client_admin' }, tenant: { id: 'qa' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : path === '/api/state/records/trabajadores/qa-clock' ? { record: worker, revision: 'qa-rev' } : {}
    return route.fulfill({ json: data })
  })
  await page.goto('/app/trabajadores/qa-clock')
  await page.getByRole('button', { name: 'Documentos y aptitudes', exact: true }).click()
  const documents = page.getByRole('group', { name: 'Documentos cargados' })
  await documents.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await page.getByRole('alertdialog', { name: 'Eliminar documento' }).getByRole('button', { name: 'Eliminar documento' }).click()
  const message = page.getByText('Documento eliminado', { exact: true })
  await expect(message).toBeVisible()
  await page.clock.fastForward(5000)
  await expect(message).toBeVisible()
  await page.clock.fastForward(3100)
  await expect(message).toHaveCount(0)
})
