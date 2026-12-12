import test from 'node:test'
import assert from 'node:assert/strict'
import {patchWorkerProfile,recordRevision} from '../worker-records.js'
const first={id:'qa-a',nombre:'Persona QA A',rut:'11.111.111-1',email:'qa@example.com',workerItems:[{id:'legacy',name:'Documento histórico'}]}
const second={id:'qa-b',nombre:'Persona QA B',rut:'12.345.678-5'}
test('another record changing does not cause a false module-wide conflict',()=>{
 const initial=[first,second],revision=recordRevision(first)
 const changed=patchWorkerProfile(initial,second.id,{nombre:'Otro nombre QA'},recordRevision(second))
 const result=patchWorkerProfile(changed.records,first.id,{nombre:'Nombre actualizado QA'},revision)
 assert.equal(result.records[1].nombre,'Otro nombre QA')
 assert.equal(result.record.nombre,'Nombre actualizado QA')
 assert.deepEqual(result.record.workerItems,first.workerItems)
})
test('same-record stale writes are rejected and do not overwrite the newer value',()=>{
 const revision=recordRevision(first),result=patchWorkerProfile([first],first.id,{nombre:'Edición A'},revision)
 assert.throws(()=>patchWorkerProfile(result.records,first.id,{nombre:'Edición B'},revision),e=>e.code==='RECORD_VERSION_CONFLICT')
 assert.equal(result.record.nombre,'Edición A')
})
test('legacy defects in another record do not block a valid profile update',()=>{
 const result=patchWorkerProfile([first,{id:'legacy',nombre:'Incompleto',rut:'incorrecto'}],first.id,{tel:'+56912345678'},recordRevision(first))
 assert.equal(result.record.tel,'+56912345678')
})
test('operational fields, documents and identifiers cannot be altered through profile patches',()=>{
 for(const patch of [{id:'otro'},{bloqueado:false},{workerItems:[]}])assert.throws(()=>patchWorkerProfile([first],first.id,patch,recordRevision(first)),e=>e.status===403)
})

test('profile saves and clears client links, evaluation and working schedule without losing evidence',()=>{
 const clients=[{id:'qa-client'}], patch={mineras:['qa-client'],calificacion:'cumple',regimen:'7x7'}
 const result=patchWorkerProfile([first],first.id,patch,recordRevision(first),{clients})
 assert.deepEqual(result.record.mineras,['qa-client']);assert.equal(result.record.calificacion,'cumple');assert.equal(result.record.regimen,'7x7')
 assert.deepEqual(result.record.workerItems,first.workerItems)
 const cleared=patchWorkerProfile(result.records,first.id,{mineras:[],calificacion:'',regimen:'5x2'},result.revision,{clients})
 assert.deepEqual(cleared.record.mineras,[]);assert.equal(cleared.record.calificacion,'');assert.equal(cleared.record.regimen,'5x2')
})

test('client links require same-tenant clients and reject invalid selections',()=>{
 for(const value of [['other-tenant'],['qa-client','qa-client'],[{}],null])assert.throws(()=>patchWorkerProfile([first],first.id,{mineras:value},recordRevision(first),{clients:[{id:'qa-client'}]}),e=>['INVALID_REFERENCE','INVALID_CLIENT_SELECTION'].includes(e.code))
 assert.throws(()=>patchWorkerProfile([first],first.id,{mineras:['qa-client']},recordRevision(first)),e=>e.code==='INVALID_CLIENT_SELECTION')
})

test('concurrent client or schedule changes invalidate the worker revision',()=>{
 const start={...first,mineras:['qa-client'],regimen:'5x2'}, revision=recordRevision(start)
 for(const newer of [{...start,mineras:[]},{...start,regimen:'7x7'},{...start,calificacion:'cumple'}])assert.throws(()=>patchWorkerProfile([newer],first.id,{nombre:'Cambios obsoletos'},revision),e=>e.code==='RECORD_VERSION_CONFLICT')
})

