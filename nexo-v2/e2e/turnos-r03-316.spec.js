import { test, expect } from '@playwright/test'

const person = {
  id: 'person-qa',
  nombre: 'Persona ficticia QA',
  rut: '11.111.111-1',
  disponibilidad: 'disponible',
}
const order = {
  id: 'order-qa',
  nombre: 'Orden de servicio QA',
  estado: 'abierta',
  personalReq: 1,
}

async function mockTurnos(page, {
  role = 'client_admin',
  people = [person],
  orders = [order],
} = {}) {
  const fixture = {
    writes: [],
    turnos: [],
    version: 1,
    conflictNextWrite: false,
    failRefreshAfterConflict: false,
    failReads: false,
  }

  await page.addInitScript(() => {
    window.qaTurnosMutationCount = 0
    window.addEventListener('nexo:mutation-completed', () => {
      window.qaTurnosMutationCount += 1
    })
  })

  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, json: body })

    if (path === '/api/auth/me') {
      return json({
        user: {
          id: 'user-qa',
          name: 'Persona QA',
          email: 'turnos@ejemplo.test',
          role,
          permissions: { modules: {} },
        },
        tenant: { id: 'tenant-qa', name: 'Empresa QA Turnos' },
        csrfToken: 'qa-csrf',
      })
    }

    if (path === '/api/settings') {
      return json({ settings: { modules: {}, branding: { theme: 'light' } } })
    }

    if (path === '/api/state') {
      if (fixture.failReads) return json({ error: 'STATE_UNAVAILABLE' }, 503)
      return json({
        state: {
          trabajadores: people,
          mantenciones: orders,
          turnos: fixture.turnos,
          minas: [],
          asignaciones: [],
        },
        moduleVersions: { turnos: fixture.version },
      })
    }

    if (path === '/api/state/modules' && request.method() === 'PUT') {
      const body = request.postDataJSON()
      fixture.writes.push(body)

      if (fixture.conflictNextWrite) {
        fixture.conflictNextWrite = false
        fixture.turnos.push({
          id: 'turno-externo-qa',
          trabId: person.id,
          mantId: order.id,
          fecha: '2026-11-04',
          turno: 'noche',
          regimen: '7x7',
          asistencia: 'presente',
          ingreso: '20:00',
          salida: '04:00',
          hh: 8,
        })
        fixture.version += 1
        fixture.failReads = fixture.failRefreshAfterConflict
        return json({ error: 'MODULE_VERSION_CONFLICT' }, 409)
      }

      expect(Object.keys(body.changes)).toEqual(['turnos'])
      expect(body.changes.turnos.version).toBe(fixture.version)
      fixture.turnos = body.changes.turnos.data
      fixture.version += 1
      return json({ moduleVersions: { turnos: fixture.version } })
    }

    return json({})
  })

  return fixture
}

