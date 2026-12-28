import assert from 'node:assert/strict'
import test from 'node:test'
import { moduleForPath, moduleIsEnabled } from '../../nexo-v2/src/services/module-access.js'
import { roleCanReadModule, roleCanWriteStateKey, userCanReadModule, userCanWriteModule } from '../../shared/role-access.js'
import { assertEntityTypeAccess, assertModuleAccess, canAccessEntityType, canAccessModule, filterAccessibleModules, moduleForEntityType } from '../module-access.js'
import { stateRouter } from '../routes/state.js'
import { enforceStateScope } from '../validation.js'

test('a disabled module blocks every route in its mapped functional area', () => {
  const modules = { trabajadores: false, minas: false, vehiculos: false }
  assert.equal(moduleForPath('/app/trabajadores/t-123'), 'trabajadores')
  assert.equal(moduleForPath('/app/clientes/nuevo'), 'minas')
  assert.equal(moduleForPath('/app/cursos'), 'trabajadores')
  assert.equal(moduleForPath('/app/mantenimiento'), 'vehiculos')
  assert.equal(moduleIsEnabled(modules, moduleForPath('/app/trabajadores/t-123')), false)
  assert.equal(moduleIsEnabled(modules, moduleForPath('/app/mantenimiento')), false)
})

test('unset settings keep their corresponding modules enabled', () => {
  assert.equal(moduleIsEnabled({}, moduleForPath('/app/servicios')), true)
  assert.equal(moduleIsEnabled({ mantenciones: true }, moduleForPath('/app/servicios')), true)
})

test('a user restriction hides the module even when the company has it enabled', () => {
  assert.equal(moduleIsEnabled({ trabajadores: true }, 'trabajadores', { trabajadores: false }), false)
  assert.equal(moduleIsEnabled({ trabajadores: false }, 'trabajadores', { trabajadores: true }), false)
  assert.equal(moduleIsEnabled({ trabajadores: true }, 'trabajadores', { trabajadores: true }), true)
})

test('administration routes have stable module identities for route protection', () => {
  assert.equal(moduleForPath('/app/configuracion'), 'configuracion')
  assert.equal(moduleForPath('/app/usuarios'), 'usuarios')
  assert.equal(moduleForPath('/app/administracion-clientes'), 'administracion-clientes')
  assert.equal(moduleForPath('/app/transferencia'), 'transferencia')
  assert.equal(moduleForPath('/app/acreditacion-empresa'), 'auditoria')
  assert.equal(moduleForPath('/app/bodegas'), 'vehiculos')
})

test('role policy filters navigation and keeps explicit module restrictions additive', () => {
  assert.equal(roleCanReadModule('rrhh', 'trabajadores'), true)
  assert.equal(roleCanReadModule('rrhh', 'vehiculos'), false)
  assert.equal(roleCanReadModule('prevencion', 'vehiculos'), true)
  assert.equal(roleCanReadModule('acreditacion', 'auditoria'), true)
  assert.equal(roleCanReadModule('consulta', 'reportes'), true)
  assert.equal(roleCanReadModule('consulta', 'configuracion'), false)
  assert.equal(userCanReadModule({ role: 'rrhh', modules: { trabajadores: false } }, 'trabajadores'), false)
  assert.equal(moduleIsEnabled({}, 'vehiculos', {}, 'rrhh'), false)
  assert.equal(moduleIsEnabled({}, 'vehiculos', {}, 'prevencion'), true)
  assert.equal(canAccessModule({ role: 'rrhh', permissions: { modules: {} } }, 'vehiculos'), false)
  assert.equal(canAccessModule({ role: 'prevencion', permissions: { modules: {} } }, 'vehiculos'), true)
  assert.equal(canAccessModule({ role: 'rrhh', permissions: { modules: {} } }, 'transferencia'), false)
  assert.equal(canAccessModule({ role: 'consulta', permissions: { modules: {} } }, 'configuracion'), false)
})

