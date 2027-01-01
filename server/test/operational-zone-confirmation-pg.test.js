import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';

// This test is intentionally limited to the disposable GitHub Actions service.
const dbUrl=process.env.ACCREDITATION_QA_DATABASE_URL;
const allowed=process.env.CI==='true' && process.env.ZONE_QA_ISOLATED_CI==='1';
if (allowed) {
  const url=new URL(dbUrl);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.pathname!=='/nexo_accreditation_qa') throw new Error('Expected disposable CI PostgreSQL only');
}

test('confirmation storage applies tenant RLS and transactional rollback', {skip:!allowed,timeout:15000}, async()=>{
  const pool=new pg.Pool({connectionString:dbUrl}),client=await pool.connect();
  const a=crypto.randomUUID(),b=crypto.randomUUID(),role=`zone_qa_${crypto.randomBytes(6).toString('hex')}`;
  try {
    for(const id of [a,b]) await client.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa ficticia QA',$3,'qa@example.test','active',false,false)",[id,`qa-${id}`,`synthetic-${id}`]);
    await client.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON tenant_operational_zone_confirmation TO ${role}`);
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[a]);
    await client.query('INSERT INTO tenant_operational_zone_confirmation(tenant_id,zone) VALUES($1,$2)',[a,'Asia/Tokyo']);
    await client.query('COMMIT');
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[b]);
    assert.equal((await client.query('SELECT zone FROM tenant_operational_zone_confirmation WHERE tenant_id=$1',[a])).rows.length,0);
    await assert.rejects(client.query('UPDATE tenant_operational_zone_confirmation SET zone=$1 WHERE tenant_id=$2 RETURNING tenant_id',['America/Santiago',a]).then(result=>{if(!result.rows.length)throw Object.assign(new Error('hidden'),{code:'HIDDEN'});}),{code:'HIDDEN'});
    await assert.rejects(client.query('INSERT INTO tenant_operational_zone_confirmation(tenant_id,zone) VALUES($1,$2)',[a,'America/Santiago']),{code:'42501'});
    await client.query('ROLLBACK');
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[a]);
    await client.query('UPDATE tenant_operational_zone_confirmation SET zone=$1 WHERE tenant_id=$2',['America/Santiago',a]);
    await client.query('ROLLBACK');
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[a]);
    assert.equal((await client.query('SELECT zone FROM tenant_operational_zone_confirmation WHERE tenant_id=$1',[a])).rows[0].zone,'Asia/Tokyo');
    await client.query('COMMIT');
  } finally { client.release(); await pool.end(); }
});
