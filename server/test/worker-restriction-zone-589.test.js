import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareAccreditation } from '../accreditation-guard.js'
import { WORKER_COMPLIANCE_REQUIREMENTS } from '../../nexo-v2/src/services/worker-document-status.js'
const fid='00000000-0000-4000-8000-000000000001'
const person={id:'w',workerItems:WORKER_COMPLIANCE_REQUIREMENTS.map((r,i)=>({...r,id:`doc${i}`,fileId:fid,vence:'2099-12-31',...(r.documentType==='IDENTITY_CARD'?{files:[{side:'front',fileId:fid},{side:'back',fileId:fid}]}:{})}))}
const old=[{id:'a',trabId:'w',recruitmentStage:'contrato_firmado'}]
const next=[{id:'a',trabId:'w',recruitmentStage:'acreditacion_enviada'}]
function fixture(zone){
 const state={trabajadores:[person],asignaciones:old,restricted:[{workerId:'w',estado:'activa',hasta:'2026-12-31'}]}
 const file={id:fid,tenant_id:'qa',entity_type:'trabajador',storage_provider:'local',storage_key:'tenants/qa/fixture',malware_status:'clean',deleted_at:null}
 const client={query:async sql=>({rows:sql.includes('tenant_module_state')?Object.entries(state).map(([module_key,data])=>({module_key,data,version:1})):[file]})}
 return {auth:{tenantId:'qa',operationalTimeZone:zone},clock:()=>new Date('2026-12-31T15:30:00Z'),changes:{asignaciones:{data:next}},withTenant:async(_,f)=>f(client),assertModuleAccess:()=>{},assertEntityTypeAccess:()=>{},assertSubscriptionFileAccess:()=>{},statLocal:async()=>({isFile:()=>true}),headS3:async()=>{},uploadDir:'/tmp'}
}
test('la restricción vigente sigue el día operacional de cada empresa sin compartir fecha',async()=>{
 const results=await Promise.allSettled([prepareAccreditation(fixture('America/Santiago')),prepareAccreditation(fixture('Asia/Tokyo'))])
 assert.equal(results[0].status,'rejected','Chile aún está el 31, la restricción sigue vigente')
 assert.equal(results[1].status,'fulfilled','Tokio ya está el 1, la restricción terminó')
})

import { setOperationalTimeZone } from '../../nexo-v2/src/services/calendar-date.js'
import { hasActiveRestriction, operationalStatus, workerOperationalAssignments } from '../../nexo-v2/src/services/worker-segments.js'
import { validateTenantState } from '../validation.js'
import { operationalDay } from '../../shared/operational-date.js'
const simpleWorker={id:'w',nombre:'Persona QA',rut:'11.111.111-1',disponibilidad:'disponible'}
const order={id:'o',nombre:'Orden QA',estado:'activo',termino:'2026-12-31'}
const assigned={id:'a',trabId:'w',mantId:'o',estado:'confirmado'}
const restriction={workerId:'w',estado:'activa',hasta:'2026-12-31'}
test('ficha/lista usan día de empresa para restricciones y fechas operacionales',t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-31T15:30:00Z')})
 try {
  setOperationalTimeZone('America/Santiago')
  assert.equal(hasActiveRestriction(simpleWorker,[restriction]),true)
  assert.equal(workerOperationalAssignments(simpleWorker,[assigned],[order]).current.length,1)
  assert.equal(operationalStatus(simpleWorker,[assigned],[],[order]),'asignado')
  setOperationalTimeZone('Asia/Tokyo')
  assert.equal(hasActiveRestriction(simpleWorker,[restriction]),false)
  assert.equal(workerOperationalAssignments(simpleWorker,[assigned],[order]).current.length,0)
  assert.equal(operationalStatus(simpleWorker,[assigned],[],[order]),'disponible')
 } finally {setOperationalTimeZone('America/Santiago');t.mock.timers.reset()}
})
test('validación de nuevas asignaciones recibe el día de la empresa',()=>{
 const prev={trabajadores:[simpleWorker],mantenciones:[order],asignaciones:[],restricted:[restriction]}
 const proposed={...structuredClone(prev),asignaciones:[assigned]}
 const sameInstant=new Date('2026-12-31T15:30:00Z')
 assert.throws(()=>validateTenantState(proposed,{previousState:prev,today:operationalDay(sameInstant,'America/Santiago')}),{code:'WORKER_NOT_AVAILABLE'})
 assert.doesNotThrow(()=>validateTenantState(proposed,{previousState:prev,today:operationalDay(sameInstant,'Asia/Tokyo')}))
})
test('restricción sigue vigente hasta el fin del día en transición DST de Santiago',t=>{
 const r={...restriction,hasta:'2026-04-04'}
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-04-05T03:59:59Z')})
 try {setOperationalTimeZone('America/Santiago');assert.equal(hasActiveRestriction(simpleWorker,[r]),true);t.mock.timers.setTime(new Date('2026-04-05T04:00:00Z').getTime());assert.equal(hasActiveRestriction(simpleWorker,[r]),false)} finally {setOperationalTimeZone('America/Santiago');t.mock.timers.reset()}
})

test('bloquea la zona vigente por empresa y usa la zona final del respaldo', async () => {
  const { assignmentWriteDay } = await import('../operational-write-day.js');
  const instant = () => new Date('2026-12-31T15:30:00Z');
  const calls = [];
  const client = zone => ({ query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{ operational_time_zone: zone }] };
  } });
  const [chile, tokyo] = await Promise.all([
    assignmentWriteDay(client('America/Santiago'), 'A', { clock: instant }),
    assignmentWriteDay(client('Asia/Tokyo'), 'B', { clock: instant }),
  ]);
  assert.equal(chile, '2026-12-31');
  assert.equal(tokyo, '2027-01-01');
  assert.ok(calls.every(call => call.sql.includes('FOR SHARE')));
  assert.deepEqual(calls.map(call => call.params), [['A'], ['B']]);
  assert.equal(await assignmentWriteDay(client('America/Santiago'), 'A', {
    clock: instant, importedSettings: { catalogs: { operationalTimeZone: 'Asia/Tokyo' } },
  }), '2027-01-01');
  assert.equal(await assignmentWriteDay({ query: async () => ({ rows: [] }) }, 'A', { clock: instant }), '2026-12-31');
});


test('el error de configuración ausente orienta al administrador', async () => {
  const { friendlyApiError } = await import('../../nexo-v2/src/services/api.js');
  const message = friendlyApiError('OPERATIONAL_SETTINGS_UNAVAILABLE', 409);
  assert.match(message, /zona horaria/i);
  assert.match(message, /administrador/i);
  assert.match(message, /configuración|soporte/i);
});

test('los errores de zona indican una acción clara al administrador', async () => {
  const { friendlyApiError } = await import('../../nexo-v2/src/services/api.js');
  assert.match(friendlyApiError('INVALID_OPERATIONAL_TIME_ZONE',400), /zona horaria.*válida.*tu empresa.*soporte/i);
  assert.match(friendlyApiError('OPERATIONAL_ZONE_CONFIRMATION_REQUIRED',409), /confirma.*configuración/i);
});
