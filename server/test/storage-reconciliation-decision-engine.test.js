import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import { createReconciliationDecisionEngine } from '../storage-reconciliation-decision-engine.js';

const A='11111111-1111-4111-8111-111111111111';
const B='22222222-2222-4222-8222-222222222222';
const ADMIN='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACTOR={role:'domian_admin',userId:ADMIN};
const KEY='tenants/11111111-1111-4111-8111-111111111111/objects/fake';
const REASON='Investigación documental ficticia: pendiente de resolver.';
async function setup(type='external_object_unattributed') {
  const db=new PGlite();
  for(const file of ['034_file_upload_intents.sql','035_storage_reconciliation_evidence.sql','036_storage_reconciliation_events.sql']) {
    await db.exec(await fs.readFile('database/postgres/'+file,'utf8'));
  }
  await db.exec(`CREATE TABLE file_objects (
    id UUID PRIMARY KEY,tenant_id UUID NOT NULL,
    storage_provider TEXT NOT NULL,storage_key TEXT NOT NULL);`);
  await db.exec(await fs.readFile('database/postgres/037_storage_object_generations.sql','utf8'));
  await db.exec(await fs.readFile('database/postgres/038_reconciliation_s3_identity.sql','utf8'));
  await db.exec(await fs.readFile('database/postgres/040_global_storage_generation_fence.sql','utf8'));
  const runId=randomUUID();
  const observation={runId,provider:'s3',namespace:'disposable-qa-bucket',key:KEY,type};
  // Synthetic tenant scope: all tests run in-memory with fictitious identifiers.
  await db.query("SELECT set_config('app.current_tenant_id',$1,false)",[A]);
  await db.query("INSERT INTO storage_reconciliation_runs(id,tenant_id,requested_by,scan_scope) VALUES($1,$2,$3,'external_inventory_review')",
    [runId,A,ADMIN]);
  await db.query(`INSERT INTO storage_reconciliation_observations
    (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
    VALUES($1,$2,$3,$4,$5,$6)`,[runId,A,observation.provider,observation.namespace,observation.key,type]);
  const tenantQuery=async(tenant,callback)=>{
    await db.exec('BEGIN');
    try {
      await db.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenant]);
      const result=await callback({query:(...args)=>db.query(...args)});
      await db.exec('COMMIT');
      return result;
    } catch(error) { await db.exec('ROLLBACK');throw error; }
  };
  return {db,observation,tenantQuery};
}
const args=(observation,extra={})=>({actor:ACTOR,tenantId:A,observation,reason:REASON,...extra});
const linked=async()=>({diagnosticOnly:true,canDelete:false,canAuthorizeErasure:false,
  candidates:[{status:'shared',retain:true,reasons:['CROSS_TENANT_REFERENCE_EXISTS']}]});

test('positive #535 evidence classifies shared, without deletion authority or leaked keys',async()=>{
  const f=await setup();
  try {
    let inspected=0;
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery,
      globalConnect:async()=>{}, inspectGlobal:async options=>{
        inspected++;assert.equal(options.targetTenantId,A);
        assert.equal(options.candidates[0].storageKey,KEY);
        return linked();
      }});
    const result=await engine.classify(args(f.observation));
    assert.equal(inspected,1);assert.equal(result.classification,'shared');
    assert.equal(result.evidenceCode,'GLOBAL_REFERENCE_PRESENT');
    assert.equal(result.canDelete,false);assert.equal(result.reviewRequired,true);
    assert.equal(JSON.stringify(result).includes(KEY),false);
    const count=(await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n;
    assert.equal(count,1);
  }finally {await f.db.close();}
});

