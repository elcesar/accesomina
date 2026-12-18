import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const TENANT='11111111-1111-4111-8111-111111111111';
const SECOND='22222222-2222-4222-8222-222222222222';
const SOURCES=['worker_documents','occupational_exams','courses','worker_items','digital_signatures'];
const key=(label)=>`tenants/${TENANT}/qa-${label}.pdf`;
async function setup() {
  const db=new PGlite();
  for(const number of [34,35,36]) {
    const names=(await fs.readdir('database/postgres')).filter(x=>x.startsWith(String(number).padStart(3,'0')+'_'));
    assert.equal(names.length,1);
    await db.exec(await fs.readFile('database/postgres/'+names[0],'utf8'));
  }
  await db.exec(`CREATE TABLE file_objects (
    id UUID PRIMARY KEY,tenant_id UUID NOT NULL,
    storage_provider TEXT NOT NULL,storage_key TEXT NOT NULL);`);
  for(const table of SOURCES) {
    await db.exec(`CREATE TABLE ${table} (
      id UUID PRIMARY KEY,tenant_id UUID NOT NULL,
      s3_key TEXT,description TEXT);`);
  }
  for(const number of [37,38,39,40]) {
    const names=(await fs.readdir('database/postgres')).filter(x=>x.startsWith(String(number).padStart(3,'0')+'_'));
    assert.equal(names.length,1);
    await db.exec(await fs.readFile('database/postgres/'+names[0],'utf8'));
  }
  await db.query("SELECT set_config('app.current_tenant_id',$1,false)",[TENANT]);
  return db;
}
async function generation(db,tenant,storageKey) {
  const row=(await db.query(`SELECT generation FROM storage_object_generations
    WHERE tenant_id=$1 AND storage_provider='s3' AND storage_key=$2`,
  [tenant,storageKey])).rows[0];
  return row ? Number(row.generation) : 0;
}

for(const table of SOURCES) {
 test(`${table} INSERT/update/key replacement/delete invalidate only affected S3 references`,async()=>{
   const db=await setup();
   try{
     const id=randomUUID(),original=key(table),replacement=key(table+'-new');
     await db.query(`INSERT INTO ${table}(id,tenant_id,s3_key,description)
       VALUES($1,$2,$3,'fixture')`,[id,TENANT,original]);
     const one=await generation(db,TENANT,original);
     assert.equal(one,1);
     await db.query(`UPDATE ${table} SET description='unrelated'
       WHERE id=$1`,[id]);
     assert.equal(await generation(db,TENANT,original),one);
     await db.query(`UPDATE ${table} SET s3_key=$1 WHERE id=$2`,[replacement,id]);
     assert.equal(await generation(db,TENANT,original),one+1);
     assert.equal(await generation(db,TENANT,replacement),1);
     await db.query(`DELETE FROM ${table} WHERE id=$1`,[id]);
     assert.equal(await generation(db,TENANT,replacement),2);
   }finally{await db.close();}
 });
}
test('null S3 keys do not create generation rows; assigning one does',async()=>{
 const db=await setup();
 try{
   const id=randomUUID();
   await db.query('INSERT INTO courses(id,tenant_id,s3_key) VALUES($1,$2,NULL)',[id,TENANT]);
   assert.equal((await db.query('SELECT count(*)::int n FROM storage_object_generations')).rows[0].n,0);
   await db.query('UPDATE courses SET s3_key=$1 WHERE id=$2',[key('new'),id]);
   assert.equal(await generation(db,TENANT,key('new')),1);
 }finally{await db.close();}
});
test('tenant transfer invalidates both tenant-local generations',async()=>{
 const db=await setup();
 try{
   const id=randomUUID(),shared='shared/key';
   await db.query('INSERT INTO digital_signatures(id,tenant_id,s3_key) VALUES($1,$2,$3)',[id,TENANT,shared]);
   await db.query('UPDATE digital_signatures SET tenant_id=$1 WHERE id=$2',[SECOND,id]);
   assert.equal(await generation(db,TENANT,shared),2);
   // PGlite setup uses the privileged fixture role, not a tenant app role.
   assert.equal(await generation(db,SECOND,shared),1);
 }finally{await db.close();}
});
test('historical observation generation becomes stale when legacy writer adds reference',async()=>{
 const db=await setup();
 try{
   const id=randomUUID(),storageKey=key('raced-reference');
   const before=await generation(db,TENANT,storageKey);
   assert.equal(before,0);
   await db.query('INSERT INTO worker_documents(id,tenant_id,s3_key) VALUES($1,$2,$3)',[id,TENANT,storageKey]);
   assert.equal(await generation(db,TENANT,storageKey),1);
   // The decision engine compares the immutable observed generation against
   // current generation: zero != one causes RECONCILIATION_EVIDENCE_STALE.
   assert.notEqual(before,await generation(db,TENANT,storageKey));
 }finally{await db.close();}
});

test('4E: second tenant changing a shared S3 key advances global fence, not local A',async()=>{
 const db=await setup();
 try{
  const shared='shared/qa-cross-tenant.pdf';
  const runId=randomUUID();
  await db.query(`INSERT INTO storage_reconciliation_runs(id,tenant_id,requested_by,scan_scope)
    VALUES($1,$2,$3,'external_inventory_review')`,[runId,TENANT,randomUUID()]);
  await db.query(`INSERT INTO storage_reconciliation_observations
    (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
    VALUES($1,$2,'s3','synthetic-bucket',$3,'external_object_unattributed')`,
    [runId,TENANT,shared]);
  const observed=Number((await db.query(
    'SELECT observed_global_storage_generation($1,$2,$3) n',
    [TENANT,'s3',shared])).rows[0].n);
  assert.equal(observed,0);
  await db.query('INSERT INTO courses(id,tenant_id,s3_key) VALUES($1,$2,$3)',
    [randomUUID(),SECOND,shared]);
  const now=Number((await db.query('SELECT observed_global_storage_generation($1,$2,$3) n',
    [TENANT,'s3',shared])).rows[0].n);
  assert.equal(await generation(db,TENANT,shared),0);
  assert.ok(now>observed);
  assert.equal(await generation(db,SECOND,shared),1);
  await assert.rejects(db.query('SELECT observed_global_storage_generation($1,$2,$3)',
    [SECOND,'s3',shared]),/RECONCILIATION_OBSERVATION_SCOPE_REQUIRED/);
 }finally{await db.close();}
});
