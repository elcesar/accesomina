import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { inspectErasureReferenceInventory } from '../tenant-erasure-reference-inventory.js';

// In-memory database and fictitious identifiers only; no application database,
// HTTP route or object storage is used by these diagnostics.
test('catalog changes are detected but a stable catalog never authorizes erasure', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE qa_file_objects (id UUID PRIMARY KEY, tenant_id UUID, storage_key TEXT);
      CREATE TABLE qa_documents (id UUID PRIMARY KEY, tenant_id UUID, file_id UUID REFERENCES qa_file_objects(id));`);
    const statements = [];
    const query = async sql => {
      statements.push(sql);
      assert.match(sql.trim(), /^SELECT\b/i, 'inventory must issue read-only catalog queries');
      return db.query(sql);
    };
    const first = await inspectErasureReferenceInventory({ query });
    assert.equal(first.diagnosticOnly, true);
    assert.equal(first.canAuthorizeErasure, false);
    assert.equal(first.status, 'incomplete');
    assert.ok(first.reasons.includes('BASELINE_MISSING'));
    assert.ok(first.items.length > 0);
    assert.ok(first.items.every(id => /^[a-f0-9]{64}$/.test(id)));
    assert.equal(JSON.stringify(first).includes('qa_file_objects'), false, 'do not expose catalog names');

    const stable = await inspectErasureReferenceInventory({ query, baseline: first.items });
    assert.equal(stable.status, 'incomplete');
    assert.equal(stable.canAuthorizeErasure, false);
    assert.deepEqual(stable.added, []);
    assert.deepEqual(stable.removed, []);
    assert.ok(stable.reasons.includes('GLOBAL_REFERENCE_VISIBILITY_UNVERIFIED'));
    assert.ok(stable.reasons.includes('EXTERNAL_SOURCES_UNVERIFIED'));
    assert.ok(stable.reasons.includes('CONCURRENT_WRITERS_UNVERIFIED'));
    assert.ok(stable.reasons.includes('CATALOG_SNAPSHOT_UNVERIFIED'));
    assert.ok(stable.reasons.includes('FUNCTIONS_AND_TRIGGERS_UNVERIFIED'));
    assert.ok(stable.reasons.includes('JSON_CONTENT_UNVERIFIED'));

    await db.exec(`ALTER TABLE qa_documents ADD COLUMN metadata JSONB;
      ALTER TABLE qa_documents ADD COLUMN evidence_url TEXT;
      CREATE TABLE qa_new_reference (id UUID PRIMARY KEY, linked_id UUID REFERENCES qa_file_objects(id));
      CREATE TABLE qa_empty_relation ();`);
    const changed = await inspectErasureReferenceInventory({ query, baseline: first.items });
    assert.equal(changed.canAuthorizeErasure, false);
    assert.equal(changed.status, 'incomplete');
    assert.ok(changed.reasons.includes('CATALOG_CHANGED'));
    assert.ok(changed.added.length >= 7, 'JSON, text, relations, columns and FK must be visible as changes');
    assert.ok(statements.length >= 9);
  } finally { await db.close(); }
});

test('missing privileges, malformed metadata and database failures stay incomplete without leaking details', async () => {
  const denied = await inspectErasureReferenceInventory({ query: async () => { throw new Error('secret tenant and key'); } });
  assert.equal(denied.canAuthorizeErasure, false);
  assert.ok(denied.reasons.includes('CATALOG_ACCESS_FAILED'));
  assert.equal(JSON.stringify(denied).includes('secret tenant and key'), false);

  const malformed = await inspectErasureReferenceInventory({ query: async () => ({ rows: [{ schema_name: 'private' }] }) });
  assert.equal(malformed.canAuthorizeErasure, false);
  assert.ok(malformed.reasons.includes('CATALOG_ACCESS_FAILED'));
  assert.equal(JSON.stringify(malformed).includes('private'), false);

  const invalid = await inspectErasureReferenceInventory({ query: async () => { throw new Error('unexpected'); }, baseline: ['not-a-hash'] });
  assert.equal(invalid.canAuthorizeErasure, false);
  assert.ok(invalid.reasons.includes('BASELINE_INVALID'));

  let calls = 0;
  const limited = await inspectErasureReferenceInventory({ query: async () => ({ rows: calls++ ? [] : [{
    schema_name: 'qa', relation_name: 'qa_docs', relation_kind: 'r', column_name: 'id',
    data_type: 'uuid', not_null: true, rls_enabled: true, rls_forced: true,
    schema_usage: true, table_select: false,
  }] }) });
  assert.equal(limited.canAuthorizeErasure, false);
  assert.ok(limited.reasons.includes('INSUFFICIENT_CATALOG_PRIVILEGES'));
});

test('invalid boolean metadata and oversized catalogs and baselines fail closed', async () => {
  const relation = { schema_name: 'qa', relation_name: 'qa_docs', relation_kind: 'r',
    rls_enabled: true, rls_forced: true, schema_usage: true, table_select: true };
  const fake = changed => {
    let calls = 0;
    return async () => {
      const index = calls++;
      if (index === 0) return { rows: [{ ...relation, ...changed }] };
      if (index === 1) return { rows: [{ ...relation, ...changed, column_name: 'tenant_id', data_type: 'uuid', not_null: false }] };
      return { rows: [] };
    };
  };
  for (const value of [null, undefined, 'f', 0]) {
    const result = await inspectErasureReferenceInventory({ query: fake({ table_select: value }) });
    assert.equal(result.canAuthorizeErasure, false);
    assert.ok(result.reasons.includes('CATALOG_ACCESS_FAILED'));
  }
  for (const change of [{ schema_usage: false }, { table_select: false }]) {
    const result = await inspectErasureReferenceInventory({ query: fake(change) });
    assert.equal(result.canAuthorizeErasure, false);
    assert.ok(result.reasons.includes('INSUFFICIENT_CATALOG_PRIVILEGES'));
  }
  for (const change of [{ rls_enabled: false }, { rls_forced: false }]) {
    const result = await inspectErasureReferenceInventory({ query: fake(change) });
    assert.equal(result.canAuthorizeErasure, false);
    assert.ok(result.reasons.includes('TABLE_RLS_NOT_FORCED'));
  }
  const huge = await inspectErasureReferenceInventory({ query: async () => ({ rows: Array(5001).fill(relation) }) });
  assert.equal(huge.canAuthorizeErasure, false);
  assert.ok(huge.reasons.includes('CATALOG_TOO_LARGE'));
  assert.equal(huge.items, undefined);
  const excessiveBaseline = await inspectErasureReferenceInventory({ query: fake({}), baseline: Array(15001).fill('a'.repeat(64)) });
  assert.equal(excessiveBaseline.canAuthorizeErasure, false);
  assert.ok(excessiveBaseline.reasons.includes('BASELINE_INVALID'));
});

test('global tables without RLS do not hide a tenant table missing forced RLS', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE qa_global_catalog (id UUID PRIMARY KEY);
      CREATE TABLE qa_tenant_protected (tenant_id UUID);
      ALTER TABLE qa_tenant_protected ENABLE ROW LEVEL SECURITY;
      ALTER TABLE qa_tenant_protected FORCE ROW LEVEL SECURITY;`);
    const globalOnly = await inspectErasureReferenceInventory({ query: sql => db.query(sql) });
    assert.equal(globalOnly.canAuthorizeErasure, false);
    assert.equal(globalOnly.status, 'incomplete');
    assert.equal(globalOnly.reasons.includes('TABLE_RLS_NOT_FORCED'), false);

    await db.exec('CREATE TABLE qa_tenant_unprotected (tenant_id UUID)');
    const withUnprotected = await inspectErasureReferenceInventory({ query: sql => db.query(sql) });
    assert.equal(withUnprotected.canAuthorizeErasure, false);
    assert.equal(withUnprotected.status, 'incomplete');
    assert.ok(withUnprotected.reasons.includes('TABLE_RLS_NOT_FORCED'));
  } finally { await db.close(); }
});

test('a restricted database role cannot turn a partial catalog into approval', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE qa_private_reference (tenant_id UUID, file_id UUID);
      CREATE ROLE qa_inventory_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
      GRANT USAGE ON SCHEMA public TO qa_inventory_reader;
      SET ROLE qa_inventory_reader;`);
    const inventory = await inspectErasureReferenceInventory({ query: sql => db.query(sql) });
    assert.equal(inventory.canAuthorizeErasure, false);
    assert.equal(inventory.status, 'incomplete');
    assert.ok(inventory.reasons.includes('INSUFFICIENT_CATALOG_PRIVILEGES'));
    assert.equal(JSON.stringify(inventory).includes('qa_private_reference'), false);
  } finally { await db.close(); }
});
