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

test('confirmation from an old tenant is discarded after switching accounts', async () => {
  const originalFetch = globalThis.fetch
  const delayed = deferred()
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async () => delayed.promise
    const pending = api.post('/settings/operational-time-zone/confirm', { zone:'Asia/Tokyo' })
    sessionScope.accept(session('B', 'csrf-b'))
    setCsrf('csrf-b')
    delayed.resolve(json({ tenantId:'A', operationalZone:{ effective:'Asia/Tokyo', confirmed:true } }))
    await assert.rejects(pending, { code:'STALE_SESSION' })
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

test('invitation verification started before auth bootstrap survives discovering another session', async () => {
  const originalFetch = globalThis.fetch
  const delayed = deferred()
  const calls = []
  try {
    sessionScope.invalidate()
    setCsrf(null)
    globalThis.fetch = async (path, options) => {
      calls.push({ path, headers: options.headers })
      return delayed.promise
    }
    const verifying = api.post('/auth/invitations/verify', { tenant: 'invited-tenant', token: 'qa-invitation' })
    sessionScope.accept(session('existing-tenant', 'csrf-existing'))
    setCsrf('csrf-existing')
    delayed.resolve(json({ companyName: 'Empresa QA invitada' }))
    assert.deepEqual(await verifying, { companyName: 'Empresa QA invitada' })
    assert.equal(calls[0].headers['x-csrf-token'], undefined)
    assert.equal(sessionScope.capture().tenantId, 'existing-tenant')
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})

test('one-time invitation acceptance keeps its confirmed result even if the cookie session changes', async () => {
  const originalFetch = globalThis.fetch
  const delayed = deferred()
  const calls = []
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async (path, options) => {
      calls.push({ path, headers: options.headers })
      return delayed.promise
    }
    const accepting = api.post('/auth/invitations/accept', { tenant: 'invited-tenant', token: 'qa-invitation' })
    sessionScope.accept(session('B', 'csrf-b'))
    setCsrf('csrf-b')
    delayed.resolve(new Response(null, { status: 204 }))
    assert.equal(await accepting, null)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].headers['x-csrf-token'], undefined)
    assert.equal(sessionScope.capture().tenantId, 'B')
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})

test('expired invitation reports its original error, not a stale unrelated cookie session', async () => {
  const originalFetch = globalThis.fetch
  const delayed = deferred()
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async () => delayed.promise
    const verifying = api.post('/auth/invitations/verify', { tenant: 'invited-tenant', token: 'expired-qa' })
    sessionScope.invalidate()
    setCsrf(null)
    delayed.resolve(new Response(JSON.stringify({ error: 'INVITATION_INVALID_OR_EXPIRED' }), {
      status: 400, headers: { 'content-type': 'application/json' },
    }))
    await assert.rejects(verifying, { code: 'INVITATION_INVALID_OR_EXPIRED', status: 400 })
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})

test('public reset, registration and contact routes are unpinned; private auth actions remain pinned', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  try {
    sessionScope.accept(session('A', 'csrf-a'))
    setCsrf('csrf-a')
    globalThis.fetch = async (path, options) => {
      calls.push({ path, method: options.method, csrf: options.headers['x-csrf-token'] })
      return json({})
    }
    await api.get('/auth/config')
    await api.post('/auth/register', {})
    await api.post('/auth/forgot-password', {})
    await api.post('/auth/reset-password/verify', {})
    await api.post('/auth/reset-password', {})
    await api.post('/contact', {})
    await api.get('/plans')
    await api.post('/plans/recommend', {})
    await api.post('/commercial-requests', {})
    await api.post('/auth/logout')
    await api.post('/auth/change-password', {})
    await api.post('/auth/mfa/enable', {})
    await api.get('/users')
    // An unknown endpoint/verb under a public prefix is not itself public.
    await api.get('/auth/invitations/verify')
    assert.ok(calls.slice(0, 9).every(call => call.csrf === undefined))
    assert.ok(calls.slice(9).every(call => call.csrf === 'csrf-a'))
  } finally {
    globalThis.fetch = originalFetch
    setCsrf(null)
    sessionScope.invalidate()
  }
})
