import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveOperationalAlerts } from '../../nexo-v2/src/services/operational-alerts.js';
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
