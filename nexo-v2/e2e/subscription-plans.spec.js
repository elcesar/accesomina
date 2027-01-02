import { test, expect } from '@playwright/test'

const fixtureCatalog = () => ({
  plans: [
    { code: 'FREE', name: 'Free', workerLimit: 15, monthlyPrice: 0, isFree: true, trialMonths: 6 },
    { code: 'LA_UNION', name: 'La Unión', workerLimit: 60, monthlyPrice: 1000 },
    { code: 'PURRANQUE', name: 'Purranque', workerLimit: 180, monthlyPrice: 2000, recommended: true },
    { code: 'FRUTILLAR', name: 'Frutillar', workerLimit: 360, monthlyPrice: 3000 },
    { code: 'PUERTO_OCTAY', name: 'Puerto Octay', workerLimit: 720, monthlyPrice: 4000 },
  ].map(plan => ({ ...plan, versionId: `${plan.code}-v1`, currency: 'CLP', taxRate: .19, status: 'PUBLISHED' })),
  packages: [
    { code: 'EXTRA_100', name: '100 trabajadores adicionales', workersQuantity: 100, monthlyPrice: 50000 },
    { code: 'EXTRA_200', name: '200 trabajadores adicionales', workersQuantity: 200, monthlyPrice: 100000 },
    { code: 'EXTRA_500', name: '500 trabajadores adicionales', workersQuantity: 500, monthlyPrice: 300000 },
  ].map(pack => ({ ...pack, versionId: `${pack.code}-v1`, currency: 'CLP', taxRate: .19, repeatable: false, stackable: true, maxQuantity: 1, status: 'PUBLISHED' })),
})
const fixtureSummary = ({ code = 'LA_UNION', status = 'ACTIVE', legacy = false, used = 12 } = {}) => {
  const plan = fixtureCatalog().plans.find(item => item.code === code)
  return { legacy, managed: !legacy, canOperate: legacy || status !== 'SUSPENDED', freeEligible: !legacy, daysRemaining: code === 'FREE' ? 120 : null, contract: legacy ? null : { id: 'contract-qa', planCode: plan.code, planName: plan.name, status, workerLimit: plan.workerLimit, monthlyNetPrice: plan.monthlyPrice, currency: 'CLP', startsAt: '2026-11-05T10:00:00Z', endsAt: code === 'FREE' ? '2027-05-05T10:00:00Z' : '2026-12-05T10:00:00Z' }, capacity: { base: plan.workerLimit, additional: 0, total: plan.workerLimit, used, available: plan.workerLimit - used, overCapacity: 0 }, packages: [], requests: [], separateServices: { libroObra: { enabled: false }, oportunidades: { enabled: false } } }
}
async function fixture(page, { role = null, summary = fixtureSummary(), stalePrice = false, quotePricing = false, notDue = false, platformAccount = false, companyStatus = 'active' } = {}) {
  const catalog = fixtureCatalog()
  if (quotePricing) {
    for (const item of catalog.plans) if (item.code !== 'FREE') Object.assign(item, { monthlyPrice: null, priceVisibility: 'QUOTE' })
    for (const item of catalog.packages) Object.assign(item, { monthlyPrice: null, priceVisibility: 'QUOTE' })
  }
  const state = { catalog, summary, requests: [], commercial: [], calls: [], uploads: 0, tenants: [] }
  const company = { id: 'company-qa', name: 'Empresa de pruebas QA', rut: '11.111.111-1', managed: !summary.legacy, status: companyStatus }
  await page.route('**/api/**', async route => {
    const request = route.request(); const path = new URL(request.url()).pathname
    const method = request.method(); const payload = request.postData() && request.headers()['content-type']?.includes('application/json') ? request.postDataJSON() : null
    state.calls.push({ path, method, payload })
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/api/auth/me') return role ? json({ user: { id: 'user-qa', name: 'Persona QA', email: 'persona@ejemplo.test', role, permissions: { modules: {} } }, tenant: platformAccount ? { id: 'platform-qa', name: 'Nexo Klar QA' } : { id: 'company-qa', name: company.name }, csrfToken: 'qa-csrf' }) : json({ error: 'AUTH_REQUIRED' }, 401)
    if (path === '/api/auth/config') return json({ registrationEnabled: false, registrationTermsVersion: '2026-11-05' })
    if (path === '/api/subscriptions/admin/access') return role === 'domian_admin' ? json({ profile: 'SUPER_ADMIN', capabilities: ['read', 'catalog.manage', 'requests.create', 'requests.review', 'requests.approve', 'requests.reject', 'requests.schedule', 'requests.cancel', 'requests.documents', 'requests.execute', 'services.manage', 'operators.manage', 'policies.manage'] }) : json({ error: 'FORBIDDEN' }, 403)
    if (path === '/api/settings') return json({ settings: { modules: {}, branding: { theme: 'light' } } })
    if (path === '/api/state') return json({ state: { trabajadores: [], mantenciones: [], restricted: [], asignaciones: [], prospectos: [] } })
    if (path === '/api/plans' || path === '/api/subscription/catalog') return json(state.catalog)
    if (path === '/api/plans/recommend') return json({ planCode: 'PUERTO_OCTAY', workers: payload.workers, baseCapacity: 720, packages: [{ code: 'EXTRA_200', quantity: 1, workersQuantity: 200, monthlyPrice: quotePricing ? null : 100000, priceVisibility: quotePricing ? 'QUOTE' : undefined }], totalCapacity: 920, available: 70, monthlyNetPrice: quotePricing ? null : 104000, priceVisibility: quotePricing ? 'QUOTE' : undefined, currency: 'CLP' })
    if (path === '/api/commercial-requests') {
      if (stalePrice && !state.commercial.length) { stalePrice = false; const plan = state.catalog.plans.find(item => item.code === 'PURRANQUE'); plan.monthlyPrice = 2500; plan.versionId = 'PURRANQUE-v2'; return json({ error: 'SUBSCRIPTION_OFFER_CHANGED' }, 409) }
      state.commercial.push(payload); return json({ requestId: 'public-request-qa' }, 201)
    }
    if (path === '/api/subscription') return json(platformAccount ? fixtureSummary({ legacy: true }) : state.summary)
    if (path === '/api/subscription/requests') { state.summary.requests.push({ id: 'request-qa', ...payload, status: 'REQUESTED', createdAt: '2026-11-05T10:00:00Z' }); return json({ request: state.summary.requests.at(-1) }, 201) }
    if (path === '/api/subscriptions/admin/catalog') {
      if (method === 'GET') return json(state.catalog)
      const records = payload.kind === 'plan' ? state.catalog.plans : state.catalog.packages
      let record = records.find(item => item.code === payload.code); if (!record) { record = {}; records.push(record) }; Object.assign(record, payload, { versionId: `${payload.code}-v2`, status: payload.action === 'publish' ? 'PUBLISHED' : 'DRAFT' }); return json(record, 201)
    }
    if (path === '/api/subscriptions/admin/catalog/publish-batch' && method === 'POST') return json(state.catalog)
    if (path === '/api/tenants' && method === 'GET') return json(state.tenants)
    if (path === '/api/tenants/erasure-cleanups' && method === 'GET') return json([])
    if (path === '/api/subscriptions/admin/companies') return json({ companies: [company] })
    if (path === '/api/subscriptions/admin/requests') return json({ requests: state.summary.requests, commercialRequests: state.commercial })
    if (path === '/api/subscriptions/admin/companies/company-qa') return json(state.summary)
    if (path === '/api/subscriptions/admin/companies/company-qa/requests' && method === 'POST') { state.summary.requests.push({ id: 'request-qa', ...payload, status: 'REQUESTED' }); return json({ request: state.summary.requests.at(-1) }, 201) }
    if (path === '/api/subscriptions/admin/companies/company-qa/documents') { state.uploads++; return json({ id: `file-qa-${state.uploads}`, original_name: 'Documento QA.pdf' }, 201) }
    if (/\/api\/subscriptions\/admin\/companies\/company-qa\/requests\//.test(path)) {
      if (notDue && payload.action === 'execute') return json({ error: 'SUBSCRIPTION_NOT_DUE', message: 'Todavía no se cumple la fecha acordada.' }, 409)
      const item = state.summary.requests.find(row => row.id === path.split('/').at(-1)); Object.assign(item, { documents: payload.documents, effectiveAt: payload.effectiveAt, status: ({ review: 'UNDER_REVIEW', approve: 'APPROVED', schedule: 'SCHEDULED', execute: 'EXECUTED', reject: 'REJECTED', cancel: 'CANCELLED' })[payload.action] || item.status }); return json({ request: item })
    }
    if (path === '/api/subscriptions/admin/companies/company-qa/services') { state.summary.separateServices = payload.services; return json({ services: payload.services }) }
    return json({})
  })
  return state
}
async function fillCommercial(page) {
  for (const [field, value] of Object.entries({ companyName: 'Empresa QA Planes', rut: '11.111.111-1', contactName: 'Persona', contactLastName: 'Ficticia', email: 'qa@ejemplo.test', phone: '+56912345678', workers: '137' })) await page.locator(`#commercial-${field}`).fill(value)
  await page.locator('#commercial-acceptedTerms').check()
}

