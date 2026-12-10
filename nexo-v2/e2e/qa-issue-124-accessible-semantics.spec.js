import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Route inventory is tied to App.jsx, not a hand-maintained count.
const router = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const privateRoutes = router.split('<Route path="/app"')[1]?.split('</Route>')[0] || ''
const routes = [...new Set([...privateRoutes.matchAll(/<Route path="([^"]+)" element={<([A-Z][A-Za-z0-9]*)/g)]
  .filter(([, path, component]) => !path.includes(':') && path !== '*' && component !== 'Navigate')
  .map(([, path]) => '/app/' + path))]
const batches = Array.from({ length: Math.ceil(routes.length / 10) }, (_, i) => routes.slice(i * 10, (i + 1) * 10))

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa', name: 'QA Accesibilidad', role: 'domian_admin' }, tenant: { id: 'qa-company', name: 'Empresa QA' } }
      : path === '/api/settings' ? { settings: {} }
      : path === '/api/state' ? { state: {}, moduleVersions: {} }
      : ['/api/users','/api/audit','/api/work-books/entries'].includes(path) ? []
      : path === '/api/tenants' ? { tenants: [] }
      : {}
    return route.fulfill({ json: data })
  })
})

async function audit(page) {
  return page.locator('.nk-app-main').evaluate(root => {
    const visible = element => {
      const style = getComputedStyle(element)
      return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !element.closest('[hidden],[inert],[aria-hidden="true"]')
    }
    const name = element => {
      const label = element.getAttribute('aria-label')?.trim()
      if (label) return label
      const ids = element.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) || []
      const labelled = ids.map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ')
      if (labelled) return labelled
      const labels = element.labels ? Array.from(element.labels) : []
      if (labels.some(item => item.textContent.trim())) return labels.map(item => item.textContent.trim()).join(' ')
      return element.getAttribute('title')?.trim() || ''
    }
    const fields = [...root.querySelectorAll('input:not([type="hidden"]),select,textarea')]
      .filter(el => visible(el) && getComputedStyle(el).opacity !== '0' && !['submit','reset','button'].includes(el.type))
      .filter(el => !name(el))
      .slice(0, 15)
      .map(el => ({ tag: el.tagName, type: el.type, placeholder: el.getAttribute('placeholder'), html: el.outerHTML.slice(0, 180) }))
    const tables = [...root.querySelectorAll('table')].filter(visible).flatMap((table, index) => {
      const caption = table.querySelector(':scope > caption')
      const invalid = [...table.querySelectorAll('th')].filter(th => !['col','row','colgroup','rowgroup'].includes(th.getAttribute('scope')))
      return !caption || !caption.textContent.trim() || invalid.length ? [{ index, caption: caption?.textContent?.trim() || null, headersWithoutScope: invalid.length }] : []
    })
    return { fields, tables }
  })
}

test('cobertura de rutas relevantes para hallazgo #124', () => {
  expect(routes.length).toBeGreaterThanOrEqual(45)
  expect(routes).toContain('/app/turnos')
  expect(routes).toContain('/app/operaciones')
  expect(routes).toContain('/app/trabajadores/nuevo')
})

batches.forEach((batch, index) => {
  test(`etiquetas y semántica de tablas · lote ${index + 1}`, async ({ page }) => {
    test.setTimeout(180_000)
    const findings = []
    for (const path of batch) {
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      await expect(page.locator('.nk-app-main'), path).toBeVisible({ timeout: 10_000 })
      const result = await audit(page)
      if (result.tables.length || result.fields.length) findings.push({ path, ...result })
    }
    expect(findings, 'Hallazgos de accesibilidad por ruta').toEqual([])
  })
})

test('Programar jornada: labels asociados y nombre accesible de filtros', async ({ page }) => {
  await page.goto('/app/turnos')
  await expect(page.locator('.nk-app-main')).toBeVisible()
  const filters = page.locator('.nk-turnos-filters select')
  await expect(filters).toHaveCount(4)
  for (const select of await filters.all()) await expect(select).toHaveAccessibleName(/.+/)
  const button = page.getByRole('button', { name: /programar jornada/i }).first()
  if (await button.count()) {
    await button.click()
    const dialog = page.getByRole('dialog', { name: /programar jornada/i })
    if (await dialog.count()) {
      for (const control of await dialog.locator('input,select,textarea').all()) await expect(control).toHaveAccessibleName(/.+/)
    }
  }
})

test('Centro Operativo: formularios de Libro diario y acciones correctivas tienen nombres accesibles', async ({ page }) => {
  await page.goto('/app/operaciones')
  await expect(page.locator('.nk-app-main')).toBeVisible()
  for (const tab of ['Libro diario', 'Acciones correctivas y preventivas']) {
    await page.getByRole('tab', { name: tab }).click()
    const result = await audit(page)
    expect(result.fields, tab).toEqual([])
    expect(result.tables, tab).toEqual([])
  }
})

