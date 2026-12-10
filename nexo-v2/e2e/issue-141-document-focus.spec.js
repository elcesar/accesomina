import { test, expect } from '@playwright/test'

const FILE_ID = '11111111-1111-4111-8111-111111111111'
const documentFile = { name: 'Evidencia-141.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Documento ficticio QA') }

async function setup(page, { failDelete = false } = {}) {
  const worker = { id: 'qa-focus-141', nombre: 'Persona QA', rut: '11.111.111-1',
    workerItems: [{ id: 'doc-existente', type: 'documento', documentType: 'OTHER', name: 'Evidencia anterior', fileId: FILE_ID }] }
  const mutations = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    const json = (value, status = 200) => route.fulfill({ status, json: value })
    if (path === '/api/auth/me') return json({ user: { id: 'qa', role: 'client_admin' }, tenant: { id: 'tenant-qa', name: 'Empresa QA' } })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/state') return json({ state: { minas: [], contratos: [], mantenciones: [], asignaciones: [] }, moduleVersions: {} })
    if (path === '/api/state/records/trabajadores/qa-focus-141') return json({ record: worker, revision: 'qa-revision' })
    if (path === '/api/files' && method === 'POST') return json({ id: FILE_ID, original_name: documentFile.name, content_type: documentFile.mimeType, byte_size: 21 })
    if (path === '/api/state/workers/qa-focus-141/documents' && method === 'POST') {
      const item = request.postDataJSON().item
      mutations.push({ method, item })
      worker.workerItems.push(item)
      return json({ item, moduleVersion: 2 }, 201)
    }
    if (path === '/api/state/workers/qa-focus-141/documents/doc-existente' && method === 'DELETE') {
      mutations.push({ method, id: 'doc-existente' })
      if (failDelete) return json({ error: 'TEST_DELETE_FAILED', message: 'No fue posible eliminar documentación' }, 503)
      worker.workerItems = worker.workerItems.filter(item => item.id !== 'doc-existente')
      return route.fulfill({ status: 204 })
    }
    return json({})
  })
  await page.goto('/app/trabajadores/qa-focus-141')
  await page.getByRole('button', { name: 'Documentos y aptitudes', exact: true }).click()
  return { worker, mutations }
}

for (const width of [375, 1440]) {
  test.describe('Issue #141 — foco documental (' + width + 'px)', () => {
    test.use({ viewport: { width, height: 900 } })

    test('tras guardar el foco vuelve a Nombre / referencia y se anuncia el éxito', async ({ page }) => {
      const { mutations } = await setup(page)
      await page.getByLabel('Tipo', { exact: true }).selectOption('OTHER')
      await page.getByLabel('Nombre / referencia').fill('Documento de prueba')
      await page.getByLabel('Archivo', { exact: true }).setInputFiles(documentFile)
      await page.getByRole('button', { name: 'Guardar registro', exact: true }).click()
      await expect(page.getByText('Documentación actualizada', { exact: true })).toBeVisible()
      await expect(page.getByLabel('Nombre / referencia')).toBeFocused()
      await expect(page.getByLabel('Nombre / referencia')).toHaveValue('')
      expect(mutations.filter(item => item.method === 'POST')).toHaveLength(1)
    })

    test('tras eliminar el foco vuelve a región estable, incluso al quedar la lista vacía', async ({ page }) => {
      const { worker, mutations } = await setup(page)
      const list = page.getByRole('group', { name: 'Documentos cargados' })
      await expect(list.getByRole('button', { name: 'Eliminar' })).toHaveCount(1)
      await list.getByRole('button', { name: 'Eliminar' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Eliminar documento' })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Eliminar documento' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('Documento eliminado', { exact: true })).toBeVisible()
      await expect(list).toBeFocused()
      await expect(list).toContainText('Todavía no hay registros cargados.')
      expect(worker.workerItems).toHaveLength(0)
      expect(mutations.filter(item => item.method === 'DELETE')).toHaveLength(1)
    })

    test('si falla eliminar conserva el diálogo y no anuncia éxito', async ({ page }) => {
      await setup(page, { failDelete: true })
      const list = page.getByRole('group', { name: 'Documentos cargados' })
      await list.getByRole('button', { name: 'Eliminar' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Eliminar documento' })
      await dialog.getByRole('button', { name: 'Eliminar documento' }).click()
      await expect(dialog).toBeVisible()
      await expect(page.getByText('Documento eliminado', { exact: true })).toHaveCount(0)
      await expect(list).not.toBeFocused()
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(list.getByRole('button', { name: 'Eliminar' })).toBeFocused()
    })
  })
}
