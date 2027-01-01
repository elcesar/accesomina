import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mock } from 'node:test';

// Test-only HTTP harness: CI must explicitly opt in and point to the migration
// under review. PGlite is memory-only. No DATABASE_URL or external service is
// used; production authentication is intentionally stubbed by this harness.
const enabled = process.env.CI === 'true' && process.env.NEXO_ZONE_ISOLATED_QA === '1';
test('zone settings, roles, restore, audit and RLS in isolated HTTP QA', { skip: !enabled }, async () => {
  const migrationPath = process.env.NEXO_ZONE_MIGRATION;
  assert.ok(migrationPath, 'CI must identify the reviewed zone migration');
  const { PGlite } = await import('@electric-sql/pglite');
  const { default: express } = await import('express');
  const { pool } = await import('../db.js');
  const { settingsRouter } = await import('../routes/settings.js');
  const { dataTransferRouter } = await import('../routes/data-transfer.js');
  const db = new PGlite();
  let server, connectMock, queryMock;
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const adminB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const reader = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  try {
    await db.exec(`
      CREATE TABLE tenants (id uuid PRIMARY KEY, subscription_managed boolean DEFAULT false,
        subscription_services jsonb DEFAULT '{}', status text DEFAULT 'active',
        is_domian_admin boolean DEFAULT false, rut text, company_name text);
      CREATE TABLE app_users (id uuid PRIMARY KEY, tenant_id uuid REFERENCES tenants(id));
      CREATE TABLE tenant_settings (tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
        branding jsonb DEFAULT '{}', modules jsonb DEFAULT '{}', alerts jsonb DEFAULT '{}',
        catalogs jsonb DEFAULT '{}', updated_by uuid, updated_at timestamptz DEFAULT now());
      CREATE TABLE tenant_integrations (tenant_id uuid, provider text, enabled boolean,
        public_config jsonb, encrypted_secret text, updated_at timestamptz);
      CREATE TABLE tenant_module_state (tenant_id uuid, module_key text, data jsonb,
        version integer DEFAULT 1, updated_by uuid, updated_at timestamptz DEFAULT now(),
        PRIMARY KEY (tenant_id, module_key));
      CREATE TABLE audit_log (tenant_id uuid, user_id uuid, entity_type text, entity_id text,
        action text, old_value jsonb, new_value jsonb);
    `);
    await db.exec(await fs.readFile(migrationPath, 'utf8'));
    await db.query("INSERT INTO tenants(id,company_name) VALUES($1,'Empresa QA A'),($2,'Empresa QA B')", [a,b]);
    await db.query('INSERT INTO app_users(id,tenant_id) VALUES($1,$2),($3,$4),($5,$2)', [admin,a,adminB,b,reader]);
    await db.query("INSERT INTO tenant_settings(tenant_id,catalogs) VALUES($1,'{}'),($2,$3::jsonb)", [a,b,JSON.stringify({operationalTimeZone:'America/New_York'})]);
    let queue = Promise.resolve();
    connectMock = mock.method(pool, 'connect', async () => {
      const previous = queue; let release;
      queue = new Promise(resolve => { release = resolve; });
      await previous;
      return { query: (sql, params) => db.query(sql, params), release };
    });
    queryMock = mock.method(pool, 'query', () => { throw new Error('Unexpected unscoped pool query'); });
    const accounts = {
      a: {tenantId:a,userId:admin,role:'client_admin'},
      b: {tenantId:b,userId:adminB,role:'client_admin'},
      reader: {tenantId:a,userId:reader,role:'consulta'},
    };
    const app = express(); app.use(express.json());
    app.use((req,res,next) => {
      const identity = accounts[req.get('x-qa-account')];
      if (!identity) return res.sendStatus(401);
      req.auth = {...identity,subscriptionManaged:false,permissions:{modules:{}},operationalTimeZone:'America/Santiago'};
      next();
    });
    app.use('/api/settings',settingsRouter);
    app.use('/api/data-transfer',dataTransferRouter);
    app.use((err,req,res,next) => res.status(err.status || 500).json({error:err.code || 'SERVER_ERROR'}));
    server = await new Promise((resolve,reject) => {
      const instance = app.listen(0,'127.0.0.1',err => err ? reject(err) : resolve(instance));
      instance.once('error',reject);
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (path,{account='a',method='GET',body}={}) => {
      const headers = {'x-qa-account':account};
      if (body && !(body instanceof FormData)) headers['content-type']='application/json';
      const res = await fetch(base + path,{method,headers,body:body instanceof FormData ? body : body ? JSON.stringify(body) : undefined});
      return {status:res.status,body:await res.json()};
    };
    const backup = async (zone, account='a', extraSettings={}) => {
      const form = new FormData();
      form.set('file',new Blob([JSON.stringify({format:'nexo-klar-backup',modules:{},settings:{...extraSettings,catalogs:{operationalTimeZone:zone,operationalTimeZoneConfirmed:true}}})],{type:'application/json'}),'qa.json');
      return call('/api/data-transfer/import/backup',{account,method:'POST',body:form});
    };

    let result = await call('/api/settings');
    assert.equal(result.status,200);
    assert.deepEqual(result.body.operationalZone,{effective:'America/Santiago',confirmed:false});
    result = await call('/api/settings',{method:'PUT',body:{catalogs:{operationalTimeZone:'America/Santiago',operationalTimeZoneConfirmed:true}}});
    assert.equal(result.status,200);
    assert.equal(result.body.operationalZone.confirmed,false);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM tenant_operational_zone_confirmation')).rows[0].n,0);

    assert.equal((await call('/api/settings/operational-time-zone/confirm',{account:'reader',method:'POST',body:{zone:'Europe/Madrid'}})).status,403);
    assert.equal((await backup('Europe/Madrid','reader')).status,403);
    assert.equal((await call('/api/settings/operational-time-zone/confirm',{method:'POST',body:{zone:'No/Such_Zone'}})).status,400);
    assert.equal((await call('/api/settings/operational-time-zone/confirm',{method:'POST',body:{zone:'+03:00'}})).status,400);
    result = await call('/api/settings/operational-time-zone/confirm',{method:'POST',body:{zone:'Europe/Madrid'}});
    assert.equal(result.status,200);
    assert.deepEqual(result.body.operationalZone,{effective:'Europe/Madrid',confirmed:true});
    const confirmed = (await db.query('SELECT zone,confirmed_by FROM tenant_operational_zone_confirmation WHERE tenant_id=$1',[a])).rows[0];
    assert.equal(confirmed.confirmed_by,admin);
    assert.equal(confirmed.zone,'Europe/Madrid');
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1 AND user_id=$2 AND action='settings.operational_zone_confirmed'",[a,admin])).rows[0].n,1);
    assert.equal((await call('/api/settings',{method:'PUT',body:{catalogs:{operationalTimeZone:'America/Santiago'}}})).status,409);

    for (const zone of ['America/Santiago','Invalid/Timezone']) {
      result = await backup(zone);
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.equal(result.body.zonePreserved,true);
      const settings = await call('/api/settings');
      assert.deepEqual(settings.body.operationalZone,{effective:'Europe/Madrid',confirmed:true});
    }
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1 AND action='settings.restore_zone_preserved'",[a])).rows[0].n,2);
    assert.deepEqual((await call('/api/settings',{account:'b'})).body.operationalZone,{effective:'America/New_York',confirmed:false});

    // A late audit failure must roll back the entire restored settings update.
    result=await call('/api/settings',{method:'PUT',body:{branding:{displayName:'Antes QA'},catalogs:{operationalTimeZone:'Europe/Madrid'}}});
    assert.equal(result.status,200);
    await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_restore CHECK (action <> 'settings.restore_zone_preserved') NOT VALID");
    assert.equal((await backup('America/Santiago','a',{branding:{displayName:'Después QA'}})).status,500);
    result=await call('/api/settings');
    assert.equal(result.body.settings.branding.displayName,'Antes QA');
    assert.deepEqual(result.body.operationalZone,{effective:'Europe/Madrid',confirmed:true});
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1 AND action='settings.restore_zone_preserved'",[a])).rows[0].n,2);

    // Simulate an audit failure and verify the zone + confirmation roll back.
    await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_confirm CHECK (action <> 'settings.operational_zone_confirmed') NOT VALID");
    assert.equal((await call('/api/settings/operational-time-zone/confirm',{method:'POST',body:{zone:'America/Santiago'}})).status,500);
    assert.deepEqual((await call('/api/settings')).body.operationalZone,{effective:'Europe/Madrid',confirmed:true});

    // RLS exercised separately under a non-bypass role; HTTP roles above are
    // simulated and do not prove the production authentication middleware.
    await db.exec('CREATE ROLE qa_zone_runtime NOLOGIN');
    await db.exec('GRANT USAGE ON SCHEMA public TO qa_zone_runtime');
    await db.exec('GRANT SELECT ON tenant_operational_zone_confirmation TO qa_zone_runtime');
    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE qa_zone_runtime');
    await db.query("SELECT set_config('app.current_tenant_id',$1,true)",[b]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM tenant_operational_zone_confirmation')).rows[0].n,0);
    await db.exec('COMMIT');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    connectMock?.mock.restore(); queryMock?.mock.restore();
    await db.close();
  }
});