test('catálogo UF muestra centésimas y no confunde CLP histórico con UF', async ({ page }) => {
  const state = await fixture(page, { role: 'client_admin', summary: fixtureSummary({ legacy: true }) })
  Object.assign(state.catalog.plans.find(item => item.code === 'PURRANQUE'), { name: 'Plan QA', pricingBasis: 'UF', monthlyPriceUfCents: 470, monthlyPrice: 2000, priceVisibility: 'PUBLISHED' })
  await page.goto('/app/mi-plan')
  await page.locator('#subscription-request-plan').selectOption('PURRANQUE')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).toContainText('4,7 UF')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).not.toContainText('2.000')
  Object.assign(state.catalog.plans.find(item => item.code === 'PURRANQUE'), { priceVisibility: 'QUOTE' })
  await page.reload()
  await page.locator('#subscription-request-plan').selectOption('PURRANQUE')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).toContainText('Precio por definir')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).not.toContainText('4,7 UF')
})

test('administración parametriza UF sin enviar monto CLP ni mezclar contratos históricos', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Editar Purranque', exact: true }).click()
  await page.getByLabel('Unidad del precio').selectOption('UF')
  await page.getByLabel('Precio mensual neto UF').fill('4,7')
  await expect(page.getByRole('button', { name: 'Publicar versión', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Guardar borrador' }).click()
  await expect(page.getByText('Borrador guardado.')).toBeVisible()
  const request = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST').at(-1).payload
  expect(request).toMatchObject({ pricingBasis: 'UF', monthlyPriceUfCents: 470 })
  expect(request).not.toHaveProperty('monthlyPrice')
  expect(state.summary.contract.monthlyNetPrice).toBe(1000)
})

test('un catálogo UF ya activo permite publicar una revisión compatible', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  Object.assign(state.catalog.plans.find(item => item.code === 'PURRANQUE'), { pricingBasis: 'UF', currency: 'UF', monthlyPrice: null, monthlyPriceUfCents: 470, priceVisibility: 'PUBLISHED' })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Editar Purranque', exact: true }).click()
  await page.getByLabel('Precio mensual neto UF').fill('4,8')
  await page.getByRole('button', { name: 'Publicar versión', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publicar versión', exact: true }).click()
  const request = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST').at(-1).payload
  expect(request).toMatchObject({ action: 'publish', pricingBasis: 'UF', monthlyPriceUfCents: 480 })
})

test('catálogo de prueba gratuita puede registrar precio posterior sin activarlo', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Editar Free', exact: true }).click()
  await page.getByLabel('Precio mensual neto UF después de la gratuidad').fill('3,21')
  await page.getByRole('button', { name: 'Guardar borrador' }).click()
  await expect(page.getByText('Borrador guardado.')).toBeVisible()
  const request = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST').at(-1).payload
  expect(request).toMatchObject({ code: 'FREE', pricingBasis: 'CLP', monthlyPrice: 0, postTrialPriceUfCents: 321 })
})

test('catálogo envía la unidad elegida al guardar borradores CLP y UF', async ({ page }) => {
  const summary = fixtureSummary({ code: 'PURRANQUE', used: 45 })
  const state = await fixture(page, { role: 'domian_admin', summary })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Editar Purranque', exact: true }).click()
  await page.getByLabel('Unidad del precio').selectOption('UF')
  await page.getByLabel('Precio mensual neto UF').fill('4,70')
  await page.getByRole('button', { name: 'Guardar borrador' }).click()
  await expect(page.getByText('Borrador guardado.', { exact: false })).toBeVisible()
  let calls = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST')
  expect(calls[0].payload).toMatchObject({ pricingBasis: 'UF', monthlyPriceUfCents: 470, action: 'draft' })
  expect(calls[0].payload).not.toHaveProperty('monthlyPrice')
  await page.getByRole('button', { name: 'Editar Purranque', exact: true }).click()
  await page.getByLabel('Unidad del precio').selectOption('CLP')
  await page.getByLabel('Precio mensual neto CLP').fill('2500')
  await page.getByRole('button', { name: 'Guardar borrador' }).click()
  await expect.poll(() => state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST').length).toBe(2)
  calls = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST')
  expect(calls[1].payload).toMatchObject({ pricingBasis: 'CLP', monthlyPrice: 2500, action: 'draft' })
  expect(calls[1].payload).not.toHaveProperty('monthlyPriceUfCents')
  expect(state.summary.contract.monthlyNetPrice).toBe(2000)
  expect(state.summary.contract.currency).toBe('CLP')
})

test('administración crea un paquete nuevo sin editar el historial', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Agregar paquete', exact: true }).click()
  await page.getByLabel('Código del paquete').selectOption('EXTRA_400')
  await page.getByLabel('Nombre público').fill('Paquete QA')
  await page.getByLabel('Precio mensual neto UF').fill('4,55')
  await page.getByRole('button', { name: 'Guardar borrador' }).click()
  await expect(page.getByText('Borrador guardado.')).toBeVisible()
  const request = state.calls.filter(item => item.path === '/api/subscriptions/admin/catalog' && item.method === 'POST').at(-1).payload
  expect(request).toMatchObject({ code: 'EXTRA_400', workersQuantity: 400, pricingBasis: 'UF', monthlyPriceUfCents: 455, repeatable: false })
  expect(request).not.toHaveProperty('monthlyPrice')
})

test('publicación conjunta exige borradores completos y retira bolsa anterior en una acción', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  state.catalog.plans.push(...state.catalog.plans.map(item => ({ ...item, state: 'DRAFT', version: 2, versionId: `${item.code}-draft` })))
  state.catalog.packages.push(...['EXTRA_100', 'EXTRA_200', 'EXTRA_400', 'EXTRA_800', 'EXTRA_1600'].map(code => ({ code, name: `QA ${code}`, workersQuantity: Number(code.slice(6)), state: 'DRAFT', version: 2, versionId: `${code}-draft` })))
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Publicar catálogo completo', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publicar catálogo completo', exact: true }).click()
  const request = state.calls.find(item => item.path === '/api/subscriptions/admin/catalog/publish-batch' && item.method === 'POST').payload
  expect(request.entries).toHaveLength(10)
  expect(request.retireLegacyPackageVersionId).toBe('EXTRA_500-v1')
  expect(request.entries).toContainEqual({ kind: 'package', code: 'EXTRA_1600', versionId: 'EXTRA_1600-draft' })
})

