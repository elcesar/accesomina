import test from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../db.js';
import { subscriptionRouter } from '../routes/subscriptions.js';

// Runs the actual subscription route and summary with synthetic database rows.
// No network listener, external database, or customer data is used.
test('company users receive service entitlement without commercial reference', async t => {
  const reference = 'REFERENCIA-COMERCIAL-PRIVADA-QA';
  const tenant = {
    id: '11111111-1111-4111-8111-111111111111',
    subscription_managed: false,
    subscription_services: { libroObra: { enabled: true, endsAt: null, reference, internalNote: 'NOTA-PRIVADA-QA' } },
    status: 'active', rut: '11.111.111-1',
  };
  t.mock.method(pool, 'connect', async () => ({
    async query(sql) {
      if (/SELECT id,subscription_managed,subscription_services,status,rut FROM tenants/.test(String(sql))) return { rows: [tenant] };
      return { rows: [] };
    },
    release() {},
  }));
  const route = subscriptionRouter.stack.find(layer => layer.route?.path === '/subscription' && layer.route.methods.get).route;
  for (const role of ['rrhh', 'prevencion', 'acreditacion', 'consulta', 'client_admin']) {
    const req = { auth: { role, tenantId: tenant.id } };
    let result, error;
    const res = { set() { return this; }, json(body) { result = body; return this; } };
    await route.stack.at(-1).handle(req, res, err => { error = err; });
    assert.ifError(error);
    assert.equal(result.separateServices.libroObra.enabled, true, role);
    assert.equal(JSON.stringify(result).includes(reference), false, role);
    assert.equal(JSON.stringify(result).includes('NOTA-PRIVADA-QA'), false, role);
    assert.equal(result.separateServices.libroObra.hasContractReference, true, role);
  }
  tenant.subscription_services.libroObra.reference = '  ';
  const req = { auth: { role: 'rrhh', tenantId: tenant.id } };
  let result, error;
  const res = { set() { return this; }, json(body) { result = body; return this; } };
  await route.stack.at(-1).handle(req, res, err => { error = err; });
  assert.ifError(error);
  assert.equal(result.separateServices.libroObra.hasContractReference, false);
});
