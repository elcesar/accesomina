import { test, expect } from '@playwright/test'

const origin = 'http://127.0.0.1:4173'
const harness = '/e2e/fixtures/operational-session-harness.html'
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

// Two fictional companies. A real browser cookie and storage events are used;
// the API contract is simulated, not a production or PostgreSQL test.
async function mockSession(context, initial = 'A', zoneA = 'America/Santiago') {
  const zones = { A: zoneA, B: 'Pacific/Honolulu' }
  const session = id => ({ csrfToken: 'csrf-' + id, user: { id: 'user-' + id, role: 'client_admin' }, tenant: { id, operationalTimeZone: zones[id] } })
  const cookie = async id => {
    await context.clearCookies({ name: 'qa-session' })
    if (id) await context.addCookies([{ name: 'qa-session', value: id, url: origin, httpOnly: true }])
  }
  await cookie(initial)
  const meQueue = [], putQueue = [], calls = []
  await context.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname, method = req.method()
    const id = /(?:^|;\s*)qa-session=([AB])/.exec(await req.headerValue('cookie') || '')?.[1]
    const csrf = await req.headerValue('x-csrf-token')
    calls.push({ path, method, id, csrf })
    const reply = (body, status = 200) => route.fulfill({ json: body, status })
    if (path === '/api/auth/login') {
      await cookie('B')
      return reply(session('B'))
    }
    if (path === '/api/auth/me') {
      const result = id && session(id)
      const queued = meQueue.shift()
      if (queued?.gate) { queued.started.resolve(); await queued.gate.promise }
      if (queued?.status) return reply({ error: 'SERVER_ERROR' }, queued.status)
      return result ? reply(result) : reply({ error: 'AUTH_REQUIRED' }, 401)
    }
    if (!id) return reply({ error: 'AUTH_REQUIRED' }, 401)
    if (csrf !== 'csrf-' + id) return reply({ error: 'SESSION_CHANGED' }, 409)
    if (path === '/api/auth/logout') {
      await cookie(null)
      return route.fulfill({ status: 204 })
    }
    if (method === 'PUT' && path === '/api/settings') {
      const catalogs = req.postDataJSON().catalogs
      zones[id] = catalogs.operationalTimeZone
      const result = { tenantId: id, catalogs }
      const queued = putQueue.shift()
      if (queued) { queued.started.resolve(); await queued.gate.promise }
      return reply(result)
    }
    return reply({ tenantId: id })
  })
  const pause = queue => {
    const item = { gate: deferred(), started: deferred() }
    queue.push(item)
    return { started: item.started.promise, release: item.gate.resolve }
  }
  return { cookie, calls, pauseMe: () => pause(meQueue), pausePut: () => pause(putQueue), failMe: () => meQueue.push({ status: 503 }) }
}

async function ready(page, tenant = 'A') {
  await page.goto(harness)
  await expect(page.getByTestId('identity')).toHaveText(tenant)
}
const zone = (page, value) => expect(page.getByTestId('calendar')).toContainText(value + '|')

test('initial delayed identity carries the operational zone; no separate settings lookup', async ({ page, context }) => {
  const mock = await mockSession(context, 'A', 'Asia/Tokyo')
  const pending = mock.pauseMe()
  await page.goto(harness)
  await pending.started
  await expect(page.getByText('Cargando sesión')).toBeVisible()
  await expect(page.getByTestId('identity')).toHaveCount(0)
  pending.release()
  await expect(page.getByTestId('identity')).toHaveText('A')
  await zone(page, 'Asia/Tokyo')
  expect(mock.calls.filter(x => x.path === '/api/settings')).toHaveLength(0)
  mock.failMe()
  await page.getByRole('button', { name: 'Revalidar sesión' }).click()
  await expect(page.getByTestId('error')).toHaveText('SERVER_ERROR')
  await zone(page, 'Asia/Tokyo')
})

test('old auth response after logout and login B cannot apply zone A', async ({ page, context }) => {
  const mock = await mockSession(context, 'A', 'Asia/Tokyo')
  await ready(page)
  const pending = mock.pauseMe()
  await page.getByRole('button', { name: 'Revalidar sesión' }).click()
  await pending.started
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByText('Sin sesión')).toBeVisible()
  await page.getByRole('button', { name: 'Ingresar B' }).click()
  await expect(page.getByTestId('identity')).toHaveText('B')
  pending.release()
  await expect(page.getByTestId('completed')).toHaveText('3')
  await zone(page, 'Pacific/Honolulu')
  await expect(page.getByTestId('identity')).toHaveText('B')
})

test('saving zone wins over an older auth read in the same session and preserves draft', async ({ page, context }) => {
  const mock = await mockSession(context)
  await ready(page)
  await page.getByLabel('Borrador').fill('Sin guardar QA')
  const old = mock.pauseMe()
  await page.getByRole('button', { name: 'Revalidar sesión' }).click()
  await old.started
  await page.getByRole('button', { name: 'Guardar zona' }).click()
  await expect(page.getByTestId('result')).toHaveText('Guardado')
  await zone(page, 'Asia/Tokyo')
  old.release()
  await expect(page.getByTestId('completed')).toHaveText('1')
  await expect(page.getByLabel('Borrador')).toHaveValue('Sin guardar QA')
  await zone(page, 'Asia/Tokyo')
})

test('login in another tab replaces old tenant and ignores a late PUT from A', async ({ page, context }) => {
  const mock = await mockSession(context)
  await ready(page)
  const other = await context.newPage()
  await ready(other)
  const pending = mock.pausePut()
  await page.getByLabel('Borrador').fill('Empresa A')
  await page.getByRole('button', { name: 'Guardar zona' }).click()
  await pending.started
  await other.getByRole('button', { name: 'Ingresar B' }).click()
  await expect(other.getByTestId('identity')).toHaveText('B')
  await expect(page.getByTestId('identity')).toHaveText('B')
  const oldResponse = page.waitForResponse(r => r.url().endsWith('/api/settings') && r.request().method() === 'PUT')
  pending.release()
  await (await oldResponse).finished()
  await zone(page, 'Pacific/Honolulu')
  await expect(page.getByLabel('Borrador')).toHaveValue('')
  await expect(page.getByTestId('result')).toHaveText('')
})

test('cookie changed without a storage notification: old tab cannot read B with token A', async ({ page, context }) => {
  const mock = await mockSession(context)
  await ready(page)
  await mock.cookie('B')
  await page.getByRole('button', { name: 'Leer estado' }).click()
  await expect(page.getByTestId('identity')).toHaveText('B')
  await zone(page, 'Pacific/Honolulu')
  expect(mock.calls).toContainEqual({ path: '/api/state', method: 'GET', id: 'B', csrf: 'csrf-A' })
  await expect(page.getByTestId('result')).toHaveText('')
})
