import { test, expect } from '@playwright/test'

test('la formación conserva el archivo seleccionado y su vínculo después de recargar', async ({ page }) => {
  let state = { trabajadores: [{ id: 'qa-persona', nombre: 'Persona ficticia', rut: '11.111.111-1', workerItems: [] }] }
  let received
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { role: 'client_admin' }, tenant: { id: 'qa' }, csrfToken: 'qa' } })
    if (path === '/api/settings') return route.fulfill({ json: { settings: {} } })
    if (path === '/api/state') return route.fulfill({ json: { state, moduleVersions: { trabajadores: 1 } } })
    if (path === '/api/files' && req.method() === 'POST') {
      received = req.postDataBuffer().toString()
      return route.fulfill({ json: { id: 'qa-file-1', original_name: 'evidencia-qa.pdf', content_type: 'application/pdf', byte_size: 16 } })
    }
    if (path === '/api/state/modules' && req.method() === 'PUT') {
      state = { ...state, trabajadores: req.postDataJSON().changes.trabajadores.data }
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/app/cursos')
  await page.getByRole('button', { name: 'Registrar formación' }).click()
  await page.getByLabel('Persona', { exact: true }).selectOption('qa-persona')
  await page.getByLabel('Curso o certificación').fill('Curso ficticio')
  await page.getByLabel('Evidencia').setInputFiles({ name: 'evidencia-qa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('contenido QA 123') })
  await expect(page.locator('.nk-training-file')).toContainText('evidencia-qa.pdf')
  await page.getByRole('button', { name: 'Guardar formación' }).click()
  await expect(page.getByRole('link', { name: 'evidencia-qa.pdf' })).toHaveAttribute('href', '/api/files/qa-file-1')
  expect(received).toContain('filename="evidencia-qa.pdf"')
  expect(received).toContain('contenido QA 123')
  await page.reload()
  await expect(page.getByRole('link', { name: 'evidencia-qa.pdf' })).toHaveAttribute('href', '/api/files/qa-file-1')
})
