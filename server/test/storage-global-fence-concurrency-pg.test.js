import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Test only the disposable QA database; no AWS or real customer object access.
const url=process.env.ERASURE_QA_DATABASE_URL;
const enabled=process.env.NEXO_DISPOSABLE_GLOBAL_FENCE_QA==='1';
async function migrationSql(number) {
 const prefix=String(number).padStart(3,'0')+'_';
 const matches=(await fs.readdir('database/postgres')).filter(name=>
   name.startsWith(prefix) && name.endsWith('.sql'));
 assert.equal(matches.length,1,`Expected exactly one migration for ${prefix}`);
 return fs.readFile('database/postgres/'+matches[0],'utf8');
}
function assertDisposable(value) {
 if(!value)throw Error('Disposable QA PostgreSQL URL required');
 const u=new URL(value);
 if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname) ||
   u.pathname!=='/nexo_erasure_qa')throw Error('Refusing non-disposable database');
}
test('4E: independent PostgreSQL writers serialize shared key and invalidate cross-tenant evidence',
 {skip:!enabled,timeout:60000},async()=>{
 assertDisposable(url);
 const a=new pg.Client({connectionString:url});
 const b=new pg.Client({connectionString:url});
 const tenantA=randomUUID(),tenantB=randomUUID(),runId=randomUUID();
 const key='synthetic/4e/'+randomUUID();
 let connectedA=false,connectedB=false;
 try {
  await a.connect();connectedA=true;
  await b.connect();connectedB=true;
  await a.query("SET statement_timeout='20s'");
  await b.query("SET statement_timeout='20s'");
  for(const number of [34,35,36]){
   await a.query(await migrationSql(number));
  }
  await a.query(`CREATE TABLE IF NOT EXISTS file_objects(
    id UUID PRIMARY KEY,tenant_id UUID NOT NULL,
    storage_provider TEXT NOT NULL,storage_key TEXT NOT NULL)`);
  for(const name of ['worker_documents','occupational_exams','courses','worker_items','digital_signatures']){
   await a.query(`CREATE TABLE IF NOT EXISTS ${name} (
    id UUID PRIMARY KEY,tenant_id UUID NOT NULL,s3_key TEXT,description TEXT)`);
  }
  for(const number of [37,38,39,40]){
   await a.query(await migrationSql(number));
  }
  await a.query('BEGIN');
  await a.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantA]);
  await a.query(`INSERT INTO storage_reconciliation_runs
    (id,tenant_id,requested_by,scan_scope)
    VALUES($1,$2,$3,'external_inventory_review')`,
    [runId,tenantA,randomUUID()]);
  await a.query(`INSERT INTO storage_reconciliation_observations
    (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
    VALUES($1,$2,'s3','qa-only-bucket',$3,'external_object_unattributed')`,
    [runId,tenantA,key]);
  const observed=Number((await a.query('SELECT observed_global_storage_generation($1,$2,$3) n',
    [tenantA,'s3',key])).rows[0].n);
  assert.equal(observed,0);
  await a.query(`INSERT INTO storage_reconciliation_generation_snapshots
   (tenant_id,run_id,storage_provider,storage_namespace,storage_key,
    observation_type,observed_generation,observed_global_generation)
   VALUES($1,$2,'s3','qa-only-bucket',$3,'external_object_unattributed',0,$4)`,
   [tenantA,runId,key,observed]);
  // A decision holds the same advisory transaction lock as file writers.
  await a.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
  await b.query('BEGIN');
  await b.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantB]);
  await b.query("SET LOCAL lock_timeout='250ms'");
  await assert.rejects(
   b.query('INSERT INTO courses(id,tenant_id,s3_key) VALUES($1,$2,$3)',
    [randomUUID(),tenantB,key]),
   e=>e.code==='55P03');
  await b.query('ROLLBACK');
  await a.query('COMMIT');
  await b.query('BEGIN');
  await b.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantB]);
  await b.query('INSERT INTO courses(id,tenant_id,s3_key) VALUES($1,$2,$3)',
   [randomUUID(),tenantB,key]);
  await b.query('COMMIT');
  await a.query('BEGIN');
  await a.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantA]);
  const current=Number((await a.query('SELECT observed_global_storage_generation($1,$2,$3) n',
   [tenantA,'s3',key])).rows[0].n);
  assert.ok(current>observed);
  // Rollback of a writer must also roll back the global generation change.
  await b.query('BEGIN');
  await b.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantB]);
  await b.query('INSERT INTO worker_items(id,tenant_id,s3_key) VALUES($1,$2,$3)',
    [randomUUID(),tenantB,key]);
  await b.query('ROLLBACK');
  const afterRollback=Number((await a.query(
   'SELECT observed_global_storage_generation($1,$2,$3) n',
   [tenantA,'s3',key])).rows[0].n);
  assert.equal(afterRollback,current);
  const local=(await a.query(`SELECT generation FROM storage_object_generations
   WHERE tenant_id=$1 AND storage_provider='s3' AND storage_key=$2`,[tenantA,key])).rows;
  assert.equal(local.length,0); // A has not written the shared object.
  assert.equal((await a.query(`SELECT count(*)::int n FROM storage_reconciliation_events
   WHERE run_id=$1`,[runId])).rows[0].n,0);
  await a.query('COMMIT');
 }finally{
  if(connectedA)await a.query('ROLLBACK').catch(()=>{});
  if(connectedB)await b.query('ROLLBACK').catch(()=>{});
  await Promise.allSettled([a.end(),b.end()]);
 }
});
