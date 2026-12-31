import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// This integration test may run only on the GitHub-hosted disposable service.
// The database is created exclusively for this job and contains fake fixtures.
const databaseUrl = process.env.NEXO_LEGACY_QA_DATABASE_URL;
const enabled = process.env.NEXO_DISPOSABLE_LEGACY_QA === '1';
const sources = ['worker_documents', 'occupational_exams', 'courses', 'worker_items', 'digital_signatures'];

function requireDisposable(value) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.CI !== 'true' || !value) {
    throw new Error('Disposable GitHub Actions database required');
  }
  const target = new URL(value);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      target.pathname !== '/nexo_legacy_generations_qa' || target.username !== 'qa') {
    throw new Error('Refusing a database outside the disposable QA job');
  }
}

async function migration(number) {
  const prefix = `${String(number).padStart(3, '0')}_`;
  const names = (await fs.readdir('database/postgres')).filter(n => n.startsWith(prefix) && n.endsWith('.sql'));
  assert.equal(names.length, 1, `Expected exactly one migration for ${prefix}`);
  return fs.readFile(`database/postgres/${names[0]}`, 'utf8');
}

test('legacy references invalidate tenant generations in real PostgreSQL, including rollback',
  { skip: !enabled, timeout: 90000 }, async () => {
    requireDisposable(databaseUrl);
    const db = new pg.Client({ connectionString: databaseUrl });
    await db.connect();
    try {
      await db.query("SET statement_timeout = '20s'");
      for (const n of [34, 35, 36]) await db.query(await migration(n));
      await db.query(`CREATE TABLE file_objects (
        id UUID PRIMARY KEY, tenant_id UUID NOT NULL,
        storage_provider TEXT NOT NULL, storage_key TEXT NOT NULL)`);
      for (const name of sources) await db.query(`CREATE TABLE ${name} (
        id UUID PRIMARY KEY, tenant_id UUID NOT NULL, s3_key TEXT, description TEXT)`);
      for (const n of [37, 38, 39, 40]) await db.query(await migration(n));

      const tenantA = randomUUID();
      const tenantB = randomUUID();
      async function generation(tenant, key) {
        const r = await db.query(`SELECT generation FROM storage_object_generations
          WHERE tenant_id=$1 AND storage_provider='s3' AND storage_key=$2`, [tenant, key]);
        return r.rows[0] ? Number(r.rows[0].generation) : 0;
      }
      async function globalGeneration(key) {
        const r = await db.query(`SELECT generation FROM storage_global_object_generations
          WHERE storage_provider='s3' AND storage_key=$1`, [key]);
        return r.rows[0] ? Number(r.rows[0].generation) : 0;
      }

      for (const table of sources) {
        const id = randomUUID();
        const oldKey = `synthetic/${randomUUID()}/old`;
        const newKey = `synthetic/${randomUUID()}/new`;
        await db.query(`INSERT INTO ${table}(id,tenant_id,s3_key,description)
          VALUES($1,$2,$3,'synthetic')`, [id, tenantA, oldKey]);
        assert.equal(await generation(tenantA, oldKey), 1, `${table}: insert`);
        assert.equal(await globalGeneration(oldKey), 1, `${table}: global insert`);
        await db.query(`UPDATE ${table} SET description='metadata only' WHERE id=$1`, [id]);
        assert.equal(await generation(tenantA, oldKey), 1, `${table}: metadata unchanged`);
        assert.equal(await globalGeneration(oldKey), 1, `${table}: global metadata unchanged`);
        await db.query(`UPDATE ${table} SET s3_key=$1 WHERE id=$2`, [newKey, id]);
        assert.equal(await generation(tenantA, oldKey), 2, `${table}: old key invalidated`);
        assert.equal(await generation(tenantA, newKey), 1, `${table}: new key invalidated`);
        assert.equal(await globalGeneration(oldKey), 2, `${table}: global old key invalidated`);
        assert.equal(await globalGeneration(newKey), 1, `${table}: global new key invalidated`);

        await db.query('BEGIN');
        await db.query(`UPDATE ${table} SET s3_key=$1 WHERE id=$2`, [oldKey, id]);
        await db.query('ROLLBACK');
        assert.equal(await generation(tenantA, oldKey), 2, `${table}: rolled-back old key`);
        assert.equal(await generation(tenantA, newKey), 1, `${table}: rolled-back new key`);
        assert.equal(await globalGeneration(oldKey), 2, `${table}: global rollback old key`);
        assert.equal(await globalGeneration(newKey), 1, `${table}: global rollback new key`);
        assert.equal((await db.query(`SELECT s3_key FROM ${table} WHERE id=$1`, [id])).rows[0].s3_key,
          newKey, `${table}: reference restored`);

        await db.query(`UPDATE ${table} SET tenant_id=$1 WHERE id=$2`, [tenantB, id]);
        assert.equal(await generation(tenantA, newKey), 2, `${table}: old tenant invalidated`);
        assert.equal(await generation(tenantB, newKey), 1, `${table}: new tenant invalidated`);
        assert.equal(await globalGeneration(newKey), 3, `${table}: global transfer invalidated`);
        await db.query(`UPDATE ${table} SET s3_key=NULL WHERE id=$1`, [id]);
        assert.equal(await generation(tenantB, newKey), 2, `${table}: NULL invalidates prior key`);
        assert.equal(await globalGeneration(newKey), 4, `${table}: global NULL`);
        await db.query(`DELETE FROM ${table} WHERE id=$1`, [id]);
        assert.equal(await generation(tenantB, newKey), 2, `${table}: deleting NULL adds no generation`);
        assert.equal(await globalGeneration(newKey), 4, `${table}: global delete NULL`);

        const deletedId = randomUUID();
        const deletedKey = `synthetic/${randomUUID()}/delete`;
        await db.query(`INSERT INTO ${table}(id,tenant_id,s3_key) VALUES($1,$2,$3)`,
          [deletedId, tenantA, deletedKey]);
        assert.equal(await generation(tenantA, deletedKey), 1, `${table}: before active delete`);
        assert.equal(await globalGeneration(deletedKey), 1, `${table}: global before active delete`);
        await db.query(`DELETE FROM ${table} WHERE id=$1`, [deletedId]);
        assert.equal(await generation(tenantA, deletedKey), 2, `${table}: active delete`);
        assert.equal(await globalGeneration(deletedKey), 2, `${table}: global active delete`);

        const nullId = randomUUID();
        const assignedKey = `synthetic/${randomUUID()}/assigned`;
        const countBefore = (await db.query(`SELECT
          (SELECT count(*)::int FROM storage_object_generations) local_count,
          (SELECT count(*)::int FROM storage_global_object_generations) global_count`)).rows[0];
        await db.query(`INSERT INTO ${table}(id,tenant_id,s3_key) VALUES($1,$2,NULL)`, [nullId, tenantA]);
        const countAfter = (await db.query(`SELECT
          (SELECT count(*)::int FROM storage_object_generations) local_count,
          (SELECT count(*)::int FROM storage_global_object_generations) global_count`)).rows[0];
        assert.deepEqual(countAfter, countBefore, `${table}: NULL creates no counters`);
        await db.query(`UPDATE ${table} SET s3_key=$1 WHERE id=$2`, [assignedKey, nullId]);
        assert.equal(await generation(tenantA, assignedKey), 1, `${table}: assign from null`);
        assert.equal(await globalGeneration(assignedKey), 1, `${table}: global assign from null`);
      }
    } finally {
      await db.query('ROLLBACK').catch(() => {});
      await db.end();
    }
  });
