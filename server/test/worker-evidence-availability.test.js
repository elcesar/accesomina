import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { workerEvidenceAvailability } from '../worker-evidence-availability.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const tenantId='tenant-qa';
const file = (n, overrides={}) => ({id:id(n),tenant_id:tenantId,storage_key:`tenants/${tenantId}/objects/${n}`,storage_provider:'s3',malware_status:'clean',...overrides});
const options = (files, extra={}) => ({ tenantId, files, workers:[{workerItems:files.map(f => ({fileId:f.id}))}], requestedIds:files.map(f => f.id), canRead:()=>true, headS3:async()=>{}, statLocal:fs.stat, uploadDir:os.tmpdir(), ...extra });

test('physical existence and storage failure are different, with unauthorized records masked', async()=>{
 const files=[1,2,3,4,5,6].map(n=>file(n));
 files[3].tenant_id='other'; files[4].malware_status='pending';
 const result=await workerEvidenceAvailability(options(files,{canRead:f=>f.id!==id(6),headS3:async key=>{if(key.endsWith('/2'))throw Object.assign(new Error(),{$metadata:{httpStatusCode:404}});if(key.endsWith('/3'))throw Object.assign(new Error(),{name:'NoSuchKey',$metadata:{httpStatusCode:403}})}}));
 assert.deepEqual(result,{[id(1)]:'available',[id(2)]:'unavailable',[id(3)]:'error',[id(4)]:'unavailable',[id(5)]:'unavailable',[id(6)]:'forbidden'});
});
test('only worker references may be checked, including two-sided and shared references',async()=>{
 const files=[file(1),file(2),file(3)];
 let calls=0;
 const result=await workerEvidenceAvailability(options(files,{workers:[{workerItems:[{files:[{fileId:id(1),side:'front'},{fileId:id(2),side:'back'}]}]},{workerItems:[{fileId:id(1)}]}],headS3:async()=>{calls++}}));
 assert.equal(calls,2); assert.deepEqual(result,{[id(3)]:'unavailable',[id(1)]:'available',[id(2)]:'available'});
});
test('local files are checked without traversal, distinguishing missing from I/O failure',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nexo-evidence-'));
 try {
  const files=[file(1,{storage_provider:'local'}),file(2,{storage_provider:'local'}),file(3,{storage_provider:'local',storage_key:`tenants/${tenantId}/../elsewhere`})];
  await fs.mkdir(path.join(dir,`tenants/${tenantId}/objects`),{recursive:true}); await fs.writeFile(path.join(dir,files[0].storage_key),'QA');
  const result=await workerEvidenceAvailability(options(files,{uploadDir:dir}));
  assert.deepEqual(result,{[id(3)]:'unavailable',[id(1)]:'available',[id(2)]:'unavailable'});
 } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
test('deduplicates shared objects and bounds concurrency and request size',async()=>{
 const files=Array.from({length:20},(_,i)=>file(i+1)); files[1].storage_key=files[0].storage_key;
 let active=0,max=0,calls=0;
 const result=await workerEvidenceAvailability(options(files,{headS3:async()=>{calls++;active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,5));active--}}));
 assert.equal(Object.keys(result).length,20);assert.equal(calls,19);assert.ok(max<=6);
 await assert.rejects(()=>workerEvidenceAvailability(options(files,{requestedIds:Array.from({length:101},(_,i)=>id(i))})),{code:'INVALID_EVIDENCE_IDS'});
 await assert.rejects(()=>workerEvidenceAvailability(options(files,{requestedIds:['not-a-uuid']})),{code:'INVALID_EVIDENCE_IDS'});
});

test('stalled storage check is aborted and reported as an error',async()=>{
 const files=[file(1)];let aborted=false;
 const result=await workerEvidenceAvailability(options(files,{timeoutMs:10,headS3:async (_key,{abortSignal})=>new Promise((_resolve,reject)=>abortSignal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'))}))}));
 assert.equal(result[id(1)],'error');assert.equal(aborted,true);
});

test('denied access hides malware and deletion status and never checks storage',async()=>{
 const files=[file(1),file(2,{malware_status:'pending'}),file(3,{deleted_at:'2026-01-01'})];let checks=0;
 const result=await workerEvidenceAvailability(options(files,{canRead:()=>false,headS3:async()=>{checks++}}));
 assert.deepEqual(Object.values(result),['forbidden','forbidden','forbidden']);assert.equal(checks,0);
});
