import test from 'node:test'
import assert from 'node:assert/strict'
import { alertTitle, alertMessage, alertStatus } from '../../nexo-v2/src/services/alert-presentation.js'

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
    assert.equal(alertStatus({ msg: input, urgencia: 'critico' }).label, badge)
  }
  assert.equal(alertStatus({ urgencia: 'vencido' }).label, 'No habilitado · vencido')
})

test('critical and uncertain alerts keep distinct, understandable labels', () => {
  assert.equal(alertStatus({ urgencia: 'critico' }).label, 'Requiere atención')
  assert.equal(alertStatus({ urgencia: 'revision' }).label, 'Por verificar')
  assert.equal(alertStatus({ urgencia: 'proximo' }).label, 'Por vencer')
})
