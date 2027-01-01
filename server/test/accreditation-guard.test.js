import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAccreditation, assertAccreditationSnapshot, enteringAccreditation } from '../accreditation-guard.js';
import { friendlyApiError } from '../../nexo-v2/src/services/api.js';
import { WORKER_COMPLIANCE_REQUIREMENTS } from '../../nexo-v2/src/services/worker-document-status.js';
const id='00000000-0000-4000-8000-000000000001', tenantId='t1';
const worker={id:'w',workerItems:WORKER_COMPLIANCE_REQUIREMENTS.map((r,i)=>({...r,id:`doc${i}`,fileId:id,vence:'2099-12-31',...(r.documentType==='IDENTITY_CARD'?{files:[{side:'front',fileId:id},{side:'back',fileId:id}]}:{})}))};
const old=[{id:'a',trabId:'w',recruitmentStage:'contrato_firmado'}];
const next=[{id:'a',trabId:'w',recruitmentStage:'acreditacion_enviada'}];
const dbfile={id,tenant_id:tenantId,entity_type:'trabajador',storage_provider:'local',storage_key:'tenants/t1/archivo',malware_status:'clean',deleted_at:null};
function fixture({person=worker,file=dbfile,restrictions=[],stat=async()=>({isFile:()=>true}),permitted=true,zone='America/Santiago',clock=()=>new Date()}={}) {
  const state={trabajadores:[person],asignaciones:old,restricted:restrictions};
  const client={query:async sql=>({rows:sql.includes('tenant_module_state')?Object.entries(state).map(([module_key,data])=>({module_key,data,version:1})):sql.includes('tenant_settings')?[{operational_time_zone:zone}]:file?[file]:[]})};
  return {state,client,args:{auth:{tenantId,operationalTimeZone:zone},clock,changes:{asignaciones:{data:next}},withTenant:async(_,f)=>f(client),assertModuleAccess:()=>{},assertEntityTypeAccess:()=>{if(!permitted)throw new Error('denied')},assertSubscriptionFileAccess:()=>{},statLocal:stat,headS3:async()=>{},uploadDir:'/tmp'}};
}
test('identifies direct and legacy transitions without blocking edits to old accreditation',()=>{
 assert.equal(enteringAccreditation(old,next).length,1);
 assert.equal(enteringAccreditation(next,next).length,0);
 assert.equal(enteringAccreditation(next,[{...next[0],trabId:'other'}]).length,1);
 assert.equal(enteringAccreditation([{...next[0],mantId:'order-1'}],[{...next[0],mantId:'order-2'}]).length,1);
 const legacy={trabId:'w',mantId:'order-1',estadoGestion:'habilitado'};
 assert.equal(enteringAccreditation([legacy],[legacy]).length,0);
 assert.equal(enteringAccreditation([legacy],[{...legacy,mantId:'order-2'}]).length,1);
 assert.equal(enteringAccreditation(old,[{...old[0],estadoGestion:'habilitado',recruitmentStage:undefined}]).length,1);
});
test('only advances with all required evidence available and an unchanged snapshot',async()=>{
 const f=fixture(); const snap=await prepareAccreditation(f.args);
 await assertAccreditationSnapshot(f.client,tenantId,snap,f.state,{...f.state,asignaciones:next},{trabajadores:1,asignaciones:1,restricted:1});
});
test('legacy whitespace around a valid non-Santiago zone does not create a false conflict',async()=>{
 const f=fixture({zone:'Asia/Tokyo'}); const snap=await prepareAccreditation(f.args);
 const legacyClient={query:async(sql,...args)=>sql.includes('tenant_settings')?{rows:[{operational_time_zone:' Asia/Tokyo '}]}:f.client.query(sql,...args)};
 await assertAccreditationSnapshot(legacyClient,tenantId,snap,f.state,{...f.state,asignaciones:next},{trabajadores:1,asignaciones:1,restricted:1});
});
test('rejects missing, expired, restricted, forbidden and storage-failure evidence',async()=>{
 for(const f of [fixture({file:null}),fixture({person:{...worker,workerItems:worker.workerItems.slice(1)}}),fixture({person:{...worker,workerItems:worker.workerItems.map(x=>({...x,vence:'2000-01-01'}))}}),fixture({restrictions:[{workerId:'w',estado:'activa'}]}),fixture({permitted:false}),fixture({stat:async()=>{throw new Error('I/O')}})]) await assert.rejects(prepareAccreditation(f.args),{code:'ACCREDITATION_EVIDENCE_REQUIRED'});
});
test('rejects concurrent worker change or evidence deletion',async()=>{
 const f=fixture();const snap=await prepareAccreditation(f.args);
 const clean={...f.state,asignaciones:next};
 await assert.rejects(assertAccreditationSnapshot(f.client,tenantId,snap,f.state,clean,{trabajadores:2,asignaciones:1,restricted:1}),{code:'ACCREDITATION_VERSION_CONFLICT'});
 const removed={query:async()=>({rows:[]})};
 await assert.rejects(assertAccreditationSnapshot(removed,tenantId,snap,f.state,clean,{trabajadores:1,asignaciones:1,restricted:1}),{code:'ACCREDITATION_VERSION_CONFLICT'});
});

