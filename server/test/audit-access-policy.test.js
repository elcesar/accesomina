import test from 'node:test'
import assert from 'node:assert/strict'
import { auditRouter } from '../routes/audit.js'

// Exercise the router-level policy before any audit data handler is reached.
function checkRole(role) {
  const guard = auditRouter.stack.find(layer => !layer.route && typeof layer.handle === 'function')
  assert.ok(guard, 'An explicit audit read policy must be mounted')
  const req = { auth: { role } }
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
  let reachedNext = false
  guard.handle(req, response, () => { reachedNext = true })
  return { status: response.statusCode, body: response.body, reachedNext }
}

test('audit reads reject non-administrative and missing roles before the handler', () => {
  for (const role of ['consulta', 'rrhh', 'prevencion', 'acreditacion', undefined]) {
    const result = checkRole(role)
    assert.equal(result.status, 403, String(role))
    assert.deepEqual(result.body, { error: 'PERMISSION_DENIED' })
    assert.equal(result.reachedNext, false)
  }
})

test('audit reads allow both administrative roles to reach tenant-scoped handling', () => {
  for (const role of ['client_admin', 'domian_admin']) {
    const result = checkRole(role)
    assert.equal(result.status, 200)
    assert.equal(result.reachedNext, true)
  }
})

test('audit read guard precedes every mounted audit route', () => {
  const policyIndex = auditRouter.stack.findIndex(layer => !layer.route)
  const readIndex = auditRouter.stack.findIndex(layer => layer.route?.path === '/' && layer.route.methods.get)
  assert.ok(policyIndex >= 0 && readIndex > policyIndex)
})