test('missing privilege or incomplete global result never becomes exclusive ownership',async()=>{
  const f=await setup();
  try {
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery,
      inspectGlobal:async()=>{throw Error('PRIVATE BUCKET KEY')},globalConnect:async()=>{}});
    const r=await engine.classify(args(f.observation));
    assert.equal(r.classification,'unverified');assert.equal(r.canAuthorizeErasure,false);
    assert.equal(JSON.stringify(r).includes('PRIVATE'),false);
    const noGlobal=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    const again=await noGlobal.classify(args(f.observation));
    assert.equal(again.classification,'unverified');assert.equal(again.canDelete,false);
  }finally {await f.db.close();}
});

test('known registered object is not a verified exclusive-owner result',async()=>{
  const f=await setup('registered_file_observed');
  try {
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    const result=await engine.classify(args(f.observation));
    assert.equal(result.classification,'known_reference');
    assert.equal(result.evidenceCode,'REGISTERED_REFERENCE_OBSERVED');
    assert.equal(result.canDelete,false);
  }finally {await f.db.close();}
});

test('retention and review decisions are append-only and cannot mark resolved',async()=>{
  const f=await setup();
  try {
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    const retain=await engine.decide(args(f.observation,{decision:'retain'}));
    const review=await engine.decide(args(f.observation,{decision:'review_required'}));
    assert.equal(retain.decision,'retain');assert.equal(review.decision,'review_required');
    await assert.rejects(engine.decide(args(f.observation,{decision:'eligible_for_deletion'})),
      {code:'RECONCILIATION_DECISION_NOT_ALLOWED'});
    await assert.rejects(engine.decide(args(f.observation,{decision:'resolved'})),
      {code:'RECONCILIATION_DECISION_NOT_ALLOWED'});
    await assert.rejects(f.db.query("UPDATE storage_reconciliation_events SET reason='Otro motivo'"),/append-only/);
    await assert.rejects(f.db.query('DELETE FROM storage_reconciliation_events'),/append-only/);
    assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,2);
    assert.equal((await f.db.query('SELECT status FROM storage_reconciliation_runs')).rows[0].status,'review_required');
  }finally {await f.db.close();}
});

test('idempotency replays matching event and rejects changed payload',async()=>{
  const f=await setup();
  try{
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    const eventId=randomUUID(),input=args(f.observation,{decision:'retain',eventId});
    const first=await engine.decide(input);
    const replay=await engine.decide(input);
    assert.equal(replay.replayed,true);assert.equal(first.eventId,replay.eventId);
    await assert.rejects(engine.decide({...input,decision:'review_required'}),
      {code:'RECONCILIATION_EVENT_ID_CONFLICT'});
    await assert.rejects(engine.decide({...input,reason:'A different documented justification'}),
      {code:'RECONCILIATION_EVENT_ID_CONFLICT'});
    assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,1);
  }finally{await f.db.close();}
});

test('only global admin may record decisions; no observation from neighboring tenant',async()=>{
  const f=await setup();
  try{
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    await assert.rejects(engine.classify(args(f.observation,{actor:{role:'client_admin',userId:ADMIN}})),
      {status:403});
    await assert.rejects(engine.decide(args(f.observation,{tenantId:B,decision:'retain'})),
      {status:404});
    await assert.rejects(engine.decide(args({...f.observation,key:'not-owned'}, {decision:'retain'})),
      {status:404});
    assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,0);
  }finally{await f.db.close();}
});

test('database enforces tenant-bound FK and rejects falsified evidence shapes',async()=>{
  const f=await setup();
  try{
    const x=[randomUUID(),B,f.observation.runId,f.observation.provider,
      f.observation.namespace,f.observation.key,f.observation.type,ADMIN,REASON];
    await assert.rejects(f.db.query(`INSERT INTO storage_reconciliation_events
      (id,tenant_id,run_id,storage_provider,storage_namespace,storage_key,
      observation_type,event_type,classification,evidence_code,actor_id,reason)
      VALUES($1,$2,$3,$4,$5,$6,$7,'classification','unverified',
        'REFERENCE_COVERAGE_INCOMPLETE',$8,$9)`,x));
    assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,0);
  }finally{await f.db.close();}
});

