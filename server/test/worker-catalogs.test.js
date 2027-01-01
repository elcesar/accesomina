import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WORKER_REGIMENS,
  WORKER_SPECIALTIES,
  isCanonicalWorkerRegimen,
  normalizeWorkerRegimen,
  workerRegimenLabel,
  workerRegimenMatches,
  workerSpecialtyLabel,
} from '../../nexo-v2/src/config/worker-catalogs.js'
import { canonicalWorkerSpecialty } from '../../shared/worker-import-policy.js'

test('los rótulos de especialidad no cambian valores históricos ni su importación', () => {
  const previousValues = ['Mecánico Industrial', 'Soldador 6G', 'Eléctrico', 'Instrumentista', 'Rigger', 'Calderero', 'Maestro Andamios', 'Operador de equipos', 'Prevencionista', 'Supervisor', 'Técnico electrónico', 'Pintor industrial', 'Operadora', 'Enfermero/a', 'Paramédico', 'Conductor', 'Administrativo', 'Otro']
  assert.deepEqual(WORKER_SPECIALTIES.map(item => item.value), previousValues)
  assert.equal(new Set(WORKER_SPECIALTIES.map(item => item.label)).size, previousValues.length)
  for (const item of WORKER_SPECIALTIES) {
    assert.equal(workerSpecialtyLabel(item.value), item.label)
    assert.equal(canonicalWorkerSpecialty(item.value), item.value)
    assert.equal(canonicalWorkerSpecialty(item.label), item.value)
  }
  assert.equal(canonicalWorkerSpecialty('Mecánico industrial'), 'Mecánico Industrial')
  assert.equal(workerSpecialtyLabel('Especialidad propia QA'), 'Especialidad propia QA')
})

test('historical worker regimen aliases match the canonical Turno especial filter', () => {
  for (const historical of ['turno_especial', 'Otro tipo de turno', 'otro']) {
    assert.equal(normalizeWorkerRegimen(historical), 'otro')
    assert.equal(workerRegimenMatches(historical, 'otro'), true)
    assert.equal(workerRegimenLabel(historical), 'Turno especial')
  }
})

test('canonical regimens remain distinct and six by one is not historical', () => {
  for (const regimen of ['5x2', '6x1', '7x7', '10x10', '14x14']) {
    assert.equal(workerRegimenMatches(regimen, regimen), true)
    assert.equal(isCanonicalWorkerRegimen(regimen), true)
  }
  assert.equal(WORKER_REGIMENS.filter(item => item.value === '6x1').length, 1)
  assert.equal(isCanonicalWorkerRegimen('turno_especial'), false)
})
