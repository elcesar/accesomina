import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { commercialVerificationError,verifySubscriptionDocumentPhysical } from '../subscription-document-physical.js';

const bytes=Buffer.from('%PDF-1.4\nEvidencia ficticia');
const hash=createHash('sha256').update(bytes).digest('hex');
const fakeFile={storage_provider:'local',storage_key:'qa/comercial.pdf',sha256:hash,byte_size:bytes.length};
const denied=error=>error.code==='SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE'&&error.status===409&&!error.message.includes('qa/comercial.pdf');
const retry=error=>error.code==='SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE'&&error.status===503&&!error.message.includes('qa/comercial.pdf');

test('almacenamiento local de solo lectura: detecta ausencia, hash incorrecto y rutas externas',async()=>{
 const source=fileURLToPath(import.meta.url),root=path.dirname(source),content=await fs.readFile(source);
 const document={storage_provider:'local',storage_key:path.basename(source),sha256:createHash('sha256').update(content).digest('hex'),byte_size:content.length};
 await verifySubscriptionDocumentPhysical(document,{root});
 await assert.rejects(()=>verifySubscriptionDocumentPhysical({...document,sha256:'a'.repeat(64)},{root}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical({...document,storage_key:'archivo-qa-inexistente-629.pdf'},{root}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(document,{root:path.join(root,'directorio-qa-inexistente-629')}),retry);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical({...document,storage_key:'/etc/passwd'},{root}),denied);
});

test('S3 simulado: comprueba bytes, tamaño y errores sin revelar clave o contactar AWS',async()=>{
 const file={...fakeFile,storage_provider:'s3'};
 const client=(result)=>({send:async(command,options)=>{assert.equal(command.input.Bucket,'qa-bucket');assert.equal(command.input.Key,file.storage_key);assert.ok(options.abortSignal);if(result instanceof Error)throw result;return result;}});
 await verifySubscriptionDocumentPhysical(file,{client:client({ContentLength:bytes.length,Body:Readable.from([bytes])}),bucket:'qa-bucket'});
 await verifySubscriptionDocumentPhysical(file,{client:client({ContentLength:bytes.length,Body:Readable.from([bytes.subarray(0,5),bytes.subarray(5)])}),bucket:'qa-bucket',expectedBytes:bytes});
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client({ContentLength:bytes.length,Body:Readable.from([bytes])}),bucket:'qa-bucket',expectedBytes:Buffer.alloc(bytes.length,120)}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client({ContentLength:bytes.length,Body:Readable.from([Buffer.alloc(bytes.length,120)])}),bucket:'qa-bucket'}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client({ContentLength:bytes.length+1,Body:Readable.from([bytes])}),bucket:'qa-bucket'}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client({Body:Readable.from([Buffer.alloc(bytes.length+1,120)])}),bucket:'qa-bucket'}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client(Object.assign(new Error('clave reservada qa/comercial.pdf'),{name:'NoSuchKey'})),bucket:'qa-bucket'}),denied);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client(Object.assign(new Error('clave reservada qa/comercial.pdf'),{name:'AccessDenied'})),bucket:'qa-bucket'}),retry);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client(Object.assign(new Error('almacenamiento no disponible'),{name:'NoSuchBucket',$metadata:{httpStatusCode:404}})),bucket:'qa-bucket'}),retry);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client(new Error('caída temporal qa/comercial.pdf')),bucket:'qa-bucket'}),retry);
 await assert.rejects(()=>verifySubscriptionDocumentPhysical(file,{client:client({}),bucket:''}),retry);
});

test('metadatos históricos desconocidos o tamaños excesivos se detienen de forma conservadora',async()=>{
 for(const value of [{...fakeFile,sha256:'qa'},{...fakeFile,byte_size:25*1024*1024+1},{...fakeFile,byte_size:null},{...fakeFile,byte_size:''},{...fakeFile,storage_key:''}])
  await assert.rejects(()=>verifySubscriptionDocumentPhysical(value),denied);
});

test('recarga comercial diferencia ausencia confirmada de fallo temporal sin exponer la clave',()=>{
 const confirmed=commercialVerificationError(Object.assign(new Error('private storage key'),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE'}));
 assert.equal(confirmed.status,409);assert.equal(confirmed.code,'SUBSCRIPTION_DOCUMENT_UNAVAILABLE');assert.ok(!confirmed.message.includes('private storage key'));
 for(const original of [Object.assign(new Error('private storage key'),{code:'SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE'}),new Error('private storage key')]){
  const mapped=commercialVerificationError(original);
  assert.equal(mapped.status,503);assert.equal(mapped.code,'SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE');assert.ok(!mapped.message.includes('private storage key'));
 }
});