test('read-only accounts can consult their role scope but cannot receive write actions', () => {
  assert.equal(userCanWriteModule({ role: 'consulta', modules: {} }, 'trabajadores'), false)
  assert.equal(userCanWriteModule({ role: 'rrhh', modules: {} }, 'trabajadores'), true)
  assert.equal(userCanWriteModule({ role: 'rrhh', modules: {} }, 'vehiculos'), false)
  assert.equal(roleCanWriteStateKey('rrhh', 'asignaciones'), true)
  assert.equal(roleCanWriteStateKey('rrhh', 'contratos'), false)
  assert.equal(roleCanWriteStateKey('consulta', 'trabajadores'), false)
})

test('operational roles require an explicit individual work-book grant for read and existing editor actions', () => {
  for (const role of ['rrhh', 'prevencion', 'acreditacion']) {
    for (const modules of [{}, { libroObra: false }]) {
      assert.equal(userCanReadModule({ role, modules }, 'libroObra'), false)
      assert.equal(userCanWriteModule({ role, modules }, 'libroObra'), false)
      assert.equal(moduleIsEnabled({ libroObra: true }, 'libroObra', modules, role), false)
      assert.equal(canAccessModule({ role, tenantModules: { libroObra: true }, permissions: { modules } }, 'libroObra'), false)
    }
    const modules = { libroObra: true }
    assert.equal(userCanReadModule({ role, modules }, 'libroObra'), true)
    assert.equal(userCanWriteModule({ role, modules }, 'libroObra'), true)
    assert.equal(moduleIsEnabled({ libroObra: true }, 'libroObra', modules, role), true)
    assert.equal(moduleIsEnabled({ libroObra: false }, 'libroObra', modules, role), false)
    assert.equal(canAccessModule({ role, tenantModules: { libroObra: false }, permissions: { modules } }, 'libroObra'), false)
    assert.equal(canAccessModule({ role, subscriptionManaged: true, subscriptionServices: {}, permissions: { modules } }, 'libroObra'), false)
    assert.equal(canAccessModule({ role, subscriptionManaged: false, subscriptionServices: {}, permissions: { modules } }, 'libroObra'), false)
    assert.equal(canAccessModule({ role, subscriptionManaged: false, subscriptionServices: { libroObra: { enabled: true } }, permissions: { modules } }, 'libroObra'), false)
    assert.equal(canAccessModule({ role, subscriptionManaged: false, subscriptionServices: { libroObra: { enabled: true, hasContractReference: true } }, permissions: { modules } }, 'libroObra'), false, 'a response-only boolean cannot replace an actual reference')
    assert.equal(canAccessModule({ role, subscriptionManaged: false, subscriptionServices: { libroObra: { enabled: true, reference: 'Contrato QA' } }, permissions: { modules } }, 'libroObra'), true)
    assert.equal(canAccessModule({ role, subscriptionManaged: false, subscriptionServices: { libroObra: { enabled: true, endsAt: '2000-01-01T00:00:00.000Z' } }, permissions: { modules } }, 'libroObra'), false)
  }
  assert.equal(userCanWriteModule({ role: 'consulta', modules: { libroObra: true } }, 'libroObra'), false)
})

test('state write policy rejects read-only changes before persistence', () => {
  assert.throws(
    () => enforceStateScope('consulta', { trabajadores: [] }, { trabajadores: [{ id: 'qa-person' }] }),
    error => error.status === 403 && error.code === 'FIELD_PERMISSION_DENIED',
  )
  assert.doesNotThrow(() => enforceStateScope('rrhh', { trabajadores: [] }, { trabajadores: [{ id: 'qa-person' }] }))
  assert.throws(
    () => enforceStateScope('rrhh', { contratos: [] }, { contratos: [{ id: 'qa-contract' }] }),
    error => error.status === 403 && error.code === 'FIELD_PERMISSION_DENIED',
  )
})

test('backend rejects an explicit worker restriction while company administrators retain their complete user scope', () => {
  const restricted = { role: 'rrhh', permissions: { modules: { trabajadores: false } } }
  assert.equal(canAccessModule(restricted, 'trabajadores'), false)
  assert.throws(() => assertModuleAccess(restricted, 'trabajadores'), error => error.code === 'MODULE_PERMISSION_DENIED')
  assert.equal(canAccessModule({ role: 'client_admin', permissions: { modules: { trabajadores: false } } }, 'trabajadores'), true)
})

