import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';

test('real HTTP uploads retain the selected name, bytes and independent lifetime per person', async t => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const db = new PGlite();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-evidence-qa-'));
  process.env.LOCAL_UPLOAD_DIR = dir;
  process.env.FILE_STORAGE = 'local';
  process.env.VIRUS_SCAN_API_URL = '';
  const { pool } = await import('../db.js');
  const { filesRouter } = await import('../routes/files.js');
  const originalConnect = pool.connect;
  await db.exec(`CREATE TABLE tenants(id uuid PRIMARY KEY,status text);
    CREATE TABLE file_objects(id uuid PRIMARY KEY,tenant_id uuid,uploaded_by uuid,entity_type text,entity_id text,
      original_name text,content_type text,byte_size bigint,storage_provider text,storage_key text UNIQUE,
      sha256 text,malware_status text,deleted_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE audit_log(tenant_id uuid,user_id uuid,entity_type text,entity_id uuid,action text,old_value jsonb,new_value jsonb);`);
  await db.query("INSERT INTO tenants VALUES($1,'active')", [tenantId]);
  pool.connect = async () => ({ query: (sql, args) => db.query(sql, args), release() {} });
  const app = express();
  app.use((req, res, next) => { req.auth = { tenantId, userId, role: 'client_admin' }; next(); });
  app.use('/api/files', filesRouter);
  const listener = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
  t.after(async () => {
    await new Promise(resolve => listener.close(resolve));
    pool.connect = originalConnect;
    await db.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${listener.address().port}/api/files`;
  async function upload(name, contents, person) {
    const data = new FormData();
    data.append('file', new Blob([contents], { type: 'application/pdf' }), name);
    data.append('entityType', 'worker_document');
    data.append('entityId', person);
    const response = await fetch(base, { method: 'POST', body: data });
    assert.equal(response.status, 201, await response.clone().text());
    return response.json();
  }
  const first = await upload('primero.pdf', 'contenido identico QA', 'persona-uno');
  const second = await upload('segundo.pdf', 'contenido identico QA', 'persona-dos');
  const third = await upload('tercero.pdf', 'contenido distinto QA', 'persona-dos');
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
  assert.deepEqual([first.original_name, second.original_name, third.original_name], ['primero.pdf', 'segundo.pdf', 'tercero.pdf']);
  for (const [item, contents] of [[first, 'contenido identico QA'], [second, 'contenido identico QA'], [third, 'contenido distinto QA']]) {
    const result = await fetch(`${base}/${item.id}`);
    assert.equal(result.status, 200);
    assert.equal(await result.text(), contents);
  }
  assert.equal((await fetch(`${base}/${first.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}/${first.id}`)).status, 404);
  const stillAvailable = await fetch(`${base}/${second.id}`);
  assert.equal(stillAvailable.status, 200);
  assert.equal(await stillAvailable.text(), 'contenido identico QA');
});