test('tras prueba gratuita se solicita continuidad pagada sin activar ni cobrar', async ({ page }) => {
  const summary = fixtureSummary({ code: 'FREE' })
  summary.contract.commercialPhase = 'TRIAL'
  summary.contract.snapshot = { plan: { ...fixtureCatalog().plans[0] } }
  const historical = JSON.stringify(summary.contract.snapshot)
  const state = await fixture(page, { role: 'client_admin', summary })
  Object.assign(state.catalog.plans.find(item => item.code === 'FREE'), { name: 'Semilla QA', versionId: 'FREE-v2', postTrialPriceUfCents: 321, priceVisibility: 'PUBLISHED' })
  await page.goto('/app/mi-plan')
  await page.getByRole('dialog').getByRole('button', { name: 'Continuar', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Free', exact: true })).toBeVisible()
  await expect(page.getByText(/Oferta vigente de Semilla QA.*no modifica tu contrato actual/)).toContainText('3,21 UF')
  await page.getByLabel('Tipo de solicitud').selectOption('RENEWAL')
  await expect(page.locator('#subscription-request-plan')).toHaveValue('FREE')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).toContainText('3,21 UF')
  await page.locator('#subscription-request-reason').fill('Continuidad de prueba QA')
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect.poll(() => state.summary.requests.length).toBe(1)
  await expect(page.getByText('Solicitud registrada. Nexo Klar revisará')).toBeVisible()
  expect(state.summary.requests[0]).toMatchObject({ type: 'RENEWAL', planCode: 'FREE', status: 'REQUESTED' })
  expect(state.summary.contract.commercialPhase).toBe('TRIAL')
  expect(JSON.stringify(state.summary.contract.snapshot)).toBe(historical)
})

test('continuidad por cotizar sigue solicitándose sin mostrar importe oculto', async ({ page }) => {
  const summary = fixtureSummary({ code: 'FREE' })
  summary.contract.commercialPhase = 'TRIAL'
  const state = await fixture(page, { role: 'client_admin', summary })
  Object.assign(state.catalog.plans.find(item => item.code === 'FREE'), { postTrialAvailable: true, postTrialPriceUfCents: null, priceVisibility: 'QUOTE' })
  await page.goto('/app/mi-plan')
  await page.getByRole('dialog').getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByLabel('Tipo de solicitud').selectOption('RENEWAL')
  await expect(page.locator('#subscription-request-plan')).toHaveValue('FREE')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).toContainText('Precio por definir')
  await page.locator('#subscription-request-reason').fill('Solicitar continuidad QA')
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect.poll(() => state.summary.requests.length).toBe(1)
  expect(state.summary.requests[0]).toMatchObject({ type: 'RENEWAL', planCode: 'FREE', status: 'REQUESTED' })
})

