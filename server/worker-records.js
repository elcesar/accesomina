import crypto from 'node:crypto'
import {sanitizeJson,validateTenantState} from './validation.js'
import {normalizeRut} from './security.js'
import {isCanonicalWorkerRegimen} from '../shared/worker-catalogs.js'
import {isPermittedWorkerRating} from '../shared/worker-performance-rating.js'
export const WORKER_PROFILE_FIELDS=['nombre','rut','nacimiento','tel','email','region','ciudad','cargo','rol','especialidad','afp','salud','epp','mineras','calificacion','regimen']
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value
export const recordRevision=record=>crypto.createHash('sha256').update(JSON.stringify(canonical(Object.fromEntries(['id',...WORKER_PROFILE_FIELDS].filter(key=>Object.hasOwn(record,key)).map(key=>[key,record[key]]))))).digest('hex')
const conflict=(message,code,status=409,field)=>{throw Object.assign(new Error(message),{code,status,field})}
export function patchWorkerProfile(workers,id,patch,revision,stateContext={}){
 const {clients}=stateContext
 const index=workers.findIndex(worker=>String(worker.id)===id)
 if(index<0)conflict('No encontramos la persona.', 'WORKER_NOT_FOUND',404)
 const current=workers[index]
 if(recordRevision(current)!==revision)conflict('Esta persona cambió mientras la editabas. Recarga su ficha antes de guardar.','RECORD_VERSION_CONFLICT')
 if(!patch||typeof patch!=='object'||Array.isArray(patch))conflict('Revisa los datos del perfil.','INVALID_RECORD_PATCH',400)
 if(Object.keys(patch).some(key=>!WORKER_PROFILE_FIELDS.includes(key)))conflict('Sólo se pueden modificar los datos del perfil desde esta operación.','FIELD_PERMISSION_DENIED',403)
 if(Object.hasOwn(patch,'mineras')){
  if(!Array.isArray(patch.mineras)||!Array.isArray(clients)||patch.mineras.some(value=>!((typeof value==='string'&&value.trim())||(typeof value==='number'&&Number.isFinite(value))))||new Set(patch.mineras.map(String)).size!==patch.mineras.length)conflict('Revisa los clientes habilitados.','INVALID_CLIENT_SELECTION',400,'mineras')
  const validIds=new Set(clients.map(client=>String(client?.id||'')).filter(Boolean))
  const previousIds=new Set((Array.isArray(current.mineras)?current.mineras:[]).map(String))
  if(patch.mineras.some(value=>!validIds.has(String(value))&&!previousIds.has(String(value))))conflict('La persona referencia un cliente inexistente.','INVALID_REFERENCE',409,'mineras')
 }
 if(Object.hasOwn(patch,'calificacion')&&!isPermittedWorkerRating(patch.calificacion,current.calificacion))conflict('Selecciona una evaluación válida.','INVALID_WORKER_RATING',400,'calificacion')
 if(Object.hasOwn(patch,'regimen')&&!isCanonicalWorkerRegimen(patch.regimen)&&patch.regimen!==current.regimen)conflict('Selecciona una jornada válida.','INVALID_WORKER_REGIMEN',400,'regimen')
 const next={...current,...sanitizeJson({trabajadores:[patch]}).trabajadores[0]}
 // Documents and operational assignments have separate endpoints and are immutable here.
 // Preserve client and assignment scope when resolving helmet policies.
 const validMines=new Set((Array.isArray(stateContext.minas)?stateContext.minas:[]).map(row=>String(row?.id||'')))
 const scopedMines=worker=>(Array.isArray(worker.mineras)?worker.mineras:[]).filter(mine=>validMines.has(String(mine)))
 const profile={...next,mineras:scopedMines(next),workerItems:[]},previous={...current,mineras:scopedMines(current),workerItems:[]}
 // Validate the edited record in its trusted helmet-policy scope without pulling
 // unrelated workers/assignments into this profile-only transaction.
 const scopedAssignments=(Array.isArray(stateContext.asignaciones)?stateContext.asignaciones:[])
  .filter(row=>String(row?.trabId||row?.workerId||'')===id)
 const scope={
  minas:Array.isArray(stateContext.minas)?stateContext.minas:[],
  contratos:Array.isArray(stateContext.contratos)?stateContext.contratos:[],
  mantenciones:Array.isArray(stateContext.mantenciones)?stateContext.mantenciones:[],
  asignaciones:scopedAssignments,
  helmetColors:stateContext.helmetColors,
  helmetPolicies:stateContext.helmetPolicies,
 }
 try{
  const clean=validateTenantState({ ...scope, trabajadores:[profile] },{previousState:{ ...scope, trabajadores:[previous] }}).trabajadores[0]
  for(const key of WORKER_PROFILE_FIELDS)if(key!=='mineras'&&Object.hasOwn(clean,key))next[key]=clean[key]
 }catch(error){error.field={INCOMPLETE_WORKER:'nombre',INVALID_WORKER_RUT:'rut',INVALID_WORKER_EMAIL:'email',INVALID_WORKER_PHONE:'tel',INVALID_WORKER_BIRTH_DATE:'nacimiento',WORKER_UNDERAGE:'nacimiento'}[error.code];throw error}
 if(workers.some((worker,i)=>i!==index&&normalizeRut(worker.rut)===normalizeRut(next.rut)))conflict('Ya existe una persona registrada con ese RUT.','DUPLICATE_WORKER_RUT',409,'rut')
 return {record:next,records:workers.map((worker,i)=>i===index?next:worker),revision:recordRevision(next)}
}
