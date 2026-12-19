import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const appRoutes = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8').split('<Route path="/app"')[1]
const routes = [...new Set(['/app', ...[...appRoutes.matchAll(/<Route path="([^"*]+)" element=\{<([A-Za-z][A-Za-z0-9]*)/g)]
  .filter(([, path, component]) => !path.startsWith('/') && !['Navigate', 'LegacyCompanyRouteRedirect', 'LegacyClientAccreditationRedirect', 'LegacyOrderServiceRedirect', 'NotFoundPage'].includes(component))
  .map(([, path]) => `/app/${path.replace(/:clientId/, 'c1').replace(/:contractId/, 'ct1').replace(/:orderId/, 'os1').replace(/:id/, 'w1')}${path === 'reclutamiento' ? '?proyecto=os1' : ''}`)])]
const correctedRoutes = new Set([
  '/app/acreditacion-empresa','/app/incidentes','/app/auditoria',
  '/app/activos-inventario','/app/bodegas','/app/movimientos-inventario',
  '/app/mantenimiento','/app/administracion-clientes','/app/epp-inventario',
])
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
  inventoryItems: [
    { id: 'item1', name: 'Herramienta ficticia QA', type: 'Herramienta', stock: 2, warehouseId: 'warehouse1', code: 'QA-HERR' },
    { id: 'item2', name: 'Guantes de protección personal QA', type: 'EPP', stock: 12, warehouseId: 'warehouse1', code: 'QA-EPP', location: 'Bodega ficticia QA / nivel superior' },
  ],
  incidentes: [{id:'i1', title:'Inspección ficticia QA', projectId:'os1', status:'abierto', priority:'alta', date:'2026-12-12'}],
  assetMaintenancePlans: [{id:'m1', assetId:'item1', type:'Preventivo', owner:'Responsable ficticio QA', nextDue:'2027-01-31', frequencyDays:30}],
  assetMaintenanceRecords: [{id:'mr1', assetId:'item1', date:'2026-12-12', projectId:'os1', note:'Observación larga de mantenimiento ficticio QA para comprobar el ajuste de línea.'}],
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
    const targetsOnly = process.env.NEXO_AUDIT_ONLY_AFFECTED === '1'
    const scopedRoutes = targetsOnly ? routes.filter(path => correctedRoutes.has(path) || path.includes('/reclutamiento')) : routes
    for (const path of scopedRoutes) {
      const errors = []
      const onError = error => errors.push(error.message)
      page.on('pageerror', onError)
      await page.goto(path)
      await page.locator('main h1').first().waitFor({ timeout: 3000 }).catch(() => {})
      if (correctedRoutes.has(path)) {
        await expect(page.locator('.nk-private-readable-table').first()).toBeVisible()
        await expect(page.locator('.nk-private-readable-table tbody tr').first()).toBeVisible()
      }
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
            const controls = [...cell.querySelectorAll('button,.nk-badge')].filter(visible)
            for (const [index,el] of controls.entries()) {
              const a = el.getBoundingClientRect()
              if (outside(a, bounds)) spill.push(`Control: ${el.textContent.trim().slice(0, 85)}`)
              for (const other of controls.slice(index + 1)) {
                if (el.contains(other) || other.contains(el)) continue
                const b = other.getBoundingClientRect()
                if (Math.min(a.right,b.right) > Math.max(a.left,b.left)+1 && Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top)+1)
                  spill.push(`Superposición: ${el.textContent.trim()} / ${other.textContent.trim()}`)
              }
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
    expect(report).toHaveLength(targetsOnly ? 10 : routes.length)
    const checked = report.filter(x => correctedRoutes.has(x.path) || x.path.includes('/reclutamiento'))
    expect(checked).toHaveLength(10)
    for (const result of checked) {
      expect(result.title, result.path).toBeTruthy()
      expect(result.errors, result.path).toEqual([])
      expect(result.pageOverflow, result.path).toBeLessThanOrEqual(1)
      expect(result.issues, result.path).toEqual([])
    }
  })
}
