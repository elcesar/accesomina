import test from 'node:test';
import assert from 'node:assert/strict';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { discoverS3ReconciliationCandidates } from '../storage-reconciliation-s3-discovery.js';
const tenant='11111111-1111-4111-8111-111111111111';
const prefix=`tenants/${tenant}/objects/`;
const bucket='qa-disposable-bucket';
const scan=client=>discoverS3ReconciliationCandidates({client,tenantId:tenant,bucket});

test('paginates a tenant prefix without writing or asserting completeness',async()=>{
  const commands=[];
  const client={send:async command=>{
    assert.ok(command instanceof ListObjectsV2Command);
    commands.push(command.input);
    return commands.length===1?
      {Contents:[{Key:prefix+'a'}],IsTruncated:true,NextContinuationToken:'opaque-next'}:
      {Contents:[{Key:prefix+'b'}],IsTruncated:false};
  }};
  const result=await scan(client);
  assert.equal(commands.length,2);
  assert.equal(commands[0].Prefix,prefix);
  assert.equal(commands[1].ContinuationToken,'opaque-next');
  assert.deepEqual(result.observations.map(x=>x.key),[prefix+'a',prefix+'b']);
  assert.equal(result.inventoryComplete,false);
  assert.equal(result.canDelete,false);
  assert.equal(result.versionsReviewed,false);
});
test('empty listing cannot certify storage clean',async()=>{
  const result=await scan({send:async()=>({Contents:[],IsTruncated:false})});
  assert.equal(result.observations.length,0);assert.equal(result.inventoryComplete,false);
});
test('malformed pagination and a cross-tenant response fail closed',async()=>{
  await assert.rejects(scan({send:async()=>({Contents:[],IsTruncated:true})}),{code:'S3_RECONCILIATION_PAGINATION_UNVERIFIED'});
  await assert.rejects(scan({send:async()=>({Contents:[{Key:'tenants/other/file'}],IsTruncated:false})}),{code:'S3_RECONCILIATION_SCOPE_MISMATCH'});
});
test('limits enumerations and never issues a destructive S3 command',async()=>{
  await assert.rejects(discoverS3ReconciliationCandidates({
    client:{send:async()=>({Contents:[{Key:prefix+'1'},{Key:prefix+'2'}]})},
    tenantId:tenant,bucket,maxKeys:1
  }),{code:'S3_RECONCILIATION_LIMIT_EXCEEDED'});
});
