import test, { before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { S3Client } from '@aws-sdk/client-s3';
import { pool } from '../db.js';
import { filesRouter } from '../routes/files.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let db, events, stored, writeFailure, failFileInsert;
before(async () => {
  db = new PGlite();
  await db.exec(`CREATE TABLE tenants(id uuid PRIMARY KEY,status text);
    CREATE TABLE file_objects(id uuid PRIMARY KEY,tenant_id uuid,uploaded_by uuid,entity_type text,entity_id text,
      original_name text,content_type text,byte_size bigint,storage_provider text,storage_key text UNIQUE,
      sha256 text,malware_status text,deleted_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE audit_log(tenant_id uuid,user_id uuid,entity_type text,entity_id uuid,action text,old_value jsonb,new_value jsonb);`);
  await db.exec(await fs.readFile('database/postgres/034_file_upload_intents.sql', 'utf8'));
  mock.method(pool, 'connect', async () => ({
    query: async (sql, params) => { events.push(sql); if (failFileInsert && /INSERT INTO file_objects/.test(sql)) throw new Error('QA insert failure'); return db.query(sql, params); },
    release: () => events.push('RELEASE'),
  }));
  mock.method(fs, 'mkdir', async () => {});
  const write = async () => { stored++; events.push('PHYSICAL_WRITE'); if(writeFailure)throw new Error('QA uncertain storage result'); return {}; };
  mock.method(fs, 'writeFile', write);
  // The upload fixture simulates storage without writing files. Model the
  // atomic rename too; real filesystem atomicity is exercised separately by
  // document-cycle-qa.test.js.
  mock.method(fs, 'rename', async () => { events.push('PHYSICAL_RENAME'); });
  mock.method(S3Client.prototype, 'send', write);
});
after(async () => { mock.restoreAll(); await db?.close(); });
beforeEach(async () => {
  events = []; stored = 0; writeFailure = false; failFileInsert = false;
  await db.exec('TRUNCATE tenants,file_objects,audit_log,file_upload_intents');
  await db.query("INSERT INTO tenants VALUES($1,'active')", [TENANT]);
});

async function upload(content = 'QA fixture') {
  const handler = filesRouter.stack.find(layer => layer.route?.path === '/' && layer.route.methods.post).route.stack.at(-1).handle;
  const req = { auth: { tenantId: TENANT, userId: ACTOR, role: 'client_admin' }, body: {},
    file: { buffer: Buffer.from(content), originalname: 'QA.pdf', mimetype: 'application/pdf', size: Buffer.byteLength(content) } };
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  return res;
}

for (const status of ['suspended', 'deleted', 'missing']) {
  test(`an earlier authenticated upload cannot write after the company becomes ${status}`, async () => {
    if (status === 'missing') await db.query('DELETE FROM tenants WHERE id=$1', [TENANT]);
    else await db.query('UPDATE tenants SET status=$2 WHERE id=$1', [TENANT, status]);
    await assert.rejects(upload, { status: 403, code: 'ACCOUNT_DISABLED' });
    assert.equal(stored, 0);
    assert.equal((await db.query('SELECT count(*)::int n FROM file_objects')).rows[0].n, 0);
    assert.ok(events.includes('ROLLBACK'));
    assert.equal(events.at(-1), 'RELEASE');
  });
}

test('active upload holds its company row lock across physical storage and database commit', async () => {
  const res = await upload();
  assert.equal(res.statusCode, 201); assert.equal(stored, 1);
  const begin = events.indexOf('BEGIN');
  const intent = events.findIndex(sql => /INSERT INTO file_upload_intents/.test(sql));
  const intentCommit = events.findIndex((sql, index) => sql === 'COMMIT' && index > intent);
  const lock = events.findIndex((sql, index) => index > intentCommit && /FROM tenants.*FOR SHARE/.test(sql));
  const physical = events.indexOf('PHYSICAL_WRITE');
  const insert = events.findIndex(sql => /INSERT INTO file_objects/.test(sql));
  const commit = events.findIndex((sql, index) => sql === 'COMMIT' && index > insert);
  assert.ok(begin >= 0 && intent > begin && intentCommit > intent && lock > intentCommit && physical > lock && insert > physical && commit > insert);
  assert.equal((await db.query('SELECT count(*)::int n FROM file_objects')).rows[0].n, 1);
  assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state, 'linked');
});

test('uncertain physical write persists its intent and blocks reuse of its key', async () => {
  writeFailure = true;
  await assert.rejects(upload(), /QA uncertain storage result/);
  assert.equal(stored, 1);
  assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state, 'pending');
  assert.equal((await db.query('SELECT count(*)::int n FROM file_objects')).rows[0].n, 0);
  writeFailure = false;
  await assert.rejects(upload(), { status: 409, code: 'FILE_UPLOAD_RECONCILIATION_REQUIRED' });
  assert.equal(stored, 1, 'retry must not issue another physical write');
  assert.deepEqual((await db.query('SELECT state FROM file_upload_intents')).rows.map(row => row.state), ['pending']);
  assert.equal((await upload('different QA content')).statusCode, 201);
});

test('metadata rollback after a physical write leaves durable pending evidence', async () => {
  failFileInsert = true;
  await assert.rejects(upload(), /QA insert failure/);
  assert.equal(stored, 1);
  assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state, 'pending');
  assert.equal((await db.query('SELECT count(*)::int n FROM file_objects')).rows[0].n, 0);
});

test('competing pending intents allow only one admission and permit retry after completion', async () => {
  const key = `tenants/${TENANT}/objects/QA-concurrent`, namespace = '/qa-disposable';
  const insert = `INSERT INTO file_upload_intents(id,tenant_id,storage_provider,storage_namespace,storage_key)
    VALUES($1,$2,'local',$3,$4)
    ON CONFLICT (tenant_id,storage_provider,storage_namespace,storage_key) WHERE state='pending'
    DO NOTHING RETURNING id`;
  const results = await Promise.all([
    db.query(insert, [crypto.randomUUID(), TENANT, namespace, key]),
    db.query(insert, [crypto.randomUUID(), TENANT, namespace, key]),
  ]);
  assert.deepEqual(results.map(result => result.rows.length).sort(), [0, 1]);
  await db.query("UPDATE file_upload_intents SET state='linked' WHERE tenant_id=$1", [TENANT]);
  assert.equal((await db.query(insert, [crypto.randomUUID(), TENANT, namespace, key])).rows.length, 1);
});

test('a subsequent upload of the same completed content reuses the file normally', async () => {
  const first = await upload();
  const second = await upload();
  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.id, first.body.id);
  assert.equal(second.body.deduplicated, true);
  assert.equal(stored, 1);
  assert.deepEqual((await db.query('SELECT state FROM file_upload_intents ORDER BY created_at')).rows.map(row => row.state), ['linked', 'linked']);
});

test('deduplicated uploads also check active company state and avoid physical writes', async () => {
  const sha = crypto.createHash('sha256').update(Buffer.from('QA fixture')).digest('hex');
  await db.query(`INSERT INTO file_objects(id,tenant_id,storage_key,original_name,content_type,byte_size,malware_status)
    VALUES(gen_random_uuid(),$1,$2,'QA.pdf','application/pdf',10,'clean')`, [TENANT, `tenants/${TENANT}/objects/${sha}`]);
  const res = await upload();
  assert.equal(res.statusCode, 200); assert.equal(res.body.deduplicated, true); assert.equal(stored, 0);
  assert.ok(events.some(sql => /FROM tenants.*FOR SHARE/.test(sql)));
});
