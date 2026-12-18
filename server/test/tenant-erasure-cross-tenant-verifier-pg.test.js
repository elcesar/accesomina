import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inspectCrossTenantOwnership } from '../tenant-erasure-cross-tenant-verifier.js';

// This test intentionally refuses every networked or non-disposable database.
const url = process.env.ERASURE_RLS_QA_DATABASE_URL;
const valid = (() => {
  if (!url || process.env.CI !== 'true') return false;
  try {
    const value = new URL(url);
    return ['localhost', '127.0.0.1', '::1'].includes(value.hostname) &&
      value.pathname === '/nexo_erasure_rls_qa';
  } catch { return false; }
})();
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const WA = '44444444-4444-4444-8444-444444444444';
const WB = '55555555-5555-4555-8555-555555555555';

test('global RLS verifier observes foreign references that ordinary role cannot see', { skip: !valid }, async () => {
  const owner = new pg.Client({ connectionString: url });
  const suffix = randomBytes(5).toString('hex');
  const privileged = `qa_global_${suffix}`;
  const restricted = `qa_limited_${suffix}`;
  const key = `qa/535/${suffix}`;
  let ready = false;
  await owner.connect();
  try {
    await owner.query(`CREATE ROLE ${privileged} NOLOGIN NOSUPERUSER BYPASSRLS`);
    await owner.query(`CREATE ROLE ${restricted} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    ready = true;
    const tables = ['file_objects','worker_documents','occupational_exams','courses','worker_items','digital_signatures','file_upload_intents'];
    await owner.query(`GRANT USAGE ON SCHEMA public TO ${privileged}, ${restricted}`);
    await owner.query(`GRANT SELECT ON ${tables.map(t => `public.${t}`).join(',')} TO ${privileged}, ${restricted}`);
    await owner.query(`INSERT INTO worker_documents(tenant_id,worker_id,document_type,document_name,s3_key)
      VALUES ($1,$2,'qa','QA verifier A',$5),($3,$4,'qa','QA verifier B',$5)`, [A, WA, B, WB, key]);
    const connectAs = role => async () => {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      await client.query(`SET ROLE ${role}`);
      return { query: (...args) => client.query(...args), release: () => client.end() };
    };
    const candidate = [{ provider: 's3', storageKey: key }];
    const limited = await inspectCrossTenantOwnership({ connect: connectAs(restricted), targetTenantId: A, candidates: candidate });
    assert.equal(limited.status, 'unverified');
    assert.ok(limited.reasons.includes('GLOBAL_RLS_VISIBILITY_NOT_PROVEN'));

    const global = await inspectCrossTenantOwnership({ connect: connectAs(privileged), targetTenantId: A, candidates: candidate });
    assert.equal(global.candidates[0].status, 'shared');
    assert.ok(global.candidates[0].reasons.includes('CROSS_TENANT_REFERENCE_EXISTS'));
    assert.equal(global.canDelete, false);
    assert.equal(global.canAuthorizeErasure, false);
    assert.equal(JSON.stringify(global).includes(key), false);

    // Reverse the ownership direction: the prefix does not confer ownership.
    const reversed = await inspectCrossTenantOwnership({
      connect: connectAs(privileged), targetTenantId: B, candidates: candidate,
    });
    assert.equal(reversed.candidates[0].status, 'shared');
  } finally {
    await owner.query('DELETE FROM worker_documents WHERE s3_key=$1', [key]).catch(() => {});
    if (ready) {
      await owner.query(`DROP OWNED BY ${privileged}`).catch(() => {});
      await owner.query(`DROP ROLE IF EXISTS ${privileged}`).catch(() => {});
      await owner.query(`DROP OWNED BY ${restricted}`).catch(() => {});
      await owner.query(`DROP ROLE IF EXISTS ${restricted}`).catch(() => {});
    }
    await owner.end();
  }
});
