import test from 'node:test'
import assert from 'node:assert/strict'
import { alertTitle, alertMessage, alertStatus } from '../../nexo-v2/src/services/alert-presentation.js'
import { deriveOperationalAlerts } from '../../nexo-v2/src/services/operational-alerts.js'

test('alert types and existing custom titles remain readable', () => {
  assert.equal(alertTitle({ tipo: 'documento' }), 'Documento')
  assert.equal(alertTitle({ tipo: 'epp' }), 'EPP')
  assert.equal(alertTitle({ tipo: 'contrato', nombre: 'Nombre de QA' }), 'Nombre de QA')
})

test('deadlines show complete days and distinguish today from expired', () => {
  for (const [input, message, badge] of [
    ['vence en 0d', 'vence hoy', 'Por vencer · vence hoy'],
    ['vence en 1d', 'vence en 1 día', 'Por vencer · 1 día'],
    ['vence en 30d', 'vence en 30 días', 'Por vencer · 30 días'],
  ]) {
    assert.equal(alertMessage({ msg: input }), message)
    assert.deepEqual(alertStatus({ msg: input, urgencia: 'critico' }), { label: badge, cls: 'nk-badge-error' })
  }
  assert.equal(alertStatus({ urgencia: 'vencido' }).label, 'No habilitado · vencido')
})

test('critical and uncertain alerts keep distinct, understandable labels', () => {
  assert.equal(alertStatus({ urgencia: 'critico' }).label, 'Requiere atención')
  assert.equal(alertStatus({ urgencia: 'revision' }).label, 'Por verificar')
  assert.equal(alertStatus({ urgencia: 'proximo' }).label, 'Por vencer')
})

test('missing worker evidence has the same status as the worker profile without changing other alerts', () => {
  const state = { trabajadores: [{ id: 'qa', nombre: 'Persona QA', workerItems: [] }] }
  for (const evidence of [null, {}]) {
    const missing = deriveOperationalAlerts(state, evidence).find(item => item.msg.includes('falta Cédula'))
    assert.deepEqual(alertStatus(missing), { label: 'No habilitado · faltante', cls: 'nk-badge-error' })
  }
  const uncertain = deriveOperationalAlerts({ trabajadores: [{ id: 'qa', nombre: 'Persona QA', workerItems: [
    { id: 'doc', type: 'documento', name: 'Certificado AFP', fileId: '11111111-1111-4111-8111-111111111111' },
  ] }] }, { '11111111-1111-4111-8111-111111111111': 'forbidden' }).find(item => item.msg.includes('No verificable con tus permisos'))
  assert.equal(alertStatus(uncertain).label, 'Por verificar')
  assert.equal(alertStatus({ urgencia: 'critico', msg: 'Orden: falta contrato asociado' }).label, 'Requiere atención')
  const optional = deriveOperationalAlerts({ trabajadores: [{ id: 'qa', nombre: 'Persona QA', workerItems: [
    { id: 'opcional', type: 'documento', name: 'Antecedente opcional', estado: 'faltante' },
  ] }] }).find(item => item.id === 'derived-person-missing-qa-opcional')
  assert.equal(alertStatus(optional).label, 'Requiere atención')
  const required = deriveOperationalAlerts({ trabajadores: [{ id: 'qa', nombre: 'Persona QA', workerItems: [
    { id: 'afp', type: 'documento', name: 'Certificado AFP', estado: 'faltante' },
  ] }] }).find(item => item.id === 'derived-person-missing-qa-afp')
  assert.equal(alertStatus(required).label, 'No habilitado · faltante')
})

test('expired worker documents use gender-neutral punctuation in the message', () => {
  const alerts = deriveOperationalAlerts({ trabajadores: [{ id: 'qa', nombre: 'Persona QA', workerItems: [
    { id: 'cedula', type: 'documento', name: 'Cédula de identidad', vence: '2000-01-01' },
  ] }] })
  const expired = alerts.find(item => item.id === 'derived-person-expired-qa-cedula')
  assert.equal(alertMessage(expired), 'Persona QA: Cédula de identidad: vencido')
  assert.equal(alertStatus(expired).label, 'No habilitado · vencido')
})


test('deadline badges preserve source severity for today, 1, 7 and 30 days', () => {
  for (const [days, urgency, label, cls] of [
    [0, 'critico', 'Por vencer · vence hoy', 'nk-badge-error'],
    [1, 'critico', 'Por vencer · 1 día', 'nk-badge-error'],
    [7, 'critico', 'Por vencer · 7 días', 'nk-badge-error'],
    [30, 'proximo', 'Por vencer · 30 días', 'nk-badge-warn'],
  ]) {
    assert.deepEqual(alertStatus({urgencia:urgency,msg:`Documento vence en ${days}d`}), {label,cls})
  }
  assert.deepEqual(alertStatus({urgencia:'critico',msg:'Documento vence hoy'}), {label:'Por vencer · vence hoy',cls:'nk-badge-error'})
  assert.deepEqual(alertStatus({urgencia:'vencido',msg:'Documento vencido'}), {label:'No habilitado · vencido',cls:'nk-badge-error'})
})

test('preserves critical and upcoming severity for other operational alerts', () => {
  for (const urgency of ['falta', 'bloqueado', 'restringido', 'critical']) {
    assert.deepEqual(alertStatus({ urgencia: urgency }), { label: 'Requiere atención', cls: 'nk-badge-error' })
  }
  assert.deepEqual(alertStatus({ msg: 'Persona bloqueada' }), { label: 'Requiere atención', cls: 'nk-badge-error' })
  assert.deepEqual(alertStatus({ urgencia: 'proximo', msg: 'Renovación pendiente' }), { label: 'Por vencer', cls: 'nk-badge-warn' })
  assert.equal(alertMessage({ estado: 'critico' }), 'Requiere atención')
  assert.deepEqual(alertStatus({ urgencia: 'proximo', descripcion: 'vence en 30 días' }), { label: 'Por vencer · 30 días', cls: 'nk-badge-warn' })
  assert.equal(alertTitle({ tipo: 'constructor' }), 'Pendiente operativo')
})