test('client presents actionable accreditation errors without technical codes',()=>{for(const code of ['ACCREDITATION_EVIDENCE_REQUIRED','ACCREDITATION_VERSION_CONFLICT','ACCREDITATION_TOO_MANY_EVIDENCES','ACCREDITATION_VERIFICATION_TIMEOUT','ACCREDITATION_IMPORT_REQUIRES_REVIEW']){const text=friendlyApiError(code,409);assert.ok(text.length>20);assert.ok(!text.includes(code));}});

test('storage verification has an overall deadline and fails closed', async()=>{
 const f=fixture({stat:()=>new Promise(()=>{})});
 await assert.rejects(prepareAccreditation({...f.args,deadlineMs:20}),{code:'ACCREDITATION_VERIFICATION_TIMEOUT'});
});


test('accreditation uses each authenticated tenant zone without shared mutable dates', async () => {
 const person={...worker,workerItems:worker.workerItems.map(item=>({...item,vence:'2026-12-19'}))};
 const clock=()=>new Date('2026-12-19T15:30:00Z');
 const chile=fixture({person,zone:'America/Santiago',clock}), tokyo=fixture({person,zone:'Asia/Tokyo',clock});
 const [valid,expired] = await Promise.allSettled([prepareAccreditation(chile.args),prepareAccreditation(tokyo.args)]);
 assert.equal(valid.status,'fulfilled');
 assert.equal(expired.status,'rejected');
 assert.equal(expired.reason.code,'ACCREDITATION_EVIDENCE_REQUIRED');
 await assertAccreditationSnapshot(chile.client,tenantId,valid.value,chile.state,{...chile.state,asignaciones:next},{trabajadores:1,asignaciones:1,restricted:1},clock);
});

test('accreditation rechecks day zero after crossing midnight or changing the zone before write', async () => {
 const person={...worker,workerItems:worker.workerItems.map(item=>({...item,vence:'2026-12-19'}))};
 const clock=()=>new Date('2026-12-20T02:59:59Z');
 const f=fixture({person,clock}); const snap=await prepareAccreditation(f.args);
 const clean={...f.state,asignaciones:next}, versions={trabajadores:1,asignaciones:1,restricted:1};
 await assert.rejects(assertAccreditationSnapshot(f.client,tenantId,snap,f.state,clean,versions,()=>new Date('2026-12-20T03:00:00Z')),{code:'ACCREDITATION_EVIDENCE_REQUIRED'});
 const changed={query:async (sql,...args)=>sql.includes('tenant_settings')?{rows:[{operational_time_zone:'Asia/Tokyo'}]}:f.client.query(sql,...args)};
 await assert.rejects(assertAccreditationSnapshot(changed,tenantId,snap,f.state,clean,versions,clock),{code:'ACCREDITATION_VERSION_CONFLICT'});
});
