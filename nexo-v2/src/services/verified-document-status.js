import { documentRule, hasRequiredEvidence } from './worker-document-rules.js'
import { documentStatus, workerItemMatchesRequirement, workerComplianceRequirements } from './worker-document-status.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// This only decorates the document table. The shared compliance calculations
// deliberately remain unchanged until every consumer can receive this map.
export function verifiedDocumentStatus(item, files={}, today=new Date(), timeZone) {
  const base=documentStatus(item,today,timeZone)
  if(!hasRequiredEvidence(item))return base
  const state = id => !id || !uuid.test(id) ? 'unavailable' : (files[id.toLowerCase()] || 'pending')
  const sides=Array.isArray(item?.files)?item.files:[]
  const rule=documentRule(item?.type,item?.name,item?.documentType)
  const groups=rule.twoSided ? ['front','back'].map(side=>sides.filter(f=>f?.side===side).map(f=>state(f?.fileId))) : [[item?.fileId,...sides.map(f=>f?.fileId)].filter(Boolean).map(state)]
  const groupStatus=values=>values.includes('available')?'available':values.includes('pending')?'pending':values.includes('forbidden')?'forbidden':values.includes('error')?'error':'unavailable'
  const results=groups.map(groupStatus)
  if(results.every(value=>value==='available'))return base
  if(results.includes('pending'))return {ok:false,label:'Verificación pendiente',source:'Verificación pendiente',className:'nk-badge-warn'}
  if(results.includes('forbidden'))return {ok:false,label:'No verificable con tus permisos',source:'No verificable con tus permisos',className:'nk-badge-warn'}
  if(results.includes('error'))return {ok:false,label:'No se pudo verificar',source:'No se pudo verificar',className:'nk-badge-warn'}
  return {ok:false,label:'Archivo no disponible',source:'Archivo no disponible',className:'nk-badge-error'}
}

export function verifiedRequirementStatus(worker,requirement,files={},today=new Date(),timeZone) {
  const items=(Array.isArray(worker?.workerItems)?worker.workerItems:[]).filter(item=>workerItemMatchesRequirement(item,requirement))
  const statuses=items.map(item=>verifiedDocumentStatus(item,files,today,timeZone))
  return statuses.find(status=>status.ok) || statuses.find(status=>status.label==='Verificación pendiente') || statuses.find(status=>status.label==='No verificable con tus permisos') || statuses.find(status=>status.label==='No se pudo verificar') || statuses[0] || documentStatus(null,today,timeZone)
}

const uncertain = new Set(['Verificación pendiente','No se pudo verificar','No verificable con tus permisos'])
export function verifiedWorkerSummary(worker, files={},today=new Date(),timeZone) {
  const requirements=workerComplianceRequirements(worker)
  const checks=requirements.map(requirement=>({requirement,status:verifiedRequirementStatus(worker,requirement,files,today,timeZone)}))
  const total=checks.length, fulfilled=checks.filter(check=>check.status.ok).length
  const indeterminate=checks.find(check=>check.status.label==='No verificable con tus permisos') || checks.find(check=>check.status.label==='No se pudo verificar') || checks.find(check=>check.status.label==='Verificación pendiente')
  return {requirements,checks,total,fulfilled,percentage:indeterminate?null:(total?Math.round(fulfilled/total*100):0),label:indeterminate?.status.label || null}
}
export function verifiedWorkerIssues(worker,files={},today=new Date(),timeZone) {
  return verifiedWorkerSummary(worker,files,today,timeZone).checks.filter(check=>!check.status.ok).map(({requirement,status})=>({requirement,status,message:status.source === 'faltante' ? `Falta: ${requirement.name}` : `${requirement.name}: ${status.source || status.label}`}))
}
export function isEvidenceIndeterminate(status) { return uncertain.has(status?.label) }
