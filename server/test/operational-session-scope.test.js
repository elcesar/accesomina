import test from 'node:test'
import assert from 'node:assert/strict'
import { hasReadSessionMismatch } from '../session-binding.js'
import { normalizeOperationalTimeZone } from '../../shared/operational-date.js'
import { createSessionScope, sessionScope } from '../../nexo-v2/src/services/session-scope.js'
import { api, setCsrf } from '../../nexo-v2/src/services/api.js'

const session = (tenantId, csrfToken) => ({ tenant: { id: tenantId }, user: { id: 'qa-user' }, csrfToken })
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })

test('configured IANA zone is preserved; only missing or invalid values use Santiago', () => {
  assert.equal(normalizeOperationalTimeZone('Asia/Tokyo'), 'Asia/Tokyo')
  for (const value of [null, undefined, '', 'Invalid/Zone', 123]) {
    assert.equal(normalizeOperationalTimeZone(value), 'America/Santiago')
  }
})

test('different tenant and same tenant re-login both invalidate old response scopes', () => {
  const guard = createSessionScope()
  const a = guard.accept(session('A', 'csrf-a'))
  assert.equal(guard.isCurrent(a), true)
  assert.equal(guard.accept(session('A', 'csrf-a')).epoch, a.epoch)
  const newSession = guard.accept(session('A', 'csrf-new'))
  assert.equal(guard.isCurrent(a), false)
  assert.equal(guard.isCurrent(newSession), true)
  const b = guard.accept(session('B', 'csrf-b'))
  assert.equal(guard.isCurrent(newSession), false)
  assert.equal(guard.isCurrent(b), true)
  guard.invalidate()
  assert.equal(guard.isCurrent(b), false)
})

test('settings commit must match tenant and latest revision without remounting the session', () => {
  const guard = createSessionScope()
  const a = guard.accept(session('A', 'csrf-a'))
  assert.equal(guard.commitSettings(a, 'B'), false)
  assert.equal(guard.commitSettings(a, undefined), false)
  assert.equal(guard.commitSettings(a, 'A'), true)
  assert.equal(guard.isCurrent(a), true)
  assert.equal(guard.isSettingsCurrent(a), false)
  assert.equal(guard.commitSettings(a, 'A'), false)
  const b = guard.accept(session('B', 'csrf-b'))
  assert.equal(guard.commitSettings(a, 'A'), false)
  assert.equal(guard.commitSettings(b, 'B'), true)
})

test('API pins reads to current CSRF, leaves auth bootstrap unpinned and drops old responses', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  const delayed = deferred()
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async (path, options) => {
      calls.push({ path, headers: options.headers })
      return path === '/api/state' ? delayed.promise : json({ tenant: { id: 'A' } })
    }
    const pending = api.get('/state')
    await api.get('/auth/me')
    assert.equal(calls[0].headers['x-csrf-token'], 'csrf-a')
    assert.equal(calls[1].headers['x-csrf-token'], undefined)
    sessionScope.accept(session('B', 'csrf-b'))
    setCsrf('csrf-b')
    delayed.resolve(json({ tenant: 'A', state: { confidential: 'QA only' } }))
    await assert.rejects(pending, { code: 'STALE_SESSION' })
    await api.get('/settings')
    assert.equal(calls.at(-1).headers['x-csrf-token'], 'csrf-b')
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})

test('API drops a settings PUT response received after logout before notifying success', async () => {
  const originalFetch = globalThis.fetch
  const delayed = deferred()
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async () => delayed.promise
    const pending = api.put('/settings', { catalogs: { operationalTimeZone: 'Asia/Tokyo' } })
    sessionScope.invalidate()
    setCsrf(null)
    delayed.resolve(json({ tenantId: 'A', catalogs: { operationalTimeZone: 'Asia/Tokyo' } }))
    await assert.rejects(pending, { code: 'STALE_SESSION' })
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})


test('server read pin rejects cookie changes without changing the write CSRF contract', () => {
  assert.equal(hasReadSessionMismatch('GET', 'csrf-A', 'csrf-B'), true)
  assert.equal(hasReadSessionMismatch('HEAD', 'csrf-A', 'csrf-B'), true)
  assert.equal(hasReadSessionMismatch('GET', 'csrf-B', 'csrf-B'), false)
  assert.equal(hasReadSessionMismatch('GET', undefined, 'csrf-B'), false)
  assert.equal(hasReadSessionMismatch('PUT', 'csrf-A', 'csrf-B'), false)
})
