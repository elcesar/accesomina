import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeS3Head, sameS3Identity, probeS3Object } from '../storage-reconciliation-s3-identity.js';

const when=new Date('2026-01-01T12:00:00.000Z');
const head={VersionId:'v-123',ETag:'"opaque-tag"',ContentLength:123,LastModified:when};
test('HEAD identity captures version, ETag, size and last modification',()=>{
 const identity=normalizeS3Head(head);
 assert.deepEqual(identity,{status:'versioned',versionId:'v-123',
   etag:'"opaque-tag"',contentLength:123,lastModified:when.toISOString()});
 assert.ok(sameS3Identity(identity,{...identity}));
 assert.ok(!sameS3Identity(identity,{...identity,versionId:'v-124'}));
 assert.ok(!sameS3Identity(identity,{...identity,etag:'"another-tag"'}));
 assert.ok(!sameS3Identity(identity,{...identity,contentLength:124}));
 assert.ok(!sameS3Identity(identity,{...identity,lastModified:'2026-01-02T12:00:00.000Z'}));
});
test('unversioned object never becomes versioned evidence',()=>{
 const id=normalizeS3Head({...head,VersionId:'null'});
 assert.equal(id.status,'unversioned');
 assert.equal(id.versionId,null);
 assert.ok(!sameS3Identity(id,{...id,status:'versioned',versionId:'v-123'}));
});
test('malformed, missing, delete marker and unauthorized namespace fail closed',async()=>{
 for(const bad of [null,{}, {...head,ETag:null},
   {...head,ContentLength:-1},{...head,DeleteMarker:true}])
   assert.equal(normalizeS3Head(bad),null);
 assert.equal(await probeS3Object({provider:'s3',namespace:'untrusted-other-bucket',key:'foo'}),null);
 assert.equal(await probeS3Object({provider:'local',namespace:'local',key:'foo'}),null);
});
