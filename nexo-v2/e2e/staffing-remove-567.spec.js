import { test, expect } from '@playwright/test'

async function mockStaffing(page, { secondWorker = false, onWrite } = {}) {
  const state = {
    trabajadores: [{ id: 'qa-person', nombre: 'Persona QA', workerItems: [] }, ...(secondWorker ? [{ id: 'qa-second', nombre: 'Segunda persona QA', workerItems: [] }] : [])],
    minas: [{ id: 'qa-client', nombre: 'Cliente QA' }],
    contratos: [{ id: 'qa-contract', minaId: 'qa-client' }],
    mantenciones: [{ id: 'qa-order', nombre: 'Orden QA', minaId: 'qa-client', contratoId: 'qa-contract', estado: 'activo' }],
    asignaciones: [{ id: 'qa-assignment', trabId: 'qa-person', mantId: 'qa-order', estado: 'confirmado', recruitmentStage: 'contrato_firmado', recruitmentFollowUps: [] }],
    restricted: [],
  }
  const versions = { trabajadores: 1, asignaciones: 1 }
  const writes = []
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const reply = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/api/auth/me') return reply({ user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' } })
    if (path === '/api/settings') return reply({ settings: {} })
    if (path === '/api/subscription') return reply({ legacy: true, canOperate: true })
    if (path === '/api/state/modules' && req.method() === 'PUT') {
      const body = req.postDataJSON()
      writes.push(body)
      if (onWrite) {
        const status = await onWrite(body)
        if (status) return reply({ error: 'MODULE_VERSION_CONFLICT' }, status)
      }
      for (const key of ['asignaciones', 'trabajadores']) {
        if (body.changes[key].version !== versions[key]) return reply({ error: 'MODULE_VERSION_CONFLICT' }, 409)
      }
      for (const key of ['asignaciones', 'trabajadores']) {
        state[key] = body.changes[key].data
        versions[key] += 1
      }
      return reply({ moduleVersions: versions })
    }
    if (path === '/api/state') return reply({ state, moduleVersions: versions })
    if (path === '/api/files/evidence-availability') return reply({ files: {} })
    return reply({})
  })
  await page.goto('/app/reclutamiento?proyecto=qa-order')
  return { state, versions, writes }
}

function personRow(page) {
  return page.locator('.nk-staffing-table tbody tr').filter({ has: page.getByText('Persona QA', { exact: true }) })
}
function removalDialog(page) { return page.getByRole('alertdialog', { name: 'Quitar persona de la orden' }) }
const removeButton = row => row.getByRole('button', { name: 'Quitar', exact: true })

for (const width of [375, 1440]) {
  test(`retirar exige confirmación, cancelar y cambios externos protegen la asignación a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const { state, versions, writes } = await mockStaffing(page)
    const row = personRow(page), dialog = removalDialog(page)
    await expect(row).toContainText('Contrato firmado')

    await removeButton(row).click()
    await expect(dialog).toContainText('Persona QA')
    await expect(dialog).toContainText('Orden QA')
    await expect(dialog).toContainText('Contrato firmado')
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    expect(writes).toHaveLength(0)
    await expect(row).toContainText('Contrato firmado')

    // A changed stage must not be removed using the old confirmation.
    await removeButton(row).click()
    state.asignaciones[0].recruitmentStage = 'convocado'
    versions.asignaciones += 1
    await dialog.getByRole('button', { name: 'Quitar persona' }).click()
    await expect(dialog.getByRole('alert')).toContainText('La asignación cambió')
    expect(writes).toHaveLength(0)
    expect(state.asignaciones[0].recruitmentStage).toBe('convocado')
    await dialog.getByRole('button', { name: 'Cancelar' }).click()

    // Same stage, different follow-up: must still prevent the removal.
    state.asignaciones[0].recruitmentStage = 'contrato_firmado'
    await removeButton(row).click()
    state.asignaciones[0].recruitmentFollowUps.push({ id: 'qa-note', owner: 'Responsable QA', note: 'Seguimiento nuevo de otro administrador' })
    versions.asignaciones += 1
    await dialog.getByRole('button', { name: 'Quitar persona' }).click()
    await expect(dialog.getByRole('alert')).toContainText('La asignación cambió')
    expect(writes).toHaveLength(0)
    expect(state.asignaciones[0].recruitmentFollowUps).toHaveLength(1)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()

    // Refresh and explicitly confirm the current assignment. Object key
    // ordering is not a change; the latest module versions must be used.
    await page.locator('.nk-staffing-workspace').getByRole('button', { name: 'Actualizar', exact: true }).click()
    await expect(row).toContainText('Responsable QA')
    await removeButton(row).click()
    state.asignaciones[0] = Object.fromEntries(Object.entries(state.asignaciones[0]).reverse())
    await dialog.getByRole('button', { name: 'Quitar persona' }).click()
    await expect(dialog).toBeHidden()
    expect(writes).toHaveLength(1)
    expect(writes[0].changes.asignaciones.version).toBe(3)
    expect(state.asignaciones).toEqual([])
    await expect(row).toContainText('Sin iniciar')
    await expect(page.getByRole('status').filter({ hasText: 'Persona QA fue retirada de la gestión de esta orden.' })).toBeVisible()
  })
}

test('un guardado de otra persona impide retirar hasta completar la operación', async ({ page }) => {
  let releaseWrite
  const { state, writes } = await mockStaffing(page, {
    secondWorker: true,
    onWrite: () => new Promise(resolve => { releaseWrite = resolve }),
  })
  const row = personRow(page), dialog = removalDialog(page)
  const other = page.locator('.nk-staffing-table tbody tr').filter({ has: page.getByText('Segunda persona QA', { exact: true }) })
  await other.getByRole('button', { name: 'Iniciar proceso' }).click()
  await expect.poll(() => typeof releaseWrite).toBe('function')
  await expect(removeButton(row)).toBeDisabled()
  await expect(dialog).toHaveCount(0)
  expect(writes).toHaveLength(1)
  expect(state.asignaciones.some(a => a.id === 'qa-assignment')).toBe(true)
  releaseWrite()
  await expect(removeButton(row)).toBeEnabled()
  await removeButton(row).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  expect(writes).toHaveLength(1)
  await expect(row).toContainText('Contrato firmado')
})

test('conflicto del servidor conserva el diálogo y no anuncia un retiro inexistente', async ({ page }) => {
  const { state, writes } = await mockStaffing(page, { onWrite: async () => 409 })
  const row = personRow(page), dialog = removalDialog(page)
  await removeButton(row).click()
  await dialog.getByRole('button', { name: 'Quitar persona' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(row).toContainText('Contrato firmado')
  await expect(page.getByText('Persona QA fue retirada de la gestión de esta orden.')).toHaveCount(0)
  expect(writes).toHaveLength(1)
  expect(state.asignaciones).toHaveLength(1)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
})
