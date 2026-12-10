import { documentRule, hasRequiredEvidence } from './worker-document-rules.js'
import { documentStatus, workerItemMatchesRequirement } from './worker-document-status.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// This only decorates the document table. The shared compliance calculations
// deliberately remain unchanged until every consumer can receive this map.
export function verifiedDocumentStatus(item, files={}) {
  const base=documentStatus(item)
  if(!hasRequiredEvidence(item))return base
  const state = id => !id || !uuid.test(id) ? 'unavailable' : (files[id.toLowerCase()] || 'pending')
  const sides=Array.isArray(item?.files)?item.files:[]
  const rule=documentRule(item?.type,item?.name,item?.documentType)
  const groups=rule.twoSided ? ['front','back'].map(side=>sides.filter(f=>f?.side===side).map(f=>state(f?.fileId))) : [[item?.fileId,...sides.map(f=>f?.fileId)].filter(Boolean).map(state)]
  const groupStatus=values=>values.includes('available')?'available':values.includes('pending')?'pending':values.includes('error')?'error':'unavailable'
  const results=groups.map(groupStatus)
  if(results.every(value=>value==='available'))return base
  if(results.includes('pending'))return {ok:false,label:'Verificación pendiente',className:'nk-badge-warn'}
  if(results.includes('error'))return {ok:false,label:'No se pudo verificar',className:'nk-badge-warn'}
  return {ok:false,label:'Archivo no disponible',className:'nk-badge-error'}
}

export function verifiedRequirementStatus(worker,requirement,files={}) {
  const items=(Array.isArray(worker?.workerItems)?worker.workerItems:[]).filter(item=>workerItemMatchesRequirement(item,requirement))
  const statuses=items.map(item=>verifiedDocumentStatus(item,files))
  return statuses.find(status=>status.ok) || statuses.find(status=>status.label==='Verificación pendiente') || statuses.find(status=>status.label==='No se pudo verificar') || statuses[0] || documentStatus(null)
}
