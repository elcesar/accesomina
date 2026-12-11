import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createTenantErasureService } from '../tenant-erasure-service.js';
import { eraseTenantFiles } from '../tenant-erasure.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tenant = '11111111-1111-4111-8111-111111111111';
const actor = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const fingerprint = 'a'.repeat(64);

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE tenants (id uuid PRIMARY KEY, tenant_code text, company_name text, rut text, status text, is_domian_admin boolean);
    CREATE TABLE tenant_erasure_log (tenant_fingerprint text, deleted_at timestamptz DEFAULT now(), reason_code text);
    CREATE TABLE tenant_erasure_objects (id serial PRIMARY KEY, tenant_fingerprint text, storage_provider text, storage_key text, last_error text, UNIQUE (tenant_fingerprint,storage_provider,storage_key));
    CREATE TABLE file_objects (tenant_id uuid, storage_key text, storage_provider text);
    CREATE TABLE worker_documents (tenant_id uuid, s3_key text);
    CREATE TABLE occupational_exams (tenant_id uuid, s3_key text);
    CREATE TABLE courses (tenant_id uuid, s3_key text);
    CREATE TABLE worker_items (tenant_id uuid, s3_key text);
    CREATE TABLE digital_signatures (tenant_id uuid, s3_key text);
    CREATE FUNCTION hard_delete_tenant(target uuid, actor uuid, reason text, fingerprint text) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN DELETE FROM file_objects WHERE tenant_id=target; DELETE FROM tenants WHERE id=target;
        INSERT INTO tenant_erasure_log(tenant_fingerprint,reason_code) VALUES(fingerprint,reason); END $$;
  `);
  await db.query('INSERT INTO tenants VALUES($1,$2,$3,$4,$5,$6)', [tenant,'qa-company','QA ficticia','76.123.456-7','suspended',false]);
  const store = new Set(), attempts = [];
  const service = createTenantErasureService({
    connect: async () => ({ query: (sql, params) => db.query(sql, params), release() {} }),
    runQuery: (sql, params) => db.query(sql, params),
    eraseFiles: async files => { for (const file of files) { attempts.push(file.storage_key); store.delete(file.storage_key); } },
    verifyExclusiveOwnership: async () => true,
  });
  return { db, store, attempts, service };
}

test('an unregistered object remains pending instead of reporting complete erasure; retry never deletes the review marker', async () => {
  const { db, store, attempts, service } = await fixture();
  try {
    const known = `tenants/${tenant}/objects/known`, orphan = `tenants/${tenant}/objects/orphan`, neighbour = `tenants/${other}/objects/other`;
    store.add(known); store.add(orphan); store.add(neighbour);
    await db.query('INSERT INTO file_objects VALUES($1,$2,$3)', [tenant, known, 's3']);
    const result = await service.erase({ tenantId:tenant, actorId:actor, reasonCode:'cuenta_prueba', confirmation:'ELIMINAR 76.123.456-7' });
    assert.equal(result.erased, true);
    assert.equal(result.cleanupPending, true);
    assert.equal(result.storageReconciliationRequired, true);
    assert.equal(result.filesPending, 0);
    assert.deepEqual([...store].sort(), [orphan, neighbour].sort());
    assert.deepEqual(attempts, [known]);
    const pending = await service.listPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].storageReconciliationRequired, true);
    assert.equal(pending[0].filesPending, 0);
    assert.equal(JSON.stringify(pending).includes(tenant), false);
    const retried = await service.cleanup(result.erasureId);
    assert.equal(retried.cleanupPending, true);
    assert.equal(retried.storageReconciliationRequired, true);
    assert.deepEqual(attempts, [known]);
    assert.equal((await service.listPending()).length, 1);
  } finally { await db.close(); }
});

test('a historical receipt with no manifest is visible and remains unverified after retry', async () => {
  const { db, service, attempts } = await fixture();
  try {
    await db.query('INSERT INTO tenant_erasure_log(tenant_fingerprint,reason_code) VALUES($1,$2)', [fingerprint,'cuenta_prueba']);
    let pending = await service.listPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].storageReconciliationRequired, true);
    assert.equal(pending[0].filesPending, 0);
    const result = await service.cleanup(fingerprint);
    assert.equal(result.cleanupPending, true);
    assert.equal(result.storageReconciliationRequired, true);
    assert.deepEqual(attempts, []);
    const marker = (await db.query('SELECT storage_provider,storage_key FROM tenant_erasure_objects')).rows[0];
    assert.equal(marker.storage_provider, 'storage_reconciliation_v1:unknown');
    assert.equal(marker.storage_key, '../');
    pending = await service.listPending(); assert.equal(pending.length, 1);
  } finally { await db.close(); }
});

test('historical physical entries remain unverified even without a persisted error', async () => {
  const { db, service } = await fixture();
  try {
    await db.query('INSERT INTO tenant_erasure_log(tenant_fingerprint,reason_code) VALUES($1,$2)', [fingerprint,'cuenta_prueba']);
    await db.query('INSERT INTO tenant_erasure_objects(tenant_fingerprint,storage_provider,storage_key) VALUES($1,$2,$3)', [fingerprint,'s3','qa-historical']);
    const pending = await service.listPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].filesPending, 1);
    assert.equal(pending[0].ownershipVerificationRequired, true);
    assert.equal(pending[0].storageReconciliationRequired, true);
  } finally { await db.close(); }
});

test('the pending verification is retained for local storage with no recorded objects', async () => {
  const { db, service, attempts } = await fixture();
  try {
    const result = await service.erase({ tenantId:tenant, actorId:actor, reasonCode:'cuenta_prueba', confirmation:'ELIMINAR 76.123.456-7' });
    assert.equal(result.cleanupPending, true);
    assert.equal(result.storageReconciliationRequired, true);
    assert.equal(result.filesPending, 0);
    assert.deepEqual(attempts, []);
    assert.equal((await service.listPending()).length, 1);
  } finally { await db.close(); }
});

test('the reconciliation marker is rejected by the old local path guard', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-erasure-path-'));
  let called = false;
  try {
    await assert.rejects(() => eraseTenantFiles([{ storage_provider: `storage_reconciliation_v1:${tenant}`, storage_key: '../' }], {
      uploadDir: root, removeFile: async () => { called = true; },
    }), { code: 'INVALID_STORAGE_KEY' });
    assert.equal(called, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
