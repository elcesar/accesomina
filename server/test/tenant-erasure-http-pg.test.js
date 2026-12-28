import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';

const qaUrl = process.env.ERASURE_QA_DATABASE_URL;
if (qaUrl) {
  const url = new URL(qaUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/nexo_erasure_qa') {
    throw new Error('Requires local disposable nexo_erasure_qa database');
  }
  process.env.DATABASE_URL = qaUrl;
}
process.env.DATABASE_URL ||= 'postgres://qa:qa@127.0.0.1:5432/nexo_erasure_qa';
const { pool } = await import('../db.js');
const { authenticate, requireCsrf, requireMfa, cookieName, errorHandler } = await import('../middleware.js');
const { tenantsRouter } = await import('../routes/tenants.js');
after(async () => { await pool.end(); });

test('HTTP sessions enforce role and CSRF while the safety hold prevents all erasures', { skip: !qaUrl, timeout: 30000 }, async () => {
  const platform = crypto.randomUUID(), other = crypto.randomUUID(), target = crypto.randomUUID();
  const globalUser = crypto.randomUUID(), clientUser = crypto.randomUUID();
  const globalToken = `qa-global-${crypto.randomUUID()}`, clientToken = `qa-client-${crypto.randomUUID()}`;
  const csrf = 'synthetic-qa-erasure-csrf', rut = '99.999.999-9';
  await pool.query(`INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES
    ($1,$4,'Plataforma ficticia','qa-platform','qa@example.test','active',true),
    ($2,$5,'Empresa ficticia intacta','qa-other','qa@example.test','active',false),
    ($3,$6,'Empresa ficticia desechable',$7,'qa@example.test','suspended',false)`,
  [platform, other, target, `qa-${platform}`, `qa-${other}`, `qa-${target}`, rut]);
  await pool.query(`INSERT INTO app_users(id,tenant_id,email,full_name,role,active) VALUES
    ($1,$2,$3,'Administrador QA','domian_admin',true),
    ($4,$5,$6,'Administrador de empresa QA','client_admin',true)`,
  [globalUser, platform, `${globalUser}@example.test`, clientUser, other, `${clientUser}@example.test`]);
  for (const [tenant, user, token] of [[platform, globalUser, globalToken], [other, clientUser, clientToken]]) {
    await pool.query(`INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified)
      VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)`,
    [crypto.randomUUID(), tenant, user, crypto.createHash('sha256').update(token).digest('hex'), csrf]);
  }
  const app = express();
  app.use(express.json()); app.use(cookieParser());
  app.use(authenticate, requireCsrf, requireMfa);
  app.use('/api/tenants', tenantsRouter); app.use(errorHandler);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const send = async (id, token, { confirmation = `ELIMINAR ${rut}`, useCsrf = true, attemptUnpause = false } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.cookie = `${cookieName()}=${token}`;
    if (useCsrf) headers['x-csrf-token'] = csrf;
    if (attemptUnpause) headers['x-erasure-unpause'] = 'true';
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/tenants/${id}/data${attemptUnpause ? '?unpause=true' : ''}`, {
      method: 'DELETE', headers, body: JSON.stringify({ reasonCode: 'cuenta_prueba', confirmation, ...(attemptUnpause ? { unpause: true, testCapability: 'untrusted-override' } : {}) }),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await send(target, null)).status, 401);
    assert.equal((await send(target, clientToken)).status, 403);
    assert.equal((await send(target, globalToken, { useCsrf: false })).status, 403);
    // During the hold no company reaches the legacy confirmation checks.
    assert.equal((await send(target, globalToken, { confirmation: 'ELIMINAR OTRA' })).status, 423);
    assert.equal((await send(other, globalToken)).status, 423);
    assert.equal((await pool.query('SELECT count(*)::int n FROM tenants WHERE id=$1', [target])).rows[0].n, 1);
    const result = await send(target, globalToken, { attemptUnpause: true });
    assert.equal(result.status, 423, JSON.stringify(result));
    assert.equal(result.body.error, 'TENANT_ERASURE_SAFETY_HOLD');
    assert.equal((await pool.query('SELECT count(*)::int n FROM tenants WHERE id=$1', [target])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::int n FROM tenants WHERE id=$1', [other])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::int n FROM tenant_erasure_log WHERE requested_by=$1', [globalUser])).rows[0].n, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
