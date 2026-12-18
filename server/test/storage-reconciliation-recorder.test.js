import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import { createStorageReconciliationRecorder } from '../storage-reconciliation-recorder.js';

const A='11111111-1111-4111-8111-111111111111';
const B='22222222-2222-4222-8222-222222222222';
const ADMIN='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor={role:'domian_admin',userId:ADMIN};
const aKey='tenants/A/qa-orphan', bKey='tenants/B/qa-shared';
const inventory=[{provider:'s3',namespace:'qa-disposable-bucket',key:aKey}];

async function setup(){
  const db=new PGlite();
  await db.exec(await fs.readFile('database/postgres/034_file_upload_intents.sql','utf8'));
  await db.exec(await fs.readFile('database/postgres/035_storage_reconciliation_evidence.sql','utf8'));
  await db.exec(`CREATE TABLE file_objects (id UUID PRIMARY KEY,tenant_id UUID NOT NULL,
    storage_provider TEXT NOT NULL, storage_key TEXT NOT NULL);
    ALTER TABLE file_objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE file_objects FORCE ROW LEVEL SECURITY;
    CREATE POLICY file_owner ON file_objects
      USING(tenant_id::text=current_setting('app.current_tenant_id',true))
      WITH CHECK(tenant_id::text=current_setting('app.current_tenant_id',true));`);
  await db.exec(await fs.readFile('database/postgres/037_storage_object_generations.sql','utf8'));
  await db.exec(await fs.readFile('database/postgres/038_reconciliation_s3_identity.sql','utf8'));
  await db.exec(await fs.readFile('database/postgres/040_global_storage_generation_fence.sql','utf8'));
  await db.query("SELECT set_config('app.current_tenant_id',$1,false)",[A]);
  const tenantQuery=async(tenantId,fn)=>{
    await db.exec('BEGIN');
    try{
      await db.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
      const result=await fn({query:(...args)=>db.query(...args)});
      await db.exec('COMMIT');
      return result;
    }catch(e){await db.exec('ROLLBACK');throw e;}
  };
  return {db,tenantQuery,record:createStorageReconciliationRecorder({tenantQuery})};
}

test('persists an orphan observation without deleting storage or declaring completeness',async()=>{
  const {db,record}=await setup();
  try{
    const r=await record({actor,tenantId:A,scope:'external_inventory_review',inventory});
    assert.equal(r.unattributed,1);assert.equal(r.canDelete,false);
    assert.equal(r.inventoryComplete,false);assert.equal(r.status,'review_required');
    assert.equal(JSON.stringify(r).includes(aKey),false);
    const saved=(await db.query('SELECT observation_type,storage_key FROM storage_reconciliation_observations')).rows;
    assert.deepEqual(saved,[{observation_type:'external_object_unattributed',storage_key:aKey}]);
    assert.equal((await db.query('SELECT status FROM storage_reconciliation_runs')).rows[0].status,'review_required');
    await assert.rejects(db.query("UPDATE storage_reconciliation_runs SET status='review_required' WHERE id=$1",[r.runId]),/append-only/);
    await assert.rejects(db.query('DELETE FROM storage_reconciliation_observations WHERE run_id=$1',[r.runId]),/append-only/);
  }finally{await db.close();}
});
test('persists uncertain upload attempts across recorder instances and repeat runs',async()=>{
  const {db,record}=await setup();
  try{
    const intent=randomUUID(),runId=randomUUID();
    await db.query(`INSERT INTO file_upload_intents
      (id,tenant_id,storage_provider,storage_namespace,storage_key)
      VALUES($1,$2,'s3','qa-disposable-bucket',$3)`,[intent,A,bKey]);
    const first=await record({actor,tenantId:A,runId});
    assert.equal(first.pending,1);
    const again=createStorageReconciliationRecorder({tenantQuery:async(tenantId,fn)=>{
      await db.exec('BEGIN');
      try{await db.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
        const x=await fn({query:(...args)=>db.query(...args)});await db.exec('COMMIT');return x;
      }catch(e){await db.exec('ROLLBACK');throw e;}
    }});
    const replay=await again({actor,tenantId:A,runId});
    assert.equal(replay.replayed,true);assert.equal(replay.pending,1);
    assert.equal((await db.query('SELECT count(*)::int n FROM storage_reconciliation_observations')).rows[0].n,1);
    assert.equal((await db.query('SELECT count(*)::int n FROM file_upload_intents WHERE state=\'pending\'')).rows[0].n,1);
  }finally{await db.close();}
});
test('unmatched external object and known registered object remain under review',async()=>{
  const {db,record}=await setup();
  try{
    await db.query('INSERT INTO file_objects VALUES($1,$2,$3,$4)',[randomUUID(),A,'s3',aKey]);
    const r=await record({actor,tenantId:A,scope:'external_inventory_review',inventory:[
      ...inventory,{provider:'s3',namespace:'qa-disposable-bucket',key:bKey},
    ]});
    assert.equal(r.registered,1);assert.equal(r.unattributed,1);
    assert.equal(r.canClaimStorageComplete,false);
    assert.deepEqual((await db.query('SELECT observation_type FROM storage_reconciliation_observations ORDER BY observation_type')).rows.map(x=>x.observation_type),
      ['external_object_unattributed','registered_file_observed']);
  }finally{await db.close();}
});
test('empty scan remains explicitly incomplete, including a legacy unknown orphan',async()=>{
  const {db,record}=await setup();
  try{
    const r=await record({actor,tenantId:A,scope:'external_inventory_review',inventory:[]});
    assert.deepEqual([r.unattributed,r.pending,r.inventoryComplete,r.canDelete],[0,0,false,false]);
    assert.equal((await db.query('SELECT count(*)::int n FROM storage_reconciliation_runs')).rows[0].n,1);
  }finally{await db.close();}
});
test('rejects unauthorized roles, invalid inventory and cross-tenant replay',async()=>{
  const {db,record}=await setup();
  try{
    const runId=randomUUID();
    await assert.rejects(record({actor:{role:'client_admin',userId:ADMIN},tenantId:A}),{status:403});
    await assert.rejects(record({actor,tenantId:A,inventory}),{status:400});
    await assert.rejects(record({actor,tenantId:A,scope:'external_inventory_review',inventory:[{provider:'s3',namespace:'x',key:''}]}),{status:400});
    await record({actor,tenantId:A,runId});
    await assert.rejects(record({actor,tenantId:B,runId}),{status:409});
    assert.equal((await db.query('SELECT count(*)::int n FROM storage_reconciliation_runs')).rows[0].n,1);
  }finally{await db.close();}
});

