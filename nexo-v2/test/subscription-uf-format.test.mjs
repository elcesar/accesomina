import test from 'node:test'
import assert from 'node:assert/strict'
import { formatUfCents, offerPrice, selectionPrice, recommendationPrice, postTrialTerms, isPublicCatalogComplete } from '../src/services/subscriptions.js'

test('UF uses integer hundredths and preserves fractional prices without a peso symbol', () => {
  assert.equal(formatUfCents(470), '4,7 UF')
  assert.equal(formatUfCents(455), '4,55 UF')
  assert.equal(formatUfCents(null), null)
  assert.equal(formatUfCents(4.5), null)
})

test('legacy CLP, hidden values, and incomplete UF offers are never conflated', () => {
  assert.equal(offerPrice({ code: 'LA_UNION', monthlyPrice: 1000, currency: 'CLP' }), '$1.000')
  assert.equal(offerPrice({ code: 'LA_UNION', pricingBasis: 'UF', monthlyPrice: 1000 }), null)
  assert.equal(offerPrice({ code: 'LA_UNION', pricingBasis: 'UF', monthlyPriceUfCents: 470, priceVisibility: 'QUOTE' }), null)
  assert.equal(offerPrice({ code: 'LA_UNION', pricingBasis: 'UF', monthlyPriceUfCents: 470, priceVisibility: 'PUBLISHED' }), '4,7 UF')
})

test('only selected packages are counted, with no mixed currency or hidden price leaks', () => {
  const plan = { code: 'PUERTO_OCTAY', pricingBasis: 'UF', monthlyPriceUfCents: 1000 }
  const packages = [{ code: 'A', pricingBasis: 'UF', monthlyPriceUfCents: 470 }, { code: 'B', pricingBasis: 'UF', priceVisibility: 'QUOTE' }]
  assert.equal(selectionPrice(plan, packages, { A: 1 }), '14,7 UF')
  assert.equal(selectionPrice(plan, packages, { B: 1 }), null)
  assert.equal(selectionPrice(plan, [{ code: 'A', monthlyPrice: 1000 }], { A: 1 }), null)
  assert.equal(recommendationPrice({ pricingBasis: 'UF', monthlyNetPrice: 450 }), null)
  assert.equal(recommendationPrice({ pricingBasis: 'UF', monthlyNetPriceUfCents: 470 }), '4,7 UF')
})

test('post-trial terms require an explicit new offer and never imply automatic billing', () => {
  assert.equal(postTrialTerms({ code: 'FREE' }), null)
  assert.match(postTrialTerms({ code: 'FREE', pricingBasis: 'UF', postTrialPriceUfCents: 321 }), /solicitud y aprobación.*Sin cobro automático/)
  assert.doesNotMatch(postTrialTerms({ code: 'FREE', pricingBasis: 'UF', postTrialPriceUfCents: 321, priceVisibility: 'QUOTE' }), /3,21 UF/)
})

test('public catalog remains closed unless all approved offers are present', () => {
  const plans = ['FREE', 'LA_UNION', 'PURRANQUE', 'FRUTILLAR', 'PUERTO_OCTAY'].map(code => ({ code, name: `QA ${code}`, active: true, publicVisible: true, priceVisibility: 'PUBLISHED', pricingBasis: 'UF', monthlyPriceUfCents: 123 }))
  Object.assign(plans[0], { trialMonths: 6, pricingBasis: 'CLP', postTrialPriceUfCents: 321 })
  const packages = ['EXTRA_100', 'EXTRA_200', 'EXTRA_400', 'EXTRA_800', 'EXTRA_1600'].map(code => ({ code, name: `QA ${code}`, active: true, priceVisibility: 'PUBLISHED', pricingBasis: 'UF', monthlyPriceUfCents: 123 }))
  assert.equal(isPublicCatalogComplete({ plans, packages }), true)
  assert.equal(isPublicCatalogComplete({ plans, packages: packages.slice(1) }), false)
  assert.equal(isPublicCatalogComplete({ plans, packages: [...packages, { ...packages[0], code: 'EXTRA_500' }] }), false)
  assert.equal(isPublicCatalogComplete({ plans: plans.map(item => item.code === 'FREE' ? { ...item, postTrialPriceUfCents: null } : item), packages }), false)
})
