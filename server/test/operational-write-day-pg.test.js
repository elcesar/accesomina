import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { assignmentWriteDay } from '../operational-write-day.js';

const dbUrl = process.env.ACCREDITATION_QA_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/nexo_accreditation_qa') {
    throw new Error('Requires disposable local nexo_accreditation_qa database');
  }
}

test('tenant lock serializes zone updates and assignment validation even without settings', { skip: !dbUrl, timeout: 15000 }, async () => {
  const pool = new pg.Pool({ connectionString: dbUrl });
  const a = await pool.connect(), b = await pool.connect();
  const id = crypto.randomUUID(), missingId = crypto.randomUUID();
  const clock = () => new Date('2026-12-31T15:30:00Z');
  try {
    for (const tenant of [id, missingId]) {
      await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa ficticia QA',$3,'qa@example.test','active',false,false)", [tenant, `qa-${tenant}`, `synthetic-${tenant}`]);
    }
    await pool.query('INSERT INTO tenant_settings(tenant_id,catalogs) VALUES($1,$2::jsonb)', [id, JSON.stringify({ operationalTimeZone:'America/Santiago' })]);

    await a.query('BEGIN');
    await a.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [id]);
    await a.query('UPDATE tenant_settings SET catalogs=$2::jsonb WHERE tenant_id=$1', [id, JSON.stringify({ operationalTimeZone:'Asia/Tokyo' })]);
    await b.query('BEGIN');
    await b.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(b.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [id]), error => error.code === '55P03');
    await b.query('ROLLBACK');
    await a.query('COMMIT');

    await b.query('BEGIN');
    await b.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [id]);
    assert.equal(await assignmentWriteDay(b, id, { clock }), '2027-01-01');
    await a.query('BEGIN');
    await a.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(a.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [id]), error => error.code === '55P03');
    await a.query('ROLLBACK');
    await b.query('COMMIT');

    await b.query('BEGIN');
    await b.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [missingId]);
    assert.equal(await assignmentWriteDay(b, missingId, { clock }), '2026-12-31');
    await a.query('BEGIN');
    await a.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(a.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [missingId]), error => error.code === '55P03');
    await a.query('ROLLBACK');
    await b.query('COMMIT');
    await a.query('BEGIN');
    await a.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [missingId]);
    await a.query('INSERT INTO tenant_settings(tenant_id,catalogs) VALUES($1,$2::jsonb)', [missingId, JSON.stringify({ operationalTimeZone:'Asia/Tokyo' })]);
    await a.query('COMMIT');
    await b.query('BEGIN');
    await b.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [missingId]);
    assert.equal(await assignmentWriteDay(b, missingId, { clock }), '2027-01-01');
    await b.query('COMMIT');
  } finally {
    a.release(); b.release(); await pool.end();
  }
});