test('generation snapshot rejects changes following observation without authorizing deletion',async()=>{
  const {db,record}=await setup();
  try {
    const r=await record({actor,tenantId:A,scope:'external_inventory_review',inventory});
    const old=(await db.query('SELECT observed_generation FROM storage_reconciliation_generation_snapshots WHERE run_id=$1',[r.runId])).rows[0];
    assert.equal(Number(old.observed_generation),0);
    await db.query('INSERT INTO file_objects VALUES($1,$2,$3,$4)',[randomUUID(),A,'s3',aKey]);
    const current=(await db.query('SELECT generation FROM storage_object_generations WHERE tenant_id=$1 AND storage_provider=$2 AND storage_key=$3',[A,'s3',aKey])).rows[0];
    assert.ok(Number(current.generation)>Number(old.observed_generation));
    assert.equal((await db.query('SELECT observed_generation FROM storage_reconciliation_generation_snapshots WHERE run_id=$1',[r.runId])).rows[0].observed_generation,old.observed_generation);
  }finally{await db.close();}
});

test('records injected S3 HEAD identity without exposing raw object data',async()=>{
 const {db,tenantQuery}=await setup();
 try {
  const head={status:'versioned',versionId:'version-qa-1',etag:'"etag-qa-1"',
    contentLength:42,lastModified:'2026-12-01T01:00:00.000Z'};
  const record=createStorageReconciliationRecorder({tenantQuery,probeObject:async()=>head});
  const result=await record({actor,tenantId:A,scope:'external_inventory_review',inventory});
  assert.equal(result.canDelete,false);
  assert.equal(JSON.stringify(result).includes(head.etag),false);
  const snap=(await db.query(`SELECT s3_identity_status,s3_version_id,s3_etag,s3_content_length
    FROM storage_reconciliation_generation_snapshots WHERE run_id=$1`,[result.runId])).rows[0];
  assert.equal(snap.s3_identity_status,'versioned');
  assert.equal(snap.s3_version_id,'version-qa-1');
  assert.equal(snap.s3_etag,'"etag-qa-1"');
  assert.equal(Number(snap.s3_content_length),42);
  await assert.rejects(db.query(`UPDATE storage_reconciliation_generation_snapshots
    SET s3_etag='"tamper"'`),/append-only/);
 }finally{await db.close();}
});

test('S3 HEAD failure is recorded as unverified, never proof of absence',async()=>{
 const {db,tenantQuery}=await setup();
 try {
  const record=createStorageReconciliationRecorder({tenantQuery,probeObject:async()=>{throw Error('access denied with internal secret')}});
  const r=await record({actor,tenantId:A,scope:'external_inventory_review',inventory});
  const snap=(await db.query('SELECT s3_identity_status,s3_etag FROM storage_reconciliation_generation_snapshots WHERE run_id=$1',[r.runId])).rows[0];
  assert.equal(snap.s3_identity_status,'unverified');
  assert.equal(snap.s3_etag,null);
  assert.equal(JSON.stringify(r).includes('internal secret'),false);
 }finally{await db.close();}
});