test('classification joins the same transaction-scoped storage-key lock as file uploads',async()=>{
  const f=await setup();
  try {
    const queries=[];
    const tenantQuery=(tenant,callback)=>f.tenantQuery(tenant,client=>callback({
      query:(sql,params)=>{queries.push({sql,params});return client.query(sql,params);}
    }));
    const engine=createReconciliationDecisionEngine({tenantQuery});
    const result=await engine.classify(args(f.observation));
    assert.equal(result.classification,'unverified');
    const lock=queries.find(({sql})=>sql.includes('pg_advisory_xact_lock(hashtextextended($1,0))'));
    assert.ok(lock,'must lock before observing or inserting evidence');
    assert.deepEqual(lock.params,[KEY]);
    assert.ok(queries.indexOf(lock)<queries.findIndex(({sql})=>sql.includes('FROM storage_reconciliation_observations')));
  } finally {await f.db.close();}
});

test('duplicate UUID race becomes a sanitized 409 conflict',async()=>{
  const observation={runId:randomUUID(),provider:'s3',namespace:'fake-bucket',
    key:KEY,type:'external_object_unattributed'};
  const tenantQuery=async(_tenant,callback)=>callback({query:async(sql)=>{
    if(sql.includes('pg_advisory_xact_lock'))return {rows:[{}]};
    if(sql.includes('FROM storage_reconciliation_observations'))return {rows:[{run_id:observation.runId}]};
    if(sql.includes('FROM storage_reconciliation_events'))return {rows:[]};
    if(sql.includes('FROM storage_reconciliation_generation_snapshots'))return {rows:[]};
    if(sql.includes('INSERT INTO storage_reconciliation_events'))throw Object.assign(
      new Error('private SQL detail'),{code:'23505',constraint:'storage_reconciliation_events_pkey'});
    throw Error('unexpected SQL');
  }});
  const engine=createReconciliationDecisionEngine({tenantQuery});
  await assert.rejects(engine.decide(args(observation,{decision:'retain'})),
    {status:409,code:'RECONCILIATION_EVENT_ID_CONFLICT'});
});

test('stale recorded generation rejects a new decision without writing an audit event',async()=>{
  const f=await setup();
  try {
    await f.db.query(`INSERT INTO storage_reconciliation_generation_snapshots
      (tenant_id,run_id,storage_provider,storage_namespace,storage_key,observation_type,observed_generation)
      VALUES($1,$2,$3,$4,$5,$6,0)`,[
      A,f.observation.runId,f.observation.provider,f.observation.namespace,
      f.observation.key,f.observation.type
    ]);
    await f.db.query(`INSERT INTO file_upload_intents
      (id,tenant_id,storage_provider,storage_namespace,storage_key)
      VALUES($1,$2,$3,$4,$5)`,[
      randomUUID(),A,f.observation.provider,f.observation.namespace,f.observation.key
    ]);
    const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
    await assert.rejects(engine.decide(args(f.observation,{decision:'retain'})),
      {status:409,code:'RECONCILIATION_EVIDENCE_STALE'});
    assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,0);
  }finally {await f.db.close();}
});

test('changed S3 VersionId blocks new audit decision even without DB generation change',async()=>{
 const f=await setup();
 try {
  await f.db.query(`INSERT INTO storage_reconciliation_generation_snapshots
    (tenant_id,run_id,storage_provider,storage_namespace,storage_key,observation_type,
     observed_generation,s3_identity_status,s3_version_id,s3_etag,s3_content_length,
     s3_last_modified,s3_checked_at)
    VALUES($1,$2,$3,$4,$5,$6,0,'versioned','v1','"etag1"',15,
      '2026-12-01T00:00:00Z',now())`,[
      A,f.observation.runId,f.observation.provider,f.observation.namespace,
      f.observation.key,f.observation.type
    ]);
  const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery,
    probeObject:async()=>({status:'versioned',versionId:'v2',etag:'"etag1"',
      contentLength:15,lastModified:'2026-12-01T00:00:00.000Z'})});
  await assert.rejects(engine.decide(args(f.observation,{decision:'retain'})),
    {status:409,code:'RECONCILIATION_S3_IDENTITY_STALE'});
  assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,0);
 }finally{await f.db.close();}
});

