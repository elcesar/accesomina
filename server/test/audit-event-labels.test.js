import { test } from 'node:test'
import assert from 'node:assert/strict'
import { auditEventLabel, auditEventEntity, auditEventDetail } from '../../nexo-v2/src/services/audit-event-labels.js'

test('eliminación documental identifica la acción y el tipo sin exponer texto libre', () => {
  const row = { action: 'worker.document_removed', entity_type: 'worker_document', old_value: { item: { documentType: 'CV', name: 'secreto de prueba', notes: 'dato privado' } }, new_value: { reason: 'dato privado' } }
  assert.equal(auditEventLabel(row), 'Documento de persona eliminado')
  assert.equal(auditEventEntity(row), 'Documento de persona')
  assert.equal(auditEventDetail(row), 'Currículum vitae')
  assert.equal(auditEventDetail({ ...row, old_value: { item: { documentType: 'OTRO texto privado' } } }), 'Documento de persona')
})

test('una jornada creada o eliminada muestra acción y fecha válida sin exponer valores internos', () => {
  const row = { action: 'module.updated', entity_type: 'turnos', new_value: { changes: [{ action: 'created', path: '/turnos/privado', after: { fecha: '2026-11-27', trabId: 'privado', notes: 'privado' } }] } }
  assert.equal(auditEventLabel(row), 'Jornada registrada')
  assert.equal(auditEventEntity(row), 'Jornadas')
  assert.equal(auditEventDetail(row), 'Jornada del 27-11-2026')
  row.new_value.changes = [{ action: 'deleted', before: { fecha: '2026-02-30' } }]
  assert.equal(auditEventLabel(row), 'Jornada eliminada')
  assert.equal(auditEventDetail(row), 'Jornada')
})

test('cambios múltiples o de campos no se presentan como una creación individual', () => {
  const row = { action: 'module.updated', entity_type: 'turnos', new_value: { changes: [{ action: 'created' }, { action: 'deleted' }] } }
  assert.equal(auditEventLabel(row), 'Jornadas actualizadas')
  assert.equal(auditEventDetail(row), 'Cambios en jornadas')
  row.new_value.changes = [{ path: '/turnos/identificador/fecha', before: '2026-01-01', after: '2026-02-02' }]
  assert.equal(auditEventLabel(row), 'Jornadas actualizadas')
  assert.equal(auditEventDetail(row), 'Cambios en jornadas')
})

test('eventos conocidos mantienen su traducción y los desconocidos no muestran claves técnicas', () => {
  assert.equal(auditEventLabel({ action: 'session.login' }), 'Inicio de sesión')
  assert.equal(auditEventLabel({ action: 'raw.secret.operation' }), 'Actividad registrada')
  assert.equal(auditEventEntity({ entity_type: 'unknown.internal' }), 'Registro')
  assert.equal(auditEventLabel({ action: 'module.updated', entity_type: 'unknown' }), 'Información del módulo actualizada')
  assert.equal(auditEventLabel({ action: 'module.updated', entity_type: 'unknown', new_value: { changes: [{ action: 'deleted' }] } }), 'Registro eliminado')
  assert.equal(auditEventLabel({ action: 'file.deleted' }), 'Archivo eliminado')
  assert.equal(auditEventEntity({ entity_type: 'file' }), 'Archivo')
})