test('plan pagado con código histórico de prueba se muestra como mensual, sin aviso de gratuidad', async ({ page }) => {
  const summary = fixtureSummary({ code: 'FREE' })
  summary.contract.commercialPhase = 'PAID'
  const state = await fixture(page, { role: 'client_admin', summary })
  Object.assign(state.catalog.plans.find(item => item.code === 'FREE'), { postTrialPriceUfCents: 321, priceVisibility: 'PUBLISHED' })
  await page.goto('/app/mi-plan')
  await expect(page.getByText('Fin de gratuidad', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Días gratuitos restantes', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Mensual, renovación manual', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.goto('/app')
  await expect(page.getByRole('link', { name: 'Renovar plan', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Solicitar reducción', exact: true })).toHaveCount(0)
})

test('plan pagado suspendido no se confunde con fin de gratuidad', async ({ page }) => {
  const summary = fixtureSummary({ code: 'FREE', status: 'SUSPENDED' })
  summary.contract.commercialPhase = 'PAID'
  await fixture(page, { role: 'client_admin', summary })
  await page.goto('/app/trabajadores')
  await expect(page.getByRole('heading', { name: 'Tu plan requiere renovación' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tu período gratuito de Nexo Klar ha finalizado' })).toHaveCount(0)
})

test('paquete histórico requiere consentimiento para solicitar reemplazo sin alterar el contrato', async ({ page }) => {
  const summary = fixtureSummary({ code: 'PUERTO_OCTAY', used: 800 })
  summary.packages = [{ code: 'EXTRA_500', name: 'Bolsa histórica QA', quantity: 1, workersQuantity: 500 }]
  summary.capacity = { base: 720, additional: 500, total: 1220, used: 800, available: 420, overCapacity: 0 }
  const state = await fixture(page, { role: 'client_admin', summary })
  state.catalog.packages = state.catalog.packages.filter(item => item.code !== 'EXTRA_500')
  await page.goto('/app/mi-plan')
  await expect(page.getByText(/tu contrato incluye paquetes que ya no se ofrecen/i)).toBeVisible()
  await page.getByLabel('Cantidad de 100 trabajadores adicionales').selectOption('1')
  await page.locator('#subscription-request-reason').fill('Solicito reemplazar la bolsa histórica.')
  await expect(page.getByRole('button', { name: 'Enviar solicitud', exact: true })).toBeDisabled()
  await page.getByLabel('Confirmo que esta solicitud propone reemplazar los paquetes que ya no se ofrecen.').check()
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect(page.getByText(/solicitud registrada/i)).toBeVisible()
  const request = state.calls.find(item => item.path === '/api/subscription/requests' && item.method === 'POST').payload
  expect(request.type).toBe('PACKAGES')
  expect(request.packages).toEqual([{ code: 'EXTRA_100', quantity: 1, versionId: 'EXTRA_100-v1' }])
  expect(state.summary.packages).toMatchObject([{ code: 'EXTRA_500', quantity: 1 }])
  expect(state.summary.contract.id).toBe('contract-qa')
  await page.getByLabel('Tipo de solicitud').selectOption('RENEWAL')
  await expect(page.getByText(/para renovar, primero solicita su reemplazo/i)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enviar solicitud', exact: true })).toBeDisabled()
})

test('administración solicita reemplazo de paquete histórico sólo con confirmación explícita', async ({ page }) => {
  const summary = fixtureSummary({ code: 'PUERTO_OCTAY', used: 800 })
  summary.packages = [{ code: 'EXTRA_500', name: 'Bolsa histórica QA', quantity: 1, workersQuantity: 500 }]
  summary.capacity = { base: 720, additional: 500, total: 1220, used: 800, available: 420, overCapacity: 0 }
  const state = await fixture(page, { role: 'domian_admin', summary })
  state.catalog.packages = state.catalog.packages.filter(item => item.code !== 'EXTRA_500')
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await page.getByText('Crear solicitud de contratación o cambio', { exact: true }).click()
  await page.getByLabel('Tipo de solicitud').selectOption('PACKAGES')
  await page.getByLabel('Cantidad de 100 trabajadores adicionales').selectOption('1')
  await page.locator('form.nk-subscription-editor').filter({ has: page.getByLabel('Tipo de solicitud') }).getByLabel('Motivo', { exact: false }).fill('Propuesta QA de reemplazo explícito.')
  await expect(page.getByRole('button', { name: 'Crear solicitud para revisión' })).toBeDisabled()
  await page.getByLabel('Confirmo que esta solicitud propone reemplazar los paquetes que ya no se ofrecen.').check()
  await page.getByRole('button', { name: 'Crear solicitud para revisión' }).click()
  await expect.poll(() => state.calls.filter(item => item.path === '/api/subscriptions/admin/companies/company-qa/requests' && item.method === 'POST').length).toBe(1)
  const calls = state.calls.filter(item => item.path === '/api/subscriptions/admin/companies/company-qa/requests' && item.method === 'POST')
  expect(calls[0].payload.type).toBe('PACKAGES')
  expect(calls[0].payload.packages).toEqual([{ code: 'EXTRA_100', quantity: 1, versionId: 'EXTRA_100-v1' }])
  expect(state.summary.packages).toMatchObject([{ code: 'EXTRA_500', quantity: 1 }])
  expect(state.summary.contract.id).toBe('contract-qa')
})

// The public informational page is covered by public-commercial-hold.spec.js
// on main (#590). Operational catalog fixtures must not replace that page.
for (const width of [375, 768, 1024, 1440]) {
  test.skip(`planes públicos, formulario y recomendador a ${width}px (ocultos por decisión comercial #341)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    const state = await fixture(page)
    await page.goto('/planes')
    await expect(page.getByRole('heading', { name: 'Un plan para cada etapa de tu empresa' })).toBeVisible()
    await expect(page.locator('[data-plan-code]')).toHaveCount(5)
    await expect(page.locator('[data-plan-code=FREE]')).toContainText('6 meses calendario')
    await expect(page.locator('[data-plan-code=LA_UNION]')).toContainText('1.000')
    await expect(page.getByText('El registro de nuevas empresas requiere una invitación')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByRole('button', { name: 'Solicitar Purranque', exact: true }).click()
    await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
    await expect(page.locator('#commercial-companyName')).toBeFocused()
    await expect(page.locator('#commercial-email')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#commercial-rut-error')).toBeVisible()
    await fillCommercial(page)
    await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
    await expect(page.getByText('Hemos recibido tu solicitud. Nuestro equipo revisará')).toBeVisible()
    expect(state.commercial).toHaveLength(1)
    expect(state.commercial[0]).toMatchObject({ planCode: 'PURRANQUE', workers: 137, versionId: 'PURRANQUE-v1', displayedMonthlyNetPrice: 2000, acceptedTerms: true })
    await page.locator('#plans-workers').fill('850')
    await page.getByRole('button', { name: 'Recomendar plan' }).click()
    await expect(page.locator('.nk-plan-recommendation')).toContainText('920 cupos')
    await expect(page.locator('.nk-plan-recommendation')).toContainText('70 disponibles')
    await page.getByRole('button', { name: 'Solicitar esta selección' }).click()
    await expect(page.locator('#plan-request-title')).toHaveText('Solicitar cotización: Puerto Octay')
    await expect(page.getByLabel('Cantidad de 200 trabajadores adicionales')).toHaveValue('1')
    await expect(page.locator('.nk-plan-request .nk-plan-total')).toContainText('104.000')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}

test.skip('una oferta modificada requiere revisión y segundo envío explícito (página pública oculta #341)', async ({ page }) => {
  const state = await fixture(page, { stalePrice: true })
  await page.goto('/planes')
  await page.getByRole('button', { name: 'Solicitar Purranque', exact: true }).click()
  await fillCommercial(page)
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'La oferta cambió' })).toBeVisible()
  expect(state.calls.filter(item => item.path === '/api/commercial-requests')).toHaveLength(1)
  expect(state.commercial).toHaveLength(0)
  await expect(page.locator('.nk-plan-request .nk-plan-total')).toContainText('2.500')
  await expect(page.locator('#commercial-companyName')).toHaveValue('Empresa QA Planes')
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect(page.getByText('Hemos recibido tu solicitud. Nuestro equipo revisará')).toBeVisible()
  expect(state.commercial[0]).toMatchObject({ versionId: 'PURRANQUE-v2', displayedMonthlyNetPrice: 2500 })
})

test('los planes por cotizar no exponen importes públicos ni privados de nuevas solicitudes', async ({ page }) => {
  await fixture(page, { role: 'client_admin', summary: fixtureSummary({ legacy: true }), quotePricing: true })
  await page.goto('/app/mi-plan')
  await page.locator('#subscription-request-plan').selectOption('PURRANQUE')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).toContainText('Precio por definir')
  await expect(page.locator('.nk-subscription-request-form .nk-plan-total')).not.toContainText('2.000')
})

test('empresa existente conserva condiciones y puede solicitar sin inventar Free', async ({ page }) => {
  const state = await fixture(page, { role: 'client_admin', summary: fixtureSummary({ legacy: true }) })
  await page.goto('/app/mi-plan')
  await expect(page.getByRole('heading', { name: 'Condiciones actuales' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Fin de gratuidad', { exact: true })).toHaveCount(0)
  await page.locator('#subscription-request-plan').selectOption('PURRANQUE')
  await page.locator('#subscription-request-reason').fill('Ampliar la dotación QA autorizada.')
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click()
  await expect(page.getByText('Solicitud registrada. Nexo Klar revisará')).toBeVisible()
  expect(state.summary.requests[0]).toMatchObject({ type: 'UPGRADE', planCode: 'PURRANQUE', status: 'REQUESTED' })
})

test('aviso Free aparece una vez por acceso y no se repite al navegar o recargar', async ({ page }) => {
  await fixture(page, { role: 'client_admin', summary: fixtureSummary({ code: 'FREE' }) })
  await page.goto('/app')
  await expect(page.getByRole('dialog', { name: 'Estás utilizando el Plan Free de Nexo Klar' })).toBeVisible()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('link', { name: 'Ver mi plan', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mi plan Nexo Klar', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(page.getByText('Fin de gratuidad', { exact: true })).toBeVisible()
})

test('suspensión mantiene Mi plan accesible y no salta por rutas directas', async ({ page }) => {
  await fixture(page, { role: 'client_admin', summary: fixtureSummary({ status: 'SUSPENDED' }) })
  await page.goto('/app/trabajadores')
  await expect(page.getByRole('heading', { name: 'Tu plan requiere renovación' })).toBeVisible()
  await page.getByRole('link', { name: 'Ir a Mi plan' }).click()
  await expect(page.getByRole('heading', { name: 'Mi plan Nexo Klar', exact: true })).toBeVisible()
  await page.goto('/app/administracion-planes')
  await expect(page.getByRole('heading', { name: 'Acceso reservado a Nexo Klar' })).toBeVisible()
})

test('una contratación independiente conserva acceso con principal suspendido', async ({ page }) => {
  const summary = fixtureSummary({ status: 'SUSPENDED' }); summary.separateServices.oportunidades = { enabled: true, reference: 'ACUERDO-QA', endsAt: '2099-01-01T00:00:00Z' }
  await fixture(page, { role: 'client_admin', summary })
  await page.goto('/app/oportunidades')
  await expect(page.getByRole('heading', { name: 'Tu plan requiere renovación' })).toHaveCount(0)
  await expect(page.locator('main')).toContainText('Oportunidades')
  await page.goto('/app/libro-obra')
  await expect(page.getByRole('heading', { name: 'Este servicio requiere contratación independiente' })).toBeVisible()
})

test('usuario operativo consulta su estado sin solicitar ni administrar planes', async ({ page }) => {
  await fixture(page, { role: 'consulta' })
  await page.goto('/app/mi-plan')
  await expect(page.getByRole('heading', { name: 'Mi plan Nexo Klar', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enviar solicitud', exact: true })).toHaveCount(0)
  await page.goto('/app/administracion-planes')
  await expect(page.getByRole('heading', { name: 'Acceso reservado a Nexo Klar' })).toBeVisible()
})

test('administración publica versión sin reescribir contrato y valida documentación completa', async ({ page }) => {
  const summary = fixtureSummary({ code: 'PURRANQUE', used: 45 })
  summary.requests = [{ id: 'request-qa', tenantId: 'company-qa', type: 'DOWNGRADE', planCode: 'LA_UNION', status: 'APPROVED', reason: 'Ajustar dotación QA', documents: {}, proposal: { monthlyNetPrice: 1000, currency: 'CLP' } }]
  const state = await fixture(page, { role: 'domian_admin', summary })
  await page.goto('/app/administracion-planes?vista=catalogo')
  await page.getByRole('button', { name: 'Editar Purranque', exact: true }).click()
  await page.getByLabel('Precio mensual neto CLP').fill('2500')
  await page.getByRole('button', { name: 'Publicar versión', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publicar versión', exact: true }).click()
  await expect(page.getByText('Nueva versión publicada. Las ofertas vigentes se actualizan')).toBeVisible()
  expect(state.summary.contract.monthlyNetPrice).toBe(2000)
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await expect(page.getByRole('heading', { name: 'Empresa de pruebas QA', exact: true })).toBeVisible()
  await expect(page.getByText('Monto mensual neto de referencia de esta propuesta:', { exact: false })).toContainText('$1.000')
  await expect(page.getByLabel('Monto mensual neto CLP (plan y bolsas)')).toBeVisible()
  await page.locator('#request-request-qa-reason').fill('Programación QA aprobada.')
  await page.getByRole('button', { name: 'Programar', exact: true }).click()
  await expect(page.locator('#request-request-qa-quote-number')).toBeFocused()
  for (const kind of ['quote', 'purchaseOrder', 'invoice']) {
    for (const field of ['number', 'file', 'netAmount', 'issuedAt', 'status', 'responsible']) {
      const control = page.locator(`#request-request-qa-${kind}-${field}`)
      await expect(control).toHaveAttribute('aria-invalid', 'true')
      await expect(control).toHaveAttribute('aria-describedby', `request-request-qa-${kind}-${field}-error`)
    }
  }
  await expect(page.locator('#request-request-qa-quote-acceptedAt')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#request-request-qa-effectiveAt')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(state.calls.filter(item => item.method === 'PATCH')).toHaveLength(0)
  for (const kind of ['quote', 'purchaseOrder', 'invoice']) {
    await page.locator(`#request-request-qa-${kind}-number`).fill(`${kind}-QA-001`)
    await page.locator(`#request-request-qa-${kind}-netAmount`).fill('1000')
    await page.locator(`#request-request-qa-${kind}-issuedAt`).fill('2026-11-05')
    await page.locator(`#request-request-qa-${kind}-status`).selectOption(kind === 'quote' ? 'ACCEPTED' : 'ISSUED')
    await page.locator(`#request-request-qa-${kind}-responsible`).fill('Responsable QA')
    await page.locator(`#request-request-qa-${kind}-file`).setInputFiles({ name: 'Documento QA.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nDocumento ficticio QA') })
    await expect.poll(() => state.uploads).toBe(['quote', 'purchaseOrder', 'invoice'].indexOf(kind) + 1)
  }
  await page.locator('#request-request-qa-quote-acceptedAt').fill('2026-11-05T10:00')
  await page.locator('#request-request-qa-effectiveAt').fill('2026-12-05T10:00')
  await page.getByRole('button', { name: 'Programar', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Programar', exact: true }).click()
  await expect(page.getByText('Estado:', { exact: false }).filter({ hasText: 'Programada' })).toBeVisible()
  expect(state.summary.requests[0].documents.quote.fileId).toBe('file-qa-1')
  expect(state.summary.requests[0].status).toBe('SCHEDULED')
})

test('documentos comerciales coincidentes se advierten, conservan nombre y permiten guardar', async ({ page }) => {
  const summary = fixtureSummary({ code: 'PURRANQUE', used: 45 })
  summary.requests = [{ id: 'request-qa', tenantId: 'company-qa', type: 'DOWNGRADE', planCode: 'LA_UNION', status: 'APPROVED', reason: 'Ajustar dotación QA', documents: {}, proposal: { monthlyNetPrice: 1000, currency: 'CLP' } }]
  const state = await fixture(page, { role: 'domian_admin', summary })
  let uploads = 0
  await page.route('**/api/subscriptions/admin/companies/company-qa/documents', async route => {
    uploads++
    await route.fulfill({ status: uploads === 2 ? 200 : 201, json: { id: uploads <= 2 ? 'same-file' : 'new-file', original_name: 'orden QA.pdf', deduplicated: uploads === 2 } })
  })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await page.getByLabel('Acción autorizada').selectOption('documents')
  for (const kind of ['purchaseOrder', 'invoice']) {
    await page.locator(`#request-request-qa-${kind}-number`).fill(`${kind}-QA`)
    await page.locator(`#request-request-qa-${kind}-netAmount`).fill('1000')
    await page.locator(`#request-request-qa-${kind}-issuedAt`).fill('2026-11-05')
    await page.locator(`#request-request-qa-${kind}-status`).selectOption('ISSUED')
    await page.locator(`#request-request-qa-${kind}-responsible`).fill('Responsable QA')
    await page.locator(`#request-request-qa-${kind}-file`).setInputFiles({ name: kind === 'invoice' ? 'factura QA.pdf' : 'orden QA.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF QA idéntico') })
    await expect.poll(() => uploads).toBe(kind === 'invoice' ? 2 : 1)
  }
  const input = page.locator('#request-request-qa-invoice-file')
  const warning = page.locator('#request-request-qa-invoice-duplicate')
  await expect(warning).toContainText('mismo contenido que la orden de compra')
  await expect(warning).toHaveAttribute('role', 'status')
  await expect(input).toHaveAttribute('aria-describedby', /request-request-qa-invoice-duplicate/)
  await expect(page.getByRole('link', { name: 'Ver factura QA.pdf' })).toBeVisible()
  await page.locator('#request-request-qa-reason').fill('Revisión de documentos QA')
  const save = page.getByRole('button', { name: 'Guardar documentación', exact: true })
  await expect(save).toBeEnabled()
  await save.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar documentación', exact: true }).click()
  await expect.poll(() => state.summary.requests[0].documents.invoice?.fileName).toBe('factura QA.pdf')
  await page.reload()
  await expect(page.locator('#request-request-qa-invoice-duplicate')).toContainText('mismo contenido')
  await expect(page.getByRole('link', { name: 'Ver factura QA.pdf' })).toBeVisible()
  await page.locator('#request-request-qa-invoice-file').setInputFiles({ name: 'factura distinta QA.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF QA distinto') })
  await expect(page.locator('#request-request-qa-invoice-duplicate')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver factura distinta QA.pdf' })).toBeVisible()
})

test('contrataciones independientes se guardan con referencia y auditoría requerida', async ({ page }) => {
  const state = await fixture(page, { role: 'domian_admin' })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await page.getByText('Contrataciones independientes', { exact: true }).click()
  const book = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: 'Libro de Obra' }) })
  await book.getByLabel('Contratación habilitada').check()
  await book.getByLabel('Referencia del acuerdo').fill('LIBRO-QA-001')
  await page.getByLabel('Motivo del cambio').fill('Alta del servicio independiente QA autorizada.')
  await page.getByRole('button', { name: 'Guardar contrataciones independientes' }).click()
  await expect(page.getByText('Contrataciones independientes actualizadas y auditadas.')).toBeVisible()
  expect(state.summary.separateServices.libroObra).toMatchObject({ enabled: true, reference: 'LIBRO-QA-001' })
})

test('los avisos internos publicados se muestran en Mi plan', async ({ page }) => {
  await fixture(page, { role: 'client_admin', summary: fixtureSummary({ code: 'PURRANQUE' }) })
  await page.route('**/api/subscription/notifications', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ notifications: [{ id: 'notice-qa', subject: 'Tu plan vence en 7 días', message: 'Gestiona la renovación con anticipación.', threshold: 7, scheduledAt: '2026-11-05T10:00:00Z' }] }) }))
  await page.goto('/app/mi-plan')
  await expect(page.getByRole('heading', { name: 'Avisos de mi plan' })).toBeVisible()
  await expect(page.getByText('Tu plan vence en 7 días', { exact: true })).toBeVisible()
  await expect(page.getByText('Gestiona la renovación con anticipación.', { exact: true })).toBeVisible()
})

