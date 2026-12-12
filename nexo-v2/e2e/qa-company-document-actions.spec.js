import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const body = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'Responsable QA', role: 'client_admin' }, tenant: { id: 'qa-company', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : {}
    return route.fulfill({ json: body })
  })
})

for (const width of [390, 768, 1280, 1440]) {
  test(`documentación: acciones accesibles y sin solaparse a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/app/acreditacion-empresa')
    const buttons = page.getByRole('button', { name: 'Agregar enlace', exact: true })
    await expect.poll(() => buttons.count()).toBeGreaterThan(1)
    for (const index of [0, (await buttons.count()) - 1]) {
      const button = buttons.nth(index)
      await button.scrollIntoViewIfNeeded()
      const insideCell = await button.evaluate(node => {
        const buttonRect = node.getBoundingClientRect()
        const cellRect = node.closest('td').getBoundingClientRect()
        return buttonRect.left >= cellRect.left && buttonRect.right <= cellRect.right &&
          buttonRect.top >= cellRect.top && buttonRect.bottom <= cellRect.bottom
      })
      expect(insideCell).toBe(true)
      await Promise.all([
        page.waitForEvent('dialog').then(async dialog => {
          expect(dialog.type()).toBe('prompt')
          expect(dialog.message()).toContain('URL https')
          await dialog.dismiss()
        }),
        button.click(),
      ])
    }
    const upload = page.getByRole('button', { name: 'Cargar archivo', exact: true }).first()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), upload.click()])
    await chooser.setFiles([])
  })
}
