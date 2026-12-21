import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveOperationalAlerts } from '../../nexo-v2/src/services/operational-alerts.js';
import { WORKER_COMPLIANCE_REQUIREMENTS, workerItemMatchesRequirement } from '../../nexo-v2/src/services/worker-document-status.js';
const id='11111111-1111-4111-8111-111111111111';
const state={trabajadores:[{id:'person-qa',nombre:'Persona QA',workerItems:[{id:'cv-qa',type:'documento',name:'Certificado AFP',fileId:id}]}]};
const afp=files=>deriveOperationalAlerts(state,files).find(alert=>alert.id.endsWith('Certificado AFP'));
test('alerts identify unverified access without claiming absence or blocking',()=>{
 for(const [stateValue,label] of [['forbidden','No verificable con tus permisos'],['error','No se pudo verificar'],['pending','Verificación pendiente']]){
  const alert=afp({[id]:stateValue});assert.match(alert.msg,new RegExp(label));assert.equal(alert.blocksOperation,false);assert.equal(alert.advisory,true);assert.doesNotMatch(alert.msg,/falta/);
 }
});
test('confirmed missing evidence generates a separate alert; valid evidence does not',()=>{
 assert.match(afp({[id]:'unavailable'}).msg,/Archivo no disponible/);
 assert.equal(afp({[id]:'available'}),undefined);
});

test('canonical document type matches profile even with a custom name and retains physical verification',()=>{
 const input={trabajadores:[{id:'person-qa',nombre:'Persona QA',workerItems:[{id:'health',type:'documento',documentType:'HEALTH_INSURANCE_CERTIFICATE',name:'Respaldo salud',fileId:id,vence:'2099-01-01'}]}]};
 const health=files=>deriveOperationalAlerts(input,files).find(alert=>alert.id.endsWith('Certificado Fonasa o Isapre'));
 assert.equal(health({[id]:'available'}),undefined);
 assert.match(health({[id]:'unavailable'}).msg,/Archivo no disponible/);
 assert.match(health({[id]:'error'}).msg,/No se pudo verificar/);
 assert.equal(health({[id]:'error'}).blocksOperation,false);
});

test('a canonical document for a different requirement cannot satisfy another by name',()=>{
 const input={trabajadores:[{id:'person-qa',nombre:'Persona QA',workerItems:[{id:'other',type:'documento',documentType:'AFP_CERTIFICATE',name:'Certificado Fonasa',fileId:id}]}]};
 const alerts=deriveOperationalAlerts(input,{[id]:'available'});
 assert.match(alerts.find(alert=>alert.id.endsWith('Certificado Fonasa o Isapre')).msg,/falta/);
 assert.equal(alerts.find(alert=>alert.id.endsWith('Certificado AFP')),undefined);
});

test('canonical identity matches the profile for every requirement represented in alerts',()=>{
 const cases=[
  ['IDENTITY_CARD','Cédula de identidad'],['EMPLOYMENT_CONTRACT','Contrato de trabajo'],
  ['AFP_CERTIFICATE','Certificado AFP'],['HEALTH_INSURANCE_CERTIFICATE','Certificado Fonasa o Isapre'],
  ['MEDICAL_EXAM','Examen preocupacional'],['ODI_ACKNOWLEDGMENT','ODI / Derecho a Saber'],
  ['INTERNAL_REGULATION_ACKNOWLEDGMENT','Reglamento Interno'],
 ];
 for(const [code,label] of cases){
  const requirement=WORKER_COMPLIANCE_REQUIREMENTS.find(row=>row.documentType===code);
  const item={type:requirement.type,documentType:code,name:'Respaldo QA',fileId:id,vence:'2099-01-01',files:[{side:'front',fileId:id},{side:'back',fileId:id}]};
  const input={trabajadores:[{id:'person-qa',nombre:'Persona QA',workerItems:[item]}]};
  assert.equal(workerItemMatchesRequirement(item,requirement),true,code);
  assert.equal(deriveOperationalAlerts(input,{[id]:'available'}).find(alert=>alert.id.endsWith(label)),undefined,code);
  assert.match(deriveOperationalAlerts(input,{[id]:'unavailable'}).find(alert=>alert.id.endsWith(label)).msg,/Archivo no disponible/,code);
 }
});
