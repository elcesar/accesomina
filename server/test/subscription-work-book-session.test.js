import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';

// This test may only touch the disposable database created by the QA workflow.
const enabled = process.env.SUBSCRIPTION_POSTGRES_TESTS === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL || '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/subscription_qa') {
    throw new Error('Requires a local disposable subscription_qa database');
  }
}
const { pool } = await import('../db.js');
const { authenticate, requireCsrf, requireMfa, cookieName, errorHandler } = await import('../middleware.js');
const { subscriptionAccess } = await import('../subscription-access.js');
const { workBooksRouter } = await import('../routes/work-books.js');
after(async () => { await pool.end(); });

test('Libro de Obra: active sessions enforce company and individual permissions before each request', { skip: !enabled, timeout: 30000 }, async () => {
  const companyA = crypto.randomUUID(), companyB = crypto.randomUUID();
  const csrf = `qa-${crypto.randomUUID()}`;
  const tokens = {};
  const users = {};
  const dbName = (await pool.query('SELECT current_database() AS name')).rows[0].name;
  assert.equal(dbName, 'subscription_qa');
  for (const id of [companyA, companyB]) {
    await pool.query(`INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,subscription_managed,subscription_services)
      VALUES($1,$2,'Empresa ficticia QA',$3,'qa@example.test','active',false,$4::jsonb)`, [id, `qa-${id}`, `qa-${id}`, JSON.stringify({ libroObra: { enabled: true, reference: 'Contrato QA' } })]);
  }
  await pool.query(`INSERT INTO tenant_settings(tenant_id,modules) VALUES($1,$3::jsonb),($2,$4::jsonb)
    ON CONFLICT(tenant_id) DO UPDATE SET modules=EXCLUDED.modules`,
  [companyA, companyB, JSON.stringify({ libroObra: false }), JSON.stringify({ libroObra: true })]);
  for (const [name, company, role] of [
    ['adminA', companyA, 'client_admin'], ['readerA', companyA, 'consulta'],
    ['hrA', companyA, 'rrhh'], ['safetyA', companyA, 'prevencion'], ['accreditationA', companyA, 'acreditacion'], ['supportA', companyA, 'domian_admin'],
    ['adminB', companyB, 'client_admin'],
  ]) {
    const userId = crypto.randomUUID(), token = `qa-${crypto.randomUUID()}`;
    users[name] = userId; tokens[name] = token;
    await pool.query(`INSERT INTO app_users(id,tenant_id,email,full_name,role,active,permissions)
      VALUES($1,$2,$3,'Usuario ficticio QA',$4,true,$5::jsonb)`,
    [userId, company, `${userId}@example.test`, role, JSON.stringify({ modules: { libroObra: true } })]);
    await pool.query(`INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified)
      VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)`,
    [crypto.randomUUID(), company, userId, crypto.createHash('sha256').update(token).digest('hex'), csrf]);
  }
  const app = express();
  app.use(express.json()); app.use(cookieParser()); app.use(authenticate, requireCsrf, requireMfa);
  app.use('/api', subscriptionAccess()); app.use('/api/work-books', workBooksRouter); app.use(errorHandler);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const send = async (name, method = 'GET') => {
    const headers = { 'content-type': 'application/json' };
    if (name) headers.cookie = `${cookieName()}=${tokens[name]}`;
    if (method !== 'GET') headers['x-csrf-token'] = csrf;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/work-books/entries`, {
      method, headers, ...(method === 'GET' ? {} : { body: '{}' }),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await send(null)).status, 401);
    for (const name of ['adminA', 'readerA']) {
      const blocked = await send(name);
      assert.equal(blocked.status, 403, name);
      assert.equal(blocked.body.error, 'MODULE_PERMISSION_DENIED');
    }
    const blockedWrite = await send('adminA', 'POST');
    assert.equal(blockedWrite.status, 403);
    assert.equal(blockedWrite.body.error, 'MODULE_PERMISSION_DENIED');
    assert.equal((await send('adminB')).status, 200, 'la configuración de una empresa no afecta a otra');
    assert.equal((await send('supportA')).status, 200, 'la excepción de soporte respeta la política actual');

    await pool.query("UPDATE tenant_settings SET modules=$2::jsonb WHERE tenant_id=$1", [companyA, JSON.stringify({ libroObra: true })]);
    assert.equal((await send('adminA')).status, 200, 'la sesión existente ve la nueva configuración');
    assert.equal((await send('readerA')).status, 200);
    const readerWrite = await send('readerA', 'POST');
    assert.equal(readerWrite.status, 403);
    assert.equal(readerWrite.body.error, 'PERMISSION_DENIED');
    for (const name of ['hrA', 'safetyA', 'accreditationA']) {
      assert.equal((await send(name)).status, 200, `${name} con permiso explícito`);
      await pool.query('UPDATE app_users SET permissions=$2::jsonb WHERE id=$1', [users[name], JSON.stringify({ modules: {} })]);
      assert.equal((await send(name)).status, 403, `${name} sin permiso explícito`);
      await pool.query('UPDATE app_users SET permissions=$2::jsonb WHERE id=$1', [users[name], JSON.stringify({ modules: { libroObra: false } })]);
      assert.equal((await send(name)).status, 403, `${name} con denegación explícita`);
      await pool.query('UPDATE app_users SET permissions=$2::jsonb WHERE id=$1', [users[name], JSON.stringify({ modules: { libroObra: true } })]);
      assert.equal((await send(name)).status, 200, `${name} recupera acceso sólo al concederlo`);
    }
    await pool.query('UPDATE tenants SET subscription_services=$2::jsonb WHERE id=$1', [companyA, JSON.stringify({ libroObra: { enabled: true } })]);
    for (const name of ['hrA', 'safetyA', 'accreditationA']) assert.equal((await send(name)).status, 403, `${name} requiere referencia de contratación`);
    assert.equal((await send('readerA')).status, 200, 'Consulta conserva el régimen histórico');
    await pool.query("UPDATE tenants SET subscription_services='{}'::jsonb WHERE id=$1", [companyA]);
    for (const name of ['hrA', 'safetyA', 'accreditationA']) assert.equal((await send(name)).status, 403, `${name} requiere contratación incluso en empresa legacy`);
    assert.equal((await send('adminB')).status, 200, 'la baja de una licencia no afecta otra empresa');
    await pool.query('UPDATE app_users SET permissions=$2::jsonb WHERE id=$1', [users.readerA, JSON.stringify({ modules: { libroObra: false } })]);
    const deniedPerson = await send('readerA');
    assert.equal(deniedPerson.status, 403, 'la restricción individual se aplica sin nueva sesión');
    assert.equal(deniedPerson.body.error, 'MODULE_PERMISSION_DENIED');
    assert.equal((await send('adminB')).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