test('current identical S3 identity permits only non-destructive audited decisions',async()=>{
 const f=await setup();
 try {
  await f.db.query(`INSERT INTO storage_reconciliation_generation_snapshots
    (tenant_id,run_id,storage_provider,storage_namespace,storage_key,observation_type,
     observed_generation,s3_identity_status,s3_version_id,s3_etag,s3_content_length,
     s3_last_modified,s3_checked_at)
    VALUES($1,$2,$3,$4,$5,$6,0,'versioned','v1','"etag1"',15,
      '2026-12-01T00:00:00Z',now())`,[
      A,f.observation.runId,f.observation.provider,f.observation.namespace,
      f.observation.key,f.observation.type
    ]);
  const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery,
    probeObject:async()=>({status:'versioned',versionId:'v1',etag:'"etag1"',
      contentLength:15,lastModified:'2026-12-01T00:00:00.000Z'})});
  const result=await engine.decide(args(f.observation,{decision:'retain'}));
  assert.equal(result.decision,'retain');
  assert.equal(result.canDelete,false);
  assert.equal(result.canAuthorizeErasure,false);
 }finally{await f.db.close();}
});

test('S3 HEAD access failure blocks previously verified physical identity',async()=>{
 const f=await setup();
 try {
  await f.db.query(`INSERT INTO storage_reconciliation_generation_snapshots
    (tenant_id,run_id,storage_provider,storage_namespace,storage_key,observation_type,
     observed_generation,s3_identity_status,s3_version_id,s3_etag,s3_content_length,
     s3_last_modified,s3_checked_at)
    VALUES($1,$2,$3,$4,$5,$6,0,'unversioned',NULL,'"etag1"',15,
      '2026-12-01T00:00:00Z',now())`,[
      A,f.observation.runId,f.observation.provider,f.observation.namespace,
      f.observation.key,f.observation.type
    ]);
  const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery,
    probeObject:async()=>{throw Error('private storage error')}});
  await assert.rejects(engine.classify(args(f.observation)),
    {status:409,code:'RECONCILIATION_S3_IDENTITY_STALE'});
 }finally{await f.db.close();}
});

test('4E: cross-tenant generation conflict rejects a decision without an event',async()=>{
 const f=await setup();
 try {
  const observed=Number((await f.db.query(
    'SELECT observed_global_storage_generation($1,$2,$3) n',
    [A,'s3',KEY])).rows[0].n);
  await f.db.query(`INSERT INTO storage_reconciliation_generation_snapshots
    (tenant_id,run_id,storage_provider,storage_namespace,storage_key,
     observation_type,observed_generation,observed_global_generation)
    VALUES($1,$2,$3,$4,$5,$6,0,$7)`,[
    A,f.observation.runId,f.observation.provider,f.observation.namespace,
    f.observation.key,f.observation.type,observed]);
  await f.db.query(`INSERT INTO file_upload_intents
    (id,tenant_id,storage_provider,storage_namespace,storage_key)
    VALUES($1,$2,'s3',$3,$4)`,[randomUUID(),B,f.observation.namespace,KEY]);
  const engine=createReconciliationDecisionEngine({tenantQuery:f.tenantQuery});
  await assert.rejects(engine.decide(args(f.observation,{decision:'retain'})),
    {status:409,code:'RECONCILIATION_GLOBAL_EVIDENCE_STALE'});
  assert.equal((await f.db.query('SELECT count(*)::int n FROM storage_reconciliation_events')).rows[0].n,0);
 }finally{await f.db.close();}
});