test('legacy client references can be preserved or removed but not newly introduced',()=>{
 const old={...first,mineras:['legacy-client']},clients=[{id:'qa-client'}]
 const result=patchWorkerProfile([old],first.id,{mineras:['legacy-client','qa-client']},recordRevision(old),{clients})
 assert.deepEqual(result.record.mineras,['legacy-client','qa-client'])
 assert.throws(()=>patchWorkerProfile([old],first.id,{mineras:['other-invalid']},recordRevision(old),{clients}),e=>e.code==='INVALID_REFERENCE')
})

test('invalid new evaluation and schedule are rejected',()=>{
 assert.throws(()=>patchWorkerProfile([first],first.id,{calificacion:'inventada'},recordRevision(first)),e=>e.code==='INVALID_WORKER_RATING')
 assert.throws(()=>patchWorkerProfile([first],first.id,{regimen:'inventado'},recordRevision(first)),e=>e.code==='INVALID_WORKER_REGIMEN')
})
test('validation reports a specific field and checks duplicate RUT against the current collection',()=>{
 assert.throws(()=>patchWorkerProfile([first],first.id,{email:'incorrecto'},recordRevision(first)),e=>e.code==='INVALID_WORKER_EMAIL'&&e.field==='email')
 assert.throws(()=>patchWorkerProfile([first,second],first.id,{rut:second.rut},recordRevision(first)),e=>e.code==='DUPLICATE_WORKER_RUT'&&e.field==='rut')
 const valid=patchWorkerProfile([first],first.id,{email:"o'connor@example.com"},recordRevision(first))
 assert.equal(valid.record.email,"o'connor@example.com")
})
test('revisions are stable under object-key ordering',()=>{
 assert.equal(recordRevision({nombre:'QA',epp:{a:1,b:2}}),recordRevision({epp:{b:2,a:1},nombre:'QA'}))
})

test('independent evidence changes are preserved without a false profile conflict',()=>{
 const revision=recordRevision(first),current={...first,workerItems:[...first.workerItems,{id:'new-evidence'}]}
 const result=patchWorkerProfile([current],first.id,{nombre:'Perfil QA actualizado'},revision)
 assert.equal(result.record.workerItems.length,2)
 assert.notEqual(result.revision,revision)
})

test('MESA-03 accepts exactly the five graded values and the unevaluated state',()=>{
 for(const rating of ['', 'insuficiente','suficiente','cumple','destacado','excepcional']){
  const result=patchWorkerProfile([first],first.id,{calificacion:rating},recordRevision(first))
  assert.equal(result.record.calificacion,rating)
 }
})
test('MESA-03 rejects prior labels, numeric scales and customer-defined values',()=>{
 for(const rating of ['en_desarrollo','bueno',7,'7','10',1,'excelente','Excepcional',null]){
  assert.throws(()=>patchWorkerProfile([first],first.id,{calificacion:rating},recordRevision(first)),e=>e.code==='INVALID_WORKER_RATING'&&e.field==='calificacion')
 }
})
test('MESA-03 preserves historical ratings unchanged on unrelated edits but rejects a new legacy value',()=>{
 const historical={...first,calificacion:7}
 const result=patchWorkerProfile([historical],historical.id,{nombre:'Persona histórica'},recordRevision(historical))
 assert.equal(result.record.calificacion,7)
 const preserved=patchWorkerProfile([historical],historical.id,{calificacion:7},recordRevision(historical))
 assert.equal(preserved.record.calificacion,7)
 assert.throws(()=>patchWorkerProfile([historical],historical.id,{calificacion:8},recordRevision(historical)),e=>e.code==='INVALID_WORKER_RATING')
 const converted=patchWorkerProfile([historical],historical.id,{calificacion:'cumple'},recordRevision(historical))
 assert.equal(converted.record.calificacion,'cumple')
})
