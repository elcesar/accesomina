import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerEvidenceAvailabilityHandler } from '../worker-evidence-availability-route.js';
const ID='11111111-1111-4111-8111-111111111111', FOREIGN='22222222-2222-4222-8222-222222222222', UNREFERENCED='33333333-3333-4333-8333-333333333333';
const response=()=>({statusCode:200,headers:{},status(n){this.statusCode=n;return this},set(k,v){this.headers[k]=v;return this},json(v){this.body=v;return this}});
function fixture(overrides={}) {
 let checks=0,queries=[];
 const tenant='qa-tenant';
 const files=[ID,UNREFERENCED].map(id=>({id,tenant_id:tenant,entity_type:'worker',storage_provider:'s3',storage_key:`tenants/${tenant}/objects/${id}`,malware_status:'clean'}));
 const deps={isCommercial:()=>false,assertModuleAccess:()=>{},assertEntityTypeAccess:()=>{},assertSubscriptionFileAccess:()=>{},uploadDir:'/tmp',statLocal:async()=>({isFile:()=>true}),headS3:async()=>{checks++},withTenant:async (tenantId,fn)=>fn({query:async(sql,params)=>{queries.push({sql,params,tenantId});return {rows:sql.includes('tenant_module_state')?[{data:[{workerItems:[{fileId:ID},{fileId:FOREIGN}]}]}]:files}}}),...overrides};
 return {handler:createWorkerEvidenceAvailabilityHandler(deps),stats:()=>({checks,queries})};
}
test('checks only worker references and masks records outside the tenant',async()=>{
 const f=fixture(),res=response();await f.handler({auth:{tenantId:'qa-tenant'},query:{ids:[ID,FOREIGN,UNREFERENCED].join(',')}},res);
 assert.deepEqual(res.body.files,{[FOREIGN]:'unavailable',[UNREFERENCED]:'unavailable',[ID]:'available'});assert.equal(f.stats().checks,1);assert.ok(f.stats().queries.every(q=>q.params[0]==='qa-tenant'));assert.equal(res.headers['Cache-Control'],'private, no-store');
});
test('module denial and commercial context do not query files',async()=>{
 const denied=fixture({assertModuleAccess:()=>{throw Object.assign(new Error('denied'),{status:403})}});
 await assert.rejects(()=>denied.handler({auth:{tenantId:'qa-tenant'},query:{ids:ID}},response()),{status:403});assert.equal(denied.stats().queries.length,0);
 const commercial=fixture({isCommercial:()=>true}),res=response();await commercial.handler({auth:{tenantId:'qa-tenant'},query:{ids:ID}},res);assert.equal(res.statusCode,404);assert.equal(commercial.stats().queries.length,0);
});
test('denied file access is masked and validation occurs before database access',async()=>{
 const denied=fixture({assertSubscriptionFileAccess:()=>{throw new Error('denied')}}),res=response();await denied.handler({auth:{tenantId:'qa-tenant'},query:{ids:ID}},res);assert.equal(res.body.files[ID],'unavailable');assert.equal(denied.stats().checks,0);
 const invalid=fixture(),bad=response();await invalid.handler({auth:{tenantId:'qa-tenant'},query:{ids:'not-a-uuid'}},bad);assert.equal(bad.statusCode,400);assert.equal(invalid.stats().queries.length,0);
});