async function openModal(page, { selectRequired = true } = {}) {
  await page.goto('/app/turnos')
  await page.getByRole('button', { name: 'Programar turno', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Programar jornada' })).toBeVisible()
  if (selectRequired) {
    await page.getByLabel('Selecciona una persona — Turnos').selectOption(person.id)
    await page.getByLabel('Selecciona una orden de servicio — Turnos').selectOption(order.id)
  }
}

for (const width of [375, 1440]) test(`exige elegir persona y orden antes de guardar (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 })
  const fixture = await mockTurnos(page)
  await openModal(page, { selectRequired: false })

  const persona = page.getByLabel('Selecciona una persona — Turnos')
  const orden = page.getByLabel('Selecciona una orden de servicio — Turnos')
  const save = page.getByRole('button', { name: 'Guardar jornada', exact: true })
  await expect(persona).toHaveValue('')
  await expect(orden).toHaveValue('')
  await expect(save).toBeDisabled()
  await expect(save).toHaveAccessibleDescription('Completa la persona y la orden de servicio antes de guardar la jornada.')
  const fecha = page.getByLabel('Fecha', { exact: true })
  const initialDate = await fecha.inputValue()
  await fecha.fill('')
  await expect(save).toHaveAccessibleDescription('Completa la persona, la orden de servicio y la fecha antes de guardar la jornada.')
  await fecha.fill(initialDate)
  await save.evaluate(element => { element.disabled = false; element.click(); element.disabled = true })
  expect(fixture.writes).toHaveLength(0)

  await persona.selectOption(person.id)
  await expect(save).toBeDisabled()
  await expect(save).toHaveAccessibleDescription('Completa la orden de servicio antes de guardar la jornada.')
  await orden.selectOption(order.id)
  await expect(save).toBeEnabled()
  await save.click()

  await expect.poll(() => fixture.writes.length).toBe(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.nk-turnos-page [role="status"]')).toHaveText('Jornada guardada correctamente.')
  await expect(page.locator('.nk-operation-feedback[role="status"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Programar turno', exact: true })).toBeFocused()
  expect(fixture.turnos[0].trabId).toBe(person.id)
  expect(fixture.turnos[0].mantId).toBe(order.id)
})

test('explica el prerrequisito real de Programar turno, sin el texto genérico', async ({ page }) => {
  const fixture = await mockTurnos(page, { people: [], orders: [order] })
  await page.goto('/app/turnos')

  const program = page.getByRole('button', { name: 'Programar turno', exact: true })
  await expect(program).toBeDisabled()
  await expect(program).toHaveAccessibleDescription(/Necesitas una persona habilitada para programar un turno/)
  await expect(program).not.toHaveAccessibleDescription(/Acción no disponible/)
  expect(fixture.writes).toHaveLength(0)
})

test('explica cuando falta una orden de servicio', async ({ page }) => {
  const fixture = await mockTurnos(page, { people: [person], orders: [] })
  await page.goto('/app/turnos')

  const program = page.getByRole('button', { name: 'Programar turno', exact: true })
  await expect(program).toBeDisabled()
  await expect(program).toHaveAccessibleDescription(/Necesitas una orden de servicio para programar un turno/)
  await expect(program).not.toHaveAccessibleDescription(/Acción no disponible/)
  expect(fixture.writes).toHaveLength(0)
})

test('el rol de consulta no evade el permiso al forzar el botón', async ({ page }) => {
  const fixture = await mockTurnos(page, { role: 'consulta' })
  await page.goto('/app/turnos')

  const program = page.getByRole('button', { name: 'Programar turno', exact: true })
  await expect(program).toBeDisabled()
  await expect(program).toHaveAccessibleDescription(/Tu perfil no permite programar jornadas/)
  await expect(program).not.toHaveAccessibleDescription(/Acción no disponible/)

  await program.evaluate(element => {
    element.disabled = false
    element.click()
  })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fixture.writes).toHaveLength(0)
})

test('registra una jornada con una única confirmación incluso ante doble activación', async ({ page }) => {
  const fixture = await mockTurnos(page)
  await openModal(page)

  const save = page.getByRole('button', { name: 'Guardar jornada', exact: true })
  await save.evaluate(element => {
    element.click()
    element.click()
  })

  await expect.poll(() => fixture.writes.length).toBe(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fixture.turnos).toHaveLength(1)
  expect(await page.evaluate(() => window.qaTurnosMutationCount)).toBe(0)
})

test('actualiza el conflicto, conserva el borrador y no reenvía automáticamente', async ({ page }) => {
  const fixture = await mockTurnos(page)
  await openModal(page)

  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-05')
  await page.getByLabel('Ingreso', { exact: true }).fill('09:30')
  await page.getByLabel('Horas-persona reales', { exact: true }).fill('10.5')
  fixture.conflictNextWrite = true

  await page.getByRole('button', { name: 'Guardar jornada', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Programar jornada' })
  await expect(dialog.getByRole('alert')).toContainText('Tu formulario se conserva')
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-05')
  await expect(page.getByLabel('Ingreso', { exact: true })).toHaveValue('09:30')
  await expect(page.getByLabel('Horas-persona reales', { exact: true })).toHaveValue('10.5')
  expect(fixture.writes).toHaveLength(1)
  expect(fixture.turnos).toHaveLength(1)
  expect(await page.evaluate(() => window.qaTurnosMutationCount)).toBe(0)

  await page.getByRole('button', { name: 'Guardar jornada', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[1].changes.turnos.version).toBe(2)
  expect(fixture.turnos).toHaveLength(2)
  expect(fixture.turnos.some(turno => turno.id === 'turno-externo-qa')).toBe(true)
  expect(await page.evaluate(() => window.qaTurnosMutationCount)).toBe(0)
})

test('bloquea el reenvío si falla la recarga del conflicto y permite recuperarlo sin perder el formulario', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 })
  const fixture = await mockTurnos(page)
  await openModal(page)

  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-07')
  await page.getByLabel('Horas-persona reales', { exact: true }).fill('9.5')
  fixture.conflictNextWrite = true
  fixture.failRefreshAfterConflict = true

  await page.getByRole('button', { name: 'Guardar jornada', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Programar jornada' })
  const save = page.getByRole('button', { name: 'Guardar jornada', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('No fue posible actualizar las jornadas')
  await expect(save).toBeDisabled()
  await expect(save).toHaveAccessibleDescription(/Actualiza los datos antes de volver a guardar/)
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-07')
  await expect(page.getByLabel('Horas-persona reales', { exact: true })).toHaveValue('9.5')
  expect(fixture.writes).toHaveLength(1)

  fixture.failReads = false
  await dialog.getByRole('button', { name: 'Actualizar jornadas', exact: true }).click()
  await expect(save).toBeEnabled()
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-07')
  await expect(page.getByLabel('Horas-persona reales', { exact: true })).toHaveValue('9.5')

  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[1].changes.turnos.version).toBe(2)
})

test('el reintento global no desbloquea un conflicto sin versión válida de turnos', async ({ page }) => {
  const fixture = await mockTurnos(page)
  await openModal(page)
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-07')
  fixture.conflictNextWrite = true
  fixture.failRefreshAfterConflict = true

  const save = page.getByRole('button', { name: 'Guardar jornada', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  expect(fixture.writes).toHaveLength(1)

  // A shared retry may report success with a partial response but no Turnos version.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('nexo:state-retry-succeeded', {
    detail: { result: { state: { turnos: [] }, moduleVersions: {} } },
  })))
  await expect(save).toBeDisabled()
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-07')
  expect(fixture.writes).toHaveLength(1)

  // Invalid version types and negative values must not bypass conflict protection.
  for (const badVersion of ['2', -1]) {
    await page.evaluate(version => window.dispatchEvent(new CustomEvent('nexo:state-retry-succeeded', {
      detail: { result: { state: { turnos: [] }, moduleVersions: { turnos: version } } },
    })), badVersion)
    await expect(save).toBeDisabled()
  }

  await page.evaluate(({ rows, version, person, order }) => window.dispatchEvent(new CustomEvent('nexo:state-retry-succeeded', {
    detail: { result: { state: { turnos: rows, trabajadores: [person], mantenciones: [order], minas: [], asignaciones: [] }, moduleVersions: { turnos: version } } },
  })), { rows: fixture.turnos, version: fixture.version, person, order })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[1].changes.turnos.version).toBe(2)
})

for (const width of [375, 1440]) test(`el diálogo de jornada conserva foco y cierra con Escape (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 })
  const fixture = await mockTurnos(page)
  await openModal(page, { selectRequired: false })
  const dialog = page.getByRole('dialog', { name: 'Programar jornada' })
  const close = dialog.getByRole('button', { name: 'Cerrar', exact: true })
  const cancel = dialog.getByRole('button', { name: 'Cancelar', exact: true })
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Programar turno', exact: true })).toBeFocused()
  expect(fixture.writes).toHaveLength(0)

  const opener = page.getByRole('button', { name: 'Programar turno', exact: true })
  await opener.click()
  await expect(close).toBeFocused()
  await cancel.click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  await opener.click()
  await expect(close).toBeFocused()
  await close.click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(fixture.writes).toHaveLength(0)
})