test('una recomendación inferior prepara reducción en vez de una mejora inválida', async ({ page }) => {
  await fixture(page, { role: 'client_admin', summary: fixtureSummary({ code: 'PURRANQUE', used: 40 }) })
  await page.route('**/api/subscription/recommend', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ planCode: 'LA_UNION', plan: { name: 'La Unión' }, totalCapacity: 60, available: 10, monthlyNetPrice: 1000, currency: 'CLP', packages: [] }) }))
  await page.goto('/app/mi-plan')
  await page.locator('#my-plan-workers').fill('50')
  await page.getByRole('button', { name: 'Calcular recomendación' }).click()
  await page.getByRole('button', { name: 'Preparar solicitud con esta selección' }).click()
  await expect(page.getByLabel('Tipo de solicitud')).toHaveValue('DOWNGRADE')
  await expect(page.locator('#subscription-request-plan')).toHaveValue('LA_UNION')
})


test('ejecución anticipada explica la fecha efectiva en lugar de error genérico', async ({ page }) => {
  const summary = fixtureSummary()
  summary.requests = [{ id: 'request-qa', tenantId: 'company-qa', type: 'UPGRADE', planCode: 'PURRANQUE', status: 'SCHEDULED', effectiveAt: '2035-12-29T21:18:00.000Z', documents: { quote: { number: 'Q-1', fileId: 'quote-qa', acceptedAt: '2026-01-01T00:00:00Z' }, purchaseOrder: { number: 'OC-1', fileId: 'order-qa' }, invoice: { number: 'F-1', fileId: 'invoice-qa' } }, proposal: { monthlyNetPrice: 2000, currency: 'CLP' } }]
  const state = await fixture(page, { role: 'domian_admin', summary, notDue: true })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await page.locator('#request-request-qa-reason').fill('Ejecutar cambio QA')
  await page.getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'El cambio se podrá ejecutar desde' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'El cambio se podrá ejecutar desde' })).toContainText('2035')
  expect(state.summary.requests[0].status).toBe('SCHEDULED')
  const execution = state.calls.filter(call => call.method === 'PATCH' && call.payload?.action === 'execute')
  expect(execution).toHaveLength(1)
  expect(execution[0].payload).not.toHaveProperty('documents')
})


