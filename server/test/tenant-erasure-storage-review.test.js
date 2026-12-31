import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewTenantStorageEvidence } from '../tenant-erasure-storage-review.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const keyA = 'tenants/A/fictitious-a';
const keyB = 'tenants/B/fictitious-b';
const inspect = options => reviewTenantStorageEvidence({
  targetTenantId: A, inventoryComplete: true, crossTenantVisibilityVerified: true,
  allWritersDrained: true, historicalOrphans: 0, pendingUploads: 0, ...options,
});

test('key under B that is referenced by A and B is retained', () => {
  const x = inspect({manifest:[{provider:'s3',storageKey:keyB}],
    references:[{provider:'s3',storageKey:keyB,tenantId:A},{provider:'s3',storageKey:keyB,tenantId:B}]});
  assert.equal(x.canDelete,false);
  assert.equal(x.candidates[0].retain,true);
  assert.ok(x.candidates[0].reasons.includes('REFERENCED_BY_OTHER_TENANT'));
});
test('key under A also remains protected if B has a historical reference', () => {
  const x = inspect({manifest:[{provider:'s3',storageKey:keyA}],
    references:[{provider:'s3',storageKey:keyA,tenantId:A},{provider:'s3',storageKey:keyA,tenantId:B}]});
  assert.ok(x.candidates[0].reasons.includes('REFERENCED_BY_OTHER_TENANT'));
  assert.equal(x.canClaimStorageComplete,false);
});
test('prefix and empty tenant-scoped search are not proof of ownership', () => {
  const x = inspect({manifest:[{provider:'s3',storageKey:keyA}],references:[],crossTenantVisibilityVerified:false});
  assert.ok(x.reasons.includes('GLOBAL_VISIBILITY_UNVERIFIED'));
  assert.ok(x.candidates[0].reasons.includes('NO_PROVEN_REFERENCES'));
});
test('zero known manifest rows does not imply absence of storage orphans', () => {
  const x = inspect({manifest:[],references:[],historicalOrphans:null,pendingUploads:null});
  assert.equal(x.candidateCount,0);
  assert.equal(x.reconciliationRequired,true);
  assert.ok(x.reasons.includes('HISTORICAL_ORPHANS_UNRESOLVED'));
  assert.ok(x.reasons.includes('UPLOADS_UNRESOLVED'));
});
test('even apparently complete client-provided facts can never authorize deletion', () => {
  const x = inspect({manifest:[{provider:'s3',storageKey:keyA}],
    references:[{provider:'s3',storageKey:keyA,tenantId:A}]});
  assert.deepEqual([x.diagnosticOnly,x.canDelete,x.canClaimStorageComplete],[true,false,false]);
  assert.ok(x.reasons.includes('GLOBAL_DELETION_AUTHORIZATION_NOT_IMPLEMENTED'));
  assert.equal(JSON.stringify(x).includes('fictitious-a'), false);
  assert.equal(JSON.stringify(x).includes('tenants/'), false);
});
test('malformed evidence fails closed', () => {
  const x = inspect({manifest:[null,{provider:'unknown',storageKey:keyA}], references:null});
  assert.ok(x.reasons.includes('INVALID_EVIDENCE'));
  assert.equal(x.canDelete,false);
  assert.ok(x.candidates.every(c=>c.retain===true));
});