test('Escape no cierra la jornada mientras el guardado sigue en curso', async ({ page }) => {
  const fixture = await mockTurnos(page)
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/api/state/modules', async route => {
    await gate
    return route.fallback()
  })
  await openModal(page)
  const dialog = page.getByRole('dialog', { name: 'Programar jornada' })
  try {
    await dialog.getByRole('button', { name: 'Guardar jornada', exact: true }).click()
    await expect(dialog).toHaveAttribute('aria-busy', 'true')
    await expect(dialog).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
  } finally {
    release()
  }
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Programar turno', exact: true })).toBeFocused()
  expect(fixture.writes).toHaveLength(1)
})

test('Escape y Tab respetan la recuperación de un conflicto y conservan el borrador', async ({ page }) => {
  const fixture = await mockTurnos(page)
  await openModal(page)
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-07')
  fixture.conflictNextWrite = true
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/api/state', async route => {
    await gate
    return route.fallback()
  })
  const dialog = page.getByRole('dialog', { name: 'Programar jornada' })
  try {
    await dialog.getByRole('button', { name: 'Guardar jornada', exact: true }).click()
    await expect(dialog.getByRole('status')).toContainText('después de un conflicto')
    await expect(dialog).toHaveAttribute('aria-busy', 'true')
    await expect(dialog).toBeFocused()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Tab')
    await expect(dialog).toBeFocused()
    await expect(dialog).toBeVisible()
  } finally {
    release()
  }
  await expect(dialog).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-07')
  expect(fixture.writes).toHaveLength(1)
  await dialog.getByRole('button', { name: 'Guardar jornada', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[1].changes.turnos.version).toBe(2)
})
