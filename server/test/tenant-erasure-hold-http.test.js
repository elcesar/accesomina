import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// No authentication, database or external storage is used: the roles and
// company identifiers in this HTTP harness are synthetic.
process.env.DATABASE_URL ||= 'postgres://qa:qa@127.0.0.1:5432/unused';
const { pool } = await import('../db.js');
const { tenantsRouter } = await import('../routes/tenants.js');
const { errorHandler } = await import('../middleware.js');
after(async () => { await pool.end(); });

test('HTTP reports the temporary hold and still rejects company roles', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.auth = { role: req.get('x-qa-role'), tenantId: 'synthetic-tenant', userId: 'synthetic-user' }; next(); });
  app.use('/api/tenants', tenantsRouter); app.use(errorHandler);
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  const base = `http://127.0.0.1:${server.address().port}/api/tenants`;
  try {
    const call = async (path, method, role) => {
      // Neither query, header nor request body may supply the private test
      // capability or turn the safety hold off.
      const response = await fetch(`${base}${path}?unpause=true`, {
        method,
        headers: { 'content-type': 'application/json', 'x-qa-role': role, 'x-erasure-unpause': 'true' },
        body: JSON.stringify({ unpause: true, testCapability: 'untrusted-override' }),
      });
      return { status: response.status, body: await response.json() };
    };
    for (const [path, method] of [['/00000000-0000-4000-8000-000000000000/data', 'DELETE'], [`/erasure-cleanup/${'a'.repeat(64)}`, 'POST']]) {
      const admin = await call(path, method, 'domian_admin');
      assert.equal(admin.status, 423);
      assert.equal(admin.body.error, 'TENANT_ERASURE_SAFETY_HOLD');
      assert.match(admin.body.message, /temporalmente suspendidas/);
      assert.equal((await call(path, method, 'client_admin')).status, 403);
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