test('continuidad pagada exige todos los campos de documentos parciales sin bloquear referencias históricas intactas', async ({ page }) => {
  const summary = fixtureSummary({ code: 'FREE' })
  summary.contract.commercialPhase = 'TRIAL'
  summary.requests = [{ id: 'request-qa', tenantId: 'company-qa', type: 'RENEWAL', planCode: 'FREE', status: 'APPROVED', proposal: { commercialPhase: 'PAID', monthlyNetPrice: 1000, currency: 'CLP' }, documents: {
    quote: { number: 'QA-COT', fileId: '11111111-1111-4111-8111-111111111111', acceptedAt: '2026-11-05T10:00:00Z' },
    purchaseOrder: { number: 'QA-OC' },
    invoice: { number: 'QA-FACT', fileId: '33333333-3333-4333-8333-333333333333' },
  } }]
  // The platform administrator's own session is independent of the Free customer.
  const state = await fixture(page, { role: 'domian_admin', summary, platformAccount: true })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await expect(page.getByRole('heading', { name: 'Empresa de pruebas QA', exact: true })).toBeVisible()
  await expect(page.locator('dialog.nk-free-notice[open]')).toHaveCount(0)
  await page.locator('#request-request-qa-reason').fill('Validación de documentación QA')
  await page.getByRole('button', { name: 'Programar', exact: true }).click()
  await expect(page.locator('#request-request-qa-purchaseOrder-file')).toBeFocused()
  await expect(page.locator('#request-request-qa-purchaseOrder-file')).toHaveAttribute('aria-invalid', 'true')
  for (const field of ['netAmount', 'issuedAt', 'status', 'responsible']) {
    await expect(page.locator(`#request-request-qa-quote-${field}`)).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator(`#request-request-qa-purchaseOrder-${field}`)).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator(`#request-request-qa-invoice-${field}`)).toHaveAttribute('aria-invalid', 'false')
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(state.calls.filter(call => call.method === 'PATCH')).toHaveLength(0)
})