for (const width of [375, 1440]) test(`nombra los plazos y permisos por fila con datos reales de la vista (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/state', route => route.fulfill({ json: {
    state: { empresa: { nombre: 'Empresa QA' }, minas: [{ id: 'c1', nombre: 'Cliente Alfa' }, { id: 'c2', nombre: 'Cliente Beta' }], trabajadores: [], vehiculos: [], mantenciones: [], acreditacionesMandante: [] },
    moduleVersions: { acreditacionesMandante: 0 },
  } }))
  await page.route('**/api/users', route => route.fulfill({ json: [
    { id: 'u1', full_name: 'Persona Uno', email: 'uno@ejemplo.test', role: 'consulta', active: true },
    { id: 'u2', full_name: 'Persona Dos', email: 'dos@ejemplo.test', role: 'rrhh', active: true },
  ] }))

  await page.goto('/app/habilitacion-cliente')
  const dates = page.locator('.nk-clientreq-table input[type="date"]')
  await expect(dates).toHaveCount(2)
  await expect(dates.nth(0)).toHaveAccessibleName('Plazo de Empresa QA para Cliente Alfa')
  await expect(dates.nth(1)).toHaveAccessibleName('Plazo de Empresa QA para Cliente Beta')

  await page.goto('/app/usuarios')
  const roleSelectors = page.locator('.nk-users-table select.nk-user-role')
  await expect(roleSelectors).toHaveCount(2)
  await expect(roleSelectors.nth(0)).toHaveAccessibleName('Permiso de Persona Uno (uno@ejemplo.test)')
  await expect(roleSelectors.nth(1)).toHaveAccessibleName('Permiso de Persona Dos (dos@ejemplo.test)')
})

test('la ficha identifica comuna y AFP de forma independiente y conserva la selección por región', async ({ page }) => {
  const worker = { id: 'qa', nombre: 'Persona QA', rut: '11.111.111-1', workerItems: [] }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const response = path === '/api/auth/me' ? { user: { role: 'client_admin' }, tenant: { id: 'qa' } }
      : path === '/api/settings' ? { settings: {} }
        : path === '/api/state' ? { state: {}, moduleVersions: {} }
          : path === '/api/state/records/trabajadores/qa' ? { record: worker, revision: 'qa-revision' } : {}
    return route.fulfill({ json: response })
  })

  await page.goto('/app/trabajadores/qa')
  const city = page.getByRole('combobox', { name: 'Ciudad / comuna', exact: true })
  const afp = page.getByRole('combobox', { name: 'Seleccionar AFP — Ficha Trabajador', exact: true })
  await expect(city).toHaveCount(1)
  await expect(afp).toHaveCount(1)
  await expect(city).toBeDisabled()
  await page.getByRole('combobox', { name: 'Seleccionar región — Ficha Trabajador' }).selectOption('Los Lagos')
  await expect(city).toBeEnabled()
  await city.selectOption('Puerto Montt')
  await expect(city).toHaveValue('Puerto Montt')
  await expect(afp).toHaveValue('')
})


test('Categorías de inventario: el editor conserva los nombres visibles de sus campos', async ({ page }) => {
  const scenarios = [
    {
      path: '/app/maquinaria',
      action: 'Agregar maquinaria',
      labels: ['Nombre', 'Código / serie', 'Tipo', 'Stock', 'Stock mínimo', 'Próximo mantenimiento'],
    },
    {
      path: '/app/equipos-instrumentos',
      action: 'Agregar equipo',
      labels: ['Nombre', 'Código / serie', 'Tipo', 'Stock', 'Stock mínimo', 'Próxima calibración', 'Custodio', 'Certificado / referencia'],
    },
    {
      path: '/app/epp-inventario',
      action: 'Agregar EPP',
      labels: ['Nombre', 'Código / serie', 'Tipo', 'Stock', 'Stock mínimo', 'Talla', 'Vida útil (meses)', 'Fecha de vencimiento'],
    },
  ]

  for (const { path, action, labels } of scenarios) {
    await page.goto(path)
    await expect(page.locator('.nk-app-main')).toBeVisible()
    await page.getByRole('button', { name: action, exact: true }).click()

    const editor = page.locator('.nk-invcat-editor')
    await expect(editor).toBeVisible()
    await expect(editor.locator('input[aria-label^="Buscar "]')).toHaveCount(0)

    for (const label of labels) {
      const control = editor.getByLabel(label, { exact: true })
      await expect(control).toHaveCount(1)
      await expect(control).toHaveAccessibleName(label)
    }
  }
})
