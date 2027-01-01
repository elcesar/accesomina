import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { createTenantErasureService, createUnsafeErasureServiceForIsolatedTestsOnly, tenantErasureService } from '../tenant-erasure-service.js';

// Both tenants, all documents, the database and object storage are synthetic.
const TARGET = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PLATFORM = '33333333-3333-4333-8333-333333333333';
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORKER_A = '44444444-4444-4444-8444-444444444444';
const WORKER_B = '55555555-5555-4555-8555-555555555555';
const realUrl = process.env.ERASURE_RLS_QA_DATABASE_URL;
let database;

function assertDisposable(url) {
  const parsed = new URL(url);
  if (process.env.CI !== 'true' || !['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || parsed.pathname !== '/nexo_erasure_rls_qa') {
    throw new Error('Only the disposable CI database nexo_erasure_rls_qa on localhost may be used');
  }
}

before(async () => {
  if (realUrl) {
    assertDisposable(realUrl);
    const client = new pg.Client({ connectionString: realUrl });
    await client.connect();
    database = { query: (...args) => client.query(...args), exec: sql => client.query(sql), close: () => client.end() };
  } else database = new PGlite();

  for (const file of (await fs.readdir('database/postgres')).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    const sql = (await fs.readFile(path.join('database/postgres', file), 'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g, '');
    await database.exec(sql);
  }
  await database.exec(`CREATE ROLE nexo_erasure_qa_restricted NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO nexo_erasure_qa_restricted;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO nexo_erasure_qa_restricted;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO nexo_erasure_qa_restricted;`);
});

beforeEach(async () => {
  await database.exec('TRUNCATE tenants CASCADE; TRUNCATE tenant_erasure_log,tenant_erasure_objects;');
  await database.query(`INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES
    ($1,'qa-target','Empresa ficticia objetivo','13.848.379-7','qa-target@example.test','suspended',false),
    ($2,'qa-other','Empresa ficticia de control','76.100.001-2','qa-other@example.test','active',false),
    ($3,'qa-platform','Plataforma ficticia','76.123.456-7','qa-platform@example.test','active',true)`, [TARGET, OTHER, PLATFORM]);
  await database.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa-global@example.test','QA global','domian_admin')", [ACTOR, PLATFORM]);
  await database.query("INSERT INTO workers(id,tenant_id,full_name,rut) VALUES($1,$2,'QA A','11.111.111-1'),($3,$4,'QA B','22.222.222-2')", [WORKER_A, TARGET, WORKER_B, OTHER]);
});

after(async () => { await database?.close(); });

for (const [description, keyOwner] of [['la otra empresa', OTHER], ['la empresa eliminada', TARGET]]) {
  test(`la barrera temporal conserva archivos compartidos bajo prefijo de ${description} con RLS restringido`, async () => {
    const key = `tenants/${keyOwner}/objects/archivo-ficticio`;
    await database.query("INSERT INTO worker_documents(tenant_id,worker_id,document_type,document_name,s3_key) VALUES($1,$2,'qa','QA A',$5),($3,$4,'qa','QA B',$5)", [TARGET, WORKER_A, OTHER, WORKER_B, key]);
    const objects = new Map([[key, 'contenido exclusivamente ficticio']]);
    const removed = [];
    await database.exec('SET ROLE nexo_erasure_qa_restricted');
    try {
      await database.query("SELECT set_config('app.current_tenant_id',$1,false)", [TARGET]);
      const visible = (await database.query('SELECT tenant_id FROM worker_documents WHERE s3_key=$1', [key])).rows;
      assert.equal(visible.length, 1, 'el rol restringido solo debe observar su propia referencia');
      assert.equal(visible[0].tenant_id, TARGET);
      const service = createTenantErasureService({
        connect: async () => ({ query: (...args) => database.query(...args), release() {} }),
        runQuery: (...args) => database.query(...args),
        eraseFiles: async files => { for (const file of files) { removed.push(file.storage_key); objects.delete(file.storage_key); } },
      });
      await assert.rejects(
        () => service.erase({ tenantId: TARGET, actorId: ACTOR, reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 13.848.379-7' }),
        { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 },
      );
    } finally {
      await database.exec('RESET ROLE');
    }
    const neighbor = (await database.query('SELECT tenant_id FROM worker_documents WHERE tenant_id=$1 AND s3_key=$2', [OTHER, key])).rows;
    assert.equal(neighbor.length, 1, 'la otra empresa conserva su referencia');
    assert.equal(objects.has(key), true, 'no debe eliminarse el objeto compartido en almacenamiento simulado');
    assert.deepEqual(removed, []);
    assert.equal((await database.query('SELECT id FROM tenants WHERE id=$1', [TARGET])).rows.length, 1, 'la barrera tampoco debe eliminar la empresa');
  });
}

test('la barrera impide eliminación y reintento antes de tocar la base o el almacenamiento', async () => {
  const calls = [];
  const service = createTenantErasureService({
    connect: async () => { calls.push('connect'); throw new Error('la base no debe tocarse'); },
    runQuery: async () => { calls.push('query'); throw new Error('la base no debe tocarse'); },
    eraseFiles: async () => { calls.push('storage'); throw new Error('el almacenamiento no debe tocarse'); },
  });
  await assert.rejects(() => service.erase({ tenantId: TARGET, actorId: ACTOR, reasonCode: 'cuenta_prueba', confirmation: 'ELIMINAR 13.848.379-7' }), { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 });
  await assert.rejects(() => service.cleanup('a'.repeat(64)), { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 });
  assert.deepEqual(calls, []);
});

test('la consulta administrativa de pendientes permanece disponible durante la pausa', async () => {
  const rows = [{ erasureId: 'a'.repeat(64), filesPending: 1 }];
  const service = createTenantErasureService({ runQuery: async () => ({ rows }) });
  assert.deepEqual(await service.listPending(), rows);
});

test('la herramienta de pruebas históricas no funciona fuera del entorno de test ni sin dependencias explícitas', async () => {
  const previous = process.env.NODE_ENV;
  const previousRunner = process.env.NODE_TEST_CONTEXT;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => createUnsafeErasureServiceForIsolatedTestsOnly({ connect: async () => {}, runQuery: async () => {}, eraseFiles: async () => {} }), /isolated test dependencies/);
    process.env.NODE_ENV = 'test';
    delete process.env.NODE_TEST_CONTEXT;
    assert.throws(() => createUnsafeErasureServiceForIsolatedTestsOnly({ connect: async () => {}, runQuery: async () => {}, eraseFiles: async () => {} }), /isolated test dependencies/);
    process.env.NODE_TEST_CONTEXT = 'not-a-test-runner';
    assert.throws(() => createUnsafeErasureServiceForIsolatedTestsOnly({ connect: async () => {}, runQuery: async () => {}, eraseFiles: async () => {} }), /isolated test dependencies/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    if (previousRunner === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = previousRunner;
  }
  assert.throws(() => createUnsafeErasureServiceForIsolatedTestsOnly({}), /isolated test dependencies/);
  const service = createTenantErasureService({}, 'untrusted-override');
  await assert.rejects(() => service.cleanup('a'.repeat(64)), { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 });
  // The route singleton is still paused even when both test environment
  // variables are present; test-only access is never inferred from them.
  await assert.rejects(() => tenantErasureService.cleanup('a'.repeat(64)), { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 });
  await assert.rejects(() => tenantErasureService.erase({ tenantId: TARGET }), { code: 'TENANT_ERASURE_SAFETY_HOLD', status: 423 });
});

test.todo('permitir una eliminación completa y verificable una vez que existan titularidad, reconciliación y recuperación seguras');
