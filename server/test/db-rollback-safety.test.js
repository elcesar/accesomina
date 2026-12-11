import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { pool, withTenant } from '../db.js';

async function run(failRollback, operation, commitError=null) {
  const calls=[]; const releases=[]; const rollbackError=new Error('synthetic rollback failure');
  const client={query:async(sql)=>{calls.push(sql);if(sql==='ROLLBACK'&&failRollback)throw rollbackError;if(sql==='COMMIT'&&commitError)throw commitError;return {rows:[]}},release:(error)=>releases.push(error)};
  const connection=mock.method(pool,'connect',async()=>client);
  try { const result=await withTenant('qa-tenant',operation).then(value=>({value}),error=>({error}));return {result,calls,releases,rollbackError}; }
  finally { connection.mock.restore(); }
}

test('successful transaction commits and returns healthy connection',async()=>{
  const r=await run(false,async()=>42);assert.equal(r.result.value,42);assert.equal(r.calls.at(-1),'COMMIT');assert.deepEqual(r.releases,[undefined]);
});
test('operation failure preserves error and returns connection after successful rollback',async()=>{
  const original=new Error('synthetic operation failure');const r=await run(false,async()=>{throw original});assert.equal(r.result.error,original);assert.equal(r.calls.at(-1),'ROLLBACK');assert.deepEqual(r.releases,[undefined]);
});
test('failed rollback preserves original error and discards unhealthy connection',async()=>{
  const original=new Error('synthetic operation failure');const r=await run(true,async()=>{throw original});assert.equal(r.result.error,original);assert.equal(r.calls.at(-1),'ROLLBACK');assert.equal(r.releases[0],r.rollbackError);
});
test('uncertain commit followed by failed rollback retains commit error and discards connection',async()=>{
  const commitError=new Error('synthetic commit failure');const r=await run(true,async()=>42,commitError);assert.equal(r.result.error,commitError);assert.equal(r.calls.at(-1),'ROLLBACK');assert.equal(r.releases[0],r.rollbackError);
});
