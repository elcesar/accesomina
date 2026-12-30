import { test, expect } from '@playwright/test'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const companies = [
  { id: A, company_name: 'Empresa QA A', active_users: 1, rut: '11.111.111-1', status: 'active', is_domian_admin: false },
  { id: B, company_name: 'Empresa QA B', active_users: 2, rut: '22.222.222-2', status: 'active', is_domian_admin: false },
]
const profile = id => ({ tenant_id: id, plan_code: 'esencial', monthly_price_clp: id === A ? 1111 : 2222, setup_price_clp: 0, included_users: 3, included_workers: 10, storage_limit_mb: 100, payment_status: 'cortesia', lifecycle_status: 'activo' })
const control = id => ({
  tenant: { id }, profile: profile(id), planDefaults: { esencial: { users: 3, workers: 10, storage: 100 } }, health: 'verde',
  usage: { active_users: 1, active_sessions: 0, files: 0, bytes: 0, last_access_at: null },
  tickets: [{ id: 'qa-ticket', tenant_id: id, subject: id === A ? 'Ticket ficticio A' : 'Ticket ficticio B', severity: 'baja', owner: '', status: 'abierto' }],
})

async function mockPortal(page) {
  const gates = new Map(), calls = [], wrongGet = new Map(), wrongPut = new Map(), overriddenControl = new Map()
  const block = (method, path, status = 200, body = { error: 'SERVER_ERROR' }) => {
    let release, markStarted
    const held = new Promise(resolve => { release = resolve })
    const started = new Promise(resolve => { markStarted = resolve })
    gates.set(`${method} ${path}`, { held, markStarted, status, body })
    return { release, started }
  }
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method()
    const key = `${method} ${path}`
    calls.push({ method, path, body: request.postDataJSON() })
    const gate = gates.get(key)
    if (gate) { gates.delete(key); gate.markStarted(); await gate.held; if (gate.status === 'network') return route.abort('failed'); if (gate.status !== 200) return route.fulfill({ status: gate.status, json: gate.body }) }
    const json = body => route.fulfill({ json: body })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-global', name: 'Administrador ficticio', role: 'domian_admin', permissions: { modules: {} } }, tenant: { id: 'qa-platform', name: 'Nexo QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: { modules: {}, branding: { theme: 'light' } } })
    if (path === '/api/tenants') return json(companies)
    if (path === '/api/tenants/erasure-cleanups') return json([])
    if (path === '/api/subscriptions/admin/catalog') return json({ plans: [], packages: [] })
    for (const id of [A, B]) {
      if (path === `/api/tenants/${id}/control` && method === 'GET') return json(overriddenControl.get(id) || control(wrongGet.get(id) || id))
      if (path === `/api/tenants/${id}/control` && method === 'PUT') return json(profile(wrongPut.get(id) || id))
      if (path === `/api/tenants/${id}/upload-intents`) return json({ items: [], nextCursor: null, hasMore: false })
      if (path === `/api/tenants/${id}/tickets` && method === 'POST') return json({ id: 'created-qa-ticket', tenant_id: id, subject: 'Solicitud ficticia A', severity: 'baja', status: 'abierto' })
      if (path === `/api/tenants/${id}/tickets/qa-ticket` && method === 'PATCH') return json({ id: 'qa-ticket', tenant_id: id, subject: id === A ? 'Ticket ficticio A' : 'Ticket ficticio B', severity: 'baja', status: 'en_progreso' })
      if (path === `/api/tenants/${id}/export-backup` && method === 'POST') return json({ tenant: { id }, fixture: 'respaldo ficticio' })
    }
    return json({})
  })
  return { block, calls, replyControlAs: (requested, actual) => wrongGet.set(requested, actual), replySaveAs: (requested, actual) => wrongPut.set(requested, actual), overrideControl: (requested, value) => overriddenControl.set(requested, value) }
}

async function openCompany(page, name) {
  await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Gestionar' }).click()
  return page.getByRole('dialog', { name })
}
async function closeCompany(dialog) { await dialog.getByRole('button', { name: 'Cerrar administración' }).click() }
async function releaseResponse(page, gate, path, method = 'GET') {
  const response = page.waitForResponse(result => new URL(result.url()).pathname === path && result.request().method() === method)
  gate.release(); await (await response).finished()
  // Flush a browser frame after the response so state updates would be visible.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
}

