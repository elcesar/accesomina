import { test, expect } from '@playwright/test'

test.describe('R04 — vocabulario sin cambios de datos', () => {
  const oldName = 'Usuarios y vigencia en portal de acreditación minera'
  const visibleName = 'Usuarios y vigencia en portal de acreditación del cliente'
  let writes

  test.beforeEach(async ({ page }) => {
    writes = []
    const state = {
      subcontratos: [{ id: 'third-qa', razon: 'Empresa colaboradora QA', rut: '11.111.111-1', estado: 'vigente' }],
      contratos: [],
      empresaDocs: [{ id: 'ed_credenciales_portal', reqId: 'credenciales_portal', area: 'operacional', name: oldName, src: 'Sistema del cliente', vence: '2099-12-31', notes: '', fileName: 'archivo.pdf' }],
    }
    await page.route('**/api/**', route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.method() === 'PUT') {
        writes.push(request.postDataJSON())
        return route.fulfill({ json: { moduleVersions: { empresaDocs: 2 } } })
      }
      const body = path === '/api/auth/me' ? { user: { id: 'qa', role: 'client_admin', name: 'Persona QA' }, tenant: { id: 'tenant', name: 'Empresa QA' } }
        : path === '/api/settings' ? { settings: {} }
        : path === '/api/state' ? { state, moduleVersions: { empresaDocs: 1 } }
        : path === '/api/subscription' ? { legacy: true, canOperate: true } : {}
      return route.fulfill({ json: body })
    })
  })

  for (const width of [1440, 375]) test(`rótulos visibles con registros históricos (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/app/subcontratos')
    await expect(page.getByText('Terceros registrados', { exact: true })).toBeVisible()
    await expect(page.getByText('Subcontratistas', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Abrir ficha de Empresa colaboradora QA' })).toBeVisible()

    await page.goto('/app/acreditacion-empresa')
    const row = page.locator('tr').filter({ hasText: visibleName })
    await expect(row).toHaveCount(1)
    await expect(row.getByLabel(`Observación de ${visibleName}`)).toBeVisible()
    await expect(page.getByText(oldName, { exact: true })).toHaveCount(0)
    const search = page.getByRole('textbox', { name: /buscar/i }).first()
    await search.fill('acreditación del cliente')
    await expect(row).toBeVisible()
    await search.fill('acreditación minera')
    await expect(row).toBeVisible()
    await search.fill('')
    expect(writes).toHaveLength(0)
    if (width === 1440) {
      await row.getByLabel(`Observación de ${visibleName}`).fill('Nota QA')
      await row.getByLabel(`Observación de ${visibleName}`).blur()
      await expect.poll(() => writes.length).toBe(1)
      const saved = writes[0].changes.empresaDocs.data.find(doc => doc.id === 'ed_credenciales_portal')
      expect(saved.name).toBe(oldName)
      expect(saved.reqId).toBe('credenciales_portal')
      expect(saved.notes).toBe('Nota QA')
    }
  })
})
