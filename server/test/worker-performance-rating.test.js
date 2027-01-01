import test from 'node:test'
import assert from 'node:assert/strict'
import { WORKER_PERFORMANCE_RATINGS, isCanonicalWorkerRating, isPermittedWorkerRating } from '../../shared/worker-performance-rating.js'
import { validateTenantState } from '../validation.js'

const EXPECTED = [
 ['', 'Sin evaluación'],
 ['insuficiente', 'Insuficiente'],
 ['suficiente', 'Suficiente'],
 ['cumple', 'Cumple'],
 ['destacado', 'Destacado'],
 ['excepcional', 'Excepcional'],
]
const worker = value => ({ id: 'qa-mesa03', nombre: 'Persona QA', rut: '11.111.111-1', ...(value === undefined ? {} : { calificacion: value }) })
const state = value => ({ trabajadores: [worker(value)], minas: [], contratos: [], mantenciones: [], asignaciones: [] })

test('MESA-03 escala universal de seis niveles: orden, etiquetas y códigos exactos', () => {
 assert.deepEqual(WORKER_PERFORMANCE_RATINGS.map(({value,label})=>[value,label]), EXPECTED)
 for(const [value] of EXPECTED)assert.equal(isCanonicalWorkerRating(value),true)
 for(const wrong of ['en_desarrollo','bueno','7',7,'10',10,'excelente',null])assert.equal(isCanonicalWorkerRating(wrong),false)
})

test('MESA-03 validación de estado: acepta escala acordada y ausencia de evaluación', () => {
 for(const [value] of EXPECTED)assert.equal(validateTenantState(state(value)).trabajadores[0].calificacion,value)
 assert.equal(Object.hasOwn(validateTenantState(state(undefined)).trabajadores[0],'calificacion'),false)
})

test('MESA-03 validación de estado: rechaza variantes nuevas numéricas o heredadas', () => {
 for(const value of ['en_desarrollo','bueno',1,7,'7','10',10,'excelente']){
  assert.throws(()=>validateTenantState(state(value)),e=>e.code==='INVALID_WORKER_RATING')
 }
})

test('MESA-03 conserva histórico sin migración automática pero impide cambiarlo a otra escala', () => {
 const before=state('7')
 const edited={...state('7'),trabajadores:[{...worker('7'),cargo:'Supervisor'}]}
 assert.equal(validateTenantState(edited,{previousState:before}).trabajadores[0].calificacion,'7')
 assert.equal(isPermittedWorkerRating('7','7'),true)
 assert.equal(isPermittedWorkerRating('8','7'),false)
 assert.throws(()=>validateTenantState(state('8'),{previousState:before}),e=>e.code==='INVALID_WORKER_RATING')
 assert.equal(validateTenantState(state('cumple'),{previousState:before}).trabajadores[0].calificacion,'cumple')
})
