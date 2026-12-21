import test from 'node:test'
import assert from 'node:assert/strict'
import { plans, pricingContact, ramas, robleEstimate } from '../src/config/commercial-pricing.js'
import { PUBLIC_PLANS_APPROVED, PUBLIC_PLANS_VISIBLE, publicSitemapPages } from '../src/config/public-pages.js'

test('reproduces the five plans and Roble additions in monthly net UF', () => {
  assert.deepEqual(plans.map(p => [p.name, p.workers, p.uf]),
    [['Semilla',15,2],['Brote',60,6],['Hualle',180,10],['Pellin',360,18],['Roble',720,30]])
  assert.equal(plans[0].trialMonths, 6)
  assert.deepEqual(ramas.map(p => [p.workers,p.uf]), [[100,4],[200,7],[400,12],[800,20],[1600,32]])
  assert.deepEqual(robleEstimate([400]), {workers:1120, uf:42})
  assert.deepEqual(robleEstimate([400,800,400,9999]), {workers:1920, uf:62})
})

test('passes recognized options to Contacto without accepting arbitrary text or invalid combinations', () => {
  assert.deepEqual(pricingContact('?plan=Roble&rama=400&rama=400&rama=99999'),{plan:'Roble', ramas:['Rama 400']})
  assert.deepEqual(pricingContact('?plan=Brote&rama=400'),{plan:'Brote', ramas:[]})
  assert.equal(pricingContact('?plan=%3Cscript%3E'),null)
})

test('approved informational pricing is enabled and indexable', () => {
  assert.equal(PUBLIC_PLANS_APPROVED,true)
  assert.equal(PUBLIC_PLANS_VISIBLE,true)
  assert.equal(publicSitemapPages().some(p=>p.path==='/planes'),true)
})
