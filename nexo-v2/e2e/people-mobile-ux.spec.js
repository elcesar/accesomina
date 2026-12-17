import { test, expect } from '@playwright/test'

async function mockApi(page) {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    let body = {}
    if (path === '/api/auth/me') body = { user: { id:'qa', name:'Responsable QA', role:'domian_admin' }, tenant: { id:'qa-company', name:'Empresa QA' }, csrfToken:'qa' }
    else if (path === '/api/settings') body = { settings:{} }
    else if (path === '/api/state') body = { state: { trabajadores:[{id:'qa-person', nombre:'Persona QA', rut:'11.111.111-1', tipo:'proyecto', workerItems:[]}] }, moduleVersions:{} }
    else if (['/api/users','/api/audit','/api/work-books/entries'].includes(path)) body = []
    else if (path === '/api/tenants') body = { tenants:[] }
    return route.fulfill({ json:body })
  })
}

for (const width of [375, 768, 1440]) {
  test(`personas: vacío y filtros visibles en ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height:812 })
    await mockApi(page)
    await page.goto('/app/trabajadores')
    const search = page.getByRole('textbox', { name:'Buscar persona por nombre o RUT' })
    await search.fill('No existe QA')
    const empty = page.locator('.nk-people-empty-cell')
    await expect(empty).toBeVisible()
    const rect = await empty.boundingBox()
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1)
    const clear = empty.getByRole('button', { name:'Limpiar filtros' })
    await expect(clear).toBeVisible()
    await clear.focus()
    await page.keyboard.press('Enter')
    await expect(search).toHaveValue('')
    for (const tab of await page.getByRole('tab').all()) {
      const box = await tab.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    }
  })

  test(`examen: cierre identificado y alineado en ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height:812 })
    await mockApi(page)
    await page.goto('/app/examenes')
    await page.getByRole('button', { name:'Registrar examen', exact:true }).click()
    const dialog = page.locator('.nk-exam-dialog')
    const title = dialog.getByRole('heading', { name:'Registrar examen' })
    const close = dialog.getByRole('button', { name:'Cerrar registro de examen' })
    await expect(close).toBeVisible()
    const titleRect = await title.boundingBox(), closeRect = await close.boundingBox()
    expect(closeRect.x).toBeGreaterThan(titleRect.x)
    expect(closeRect.y).toBeLessThan(titleRect.y + titleRect.height)
    expect(closeRect.x + closeRect.width).toBeLessThanOrEqual(width)
    await close.focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
  })
}
