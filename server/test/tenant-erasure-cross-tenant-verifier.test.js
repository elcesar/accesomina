import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCrossTenantOwnership } from '../tenant-erasure-cross-tenant-verifier.js';

const TARGET='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
const sources=['file_objects','worker_documents','occupational_exams','courses','worker_items','digital_signatures','file_upload_intents'];
const schemaRows=sources.flatMap(t=>[
  {table_name:t,column_name:'tenant_id'},
  {table_name:t,column_name:t==='file_objects'||t==='file_upload_intents'?'storage_key':'s3_key'},
  ...(['file_objects','file_upload_intents'].includes(t)?[{table_name:t,column_name:'storage_provider'}]:[]),
]);
function mock({ global=true, schema=true, foreign=false, own=true, fail=false }={}) {
  const calls=[]; let released=false;
  const client={
    async query(sql,params) {
      calls.push({sql,params});
      if(fail)throw Error('internal/private tenant and storage secret');
      if(sql.startsWith('BEGIN')||sql==='ROLLBACK')return {rows:[]};
      if(sql.includes('pg_catalog.pg_roles'))return {rows:[{read_only:'on',is_superuser:false,bypass_rls:global}]};
      if(sql.includes('pg_catalog.pg_class'))return {rows:schema?schemaRows:schemaRows.filter(x=>x.table_name!=='courses')};
      if(sql.includes('AS foreign_reference'))return {rows:[{foreign_reference:foreign,target_reference:own}]};
      throw Error('unexpected query');
    },
    release(){released=true}
  };
  return {connect:async()=>client,calls,wasReleased:()=>released};
}
const check=(fixture,key='tenants/A/x')=>inspectCrossTenantOwnership({connect:fixture.connect,
  targetTenantId:TARGET,candidates:[{provider:'s3',storageKey:key}]});
test('denies RLS-restricted caller before touching customer reference tables',async()=>{
  const f=mock({global:false});const x=await check(f);
  assert.equal(x.canDelete,false);assert.ok(x.reasons.includes('GLOBAL_RLS_VISIBILITY_NOT_PROVEN'));
  assert.equal(f.calls.some(c=>c.sql.includes('AS foreign_reference')),false);assert.ok(f.wasReleased());
});
test('detects references from B under A key and never permits deletion',async()=>{
  const f=mock({foreign:true});const x=await check(f,'tenants/A/historical');
  assert.equal(x.candidates[0].status,'shared');assert.equal(x.candidates[0].retain,true);
  assert.equal(x.canAuthorizeErasure,false);
  assert.equal(f.calls.filter(c=>c.sql.includes('AS foreign_reference')).length,7);
  assert.equal(JSON.stringify(x).includes('historical'),false);
});
test('detects references from B under B key despite target A manifest',async()=>{
  const x=await check(mock({foreign:true}),'tenants/B/historical');
  assert.equal(x.candidates[0].status,'shared');
});
test('zero known foreign references remains unverified',async()=>{
  const x=await check(mock({foreign:false,own:true}));
  assert.equal(x.candidates[0].status,'unverified');assert.equal(x.canDelete,false);
});
test('unknown columns, missing privilege and query exceptions fail closed',async()=>{
  for(const settings of [{schema:false},{fail:true}]){
    const f=mock(settings);const x=await check(f);
    assert.equal(x.status,'unverified');assert.equal(x.canDelete,false);
    assert.equal(JSON.stringify(x).includes('secret'),false);assert.ok(f.wasReleased());
  }
});
test('invalid, empty or excessive candidates never open privileged connection',async()=>{
  let connected=false;
  for(const candidates of [[],Array.from({length:101},()=>({provider:'s3',storageKey:'a'})),[{provider:'evil',storageKey:'a'}]]){
    const x=await inspectCrossTenantOwnership({connect:async()=>{connected=true},targetTenantId:TARGET,candidates});
    assert.equal(x.canDelete,false);
  }
  assert.equal(connected,false);
});
test('checks are parameterized and transaction is read only',async()=>{
  const f=mock();await check(f,'x\' OR 1=1 --');
  assert.ok(f.calls[0].sql.includes('READ ONLY'));
  for(const q of f.calls.filter(x=>x.sql.includes('AS foreign_reference'))) {
    assert.ok(q.sql.includes('=$1'));
    assert.equal(q.params[0],"x' OR 1=1 --");
    assert.equal(q.params[1],TARGET);
  }
  assert.equal(f.calls.at(-1).sql,'ROLLBACK');
  assert.equal(OTHER.length,36);
});
