import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';

// Only explicit opt-in and the local disposable QA database permit setup.
const url = process.env.ERASURE_QA_DATABASE_URL;
const optedIn = process.env.NEXO_DISPOSABLE_UPLOAD_INTENT_QA === '1';
function assertDisposableDatabase(value) {
  if (!value) throw new Error('The disposable upload intent QA database URL is required');
  const parsed = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname) || parsed.pathname !== '/nexo_erasure_qa') {
    throw new Error('ERASURE_QA_DATABASE_URL must point to local disposable nexo_erasure_qa');
  }
}

test('restricted PostgreSQL sessions isolate tenants and admit only one pending intent', { skip: !optedIn }, async () => {
  assertDisposableDatabase(url);
  const a = new pg.Client({ connectionString: url });
  const b = new pg.Client({ connectionString: url });
  const suffix = randomBytes(8).toString('hex');
  const schema = `qa_upload_${suffix}`, role = `qa_upload_role_${suffix}`;
  const tenant = randomUUID(), otherTenant = randomUUID(), first = randomUUID(), second = randomUUID(), later = randomUUID();
  const insert = `INSERT INTO file_upload_intents(id,tenant_id,storage_provider,storage_namespace,storage_key)
    VALUES($1,$2,'s3','qa-disposable-bucket','qa/key')
    ON CONFLICT (tenant_id,storage_provider,storage_namespace,storage_key) WHERE state='pending'
    DO NOTHING RETURNING id`;
  let schemaCreated = false, roleCreated = false, aConnected = false, bConnected = false;
  try {
    await a.connect(); aConnected = true;
    await b.connect(); bConnected = true;
    await a.query("SET statement_timeout='8s'"); await b.query("SET statement_timeout='8s'");
    await a.query(`CREATE SCHEMA ${schema}`); schemaCreated = true;
    await a.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`); roleCreated = true;
    await a.query(`SET search_path TO ${schema}`); await b.query(`SET search_path TO ${schema}`);
    await a.query(await fs.readFile('database/postgres/034_file_upload_intents.sql', 'utf8'));
    await a.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await a.query(`GRANT SELECT, INSERT, UPDATE ON ${schema}.file_upload_intents TO ${role}`);
    await a.query(`SET ROLE ${role}`); await b.query(`SET ROLE ${role}`);
    const privilege = (await a.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(privilege, { rolsuper: false, rolbypassrls: false });
    await a.query('BEGIN');
    await a.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    assert.equal((await a.query(insert, [first, tenant])).rowCount, 1);
    await b.query('BEGIN');
    await b.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    // Prove the unique-index conflict actually waits for A's uncommitted row,
    // then retry with a fresh transaction and let A finish normally.
    await b.query("SET LOCAL lock_timeout='250ms'");
    await assert.rejects(() => b.query(insert, [second, tenant]), error => error.code === '55P03');
    await b.query('ROLLBACK');
    await b.query('BEGIN');
    await b.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    const competing = b.query(insert, [second, tenant]);
    await a.query('COMMIT');
    assert.equal((await competing).rowCount, 0);
    await b.query('COMMIT');
    await a.query('BEGIN');
    await a.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    await a.query("UPDATE file_upload_intents SET state='linked' WHERE id=$1", [first]);
    await a.query('COMMIT');
    await b.query('BEGIN');
    await b.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    assert.equal((await b.query(insert, [later, tenant])).rowCount, 1);
    await b.query('COMMIT');
    await a.query('BEGIN');
    await a.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    const states = (await a.query('SELECT state,count(*)::int AS count FROM file_upload_intents GROUP BY state ORDER BY state')).rows;
    assert.deepEqual(states, [{ state: 'linked', count: 1 }, { state: 'pending', count: 1 }]);
    await a.query('COMMIT');
    await b.query('BEGIN');
    await b.query("SELECT set_config('app.current_tenant_id',$1,true)", [otherTenant]);
    assert.equal((await b.query('SELECT count(*)::int AS count FROM file_upload_intents')).rows[0].count, 0);
    assert.equal((await b.query(insert, [randomUUID(), otherTenant])).rowCount, 1);
    assert.equal((await b.query('SELECT count(*)::int AS count FROM file_upload_intents')).rows[0].count, 1);
    await b.query('COMMIT');
    await a.query('BEGIN');
    await a.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenant]);
    assert.equal((await a.query('SELECT count(*)::int AS count FROM file_upload_intents')).rows[0].count, 2);
    await a.query('COMMIT');
  } finally {
    // Release A's locks first so an in-flight competing B statement can finish.
    if (aConnected) await a.query('ROLLBACK').catch(() => {});
    if (bConnected) await b.query('ROLLBACK').catch(() => {});
    if (aConnected) await a.query('RESET ROLE').catch(() => {});
    if (bConnected) await b.query('RESET ROLE').catch(() => {});
    if (schemaCreated) await a.query(`DROP SCHEMA ${schema} CASCADE`);
    if (roleCreated) await a.query(`DROP ROLE ${role}`);
    await Promise.allSettled([a.end(), b.end()]);
  }
});
