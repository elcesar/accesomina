import { test, expect } from '@playwright/test'
import { PUBLIC_PAGES, PUBLIC_PLANS_APPROVED } from '../src/config/public-pages.js'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } })
    if (path === '/api/auth/register') return route.fulfill({ status: 400, json: { error: 'INVITE_CODE_INVALID' } })
    return route.fulfill({ json: path === '/api/auth/config' ? { registrationEnabled: true } : {} })
  })
})
test('public routes have unique titles, a main heading, canonical URL and crawlable links', async ({ page }) => {
  for (const [key, item] of Object.entries(PUBLIC_PAGES)) {
    if (key === 'planes' && !PUBLIC_PLANS_APPROVED) continue
    await page.goto(item.path)
    await expect(page.locator('main h1')).toHaveCount(1)
    await expect(page).toHaveTitle(`Nexo Klar · ${item.title}`)
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `https://nexoklar.com${item.path}`)
  }
  if (!PUBLIC_PLANS_APPROVED) {
    await page.goto('/planes')
    await expect(page).toHaveURL(/\/contacto$/)
    await expect(page).toHaveTitle('Nexo Klar · Contacto')
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://nexoklar.com/contacto')
  }
  await page.goto('/#solucion')
  await expect(page).toHaveURL(/\/plataforma$/)
  await page.getByRole('link', { name: 'Beneficios', exact: true }).first().click()
  await expect(page).toHaveURL(/\/beneficios$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/plataforma$/)
})

test('unknown public route has isolated 404 metadata and is not indexable', async ({ page }) => {
  await page.goto('/pagina-que-no-existe-qa')
  await expect(page).toHaveTitle('Nexo Klar · Página no encontrada')
  await expect(page.getByRole('heading', { name: 'Página no encontrada', exact: true })).toBeVisible()
  await expect(page.locator('link[rel=canonical]')).toHaveCount(0)
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex, follow')
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://nexoklar.com/pagina-que-no-existe-qa')
  await expect(page.getByRole('link', { name: 'Ir al inicio', exact: true })).toHaveAttribute('href', '/')

  await page.getByRole('link', { name: 'Ir al inicio', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://nexoklar.com/')
  await page.goto('/contacto')
  await expect(page).toHaveTitle('Nexo Klar · Contacto')
  await expect(page.locator('meta[name=robots]')).toHaveCount(0)
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://nexoklar.com/contacto')
})

test('the public plans route follows the commercial publication gate', async ({ page }) => {
  await page.goto('/planes')
  if (PUBLIC_PLANS_APPROVED) {
    await expect(page).toHaveTitle('Nexo Klar · Planes y precios')
    return
  }
  await expect(page).toHaveURL(/\/contacto$/)
  await expect(page).toHaveTitle('Nexo Klar · Contacto')
  await expect(page.locator('[data-plan-code]')).toHaveCount(0)
})

test('Inicio y Producto muestran la ilustración demostrativa con la identidad oficial', async ({ page }) => {
  const asset = await page.request.get('/product-overview.svg')
  const svg = await asset.text()

  expect(asset.ok()).toBeTruthy()
  expect(svg).toContain("Logotipo oficial incrustado")
  expect(svg).toContain('viewBox="0 0 565.09198 142.45332"')
  expect(svg).not.toContain('href="/brand/NK-color-horizontal.svg"')
  expect(svg).toContain('font-family="Manrope, Inter, sans-serif"')
  expect(svg).not.toMatch(/AccesoMina|Arial/i)

  for (const route of ['/', '/producto']) {
    await page.setViewportSize({ width: 1440, height: 975 })
    await page.goto(route)

    const illustration = page.getByRole('img', { name: 'Ilustración demostrativa del panel de Nexo Klar: personas, órdenes de servicio, documentos y alertas.' })
    await expect(illustration).toBeVisible()
    await expect(illustration).toHaveAttribute('alt', 'Ilustración demostrativa del panel de Nexo Klar: personas, órdenes de servicio, documentos y alertas.')
    const illustrationUrl = new URL(await illustration.getAttribute('src'), 'https://nexoklar.com')
    expect(illustrationUrl.pathname).toBe('/product-overview.svg')
    expect(illustrationUrl.searchParams.get('v')).toBeTruthy()
    const intrinsicSize = await illustration.evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight }))
    expect(intrinsicSize.width).toBeGreaterThan(0)
    expect(intrinsicSize.height).toBeGreaterThan(0)

    const box = await illustration.boundingBox()
    expect(box?.width).toBeGreaterThan(300)
    expect(box?.height).toBeGreaterThan(180)
    expect((await illustration.screenshot()).byteLength).toBeGreaterThan(4_000)
  }
})

