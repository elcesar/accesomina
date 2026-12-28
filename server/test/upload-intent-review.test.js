import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';

// The only database in these tests is PGlite memory; no filesystem or S3
// object is read or changed. The default pg pool points to a closed local port.
process.env.DATABASE_URL = 'postgres://qa:qa@127.0.0.1:1/nexo_upload_intent_review_qa';
const { pool } = await import('../db.js');
const { createUploadIntentReview } = await import('../upload-intent-review.js');
const { createUploadIntentReviewRouter } = await import('../routes/upload-intent-review.js');
const { tenantsRouter } = await import('../routes/tenants.js');
const { errorHandler } = await import('../middleware.js');
after(async () => { await pool.end(); });

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const P2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const P3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const P4 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const P5 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
const admin = { role: 'domian_admin' };
const hold = { state: 'pending', storage_provider: 's3', storage_namespace: 'private-bucket', storage_key: 'private-object-key' };

async function fixture() {
  const db = new PGlite();
  await db.exec(await fs.readFile('database/postgres/034_file_upload_intents.sql', 'utf8'));
  for (const [id, tenant, state, day] of [[P1, A, 'pending', '2026-01-01'], [P2, A, 'pending', '2026-01-02'], [P3, B, 'pending', '2026-01-03'], [P4, A, 'linked', '2026-01-04'], [P5, A, 'pending', '2026-01-02']]) {
    await db.query(`INSERT INTO file_upload_intents (id, tenant_id, storage_provider, storage_namespace, storage_key, state, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, tenant, hold.storage_provider, hold.storage_namespace, `${hold.storage_key}-${id}`, state, day]);
  }
  await db.exec(`CREATE ROLE qa_upload_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT SELECT ON file_upload_intents TO qa_upload_reader;`);
  const tenantQuery = async (tenantId, fn) => {
    await db.exec('BEGIN');
    try {
      await db.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenantId]);
      await db.exec('SET LOCAL ROLE qa_upload_reader');
      const readOnlyClient = { query(sql, params) {
        assert.match(sql, /^\s*WITH\b/i);
        assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/i);
        return db.query(sql, params);
      } };
      const result = await fn(readOnlyClient);
      await db.exec('COMMIT');
      return result;
    } catch (error) { await db.exec('ROLLBACK'); throw error; }
  };
  return { db, list: createUploadIntentReview({ tenantQuery }) };
}

test('global administrator can inspect one tenant, with RLS and without object keys', async () => {
  const { db, list } = await fixture();
  try {
    const first = await list({ actor: admin, tenantId: A, limit: 1 });
    assert.deepEqual(first.items.map(row => row.id), [P5]);
    assert.equal(first.nextCursor, P5);
    assert.equal(first.hasMore, true);
    assert.equal(first.inventoryComplete, false);
    assert.equal(first.requiresReview, true);
    assert.doesNotMatch(JSON.stringify(first), /private-bucket|private-object-key|storage_key|storage_namespace/);
    const second = await list({ actor: admin, tenantId: A, cursor: first.nextCursor, limit: 1 });
    assert.deepEqual(second.items.map(row => row.id), [P2]);
    assert.equal(second.nextCursor, P2);
    const third = await list({ actor: admin, tenantId: A, cursor: second.nextCursor, limit: 1 });
    assert.deepEqual(third.items.map(row => row.id), [P1]);
    assert.equal(third.nextCursor, null);
    const pair = await list({ actor: admin, tenantId: A, limit: 2 });
    assert.deepEqual(pair.items.map(row => row.id), [P5, P2]);
    assert.equal(pair.nextCursor, P2);
    assert.deepEqual((await list({ actor: admin, tenantId: A, cursor: pair.nextCursor, limit: 2 })).items.map(row => row.id), [P1]);
    const other = await list({ actor: admin, tenantId: B });
    assert.deepEqual(other.items.map(row => row.id), [P3]);
    assert.equal(other.inventoryComplete, false);
    const empty = await list({ actor: admin, tenantId: '33333333-3333-4333-8333-333333333333' });
    assert.deepEqual(empty.items, []);
    assert.equal(empty.inventoryComplete, false);
    const stringLimit = await list({ actor: admin, tenantId: A, limit: '25' });
    assert.equal(stringLimit.items.length, 3);
    await assert.rejects(() => list({ actor: admin, tenantId: A, cursor: P3 }), { status: 400, code: 'INVALID_UPLOAD_INTENT_CURSOR' });
    await assert.rejects(() => list({ actor: admin, tenantId: A, cursor: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }), { status: 400, code: 'INVALID_UPLOAD_INTENT_CURSOR' });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM file_upload_intents WHERE state=$1', ['pending'])).rows[0].n, 4);
  } finally { await db.close(); }
});

test('role and input validation fail before any database access', async () => {
  let calls = 0;
  const list = createUploadIntentReview({ tenantQuery: async () => { calls++; throw new Error('unexpected query'); } });
  for (const actor of [undefined, { role: 'client_admin' }, { role: 'rrhh' }, { role: 'consulta' }]) {
    await assert.rejects(() => list({ actor, tenantId: A }), { status: 403, code: 'PERMISSION_DENIED' });
  }
  for (const value of ['invalid', "' OR true --", '', null]) {
    await assert.rejects(() => list({ actor: admin, tenantId: value }), { status: 400, code: 'INVALID_TENANT_ID' });
  }
  await assert.rejects(() => list({ actor: admin, tenantId: A, cursor: 'invalid' }), { status: 400, code: 'INVALID_UPLOAD_INTENT_CURSOR' });
  for (const limit of [0, 101, '1.5', '-1', '\\d', [], {}, '']) {
    await assert.rejects(() => list({ actor: admin, tenantId: A, limit }), { status: 400, code: 'INVALID_UPLOAD_INTENT_LIMIT' });
  }
  assert.equal(calls, 0);
});

test('review router authorizes only global admins and returns private no-store results', async () => {
  let calls = 0;
  const router = createUploadIntentReviewRouter({ list: async input => { calls++; return { input }; } });
  const guard = router.stack[0].handle;
  const handler = router.stack[1].route.stack[0].handle;
  function response() { return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; }, set(k,v) { this[k] = v; return this; } }; }
  const denied = response();
  guard({ auth: { role: 'client_admin' } }, denied, () => { throw new Error('must not authorize'); });
  assert.equal(denied.statusCode, 403);
  assert.equal(calls, 0);
  const req = { auth: admin, params: { tenantId: A }, query: { limit: '1' } }, res = response();
  let allowed = false;
  guard(req, res, () => { allowed = true; });
  assert.equal(allowed, true);
  await handler(req, res);
  assert.equal(calls, 1);
  assert.equal(res['Cache-Control'], 'private, no-store');
  assert.equal(res.body.input.tenantId, A);
});

// Exercise the actual mounted Express router on a fake in-memory socket. This
// does not bind a port, contact a network or create real database records.
async function inMemoryRequest(app, { role, tenantId }) {
  const chunks = [];
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); },
  });
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = `/api/tenants/${tenantId}/upload-intents?limit=25`;
  req.auth = role ? { role } : undefined;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  const finished = new Promise((resolve, reject) => {
    res.once('finish', resolve);
    res.once('error', reject);
  });
  app.handle(req, res);
  await finished;
  const raw = Buffer.concat(chunks).toString('utf8');
  const body = raw.slice(raw.indexOf('\r\n\r\n') + 4);
  socket.destroy();
  return { status: res.statusCode, cacheControl: res.getHeader('Cache-Control'), body: JSON.parse(body) };
}

test('actual tenants router scopes mounted review by tenant and role', async t => {
  const { db } = await fixture();
  t.mock.method(pool, 'connect', async () => ({
    async query(sql, params) {
      if (sql === 'BEGIN') {
        await db.exec('BEGIN');
        await db.exec('SET LOCAL ROLE qa_upload_reader');
        return { rows: [] };
      }
      return db.query(sql, params);
    },
    release() {},
  }));
  const app = express();
  app.use('/api/tenants', tenantsRouter);
  app.use(errorHandler);
  try {
    const a = await inMemoryRequest(app, { role: 'domian_admin', tenantId: A });
    assert.equal(a.status, 200);
    assert.equal(a.cacheControl, 'private, no-store');
    assert.deepEqual(a.body.items.map(item => item.id), [P5, P2, P1]);
    assert.equal(a.body.inventoryComplete, false);
    assert.doesNotMatch(JSON.stringify(a.body), /private-bucket|private-object-key|storage_key|storage_namespace/);
    const b = await inMemoryRequest(app, { role: 'domian_admin', tenantId: B });
    assert.equal(b.status, 200);
    assert.deepEqual(b.body.items.map(item => item.id), [P3]);
    for (const role of [undefined, 'client_admin', 'rrhh', 'consulta']) {
      const denied = await inMemoryRequest(app, { role, tenantId: A });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error, 'PERMISSION_DENIED');
    }
    const invalid = await inMemoryRequest(app, { role: 'domian_admin', tenantId: 'invalid' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, 'INVALID_TENANT_ID');
  } finally { await db.close(); }
});