test('company module restrictions are enforced by the API while Nexo Klar support retains its audited exception', () => {
  const disabledForCompany = { tenantModules: { trabajadores: false }, permissions: { modules: {} } }
  const companyAdministrator = { ...disabledForCompany, role: 'client_admin' }
  const operationalUser = { ...disabledForCompany, role: 'rrhh' }
  const supportAdministrator = { ...disabledForCompany, role: 'domian_admin' }

  assert.equal(canAccessModule(companyAdministrator, 'trabajadores'), false)
  assert.equal(canAccessModule(operationalUser, 'trabajadores'), false)
  assert.throws(() => assertModuleAccess(companyAdministrator, 'trabajadores'), error => error.code === 'MODULE_PERMISSION_DENIED')
  assert.equal(canAccessEntityType(companyAdministrator, 'worker_document'), false)
  assert.equal(canAccessModule(supportAdministrator, 'trabajadores'), true)
  assert.equal(canAccessEntityType(supportAdministrator, 'worker_document'), true)
  assert.equal(moduleIsEnabled({ trabajadores: false }, 'trabajadores', {}, 'domian_admin'), true)
  assert.equal(moduleIsEnabled({ trabajadores: false }, 'trabajadores', {}, 'client_admin'), false)
  assert.equal(moduleIsEnabled({ libroObra: false }, 'libroObra', {}, 'domian_admin'), true)
  assert.equal(moduleIsEnabled({ libroObra: false }, 'libroObra', {}, 'client_admin'), false)
})

test('specialized file and transfer access resolves to the protected module', () => {
  assert.equal(moduleForEntityType('worker_document'), 'trabajadores')
  assert.equal(moduleForEntityType('health_protocol'), 'trabajadores')
  assert.equal(moduleForEntityType('epp_delivery'), 'epp')
  assert.equal(moduleForEntityType('contract_document'), 'contratos')
  assert.equal(moduleForEntityType('order_document'), 'mantenciones')
  assert.equal(moduleForEntityType('company_document'), 'auditoria')
  assert.deepEqual(filterAccessibleModules({ role: 'rrhh', permissions: { modules: { trabajadores: false } } }, { trabajadores: [{ id: 'p1' }], vehiculos: [{ id: 'v1' }] }), {})
})

test('unknown file entity types are denied by default while administrators retain explicit access', () => {
  const restricted = { role: 'rrhh', permissions: { modules: { trabajadores: false } } }
  assert.equal(canAccessEntityType(restricted, 'worker_document'), false)
  assert.throws(() => assertEntityTypeAccess(restricted, 'worker_document'), error => error.code === 'MODULE_PERMISSION_DENIED')
  assert.equal(canAccessEntityType(restricted, 'unknown_sensitive_type'), false)
  assert.throws(() => assertEntityTypeAccess(restricted, 'unknown_sensitive_type'), error => error.code === 'MODULE_PERMISSION_DENIED')
  assert.equal(canAccessEntityType({ role: 'client_admin', permissions: { modules: { trabajadores: false } } }, 'unknown_sensitive_type'), true)
})

test('state module updates reject disabled modules with a controlled 403 before any write', async () => {
  const route = stateRouter.stack.find(layer => layer.route?.path === '/modules' && layer.route.methods.put)
  const handler = route.route.stack.at(-1).handle
  const req = {
    auth: { role: 'client_admin', tenantModules: { trabajadores: false }, permissions: { modules: {} } },
    body: { changes: { trabajadores: { version: 0, data: [] } } },
  }
  const res = { status() { throw new Error('The restricted request must not write or return a success response') } }
  let propagated
  await handler(req, res, error => { propagated = error })
  assert.equal(propagated?.status, 403)
  assert.equal(propagated?.code, 'MODULE_PERMISSION_DENIED')
})