test('rechaza información de una empresa distinta y no permite guardarla', async ({ page }) => {
  const api = await mockPortal(page); api.replyControlAs(B, A)
  await page.goto('/app/administracion-clientes')
  const dialog = await openCompany(page, 'Empresa QA B')
  await expect(dialog).toContainText('No fue posible verificar la empresa de esta información')
  await expect(dialog.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
  expect(api.calls.filter(call => call.method === 'PUT')).toHaveLength(0)
})

test('un guardado con respuesta de otra empresa requiere volver a abrir la ficha', async ({ page }) => {
  await page.addInitScript(() => { window.__qaGlobalSuccess = 0; window.addEventListener('nexo:mutation-completed', () => { window.__qaGlobalSuccess++ }) })
  const api = await mockPortal(page); api.replySaveAs(B, A)
  await page.goto('/app/administracion-clientes')
  const dialog = await openCompany(page, 'Empresa QA B')
  await expect(dialog.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await dialog.getByRole('button', { name: 'Guardar administración' }).click()
  await expect(dialog).toContainText('No fue posible confirmar el resultado para esta empresa')
  await expect(dialog.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
  expect(await page.evaluate(() => window.__qaGlobalSuccess)).toBe(0)
  await closeCompany(dialog)
  const reopened = await openCompany(page, 'Empresa QA B')
  await expect(reopened).toContainText('No repitas la operación')
  await expect(reopened.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
})

for (const missing of ['perfil', 'ticket']) {
  test(`rechaza ${missing} con datos pero sin identificación de empresa`, async ({ page }) => {
    const api = await mockPortal(page), data = control(A)
    if (missing === 'perfil') delete data.profile.tenant_id
    else delete data.tickets[0].tenant_id
    api.overrideControl(A, data)
    await page.goto('/app/administracion-clientes')
    const dialog = await openCompany(page, 'Empresa QA A')
    await expect(dialog).toContainText('No fue posible verificar la empresa de esta información')
    await expect(dialog.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
  })
}

test('permite un perfil vacío legítimo de una empresa sin configuración previa', async ({ page }) => {
  const api = await mockPortal(page), data = control(A); data.profile = {}; api.overrideControl(A, data)
  await page.goto('/app/administracion-clientes')
  const dialog = await openCompany(page, 'Empresa QA A')
  await expect(dialog.getByLabel('Precio mensual (CLP)')).toHaveValue('0')
})

for (const fail of [false, true]) {
  test(`carga tardía de A ${fail ? 'fallida' : 'exitosa'} no reemplaza los datos de B`, async ({ page }) => {
    const api = await mockPortal(page), gate = api.block('GET', `/api/tenants/${A}/control`, fail ? 503 : 200)
    await page.goto('/app/administracion-clientes')
    const first = await openCompany(page, 'Empresa QA A'); await gate.started
    await closeCompany(first)
    const second = await openCompany(page, 'Empresa QA B')
    await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
    await releaseResponse(page, gate, `/api/tenants/${A}/control`)
    await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
    await expect(second).not.toContainText('No fue posible cargar la administración')
    await second.getByRole('button', { name: 'Guardar administración' }).click()
    await expect.poll(() => api.calls.filter(call => call.method === 'PUT').length).toBe(1)
    const write = api.calls.find(call => call.method === 'PUT')
    expect(write.path).toBe(`/api/tenants/${B}/control`)
    expect(Number(write.body.monthlyPriceClp)).toBe(2222)
  })
}

test('cierre invalida la respuesta y volver a abrir no recupera datos de la selección anterior', async ({ page }) => {
  const api = await mockPortal(page), gate = api.block('GET', `/api/tenants/${A}/control`)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A'); await gate.started
  await closeCompany(first)
  await releaseResponse(page, gate, `/api/tenants/${A}/control`)
  await expect(page.getByRole('dialog', { name: 'Empresa QA A' })).toHaveCount(0)
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
})

test('reabrir la misma empresa invalida la primera carga aunque su respuesta llegue después', async ({ page }) => {
  const api = await mockPortal(page), gate = api.block('GET', `/api/tenants/${A}/control`)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A'); await gate.started
  await closeCompany(first)
  const secondData = control(A); secondData.profile.monthly_price_clp = 3333; api.overrideControl(A, secondData)
  const second = await openCompany(page, 'Empresa QA A')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('3333')
  api.overrideControl(A, control(A))
  await releaseResponse(page, gate, `/api/tenants/${A}/control`)
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('3333')
})

test('respuesta tardía del guardado de A no altera la ficha ni el formulario de B', async ({ page }) => {
  const api = await mockPortal(page), gate = api.block('PUT', `/api/tenants/${A}/control`)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  await first.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
  await closeCompany(first)
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await releaseResponse(page, gate, `/api/tenants/${A}/control`, 'PUT')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await expect(second).not.toContainText('Administración comercial y operativa guardada.')
  await expect(second.getByRole('button', { name: 'Guardar administración' })).toBeEnabled()
})

for (const operation of ['crear', 'actualizar']) {
  test(`guardar perfil no borra del estado local un ticket ${operation === 'crear' ? 'creado' : 'actualizado'} mientras espera`, async ({ page }) => {
    const api = await mockPortal(page), gate = api.block('PUT', `/api/tenants/${A}/control`)
    await page.goto('/app/administracion-clientes')
    const dialog = await openCompany(page, 'Empresa QA A')
    const price = dialog.getByLabel('Precio mensual (CLP)')
    await expect(price).toHaveValue('1111')
    await dialog.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
    await expect(price).toBeDisabled()
    await expect(dialog.getByRole('status').filter({ hasText: 'Guardando cambios' })).toBeVisible()
    if (operation === 'crear') {
      await dialog.getByLabel('Asunto de la solicitud').fill('Solicitud ficticia A')
      await dialog.getByRole('button', { name: 'Registrar solicitud' }).click()
      await expect(dialog.getByText('Solicitud ficticia A', { exact: true })).toBeVisible()
    } else {
      await dialog.locator('.nk-admin-ticket-list select').selectOption('en_progreso')
      await expect(dialog.locator('.nk-admin-ticket-list select')).toHaveValue('en_progreso')
    }
    await releaseResponse(page, gate, `/api/tenants/${A}/control`, 'PUT')
    await expect(price).toBeEnabled()
    if (operation === 'crear') await expect(dialog.getByText('Solicitud ficticia A', { exact: true })).toBeVisible()
    else await expect(dialog.locator('.nk-admin-ticket-list select')).toHaveValue('en_progreso')
  })
}

test('no duplica una solicitud de ticket mientras la primera sigue pendiente', async ({ page }) => {
  const api = await mockPortal(page), path = `/api/tenants/${A}/tickets`, gate = api.block('POST', path)
  await page.goto('/app/administracion-clientes')
  const dialog = await openCompany(page, 'Empresa QA A')
  await dialog.getByLabel('Asunto de la solicitud').fill('Solicitud ficticia A')
  await dialog.getByRole('button', { name: 'Registrar solicitud' }).click(); await gate.started
  await expect(dialog.getByLabel('Asunto de la solicitud')).toBeDisabled()
  await dialog.locator('.nk-admin-ticket-form').dispatchEvent('submit')
  expect(api.calls.filter(call => call.method === 'POST' && call.path === path)).toHaveLength(1)
  await releaseResponse(page, gate, path, 'POST')
  await expect(dialog.getByText('Solicitud ficticia A', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('Asunto de la solicitud')).toBeEnabled()
})

test('reabrir una empresa durante su guardado espera con salida visible y recarga al terminar', async ({ page }) => {
  const api = await mockPortal(page), path = `/api/tenants/${A}/control`, gate = api.block('PUT', path)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  await first.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
  await closeCompany(first)
  const reopened = await openCompany(page, 'Empresa QA A')
  await expect(reopened.getByRole('status')).toContainText('Hay una operación anterior en curso')
  await expect(reopened.getByRole('status')).toContainText('No la repitas')
  await expect(reopened.getByRole('status')).toContainText('contactar a soporte')
  await expect(reopened.getByRole('button', { name: 'Cerrar administración' })).toBeEnabled()
  expect(api.calls.filter(call => call.method === 'GET' && call.path === path)).toHaveLength(1)
  await releaseResponse(page, gate, path, 'PUT')
  await expect(reopened.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  await expect(reopened.getByLabel('Precio mensual (CLP)')).toBeEnabled()
  expect(api.calls.filter(call => call.method === 'GET' && call.path === path)).toHaveLength(2)
})

for (const [operation, failure, body] of [['guardar', 'network'], ['crear ticket', 503], ['actualizar ticket', 'network'], ['guardar', 500, { error: 'SERVER_ERROR', status: 409 }], ['guardar', 403, { error: 'PERMISSION_DENIED' }]]) {
  test(`${operation} (${failure}${body?.status ? ` con cuerpo ${body.status}` : ''}): resultado incierto bloquea reenvío y reapertura editable para esa empresa`, async ({ page }) => {
    await page.addInitScript(() => { window.__qaGlobalSuccess = 0; window.addEventListener('nexo:mutation-completed', () => { window.__qaGlobalSuccess++ }) })
    const api = await mockPortal(page)
    const method = operation === 'guardar' ? 'PUT' : operation === 'crear ticket' ? 'POST' : 'PATCH'
    const path = operation === 'guardar' ? `/api/tenants/${A}/control` : operation === 'crear ticket' ? `/api/tenants/${A}/tickets` : `/api/tenants/${A}/tickets/qa-ticket`
    const gate = api.block(method, path, failure, body)
    await page.goto('/app/administracion-clientes')
    const dialog = await openCompany(page, 'Empresa QA A')
    await expect(dialog.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
    if (operation === 'guardar') await dialog.getByRole('button', { name: 'Guardar administración' }).click()
    else if (operation === 'crear ticket') { await dialog.getByLabel('Asunto de la solicitud').fill('Solicitud QA incierta'); await dialog.getByRole('button', { name: 'Registrar solicitud' }).click() }
    else await dialog.locator('.nk-admin-ticket-list select').selectOption('en_progreso')
    await gate.started
    if (failure === 'network') {
      const failed = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === path && request.method() === method)
      gate.release(); await failed
    } else await releaseResponse(page, gate, path, method)
    await expect(dialog).toContainText('No fue posible confirmar el resultado para esta empresa')
    await expect(dialog).toContainText('No repitas la operación')
    await expect(dialog).toContainText('salir o recargar no confirma el resultado')
    await expect(dialog.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
    expect(await page.evaluate(() => window.__qaGlobalSuccess)).toBe(0)
    await closeCompany(dialog)
    const again = await openCompany(page, 'Empresa QA A')
    await expect(again).toContainText('No repitas la operación')
    await expect(again.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
    expect(api.calls.filter(call => call.method === method && call.path === path)).toHaveLength(1)
    await closeCompany(again)
    const other = await openCompany(page, 'Empresa QA B')
    await expect(other.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  })
}

for (const failedAction of ['guardar', 'crear ticket']) {
  for (const firstResponse of ['fallo', 'éxito']) {
    test(`la cuarentena prevalece si ${failedAction} falla y la respuesta de ${firstResponse} llega primero`, async ({ page }) => {
      await page.addInitScript(() => { window.__qaGlobalSuccess = 0; window.addEventListener('nexo:mutation-completed', () => { window.__qaGlobalSuccess++ }) })
      const api = await mockPortal(page), savePath = `/api/tenants/${A}/control`, ticketPath = `/api/tenants/${A}/tickets`
      const save = api.block('PUT', savePath, failedAction === 'guardar' ? 503 : 200)
      const ticket = api.block('POST', ticketPath, failedAction === 'crear ticket' ? 503 : 200)
      await page.goto('/app/administracion-clientes')
      const dialog = await openCompany(page, 'Empresa QA A')
      await expect(dialog.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
      await dialog.getByRole('button', { name: 'Guardar administración' }).click(); await save.started
      await dialog.getByLabel('Asunto de la solicitud').fill('Solicitud ficticia A')
      await dialog.getByRole('button', { name: 'Registrar solicitud' }).click(); await ticket.started
      const failure = failedAction === 'guardar' ? { gate: save, path: savePath, method: 'PUT' } : { gate: ticket, path: ticketPath, method: 'POST' }
      const success = failedAction === 'guardar' ? { gate: ticket, path: ticketPath, method: 'POST' } : { gate: save, path: savePath, method: 'PUT' }
      const first = firstResponse === 'fallo' ? failure : success, second = firstResponse === 'fallo' ? success : failure
      await releaseResponse(page, first.gate, first.path, first.method)
      if (firstResponse === 'fallo') await expect(dialog).toContainText('No repitas la operación')
      await releaseResponse(page, second.gate, second.path, second.method)
      await expect(dialog).toContainText('No repitas la operación')
      await expect(dialog.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
      await expect(dialog).not.toContainText('Administración comercial y operativa guardada.')
      await expect(dialog).not.toContainText('Solicitud de soporte registrada.')
      expect(await page.evaluate(() => window.__qaGlobalSuccess)).toBe(0)
    })
  }
}

test('error de A tras cambiar a B bloquea solo la reapertura de A', async ({ page }) => {
  const api = await mockPortal(page), path = `/api/tenants/${A}/control`, gate = api.block('PUT', path, 503)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  await first.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
  await closeCompany(first)
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await releaseResponse(page, gate, path, 'PUT')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await closeCompany(second)
  const again = await openCompany(page, 'Empresa QA A')
  await expect(again).toContainText('No repitas la operación')
  await expect(again.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
})

test('una actualización global demorada no bloquea el formulario ni impide cambiar de empresa', async ({ page }) => {
  const api = await mockPortal(page)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  const gate = api.block('GET', '/api/tenants')
  await first.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
  await expect(first.getByLabel('Precio mensual (CLP)')).toBeEnabled()
  await closeCompany(first)
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await releaseResponse(page, gate, '/api/tenants')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
})

test('un fallo al actualizar el listado global muestra un aviso sin bloquear la ficha', async ({ page }) => {
  const api = await mockPortal(page)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
  const gate = api.block('GET', '/api/tenants', 503)
  await first.getByRole('button', { name: 'Guardar administración' }).click(); await gate.started
  await expect(first.getByLabel('Precio mensual (CLP)')).toBeEnabled()
  await releaseResponse(page, gate, '/api/tenants')
  await closeCompany(first)
  await expect(page.getByRole('alert')).toContainText('No fue posible actualizar el listado de empresas')
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
})

for (const operation of ['crear', 'actualizar']) {
  test(`respuesta tardía al ${operation} ticket de A no modifica tickets ni formulario de B`, async ({ page }) => {
    const api = await mockPortal(page)
    const method = operation === 'crear' ? 'POST' : 'PATCH'
    const path = operation === 'crear' ? `/api/tenants/${A}/tickets` : `/api/tenants/${A}/tickets/qa-ticket`
    const gate = api.block(method, path)
    await page.goto('/app/administracion-clientes')
    const first = await openCompany(page, 'Empresa QA A')
    await expect(first.getByText('Ticket ficticio A')).toBeVisible()
    await first.getByLabel('Asunto de la solicitud').fill('Solicitud ficticia A')
    if (operation === 'crear') await first.getByRole('button', { name: 'Registrar solicitud' }).click()
    else await first.locator('.nk-admin-ticket-list select').selectOption('en_progreso')
    await gate.started; await closeCompany(first)
    const second = await openCompany(page, 'Empresa QA B')
    await expect(second.getByText('Ticket ficticio B')).toBeVisible()
    await expect(second.getByLabel('Asunto de la solicitud')).toHaveValue('')
    await releaseResponse(page, gate, path, method)
    await expect(second.getByText('Ticket ficticio B')).toBeVisible()
    await expect(second).not.toContainText('Ticket ficticio A')
    await expect(second).not.toContainText('Solicitud ficticia A')
    await expect(second.getByLabel('Asunto de la solicitud')).toHaveValue('')
  })
}

test('un respaldo tardío de A no inicia una descarga después de cambiar a B', async ({ page }) => {
  await page.addInitScript(() => { window.__qaDownloads = 0; const original = URL.createObjectURL.bind(URL); URL.createObjectURL = value => { window.__qaDownloads++; return original(value) } })
  const api = await mockPortal(page), path = `/api/tenants/${A}/export-backup`, gate = api.block('POST', path)
  await page.goto('/app/administracion-clientes')
  const first = await openCompany(page, 'Empresa QA A')
  await expect(first.getByRole('button', { name: 'Descargar respaldo' })).toBeVisible()
  await first.getByRole('button', { name: 'Descargar respaldo' }).click(); await gate.started
  await closeCompany(first)
  const second = await openCompany(page, 'Empresa QA B')
  await expect(second.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
  await releaseResponse(page, gate, path, 'POST')
  expect(await page.evaluate(() => window.__qaDownloads)).toBe(0)
  await expect(second).not.toContainText('Respaldo descargado')
})

for (const switchCompany of [false, true]) {
  test(`un respaldo pendiente no descarga ni sustituye la cuarentena${switchCompany ? ' al cambiar de empresa' : ''}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__qaDownloads = 0; window.__qaGlobalSuccess = 0
      const original = URL.createObjectURL.bind(URL)
      URL.createObjectURL = value => { window.__qaDownloads++; return original(value) }
      window.addEventListener('nexo:mutation-completed', () => { window.__qaGlobalSuccess++ })
    })
    const api = await mockPortal(page), backupPath = `/api/tenants/${A}/export-backup`, savePath = `/api/tenants/${A}/control`
    const backup = api.block('POST', backupPath), save = api.block('PUT', savePath, 503)
    await page.goto('/app/administracion-clientes')
    const first = await openCompany(page, 'Empresa QA A')
    await expect(first.getByLabel('Precio mensual (CLP)')).toHaveValue('1111')
    await first.getByRole('button', { name: 'Descargar respaldo' }).click(); await backup.started
    await first.getByRole('button', { name: 'Guardar administración' }).click(); await save.started
    let active = first
    if (switchCompany) { await closeCompany(first); active = await openCompany(page, 'Empresa QA B'); await expect(active.getByLabel('Precio mensual (CLP)')).toHaveValue('2222') }
    await releaseResponse(page, save, savePath, 'PUT')
    if (!switchCompany) await expect(active).toContainText('No repitas la operación')
    await releaseResponse(page, backup, backupPath, 'POST')
    expect(await page.evaluate(() => window.__qaDownloads)).toBe(0)
    expect(await page.evaluate(() => window.__qaGlobalSuccess)).toBe(0)
    await expect(active).not.toContainText('Respaldo descargado')
    if (switchCompany) {
      await expect(active.getByLabel('Precio mensual (CLP)')).toHaveValue('2222')
      await closeCompany(active); active = await openCompany(page, 'Empresa QA A')
    }
    await expect(active).toContainText('No repitas la operación')
    await expect(active.getByRole('button', { name: 'Guardar administración' })).toHaveCount(0)
  })
}

test('un respaldo válido de la empresa abierta conserva la descarga y el aviso local', async ({ page }) => {
  await page.addInitScript(() => {
    window.__qaDownloads = 0; window.__qaGlobalSuccess = 0
    const original = URL.createObjectURL.bind(URL), click = HTMLAnchorElement.prototype.click
    URL.createObjectURL = value => { window.__qaDownloads++; return original(value) }
    HTMLAnchorElement.prototype.click = function () { if (!this.href.startsWith('blob:')) return click.call(this) }
    window.addEventListener('nexo:mutation-completed', () => { window.__qaGlobalSuccess++ })
  })
  await mockPortal(page); await page.goto('/app/administracion-clientes')
  const dialog = await openCompany(page, 'Empresa QA A')
  await expect(dialog.getByRole('button', { name: 'Descargar respaldo' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Descargar respaldo' }).click()
  await expect(dialog).toContainText('Respaldo descargado y registrado en la bitácora.')
  expect(await page.evaluate(() => window.__qaDownloads)).toBe(1)
  expect(await page.evaluate(() => window.__qaGlobalSuccess)).toBe(0)
})


test('concordancia de usuarios en listado y detalle', async ({ page }) => {
  await mockPortal(page)
  await page.goto('/app/administracion-clientes')
  await expect(page.getByRole('row').filter({ hasText: 'Empresa QA A' })).toContainText('1 usuario activo')
  await expect(page.getByRole('row').filter({ hasText: 'Empresa QA B' })).toContainText('2 usuarios activos')
  const dialog = await openCompany(page, 'Empresa QA A')
  await expect(dialog).toContainText('1 usuario activo')
})