for (const width of [375, 1440]) {
  test(`empresa pendiente explica ejecución inicial manual (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    const summary=fixtureSummary({ legacy: true })
    Object.assign(summary, { legacy: false, managed: true, canOperate: false, requests: [{ id: 'request-qa', tenantId: 'company-qa', type: 'INITIAL', sourceContractId: null, status: 'SCHEDULED', effectiveAt: '2035-12-29T21:18:00.000Z', documents: {}, proposal: { monthlyNetPrice: 1000, currency: 'CLP' } }] })
    const state=await fixture(page, { role: 'domian_admin', summary, platformAccount: true, companyStatus: 'pending' })
    await page.goto('/app/administracion-planes?empresa=company-qa')
    const notice=page.getByRole('status').filter({ hasText: 'Esta contratación inicial no se ejecuta automáticamente.' })
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('2035')
    await expect(notice).toContainText('un administrador de Nexo Klar debe seleccionar «Ejecutar cambio»')
    await expect(notice).toContainText('intentará enviar la invitación')
    expect(state.calls.filter(call => call.method === 'PATCH')).toHaveLength(0)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}
test('una mejora programada de empresa activa no muestra aviso de alta manual', async ({ page }) => {
  const summary=fixtureSummary()
  summary.requests=[{ id:'request-qa', tenantId:'company-qa', type:'UPGRADE', sourceContractId:'contract-qa', status:'SCHEDULED', effectiveAt:'2035-12-29T21:18:00.000Z', documents:{}, proposal:{ monthlyNetPrice:2000, currency:'CLP' } }]
  await fixture(page, { role:'domian_admin', summary, platformAccount:true, companyStatus:'active' })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await expect(page.getByRole('status').filter({ hasText: 'Esta contratación inicial no se ejecuta automáticamente.' })).toHaveCount(0)
})

for (const terminalStatus of ['CANCELLED', 'REJECTED']) {
  test(`contratación inicial ${terminalStatus}: orienta a crear una solicitud nueva`, async ({ page }) => {
    const company = { id:'qa-terminal-company', company_name:'Empresa QA terminal', rut:'11.111.111-1', status:'suspended', subscription_managed:true, initialSubscriptionStatus:terminalStatus, initialSubscriptionHasCurrentContract:false, canRestorePendingInitial:false }
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      const json = body => route.fulfill({ json:body })
      if (path === '/api/auth/me') return json({user:{id:'qa',name:'Admin QA',role:'domian_admin',permissions:{modules:{}}},tenant:{id:'platform',name:'Nexo QA'},csrfToken:'qa'})
      if (path === '/api/settings') return json({settings:{modules:{},branding:{theme:'light'}}})
      if (path === '/api/subscription') return json({legacy:true,managed:false,canOperate:true,requests:[],packages:[],separateServices:{}})
      if (path === '/api/tenants') return json([company])
      if (path === '/api/tenants/erasure-cleanups') return json([])
      if (path === '/api/subscriptions/admin/catalog') return json({plans:[],packages:[]})
      return json({})
    })
    await page.goto('/app/administracion-clientes')
    await expect(page.getByText('Si no hay contrato vigente, se requiere una nueva solicitud inicial autorizada.', { exact:false })).toBeVisible()
    await expect(page.getByRole('link',{name:'Continuar contratación'})).toHaveAttribute('href','/app/administracion-planes?empresa=qa-terminal-company')
    await expect(page.getByRole('button',{name:'Retomar contratación pendiente'})).toHaveCount(0)
    // An old terminal initial must not hide reactivation for a real contract.
    company.initialSubscriptionHasCurrentContract=true
    await page.reload()
    await expect(page.getByText('Si no hay contrato vigente, se requiere una nueva solicitud inicial autorizada.', { exact:false })).toHaveCount(0)
    await expect(page.getByRole('link',{name:'Continuar contratación'})).toHaveCount(0)
    await expect(page.getByRole('button',{name:'Activar',exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Retomar contratación pendiente'})).toHaveCount(0)
  })
}

test('al suspender una empresa la recuperación aparece sin recargar', async ({ page }) => {
  const company={ id:'qa-pending-company', company_name:'Empresa QA suspendible', rut:'11.111.111-1', status:'active', subscription_managed:true, initialSubscriptionStatus:'SCHEDULED', canRestorePendingInitial:false }
  const writes=[]
  await page.route('**/api/**', async route => {
    const request=route.request(), path=new URL(request.url()).pathname
    const json=body=>route.fulfill({json:body})
    if(path==='/api/auth/me')return json({user:{id:'qa',name:'Admin QA',role:'domian_admin',permissions:{modules:{}}},tenant:{id:'platform',name:'Nexo QA'},csrfToken:'qa'})
    if(path==='/api/settings')return json({settings:{modules:{},branding:{theme:'light'}}})
    if(path==='/api/subscription')return json({legacy:true,managed:false,canOperate:true,requests:[],packages:[],separateServices:{}})
    if(path==='/api/tenants')return json([company])
    if(path==='/api/tenants/erasure-cleanups')return json([])
    if(path==='/api/subscriptions/admin/catalog')return json({plans:[],packages:[]})
    if(path===`/api/tenants/${company.id}`&&request.method()==='PATCH'){
      writes.push(request.postDataJSON());company.status='suspended';company.canRestorePendingInitial=true;return json({...company})
    }
    return json({})
  })
  await page.goto('/app/administracion-clientes')
  await page.getByRole('button',{name:'Suspender',exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Suspender cuenta'}).click()
  await expect(page.getByRole('button',{name:'Retomar contratación pendiente'})).toBeVisible()
  expect(writes).toEqual([{status:'suspended'}])
})

test('recuperar contratación suspendida vuelve a pendiente con confirmación', async ({ page }) => {
  const company={ id:'qa-pending-company', company_name:'Empresa QA suspendida', rut:'11.111.111-1', status:'suspended', subscription_managed:true, initialSubscriptionStatus:'SCHEDULED', canRestorePendingInitial:true }
  const writes=[]
  await page.route('**/api/**', async route => {
    const request=route.request(), path=new URL(request.url()).pathname
    const json=body=>route.fulfill({json:body})
    if(path==='/api/auth/me')return json({user:{id:'qa',name:'Admin QA',role:'domian_admin',permissions:{modules:{}}},tenant:{id:'platform',name:'Nexo QA'},csrfToken:'qa'})
    if(path==='/api/settings')return json({settings:{modules:{},branding:{theme:'light'}}})
    if(path==='/api/subscription')return json({legacy:true,managed:false,canOperate:true,requests:[],packages:[],separateServices:{}})
    if(path==='/api/tenants')return json([company])
    if(path==='/api/tenants/erasure-cleanups')return json([])
    if(path==='/api/subscriptions/admin/catalog')return json({plans:[],packages:[]})
    if(path===`/api/tenants/${company.id}`&&request.method()==='PATCH'){writes.push(request.postDataJSON());company.status='pending';return json(company)}
    return json({})
  })
  await page.goto('/app/administracion-clientes')
  await page.getByRole('button',{name:'Retomar contratación pendiente'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('No se activará la cuenta ni se enviará una invitación.')
  expect(writes).toHaveLength(0)
  await dialog.getByRole('button',{name:'Volver a pendiente'}).click()
  await expect(page.getByText('La empresa Empresa QA suspendida volvió a pendiente.',{exact:false})).toBeVisible()
  expect(writes).toEqual([{status:'pending'}])
  // PATCH can return only persisted columns; stale derived flags must not
  // leave the recovery action visible after the status is no longer suspended.
  await expect(page.getByRole('button',{name:'Retomar contratación pendiente'})).toHaveCount(0)
  company.status='suspended';company.canRestorePendingInitial=false
  await page.reload()
  await expect(page.getByRole('button',{name:'Retomar contratación pendiente'})).toHaveCount(0)
})


for (const width of [375, 1440]) test(`administración distingue suspensión comercial de estado de cuenta (#613, ${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 })
  const state = await fixture(page, { role: 'domian_admin', platformAccount: true })
  const company = (id, name, status, suspended) => ({
    id, company_name: name, status, subscription_managed: true,
    admin_email: 'qa@ejemplo.test', rut: '11.111.111-1',
    ...(suspended === undefined ? {} : { commercialNonpaymentSuspended: suspended }),
  })
  const held = company('held-qa', 'Empresa QA no pago', 'active', true)
  const ordinary = company('active-qa', 'Empresa QA activa', 'active', false)
  const suspendedAccount = company('suspended-qa', 'Empresa QA cuenta suspendida', 'suspended', false)
  const scheduled = company('future-qa', 'Empresa QA suspensión futura', 'active', false)
  const historical = { ...company('legacy-qa', 'Empresa QA histórica', 'active', undefined), subscription_managed: false }
  state.tenants = [held, ordinary, suspendedAccount, scheduled, historical]
  await page.goto('/app/administracion-clientes')

  const table = page.getByRole('table', { name: 'Administración de clientes' })
  const row = name => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })
  const stateCell = name => row(name).getByRole('cell').nth(3)
  const commercialMessage = 'Suscripción suspendida por no pago'
  await expect(table.getByRole('row')).toHaveCount(6)
  await stateCell(held.company_name).scrollIntoViewIfNeeded()
  await expect(stateCell(held.company_name).getByText('Activa', { exact: true })).toBeVisible()
  await expect(stateCell(held.company_name).getByText(commercialMessage, { exact: true })).toBeVisible()
  await expect(row(held.company_name).getByRole('button', { name: 'Activar', exact: true })).toHaveCount(0)
  for (const unaffected of [ordinary, scheduled, historical]) {
    await expect(stateCell(unaffected.company_name).getByText('Activa', { exact: true })).toBeVisible()
    await expect(stateCell(unaffected.company_name).getByText(commercialMessage, { exact: true })).toHaveCount(0)
  }
  await expect(stateCell(suspendedAccount.company_name).getByText('Suspendida', { exact: true })).toBeVisible()
  await expect(stateCell(suspendedAccount.company_name).getByText(commercialMessage, { exact: true })).toHaveCount(0)
  await expect(row(suspendedAccount.company_name).getByRole('button', { name: 'Activar', exact: true })).toBeEnabled()
  await expect(table.getByText(commercialMessage, { exact: true })).toHaveCount(1)

  // Reactivation is reflected by reloading the read-only list, not by mutating
  // the general account status or issuing a commercial action from this page.
  held.commercialNonpaymentSuspended = false
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click()
  await expect(stateCell(held.company_name).getByText('Activa', { exact: true })).toBeVisible()
  await expect(table.getByText(commercialMessage, { exact: true })).toHaveCount(0)
  expect(state.calls.filter(call => call.path === '/api/tenants' && call.method === 'GET').length).toBeGreaterThan(1)
  expect(state.calls.filter(call => call.path.startsWith('/api/tenants') && call.method !== 'GET')).toEqual([])
})
