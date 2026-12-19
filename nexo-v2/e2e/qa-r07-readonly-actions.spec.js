import { test, expect } from '@playwright/test'

const state = {
  minas: [{ id: 'cliente', nombre: 'Cliente QA' }],
  contratos: [{ id: 'contrato', minaId: 'cliente', numero: 'QA-001' }],
  mantenciones: [{ id: 'orden', nombre: 'Orden QA', minaId: 'cliente', contratoId: 'contrato' }],
  trabajadores: [
    { id: 'libre', nombre: 'Persona libre QA', tipo: 'disponible', especialidad: 'Otro', workerItems: [] },
    { id: 'asignada', nombre: 'Persona asignada QA', tipo: 'disponible', especialidad: 'Otro', workerItems: [] },
  ],
  asignaciones: [{ id: 'asignacion', mantId: 'orden', trabId: 'asignada', estado: 'pendiente', recruitmentStage: 'contactado' }],
  prospectos: [
    { id: 'oportunidad', company: 'Oportunidad QA', stage: 'prospecto', type: 'nuevo_cliente' },
    { id: 'ganada', company: 'Ganada QA', stage: 'ganada', type: 'nuevo_cliente' },
  ],
  restricted: [], eppDeliveries: [], acreditacionesMandante: [],
}

async function mockApi(page, role) {
  const writes = []
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (!['GET', 'HEAD'].includes(request.method())) { writes.push(`${request.method()} ${path}`); return json({ error: 'FORBIDDEN' }, 403) }
    if (path === '/api/auth/me') return json({ user: { id: 'usuario', nombre: 'QA', role }, tenant: { id: 'empresa', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
  return writes
}

for (const role of ['consulta', 'client_admin']) {
  test(`acciones de personal y oportunidades con perfil ${role}`, async ({ page }) => {
    const writes = await mockApi(page, role), readonly = role === 'consulta'
    await page.goto('/app/reclutamiento')
    const free = page.locator('tbody tr').filter({ hasText: 'Persona libre QA' })
    const assigned = page.locator('tbody tr').filter({ hasText: 'Persona asignada QA' })
    await expect(free).toBeVisible()
    for (const button of [free.getByRole('button', { name: 'Iniciar proceso' }), assigned.getByRole('button', { name: /Avanzar|Contactar/ }), assigned.getByRole('button', { name: 'Quitar' })]) {
      if (readonly) await expect(button).toBeDisabled()
      else await expect(button).toBeEnabled()
    }
    await expect(free.getByRole('button', { name: 'Ficha' })).toBeEnabled()
    await expect(assigned.getByRole('button', { name: 'Seguimiento' })).toBeEnabled()
    await expect(page.getByRole('combobox', { name: /Seleccionar orden de servicio/ })).toBeEnabled()
    await page.goto('/app/oportunidades')
    await expect(page.getByText('Oportunidad QA').first()).toBeVisible()
    const advance = page.getByRole('button', { name: 'Avanzar', exact: true })
    const convert = page.getByRole('button', { name: 'Convertir', exact: true })
    await expect(convert).toHaveCount(2)
    if (readonly) {
      await expect(advance).toBeDisabled()
      for (const button of await convert.all()) await expect(button).toBeDisabled()
    } else {
      await expect(advance).toBeEnabled()
      for (const button of await convert.all()) await expect(button).toBeEnabled()
    }
    await expect(page.getByRole('button', { name: 'Bitácora' }).first()).toBeEnabled()
    expect(writes).toEqual([])
  })
}
