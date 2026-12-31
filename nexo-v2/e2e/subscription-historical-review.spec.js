import { test, expect } from '@playwright/test'

const ids = {
  quote: '11111111-1111-4111-8111-111111111111',
  purchaseOrder: '22222222-2222-4222-8222-222222222222',
  invoice: '33333333-3333-4333-8333-333333333333',
}
const originalFile = { name: 'documento-qa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\narchivo ficticio') }
async function mockPortal(page, { status = 'SCHEDULED', capabilities = ['read', 'requests.documents', 'requests.execute'], uploadError = '', executionError = 'SUBSCRIPTION_DOCUMENT_LINK_REQUIRED', missingInvoice = false } = {}) {
  const calls = []
  const request = { id: 'qa-request', tenantId: 'company-qa', type: 'UPGRADE', planCode: 'FRUTILLAR', status, reason: 'Solicitud ficticia', requestedBy: 'otro-usuario', approvedAt: '2026-11-01T12:00:00Z', effectiveAt: '2026-12-01T12:00:00Z', proposal: { monthlyNetPrice: 3500, currency: 'CLP', totalCapacity: 100 }, documents: {
    quote: { number: 'QA-COT', netAmount: 3500, acceptedAt: '2026-11-01T12:00:00Z', fileId: ids.quote },
    purchaseOrder: { number: 'QA-OC', netAmount: 3500, url: `/api/files/${ids.purchaseOrder}` },
    invoice: missingInvoice ? { number: 'QA-FACT', url: `https://example.invalid/files/${ids.invoice}` } : { number: 'QA-FACT', netAmount: 3500, fileId: ids.invoice },
  } }
  const summary = { legacy: false, managed: true, canOperate: true, contract: { id: 'contract-qa', planCode: 'LA_UNION', planName: 'La Unión', status: 'ACTIVE', endsAt: '2027-01-01T00:00:00Z', snapshot: { totalCapacity: 60 } }, capacity: { total: 60, used: 1, available: 59 }, packages: [], requests: [request], separateServices: {} }
  let nextUploadError = uploadError
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() !== 'GET') calls.push({ path, method: req.method(), body: req.postData() })
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (path === '/api/auth/me') return json({ user: { id: 'admin-qa', role: 'domian_admin', subscriptionAdminEligible: true, permissions: { modules: {} } }, tenant: { id: 'nexo-qa', name: 'Nexo QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscriptions/admin/access') return json({ profile: 'SUPER_ADMIN', capabilities })
    if (path === '/api/subscriptions/admin/catalog') return json({ plans: [], packages: [] })
    if (path === '/api/subscriptions/admin/companies') return json({ companies: [{ id: 'company-qa', name: 'Empresa QA', rut: '11.111.111-1', managed: true }] })
    if (path === '/api/subscriptions/admin/companies/company-qa') return json(summary)
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path.endsWith('/audit')) return json({ events: [] })
    if (path.endsWith('/documents') && req.method() === 'POST') {
      if (nextUploadError) return json({ error: nextUploadError }, 409)
      const body = req.postData() || ''
      const kind = ['quote', 'purchaseOrder', 'invoice'].find(item => body.includes(`\r\n\r\n${item}\r\n`))
      return json({ id: ids[kind], original_name: originalFile.name })
    }
    if (path.endsWith('/requests/qa-request') && req.method() === 'PATCH') return json({ error: executionError }, 409)
    return json({})
  })
  return { request, calls, setError: value => { nextUploadError = value } }
}

for (const [status, width] of [['SCHEDULED', 375], ['SCHEDULED', 1440], ['EXECUTION_FAILED', 375], ['EXECUTION_FAILED', 1440]]) {
  test(`${status}: revisar archivos históricos conserva condiciones a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await mockPortal(page, { status })
    await page.goto('/app/administracion-planes?empresa=company-qa')
    await expect(page.getByRole('heading', { name: 'Revisar documentos de la solicitud' })).toBeVisible()
    const quote = page.getByLabel('Revisar cotización'), order = page.getByLabel('Revisar orden de compra')
    await quote.setInputFiles(originalFile)
    await expect(page.getByText('Archivo vinculado a esta solicitud.', { exact: false })).toHaveCount(1)
    await order.setInputFiles(originalFile)
    await expect(page.getByText('Archivo vinculado a esta solicitud.', { exact: false })).toHaveCount(2)
    expect(state.calls.filter(call => call.path.endsWith('/documents'))).toHaveLength(2)
    expect(state.calls[0].body).toContain('name="documentKind"')
    expect(state.calls[0].body).toContain('quote')
    expect(state.calls[1].body).toContain('purchaseOrder')
    await expect(page.locator('#request-qa-request-quote-netAmount')).toHaveValue('3500')
    await expect(page.locator('#request-qa-request-quote-netAmount')).toBeDisabled()
    expect(state.request.documents.quote.netAmount).toBe(3500)
    expect(state.calls.filter(call => call.method === 'PATCH')).toHaveLength(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('errores de recarga son visibles por documento incluso sin permiso de ejecutar', async ({ page }) => {
  const state = await mockPortal(page, { capabilities: ['read', 'requests.documents'], uploadError: 'SUBSCRIPTION_REVIEW_FILE_MISMATCH', missingInvoice: true })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  const quote = page.getByLabel('Revisar cotización')
  await quote.setInputFiles(originalFile)
  await expect(quote).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('alert')).toContainText('no coincide con el original')
  await expect(page.getByLabel('Revisar factura')).toBeDisabled()
  await expect(page.getByText('No hay un archivo original identificable.', { exact: false })).toBeVisible()
  state.setError('SUBSCRIPTION_DOCUMENT_UNAVAILABLE')
  await quote.setInputFiles(originalFile)
  await expect(page.getByRole('alert')).toContainText('no sustituyas el archivo')
  expect(state.calls.filter(call => call.method === 'PATCH')).toHaveLength(0)
})

test('ejecutar con vínculo ausente informa cómo regularizar sin enviar documentos ni modificar el monto', async ({ page }) => {
  const state = await mockPortal(page)
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await page.locator('#request-qa-request-reason').fill('Revisar ejecución QA')
  await page.getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('revisa y vuelve a cargar los archivos originales')
  const patch = state.calls.find(call => call.method === 'PATCH')
  expect(JSON.parse(patch.body)).not.toHaveProperty('documents')
  expect(state.request.documents.quote.netAmount).toBe(3500)
})

test('sin permiso de documentos no se muestra la recarga ni se envía archivo', async ({ page }) => {
  const state = await mockPortal(page, { capabilities: ['read', 'requests.execute'] })
  await page.goto('/app/administracion-planes?empresa=company-qa')
  await expect(page.getByRole('heading', { name: 'Revisar documentos de la solicitud' })).toHaveCount(0)
  await page.locator('#request-qa-request-reason').fill('Revisar ejecución QA')
  await page.getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ejecutar cambio', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('pide a una persona autorizada')
  expect(state.calls.filter(call => call.path.endsWith('/documents'))).toHaveLength(0)
})
