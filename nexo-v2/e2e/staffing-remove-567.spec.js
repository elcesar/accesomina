import { test, expect } from '@playwright/test'

for (const width of [375, 1440]) {
  test(`retirar requiere confirmación y cancelar no cambia la etapa a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    let writes = 0
    const state = { trabajadores: [{ id: 'qa-person', nombre: 'Persona QA', workerItems: [] }], minas: [{ id: 'qa-client', nombre: 'Cliente QA' }], contratos: [{ id: 'qa-contract', minaId: 'qa-client' }], mantenciones: [{ id: 'qa-order', nombre: 'Orden QA', minaId: 'qa-client', contratoId: 'qa-contract', estado: 'activo' }], asignaciones: [{ id: 'qa-assignment', trabId: 'qa-person', mantId: 'qa-order', estado: 'confirmado', recruitmentStage: 'contrato_firmado' }], restricted: [] }
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname
      const reply = body => route.fulfill({ json: body })
      if (path === '/api/auth/me') return reply({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } })
      if (path === '/api/settings') return reply({ settings: {} })
      if (path === '/api/state/modules' && req.method() === 'PUT') { writes++; const body = req.postDataJSON(); state.asignaciones = body.changes.asignaciones.data; state.trabajadores = body.changes.trabajadores.data; return reply({ ok: true }) }
      if (path === '/api/state') return reply({ state, moduleVersions: { trabajadores: 1, asignaciones: 1 } })
      if (path === '/api/files/evidence-availability') return reply({ files: {} })
      return reply({})
    })
    await page.goto('/app/reclutamiento?proyecto=qa-order')
    const row = page.locator('.nk-staffing-table tbody tr').filter({ hasText: 'Persona QA' })
    await expect(row).toContainText('Contrato firmado')
    await row.getByRole('button', { name: 'Quitar', exact: true }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Quitar persona de la orden' })
    await expect(dialog).toContainText('Persona QA')
    await expect(dialog).toContainText('Orden QA')
    await expect(dialog).toContainText('Contrato firmado')
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    expect(writes).toBe(0)
    await expect(row).toContainText('Contrato firmado')
    await row.getByRole('button', { name: 'Quitar', exact: true }).click()
    state.asignaciones[0].recruitmentStage = 'convocado'
    await dialog.getByRole('button', { name: 'Quitar persona' }).click()
    await expect(dialog.getByRole('alert')).toContainText('La asignación cambió')
    expect(writes).toBe(0)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    state.asignaciones[0].recruitmentStage = 'contrato_firmado'
    await row.getByRole('button', { name: 'Quitar', exact: true }).click()
    await dialog.getByRole('button', { name: 'Quitar persona' }).click()
    await expect(dialog).toBeHidden()
    expect(writes).toBe(1)
    await expect(row).toContainText('Sin iniciar')
  })
}
