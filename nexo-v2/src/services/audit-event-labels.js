import { auditActionLabel, auditEntityLabel, auditFieldLabel } from './ui-labels.js'
import { DOCUMENT_TYPE_OPTIONS } from './worker-document-rules.js'

const documentTypes = new Map(DOCUMENT_TYPE_OPTIONS.map(({ value, label }) => [value, label]))
const eventLabels = Object.freeze({
  'worker.document_removed': 'Documento de persona eliminado',
  'worker.profile_updated': 'Datos de persona actualizados',
  'file.uploaded': 'Archivo cargado',
  'file.deleted': 'Archivo eliminado',
  'file.deleted_with_worker_document': 'Archivo de documento eliminado',
  'file.restored': 'Archivo restaurado',
  'file.reused': 'Archivo reutilizado',
  'settings.updated': 'Configuración actualizada',
  'module.imported': 'Información importada',
  'user.invitation.created': 'Invitación de usuario creada',
  'user.invitation.accepted': 'Invitación de usuario aceptada',
  'user.password_reset_completed': 'Contraseña restablecida',
  'user.password_reset_delivery.failed': 'No se pudieron enviar las instrucciones de recuperación',
})
const entityLabels = Object.freeze({
  turnos: 'Jornadas', file: 'Archivo', tenant_settings: 'Configuración',
})

function shiftChanges(row) {
  return row?.action === 'module.updated' && row?.entity_type === 'turnos' && Array.isArray(row?.new_value?.changes)
    ? row.new_value.changes
    : null
}

export function auditEventLabel(row) {
  if (eventLabels[row?.action]) return eventLabels[row.action]
  const changes = shiftChanges(row)
  if (changes) {
    if (changes.length === 1 && changes[0]?.action === 'created') return 'Jornada registrada'
    if (changes.length === 1 && changes[0]?.action === 'deleted') return 'Jornada eliminada'
    return 'Jornadas actualizadas'
  }
  if (row?.action === 'module.updated') {
    const changes = row?.new_value?.changes
    if (Array.isArray(changes) && changes.length === 1 && changes[0]?.action === 'created') return 'Registro agregado'
    if (Array.isArray(changes) && changes.length === 1 && changes[0]?.action === 'deleted') return 'Registro eliminado'
    return 'Información del módulo actualizada'
  }
  return auditActionLabel(row?.action)
}

export function auditEventEntity(row) {
  return entityLabels[row?.entity_type] || auditEntityLabel(row?.entity_type)
}

function readableDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return ''
  const [year, month, day] = value.split('-')
  return `${day}-${month}-${year}`
}

export function auditEventDetail(row) {
  if (row?.action === 'worker.document_removed') {
    const type = row?.old_value?.item?.documentType
    return documentTypes.get(type) || 'Documento de persona'
  }
  const changes = shiftChanges(row)
  if (changes) {
    if (changes.length === 1 && ['created', 'deleted'].includes(changes[0]?.action)) {
      const record = changes[0].action === 'created' ? changes[0].after : changes[0].before
      const date = readableDate(record?.fecha)
      return date ? `Jornada del ${date}` : 'Jornada'
    }
    return 'Cambios en jornadas'
  }
  const before = row?.old_value && typeof row.old_value === 'object' ? row.old_value : null
  const after = row?.new_value && typeof row.new_value === 'object' ? row.new_value : null
  if (!before && !after) return 'Evento registrado'
  if (!before && after) return [...new Set(Object.keys(after).slice(0, 3).map(auditFieldLabel))].join(', ') || 'Registro creado'
  if (before && !after) return 'Registro actualizado'
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const changed = keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
  return [...new Set(changed.slice(0, 3).map(auditFieldLabel))].join(', ') || 'Sin cambios de campos visibles'
}
