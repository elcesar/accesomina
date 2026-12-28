import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// The service below is the public production factory. These tests never load a
// testing-only bypass, and the default pool can only point to a closed local
// port. All database contents and objects are fictional and in memory.
process.env.DATABASE_URL = 'postgres://qa:qa@127.0.0.1:1/nexo_erasure_qa';
process.env.NODE_ENV = 'test';
delete process.env.ERASURE_QA_DATABASE_URL;
const { pool } = await import('../db.js');
const { createTenantErasureService, tenantErasureService } = await import('../tenant-erasure-service.js');
const { tenantsRouter } = await import('../routes/tenants.js');
const { errorHandler } = await import('../middleware.js');

const TARGET = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RECEIPT = 'a'.repeat(64);
const hold = { status: 423, code: 'TENANT_ERASURE_SAFETY_HOLD' };
after(async () => { await pool.end(); });

async function fixture(keyOwner) {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE qa_tenants(id text PRIMARY KEY, status text NOT NULL);
    CREATE TABLE qa_documents(tenant_id text NOT NULL, storage_key text NOT NULL);
    INSERT INTO qa_tenants VALUES ('${TARGET}','suspended'),('${OTHER}','active');
  `);
  const sharedKey = `tenants/${keyOwner}/objects/shared-fictional.pdf`;
  const orphanKey = `tenants/${TARGET}/objects/unregistered-fictional.pdf`;
  await db.query('INSERT INTO qa_documents VALUES ($1,$3),($2,$3)', [TARGET, OTHER, sharedKey]);
  const objects = new Map([[sharedKey, 'fictional shared content'], [orphanKey, 'fictional orphan content']]);
  const calls = [];
  const failOnUse = kind => async () => { calls.push(kind); throw new Error(`Unexpected ${kind}`); };
  const service = createTenantErasureService({
    connect: failOnUse('connect'),
    runQuery: failOnUse('query'),
    eraseFiles: async files => { calls.push('eraseFiles'); for (const file of files) objects.delete(file.storage_key); },
  });
  return { db, service, calls, objects, sharedKey, orphanKey };
}

for (const [name, keyOwner] of [['target prefix', TARGET], ['other company prefix', OTHER]]) {
  test(`pause preserves shared file under ${name} and unregistered orphan`, async () => {
    const f = await fixture(keyOwner);
    try {
      await assert.rejects(f.service.erase({ tenantId: TARGET, actorId: ACTOR, reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 13.848.379-7' }), hold);
      await assert.rejects(f.service.cleanup(RECEIPT), hold);
      assert.deepEqual(f.calls, [], 'a safety hold must not contact the database or delete storage');
      assert.equal((await f.db.query('SELECT count(*)::int AS n FROM qa_tenants')).rows[0].n, 2);
      assert.equal((await f.db.query('SELECT count(*)::int AS n FROM qa_documents WHERE storage_key=$1', [f.sharedKey])).rows[0].n, 2);
      assert.equal(f.objects.get(f.sharedKey), 'fictional shared content');
      assert.equal(f.objects.get(f.orphanKey), 'fictional orphan content');
    } finally { await f.db.close(); }
  });
}

function response() {
  return { statusCode: 200, status(status) { this.statusCode = status; return this; }, json(body) { this.body = body; return this; } };
}

async function callRoute(method, routePath, role) {
  const req = { method: method.toUpperCase(), path: routePath,
    auth: role ? { role, userId: ACTOR, tenantId: OTHER } : undefined,
    params: { id: TARGET, fingerprint: RECEIPT },
    body: { reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 13.848.379-7' } };
  const res = response();
  let allowed = false;
  tenantsRouter.stack[0].handle(req, res, () => { allowed = true; });
  if (allowed) {
    const route = tenantsRouter.stack.find(layer => layer.route?.path === routePath && layer.route.methods[method]).route;
    try { await route.stack.at(-1).handle(req, res); }
    catch (error) { errorHandler(error, req, res, () => { throw error; }); }
  }
  return res;
}

test('real route singleton blocks global admin and denies company roles without contacting the database', async t => {
  let connections = 0, queries = 0;
  t.mock.method(pool, 'connect', async () => { connections++; throw new Error('Unexpected database connection'); });
  t.mock.method(pool, 'query', async () => { queries++; throw new Error('Unexpected database query'); });
  const routes = [['delete', '/:id/data'], ['post', '/erasure-cleanup/:fingerprint']];
  for (const [method, path] of routes) {
    for (const role of ['client_admin', 'rrhh', 'prevencion', 'acreditacion', 'consulta', undefined]) {
      const denied = await callRoute(method, path, role);
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.body.error, 'PERMISSION_DENIED');
    }
    const blocked = await callRoute(method, path, 'domian_admin');
    assert.equal(blocked.statusCode, 423);
    assert.equal(blocked.body.error, 'TENANT_ERASURE_SAFETY_HOLD');
  }
  assert.equal(connections, 0);
  assert.equal(queries, 0);
  // The production-exported singleton itself must enforce the same hold.
  await assert.rejects(tenantErasureService.erase({ tenantId: TARGET, actorId: ACTOR }), hold);
  await assert.rejects(tenantErasureService.cleanup(RECEIPT), hold);
});
