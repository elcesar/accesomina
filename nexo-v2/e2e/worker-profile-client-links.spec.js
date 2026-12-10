import { test, expect } from '@playwright/test'

test('client links, evaluation and schedule persist and can be cleared after reload', async ({ page }) => {
  let worker = { id: 'qa', nombre: 'Persona QA', rut: '11.111.111-1', email: '', mineras: [], regimen: '5x2', workerItems: [{ id: 'evidence', name: 'Documento QA' }] }
  let revision = 'r1'
  const patches = []
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    const json = body => route.fulfill({ json: body })
    if (path === '/api/auth/me') return json({ user: { role: 'client_admin' }, tenant: { id: 'qa' } })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/state') return json({ state: { minas: [{ id: 'client-qa', nombre: 'Cliente QA' }] }, moduleVersions: {} })
    if (path === '/api/state/records/trabajadores/qa' && request.method() === 'PATCH') {
      const payload = request.postDataJSON()
      expect(payload.revision).toBe(revision)
      patches.push(payload.patch)
      worker = { ...worker, ...payload.patch }
      revision = 'r' + (patches.length + 1)
      return json({ record: worker, revision })
    }
    if (path === '/api/state/records/trabajadores/qa') return json({ record: worker, revision })
    return json({})
  })

  await page.goto('/app/trabajadores/qa')
  await page.getByRole('checkbox', { name: 'Cliente QA' }).check()
  await page.getByRole('combobox', { name: 'Evaluación de desempeño — Ficha Trabajador' }).selectOption('cumple')
  await page.getByLabel('Jornada habitual').selectOption('7x7')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).first().click()
  await expect.poll(() => patches.length).toBe(1)
  expect(patches[0]).toEqual({ mineras: ['client-qa'], calificacion: 'cumple', regimen: '7x7' })
  expect(worker.workerItems).toHaveLength(1)
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'Cliente QA' })).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Evaluación de desempeño — Ficha Trabajador' })).toHaveValue('cumple')
  await expect(page.getByLabel('Jornada habitual')).toHaveValue('7x7')

  await page.getByRole('checkbox', { name: 'Cliente QA' }).uncheck()
  await page.getByRole('combobox', { name: 'Evaluación de desempeño — Ficha Trabajador' }).selectOption('')
  await page.getByLabel('Jornada habitual').selectOption('5x2')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).first().click()
  await expect.poll(() => patches.length).toBe(2)
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'Cliente QA' })).not.toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Evaluación de desempeño — Ficha Trabajador' })).toHaveValue('')
  await expect(page.getByLabel('Jornada habitual')).toHaveValue('5x2')
})
