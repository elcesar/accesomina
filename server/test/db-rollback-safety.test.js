import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://qa:qa@127.0.0.1:1/qa';
const {pool,withTenant}=await import('../db.js');

async function scenario({operationError=null,commitError=null,rollbackError=null}) {
 const queries=[],releases=[];
 const client={
  async query(sql){queries.push(sql);if(sql==='COMMIT'&&commitError)throw commitError;if(sql==='ROLLBACK'&&rollbackError)throw rollbackError;return {rows:[]}},
  release(error){releases.push(error)}
 };
 const stub=mock.method(pool,'connect',async()=>client);
 try {
  const result=await withTenant('test-tenant',async()=>{if(operationError)throw operationError;return 42}).then(value=>({value}),error=>({error}));
  return {result,queries,releases};
 } finally {stub.mock.restore()}
}

test('commits successful operation and returns pool client',async()=>{
 const r=await scenario({});assert.equal(r.result.value,42);assert.equal(r.queries.at(-1),'COMMIT');assert.deepEqual(r.releases,[undefined]);
});
test('preserves operational error on successful rollback',async()=>{
 const original=new Error('operation failure');const r=await scenario({operationError:original});assert.equal(r.result.error,original);assert.equal(r.queries.at(-1),'ROLLBACK');assert.deepEqual(r.releases,[undefined]);
});
test('preserves original error and discards connection on rollback failure',async()=>{
 const original=new Error('operation failure'),rollback=new Error('rollback failed');
 const r=await scenario({operationError:original,rollbackError:rollback});assert.equal(r.result.error,original);assert.deepEqual(r.releases,[rollback]);
});
test('commit uncertainty and failed rollback discards unhealthy client',async()=>{
 const commit=new Error('commit uncertain'),rollback=new Error('rollback failed');
 const r=await scenario({commitError:commit,rollbackError:rollback});assert.equal(r.result.error,commit);assert.deepEqual(r.releases,[rollback]);
});