import test from 'node:test';
import assert from 'node:assert/strict';
import { verifiedDocumentStatus } from '../../nexo-v2/src/services/verified-document-status.js';
const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
test('the table distinguishes pending, verification error and confirmed absence',()=>{
 const item={type:'cv',documentType:'CV',name:'CV',fileId:a};
 assert.equal(verifiedDocumentStatus(item,{}).label,'Verificación pendiente');
 assert.equal(verifiedDocumentStatus(item,{[a]:'error'}).label,'No se pudo verificar');
 assert.equal(verifiedDocumentStatus(item,{[a]:'unavailable'}).label,'Archivo no disponible');
 assert.equal(verifiedDocumentStatus(item,{[a]:'available'}).label,'Vigente');
 assert.equal(item.fileAvailability,undefined);
});
test('both sides must be verified, without attaching verification data to the worker',()=>{
 const item={type:'documento',documentType:'IDENTITY_CARD',name:'Cédula',vence:'2099-01-01',files:[{side:'front',fileId:a},{side:'back',fileId:b}]};
 assert.equal(verifiedDocumentStatus(item,{[a]:'available',[b]:'unavailable'}).label,'Archivo no disponible');
 assert.equal(verifiedDocumentStatus(item,{[a]:'available',[b]:'available'}).label,'Vigente');
 assert.deepEqual(Object.keys(item.files[0]),['side','fileId']);
});
test('a worker without access to evidence has no numeric compliance result', async()=>{
 const {verifiedWorkerSummary}=await import('../../nexo-v2/src/services/verified-document-status.js');
 const worker={workerItems:[{type:'cv',documentType:'CV',name:'CV actualizado',fileId:a}]};
 assert.equal(verifiedWorkerSummary(worker,{[a]:'forbidden'}).percentage,null);
 assert.equal(verifiedWorkerSummary(worker,{[a]:'forbidden'}).label,'No verificable con tus permisos');
 assert.equal(verifiedWorkerSummary(worker,{[a]:'error'}).label,'No se pudo verificar');
 assert.equal(verifiedWorkerSummary(worker,{[a]:'available'}).percentage,10);
 assert.equal(verifiedWorkerSummary(worker,{[a]:'unavailable'}).percentage,0);
});
