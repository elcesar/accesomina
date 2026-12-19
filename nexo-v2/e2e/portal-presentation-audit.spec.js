import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const appRoutes = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8').split('<Route path="/app"')[1]
const routes = [...new Set(['/app', ...[...appRoutes.matchAll(/<Route path="([^"*]+)" element=\{<([A-Za-z][A-Za-z0-9]*)/g)]
  .filter(([, path, component]) => !path.startsWith('/') && !['Navigate', 'LegacyCompanyRouteRedirect', 'LegacyClientAccreditationRedirect', 'LegacyOrderServiceRedirect', 'NotFoundPage'].includes(component))
  .map(([, path]) => `/app/${path.replace(/:clientId/, 'c1').replace(/:contractId/, 'ct1').replace(/:orderId/, 'os1').replace(/:id/, 'w1')}${path === 'reclutamiento' ? '?proyecto=os1' : ''}`)])]
const state = {
  empresa: { nombre: 'Empresa ficticia QA' },
  minas: [{ id: 'c1', nombre: 'Cliente ficticio QA' }],
  contratos: [{ id: 'ct1', minaId: 'c1', numero: 'CT-01', nombre: 'Contrato ficticio QA' }],
  mantenciones: [{ id: 'os1', codigo: 'QA-OS-01', minaId: 'c1', contratoId: 'ct1', nombre: 'Orden ficticia QA', estado: 'activo', personalReq: 2 }],
  trabajadores: [
    { id: 'w1', nombre: 'Persona ficticia QA – Nombre de ejemplo largo', rut: '11.111.111-1', mineras: ['c1'], cargo: 'Supervisor técnico de mantenimiento', especialidad: 'Mecánica industrial', tipo: 'permanente', epp: { casco: 'Talla única' } },
    { id: 'w2', nombre: 'Persona ficticia QA con restricción', cargo: 'Analista de documentación', especialidad: 'Mecánica industrial', bloqueado: true },
  ],
  asignaciones: [{ id: 'a1', mantId: 'os1', trabId: 'w1', estado: 'confirmado', recruitmentStage: 'contrato_firmado' }],
  acreditacionesMandante: [{ id: 'a1c', tipo: 'empresa', refId: 'empresa', minaId: 'c1', estado: 'pendiente', responsable: 'Responsable QA' }],
  inventoryItems: [{ id: 'item1', name: 'Herramienta ficticia QA', type: 'Herramienta', stock: 2, warehouseId: 'warehouse1', code: 'QA-HERR' }],
  warehouses: [{ id: 'warehouse1', name: 'Bodega ficticia QA' }],
  inventoryMovements: [{ id: 'move1', kind: 'prestamo', itemId: 'item1', workerId: 'w1', projectId: 'os1', warehouseId: 'warehouse1', qty: 1, status: 'activo' }],
  alertas: [],
}

async function mockPortal(page) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ json: body })
    if (!['GET', 'HEAD'].includes(route.request().method())) return route.fulfill({ status: 405, json: { error: 'AUDIT_IS_READ_ONLY' } })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'domian_admin', full_name: 'Administración ficticia QA' }, tenant: { id: 'qa', name: 'Empresa ficticia QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/users') return json([{ id: 'qa-admin', full_name: 'Administración ficticia QA', email: 'admin@example.test', role: 'domian_admin', active: true }])
    if (path === '/api/tenants') return json([{ id: 'qa', name: 'Empresa ficticia QA', company_name: 'Empresa ficticia QA', status: 'active' }])
    if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true, separateServices: { libroObra: { enabled: true }, oportunidades: { enabled: true } } })
    if (path.endsWith('/records/trabajadores/w1')) return json({ record: state.trabajadores[0], revision: 'qa' })
    if (path === '/api/state') return json({ state, moduleVersions: {} })
    return json({})
  })
}

for (const width of [390, 1440]) {
  test(`revisión de presentación en el portal privado a ${width}px con datos ficticios`, async ({ page }, info) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width, height: 900 })
    await mockPortal(page)
    const report = []
    for (const path of routes) {
      const errors = []
      const onError = error => errors.push(error.message)
      page.on('pageerror', onError)
      await page.goto(path)
      await page.locator('main h1').first().waitFor({ timeout: 3000 }).catch(() => {})
      const result = await page.evaluate(() => {
        const main = document.querySelector('main')
        const visible = e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0
        if (!main) return { title: '', rendered: false }
        const rects = n => {
          const r = document.createRange()
          r.selectNodeContents(n)
          return [...r.getClientRects()]
        }
        const outside = (r, p) => r.left < p.left - 2 || r.right > p.right + 2
        const tables = [...main.querySelectorAll('table')].filter(visible)
        const occupiedRows = tables.flatMap(t => [...t.querySelectorAll('tbody tr')].filter(row => visible(row) && row.cells.length > 1))
        const spill = []
        for (const table of tables) {
          for (const th of [...table.querySelectorAll('thead th')].filter(visible)) {
            if (rects(th).some(r => outside(r, th.getBoundingClientRect()))) spill.push(`Encabezado: ${th.textContent.trim()}`)
          }
        }
        for (const row of occupiedRows) {
          for (const cell of [...row.cells].filter(visible)) {
            const bounds = cell.getBoundingClientRect()
            for (const el of [...cell.querySelectorAll('button,.nk-badge')].filter(visible)) {
              if (outside(el.getBoundingClientRect(), bounds)) spill.push(`Control: ${el.textContent.trim().slice(0, 85)}`)
            }
          }
        }
        return { title: main.querySelector('h1')?.textContent ?? '', tables: tables.length, populatedRows: occupiedRows.length, pageOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth), issues: [...new Set(spill)].slice(0, 12) }
      })
      page.off('pageerror', onError)
      report.push({ path, ...result, errors })
    }
    await info.attach('audit-result', { body: JSON.stringify(report, null, 2), contentType: 'application/json' })
    console.log(JSON.stringify({ width, routes: report.length, reached: report.filter(x => x.title).length, populated: report.filter(x => x.populatedRows > 0).length, issues: report.filter(x => x.pageOverflow > 1 || x.issues?.length || !x.title || x.errors.length) }))
    expect(report.length).toBeGreaterThan(45)
    expect(report.find(x => x.path.includes('/reclutamiento'))?.issues).toEqual([])
  })
}
