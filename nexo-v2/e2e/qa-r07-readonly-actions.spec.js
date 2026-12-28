import { test, expect } from '@playwright/test'

const READ_ONLY_REASON = 'Tu perfil de solo lectura no permite modificar información.'
const state = {
  minas: [{ id: 'cliente', nombre: 'Cliente QA' }],
  contratos: [{ id: 'contrato', minaId: 'cliente', numero: 'QA-001' }],
  mantenciones: [{ id: 'orden', nombre: 'Orden QA', minaId: 'cliente', contratoId: 'contrato' }],
  trabajadores: [
    { id: 'libre', nombre: 'Persona libre QA', tipo: 'disponible', especialidad: 'Otro', workerItems: [] },
    { id: 'reclutada', nombre: 'Persona reclutada QA', tipo: 'disponible', especialidad: 'Otro', workerItems: [] },
    { id: 'asignada', nombre: 'Persona asignada QA', tipo: 'disponible', especialidad: 'Otro', workerItems: [] },
  ],
  asignaciones: [
    { id: 'asignacion-reclutamiento', mantId: 'orden', trabId: 'reclutada', estado: 'pendiente', recruitmentStage: 'reclutamiento' },
    { id: 'asignacion', mantId: 'orden', trabId: 'asignada', estado: 'pendiente', recruitmentStage: 'contactado', recruitmentFollowUps: [{ id: 'qa-historial', owner: 'Responsable QA', note: 'Seguimiento previo QA' }] },
  ],
  prospectos: [
    { id: 'oportunidad', company: 'Oportunidad QA', stage: 'prospecto', type: 'nuevo_cliente', followUps: [{ id: 'qa-follow', type: 'llamada', date: '2026-12-18', owner: 'Responsable QA', detail: 'Bitácora previa QA' }] },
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
    if (path === '/api/state') return json({ state, moduleVersions: { asignaciones: 1, trabajadores: 1, prospectos: 1 } })
    if (path === '/api/files/evidence-availability') return json({ files: {} })
    return json({})
  })
  return writes
}

async function expectMutation(button, readonly) {
  if (readonly) {
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('title', READ_ONLY_REASON)
    await expect(button).toHaveAccessibleDescription(READ_ONLY_REASON)
  } else {
    await expect(button).toBeEnabled()
  }
}

function staffingRow(page, name) {
  return page.locator('.nk-staffing-table tbody tr').filter({ has: page.getByText(name, { exact: true }) })
}

for (const role of ['consulta', 'client_admin']) {
  for (const width of [375, 1440]) {
    test(`personal y oportunidades: ${role} a ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const writes = await mockApi(page, role), readonly = role === 'consulta'
      await page.goto('/app/reclutamiento?proyecto=orden')
      const free = staffingRow(page, 'Persona libre QA')
      const recruited = staffingRow(page, 'Persona reclutada QA')
      const assigned = staffingRow(page, 'Persona asignada QA')
      await expect(free).toBeVisible()
      await expect(recruited).toContainText('En reclutamiento')
      await expect(assigned).toContainText('Convocado')
      for (const button of [
        free.getByRole('button', { name: 'Iniciar proceso', exact: true }),
        recruited.getByRole('button', { name: 'Contactar', exact: true }),
        assigned.getByRole('button', { name: 'Avanzar', exact: true }),
        recruited.getByRole('button', { name: 'Quitar', exact: true }),
        assigned.getByRole('button', { name: 'Quitar', exact: true }),
      ]) await expectMutation(button, readonly)
      const removeColors = await assigned.getByRole('button', { name: 'Quitar', exact: true }).evaluate(button => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--nk-state-error)'
        button.parentElement.append(probe)
        const colors = { actual: getComputedStyle(button).color, danger: getComputedStyle(probe).color }
        probe.remove()
        return colors
      })
      if (readonly) expect(removeColors.actual).not.toBe(removeColors.danger)
      else expect(removeColors.actual).toBe(removeColors.danger)
      await expect(free.getByRole('button', { name: 'Ficha' })).toBeEnabled()
      await expect(page.getByRole('combobox', { name: /Seleccionar orden de servicio/ })).toBeEnabled()
      const search = page.getByRole('textbox', { name: 'Buscar persona, RUT, cargo o especialidad' })
      await expect(search).toBeEnabled()
      await search.fill('Persona asignada QA')
      await expect(free).toHaveCount(0)
      await expect(assigned).toBeVisible()
      await search.clear()
      await expect(free).toBeVisible()

      // The #586 confirmation remains available to administrators, and
      // cancellation performs no write.
      if (!readonly) {
        await assigned.getByRole('button', { name: 'Quitar', exact: true }).click()
        const confirm = page.getByRole('alertdialog', { name: 'Quitar persona de la orden' })
        await expect(confirm).toContainText('Persona asignada QA')
        await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused()
        await confirm.getByRole('button', { name: 'Cancelar' }).click()
        await expect(confirm).toHaveCount(0)
      }
      const followButton = assigned.getByRole('button', { name: 'Seguimiento' })
      await expect(followButton).toBeEnabled()
      await followButton.click()
      const follow = page.locator('.nk-dialog').filter({ has: page.getByRole('heading', { name: 'Seguimiento de contratación' }) })
      await expect(follow).toContainText('Seguimiento previo QA')
      await expectMutation(follow.getByRole('button', { name: 'Guardar seguimiento' }), readonly)
      if (readonly) await expect(follow.locator('textarea')).toBeDisabled()
      await follow.getByRole('button', { name: 'Cancelar' }).click()

      await page.goto('/app/oportunidades')
      await expect(page.getByText('Oportunidad QA').first()).toBeVisible()
      const opportunitySearch = page.getByRole('textbox', { name: 'Buscar empresa, contacto o servicio' })
      await expect(opportunitySearch).toBeEnabled()
      await expectMutation(page.getByRole('button', { name: 'Nueva oportunidad' }), readonly)
      await expectMutation(page.getByRole('button', { name: 'Avanzar', exact: true }), readonly)
      const convert = page.getByRole('button', { name: 'Convertir', exact: true })
      await expect(convert).toHaveCount(2)
      for (const button of await convert.all()) await expectMutation(button, readonly)

      const opportunity = page.locator('.nk-opportunity-table-card tbody tr').filter({ hasText: 'Oportunidad QA' })
      const logButton = opportunity.getByRole('button', { name: 'Bitácora' })
      await expect(logButton).toBeEnabled()
      await logButton.click()
      const log = page.locator('.nk-follow-dialog')
      await expect(log).toContainText('Bitácora previa QA')
      await expectMutation(log.getByRole('button', { name: 'Registrar gestión' }), readonly)
      await log.getByRole('button', { name: 'Cerrar', exact: true }).click()

      const open = opportunity.getByRole('button', { name: 'Abrir' })
      await expect(open).toBeEnabled()
      await open.click()
      const edit = page.locator('.nk-dialog').filter({ has: page.getByRole('button', { name: 'Guardar oportunidad' }) })
      await expectMutation(edit.getByRole('button', { name: 'Guardar oportunidad' }), readonly)
      await edit.getByRole('button', { name: 'Cancelar' }).click()
      expect(writes).toEqual([])
    })
  }
}
