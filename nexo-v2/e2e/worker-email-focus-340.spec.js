import { test, expect } from '@playwright/test'

// Focus regression specific to #340: the server rejects a syntactically valid
// email after saving from the EPP tab. All API responses are simulated.
async function prepareWorker(page) {
  const state = {
    trabajadores: [{ id: 'qa-person', nombre: 'Persona QA correo', rut: '14.567.890-0', email: 'original@example.com', tipo: 'permanente', mineras: [], workerItems: [] }],
    minas: [], contratos: [], mantenciones: [], asignaciones: [], restricted: [], eppDeliveries: [],
  }
  let requests = 0
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return reply({ user: { id: 'qa-admin', role: 'client_admin', nombre: 'Administrador QA' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } })
    if (path === '/api/settings') return reply({ settings: {} })
    if (path === '/api/state') return reply({ state, moduleVersions: { trabajadores: 1 } })
    if (path === '/api/state/records/trabajadores/qa-person') {
      if (request.method() === 'GET') return reply({ record: state.trabajadores[0], revision: 'qa-revision-1' })
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON()
        expect(body.revision).toBe('qa-revision-1')
        expect(body.patch.email).toMatch(/^pendiente-[0-9]+@example.com$/)
        requests++
        return reply({ error: 'INVALID_WORKER_EMAIL', field: 'email' }, 409)
      }
    }
    return reply({})
  })
  await page.goto('/app/trabajadores/qa-person')
  await expect(page.getByRole('heading', { name: 'Persona QA correo' })).toBeVisible()
  return { state, requestCount: () => requests }
}

for (const width of [375, 1440]) {
  test(`#340: rechazos repetidos desde EPP devuelven foco al correo (${width}px)`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 })
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const { state, requestCount } = await prepareWorker(page)
    const email = page.getByLabel('Correo electrónico', { exact: true })
    for (let attempt = 0; attempt < 3; attempt++) {
      const value = `pendiente-${attempt}@example.com`
      await email.fill(value)
      await page.getByRole('button', { name: 'Operación y EPP', exact: true }).click()
      await page.locator('.nk-person-card').filter({ has: page.getByRole('heading', { name: 'Tallas y medidas', exact: true }) }).getByRole('button', { name: 'Guardar cambios', exact: true }).click()
      await expect(page.locator('#worker-email-error')).toHaveText('Ingresa un correo electrónico válido.')
      await expect(email).toBeFocused()
      await expect(email).toHaveValue(value)
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      expect(requestCount()).toBe(attempt + 1)
      expect(state.trabajadores[0].email).toBe('original@example.com')
      await expect(page.getByText('Cambios guardados correctamente', { exact: true })).toHaveCount(0)
    }
  })
}
