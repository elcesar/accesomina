import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createTenantErasureService } from '../tenant-erasure-service.js';

const target = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const neighbor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const receipt = 'a'.repeat(64);
const ownKey = `tenants/${target}/objects/qa-own`;
const otherKey = `tenants/${neighbor}/objects/qa-other`;

// Simulates the tenant-scoped SELECT: callers cannot infer other tenants'
// references. Storage and every object below exist only in memory.
function fixture(selectedKeys, verifier) {
  const objects = new Map([[ownKey, 'QA A'], [otherKey, 'QA B']]);
  const entries = [];
  const calls = [];
  const client = {
    async query(sql, values = []) {
      if (sql.includes('SELECT id,tenant_code,company_name,rut,status,is_domian_admin')) return { rows: [{ id: target, tenant_code: 'qa-a', rut: '76.123.456-7', status: 'suspended', is_domian_admin: false }] };
      if (sql.includes('UNION SELECT s3_key')) return { rows: selectedKeys.map(storage_key => ({ storage_key, storage_provider: 's3' })) };
      if (sql.startsWith('INSERT INTO tenant_erasure_objects')) entries.push({ id: entries.length + 1, storage_provider: values[1], storage_key: values[2] });
      return { rows: [] };
    }, release() {},
  };
  const runQuery = async (sql, values = []) => {
    if (sql.startsWith('SELECT 1')) return { rows: [{}] };
    if (sql.startsWith('SELECT id,storage_key')) return { rows: entries };
    if (sql.startsWith('UPDATE tenant_erasure_objects')) { entries.find(x => x.id === values[0]).last_error = values[1]; return { rows: [] }; }
    if (sql.startsWith('DELETE FROM tenant_erasure_objects')) throw new Error('Manifest must not be deleted');
    return { rows: [] };
  };
  const service = createTenantErasureService({ connect: async () => client, runQuery, ...(verifier && { verifyExclusiveOwnership: verifier }), eraseFiles: async files => { calls.push(...files); for (const file of files) objects.delete(file.storage_key); } });
  return { service, objects, entries, calls };
}

test('a historical reference into another tenant never deletes the other object', async () => {
  const f = fixture([otherKey]);
  const result = await f.service.erase({ tenantId: target, actorId: 'qa-admin', reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 76.123.456-7' });
  assert.equal(result.cleanupPending, true); assert.equal(result.filesPending, 1);
  assert.equal(f.objects.get(otherKey), 'QA B'); assert.equal(f.entries[0].last_error, 'FILE_OWNERSHIP_UNVERIFIED'); assert.deepEqual(f.calls, []);
});

test('a key within the target tenant is retained even when a hidden historical reference from another tenant may exist', async () => {
  const f = fixture([ownKey]);
  const result = await f.service.erase({ tenantId: target, actorId: 'qa-admin', reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 76.123.456-7' });
  assert.equal(result.cleanupPending, true); assert.equal(f.objects.get(ownKey), 'QA A'); assert.deepEqual(f.calls, []);
});

test('a repeated cleanup conserves the manifest and does not call storage', async () => {
  const f = fixture([ownKey, otherKey]);
  await f.service.erase({ tenantId: target, actorId: 'qa-admin', reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 76.123.456-7' });
  const result = await f.service.cleanup(receipt);
  assert.equal(result.filesPending, 2); assert.equal(result.cleanupPending, true); assert.equal(f.entries.length, 3); assert.deepEqual(f.calls, []);
});

test('a failed ownership check preserves objects and reports verification required', async () => {
  const f = fixture([ownKey], () => { throw new Error('QA verifier unavailable'); });
  const result = await f.service.erase({ tenantId: target, actorId: 'qa-admin', reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 76.123.456-7' });
  assert.equal(result.ownershipVerificationRequired, true); assert.equal(f.entries[0].last_error, 'FILE_OWNERSHIP_UNVERIFIED');
  assert.equal(f.objects.get(ownKey), 'QA A'); assert.deepEqual(f.calls, []);
});

test('pending list retains ownership warning even when another object has a different error', async () => {
  const database = new PGlite();
  try {
    await database.exec('CREATE TABLE tenant_erasure_log (tenant_fingerprint TEXT, deleted_at TIMESTAMPTZ, reason_code TEXT); CREATE TABLE tenant_erasure_objects (id INT, tenant_fingerprint TEXT, last_error TEXT, storage_provider TEXT DEFAULT \'s3\');');
    await database.query('INSERT INTO tenant_erasure_log VALUES ($1,now(),$2)', [receipt, 'cuenta_prueba']);
    await database.query('INSERT INTO tenant_erasure_objects(id,tenant_fingerprint,last_error) VALUES (1,$1,$2),(2,$1,$3)', [receipt, 'FILE_OWNERSHIP_UNVERIFIED', 'STORAGE_DELETE_FAILED']);
    const service = createTenantErasureService({ runQuery: (sql, params) => database.query(sql, params) });
    const pending = await service.listPending();
    assert.equal(pending.length, 1); assert.equal(pending[0].filesPending, 2);
    assert.equal(pending[0].lastError, 'FILE_OWNERSHIP_UNVERIFIED');
  } finally { await database.close(); }
});

