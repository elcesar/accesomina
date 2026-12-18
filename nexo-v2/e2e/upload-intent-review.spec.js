import { test, expect } from '@playwright/test'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const ONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TWO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const pageData = (id, year, more = false) => ({ items: [{ id, createdAt: `${year}-12-01T10:00:00Z`, updatedAt: `${year}-12-02T10:00:00Z`, storage_key: 'QA-SECRET-KEY', storage_namespace: '/QA/private/path' }], nextCursor: more ? id : null, hasMore: more })

for (const width of [1440, 375]) {
  test(`lista parcial, paginación y privacidad a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const requests = []
    await page.route('**/api/tenants/*/upload-intents*', async route => {
      const url = new URL(route.request().url()); requests.push(url)
      // The entries intentionally share a date: the opaque references must
      // remain distinguishable without displaying a key or storage location.
      await route.fulfill({ json: url.searchParams.has('cursor') ? pageData(TWO, '2026') : pageData(ONE, '2026', true) })
    })
    await page.goto('/e2e/fixtures/upload-intent-review.html')
    const panel = page.getByRole('region', { name: 'Cargas pendientes de revisión' })
    await expect(panel.getByText(/listado es parcial/)).toBeVisible()
    await expect(panel.getByText(/no autoriza borrar archivos ni empresas/)).toBeVisible()
    await expect(panel.getByText('Carga pendiente de revisión')).toHaveCount(1)
    await panel.getByRole('button', { name: 'Mostrar más cargas' }).click()
    await expect(panel.getByText('Carga pendiente de revisión')).toHaveCount(2)
    await expect(panel.getByText(ONE)).toBeVisible()
    await expect(panel.getByText(TWO)).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Mostrar más cargas' })).toHaveCount(0)
    expect(requests.at(-1).searchParams.get('cursor')).toBe(ONE)
    expect(await panel.innerText()).not.toContain('QA-SECRET-KEY')
    expect(await panel.innerText()).not.toContain('/QA/private/path')
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  })
}

test('a stale response from another company cannot appear after switching company', async ({ page }) => {
  let releaseA
  const held = new Promise(resolve => { releaseA = resolve })
  await page.route('**/api/tenants/*/upload-intents*', async route => {
    if (route.request().url().includes(A)) { await held; await route.fulfill({ json: pageData(ONE, '2024') }) }
    else await route.fulfill({ json: pageData(TWO, '2026') })
  })
  await page.goto('/e2e/fixtures/upload-intent-review.html')
  await page.getByRole('button', { name: 'Empresa QA B' }).click()
  const panel = page.getByRole('region', { name: 'Cargas pendientes de revisión' })
  await expect(panel.getByText(/2026/).first()).toBeVisible()
  const oldResponse = page.waitForResponse(response => response.url().includes(A))
  releaseA(); await oldResponse
  await expect(panel.getByText(/2024/)).toHaveCount(0)
  await expect(panel.getByText(/2026/).first()).toBeVisible()
})

test('errors are safe and can be retried, and disabled access does not request data', async ({ page }) => {
  let count = 0
  await page.route('**/api/tenants/*/upload-intents*', async route => {
    count++
    if (count === 1) await route.fulfill({ status: 503, json: { error: 'FAIL', message: '/QA/private/secret' } })
    else await route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } })
  })
  await page.goto('/e2e/fixtures/upload-intent-review.html')
  const panel = page.getByRole('region', { name: 'Cargas pendientes de revisión' })
  await expect(panel.getByRole('alert')).toContainText('No fue posible consultar')
  expect(await panel.innerText()).not.toContain('/QA/private/secret')
  await panel.getByRole('button', { name: 'Reintentar desde el inicio' }).click()
  await expect(panel.getByText('No hay cargas pendientes registradas en esta consulta.')).toBeVisible()
  await page.getByRole('button', { name: 'Cambiar acceso' }).click()
  await expect(panel).toHaveCount(0)
  await page.getByRole('button', { name: 'Empresa QA B' }).click()
  expect(count).toBe(2)
  await page.getByRole('button', { name: 'Cambiar acceso' }).click()
  await expect(panel).toBeVisible()
  await expect.poll(() => count).toBe(3)
})