test('Inicio jerarquiza las notas que acompañan la imagen de producto', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 975 })
  await page.goto('/')

  const notes = page.locator('.nk-hero-product-notes article')
  await expect(notes).toHaveCount(3)
  for (const note of await notes.all()) {
    const metrics = await note.evaluate(element => {
      const style = getComputedStyle(element)
      return { borderStyle: style.borderTopStyle, padding: parseFloat(style.paddingTop) }
    })
    expect(metrics.borderStyle).toBe('solid')
    expect(metrics.padding).toBeGreaterThan(0)
  }
})

test('invalid registration reports all fields and makes invitation errors actionable', async ({ page }) => {
  await page.goto('/crear-empresa')
  await page.getByRole('button', { name: 'Crear sitio privado vacío' }).click()
  await expect(page.locator('#registration-companyName')).toBeFocused()
  await expect(page.locator('[aria-invalid=true]')).toHaveCount(7)
  for (const [id, value] of Object.entries({ companyName: 'Empresa QA', rut: '11.111.111-1', adminName: 'Persona QA', email: 'qa@example.com', emailConfirmation: 'qa@example.com', password: 'PasswordQA1234', inviteCode: 'incorrecto' })) {
    await page.locator(`#registration-${id}`).fill(value)
  }
  await page.locator('#registration-acceptedTerms').check()
  await page.getByRole('button', { name: 'Crear sitio privado vacío' }).click()
  await expect(page.locator('#registration-inviteCode')).toBeFocused()
  await expect(page.locator('#registration-inviteCode')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#registration-inviteCode-error')).toContainText('solicita uno nuevo')
  await page.getByRole('button', { name: 'Mostrar código de invitación' }).click()
  await expect(page.locator('#registration-inviteCode')).toHaveAttribute('type', 'text')
})
for (const width of [375, 390, 768, 1440]) {
  test(`el contacto abre el correo y permanece separado del registro a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 975 })
    for (const route of ['/', '/contacto']) {
      await page.goto(route)
      const contact = page.getByRole('link', { name: 'Escribir a contacto@nexoklar.com', exact: true })
      await expect(contact).toHaveAttribute('href', 'mailto:contacto@nexoklar.com')
      await expect(page.getByText('Solicitar demostración', { exact: true })).toHaveCount(0)
      if (route === '/contacto') {
        await expect(page.locator('main')).toContainText('contacto@nexoklar.com')
        await expect(page.locator('main')).not.toContainText('Crear empresa')
        await expect(page.locator('main form')).toHaveCount(0)
      }
      await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width)
      const mutatingRequests = []
      const recordRequest = request => {
        if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/')) mutatingRequests.push(request.url())
      }
      page.on('request', recordRequest)
      // Prevent launching an external application while exercising the actual link.
      await page.evaluate(() => document.addEventListener('click', event => {
        if (event.target.closest('a[href^="mailto:"]')) event.preventDefault()
      }, { capture: true, once: true }))
      await contact.click()
      expect(mutatingRequests).toEqual([])
      await expect(page).toHaveURL(new RegExp(`${route === '/' ? '/$' : '/contacto$'}`))
      page.off('request', recordRequest)
    }
  })
}

test('registration clears corrected field errors and can be resubmitted', async ({ page }) => {
  let attempts = 0
  await page.route('**/api/auth/register', route => {
    attempts += 1
    return attempts === 1
      ? route.fulfill({ status: 400, json: { error: 'INVITE_CODE_INVALID' } })
      : route.fulfill({ json: { message: 'Cuenta creada para revisión.' } })
  })

  await page.goto('/crear-empresa')
  await page.getByRole('button', { name: 'Crear sitio privado vacío' }).click()

  const values = {
    companyName: 'Empresa QA',
    rut: '11.111.111-1',
    adminName: 'Persona QA',
    email: 'qa@example.com',
    emailConfirmation: 'qa@example.com',
    password: 'PasswordQA1234',
    inviteCode: 'incorrecto',
  }
  for (const [id, value] of Object.entries(values)) {
    const field = page.locator(`#registration-${id}`)
    await field.fill(value)
    await field.press('Tab')
  }
  await page.locator('#registration-acceptedTerms').check()

  for (const id of Object.keys(values)) {
    await expect(page.locator(`#registration-${id}`)).toHaveAttribute('aria-invalid', 'false')
    await expect(page.locator(`#registration-${id}-error`)).toHaveCount(0)
  }

  await page.getByRole('button', { name: 'Crear sitio privado vacío' }).click()
  await expect(page.locator('#registration-inviteCode')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#registration-inviteCode-error')).toBeVisible()

  const invite = page.locator('#registration-inviteCode')
  await invite.fill('invitacion-valida')
  await invite.press('Tab')
  await expect(invite).toHaveAttribute('aria-invalid', 'false')
  await expect(page.locator('#registration-inviteCode-error')).toHaveCount(0)

  await page.getByRole('button', { name: 'Crear sitio privado vacío' }).click()
  await expect(page.getByText('Cuenta creada para revisión.')).toBeVisible()
  expect(attempts).toBe(2)
})
