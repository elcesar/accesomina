import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

let nextFileId = 1
const qaId = () => `11111111-1111-4111-8111-${String(nextFileId++).padStart(12, '0')}`
const identityFiles = [
  { side: 'front', fileId: qaId() },
  { side: 'back', fileId: qaId() },
]

const file = (type, documentType, name) => ({ type, documentType, name, fileId: qaId() })

const worker = {
  id: 'qa-worker-compliance',
  nombre: 'Persona de paridad QA',
  rut: '11.111.111-1',
  tipo: 'permanente',
  especialidad: 'Mecánico Industrial',
  disponibilidad: 'disponible',
  mineras: ['qa-client'],
  workerItems: [
    { type: 'documento', documentType: 'IDENTITY_CARD', name: 'Cédula de identidad', files: identityFiles, vence: '2030-01-01' },
    file('contrato', 'EMPLOYMENT_CONTRACT', 'Contrato de trabajo'),
    file('documento', 'AFP_CERTIFICATE', 'Certificado AFP'),
    file('documento', 'AFC_CERTIFICATE', 'Certificado AFC'),
    file('documento', 'HEALTH_INSURANCE_CERTIFICATE', 'Respaldo salud personalizado'),
    file('examen', 'MEDICAL_EXAM', 'Examen preocupacional'),
    file('curso', 'ODI_ACKNOWLEDGMENT', 'ODI / Derecho a Saber'),
    file('curso', 'INTERNAL_REGULATION_ACKNOWLEDGMENT', 'Reglamento Interno'),
    file('cv', 'CV', 'CV actualizado'),
    file('curso', 'TRAINING', 'LOTO / Bloqueo y Etiquetado'),
  ],
}

const state = {
  minas: [{ id: 'qa-client', nombre: 'Cliente QA' }],
  contratos: [{ id: 'qa-contract', numero: 'CON-QA', minaId: 'qa-client' }],
  mantenciones: [{ id: 'qa-order', codigo: 'OS-QA', nombre: 'Orden QA', minaId: 'qa-client', contratoId: 'qa-contract', estado: 'activo', personalReq: 1 }],
  trabajadores: [worker],
  asignaciones: [{ id: 'qa-assignment', trabId: worker.id, mantId: 'qa-order', estado: 'confirmado', recruitmentStage: 'reclutamiento' }],
  restricted: [],
  alertas: [],
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return json({ user: { id: 'qa-admin', role: 'client_admin', nombre: 'Administrador QA' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
    if (path === `/api/state/records/trabajadores/${worker.id}`) return json({ record: worker, revision: 'qa-revision' })
    if (path === '/api/state') return json({ state, moduleVersions: { trabajadores: 1 } })
    if (path === '/api/files/evidence-availability') return json({files:Object.fromEntries(new URL(route.request().url()).searchParams.get('ids').split(',').map(id=>[id,'available']))})
    return json({})
  })
})

test('the same compliance policy governs Personas, ficha, auditoría, CSV, Cliente and gestión', async ({ page }) => {
  // Sólo falta el anexo asociado al servicio: 10 de 11 requisitos = 91%.
  await page.goto('/app/trabajadores')
  const peopleRow = page.locator('.nk-people-row').filter({ hasText: worker.nombre })
  await expect(peopleRow.locator('.nk-people-progress-value')).toHaveText('91%')
  const peopleDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar', exact: true }).click()
  const peopleCsv = await readFile(await (await peopleDownload).path(), 'utf8')
  expect(peopleCsv).toContain('"91%"')

  await peopleRow.getByRole('button', { name: 'Ficha', exact: true }).click()
  await expect(page.getByText('91% habilitado', { exact: true })).toBeVisible()

  await page.goto('/app/auditoria')
  const auditRow = page.locator('.nk-audit-table tbody tr').filter({ hasText: worker.nombre })
  await expect(auditRow).toContainText('11')
  await expect(auditRow).toContainText('91%')
  await expect(auditRow).toContainText('Falta: Anexo asociado al servicio')
  const auditDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar CSV', exact: true }).click()
  const auditCsv = await readFile(await (await auditDownload).path(), 'utf8')
  expect(auditCsv).toContain('"11"')
  expect(auditCsv).toContain('"91%"')

  await page.goto('/app/clientes/qa-client')
  await expect(page.locator('.nk-client-person').filter({ hasText: '91% documentación vigente' })).toBeVisible()

  await page.goto('/app/reclutamiento?proyecto=qa-order')
  await expect(page.locator('.nk-staffing-table').filter({ hasText: worker.nombre })).toContainText('Requiere revisión · 91%')

  const verification = page.waitForResponse(response => response.url().includes('/api/files/evidence-availability') && response.status() === 200)
  await page.goto('/app/alertas')
  await verification
  await expect(page.getByRole('heading', { name: 'Alertas', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Expandir todo' }).click()
  await expect(page.getByText(/falta Certificado Fonasa o Isapre/i)).toHaveCount(0)
})

// La tabla de gestión debe conservar ocho columnas utilizables a cada ancho.
test.describe('Distribución de candidatos y personas disponibles', () => {
  test.beforeEach(async ({ page }) => {
    const blocked = { id: 'qa-blocked', nombre: 'Persona QA con restricción ExtraordinariamenteLargoApellidoSinEspacios', rut: '11.111.112-K', cargo: 'Supervisor de mantenimiento', especialidad: 'Mecánico Industrial', bloqueado: true, workerItems: [] }
    const longWorker = { ...worker, cargo: 'TecnicoDeMantenimientoIndustrialExtraordinariamenteEspecializado' }
    const assignments = state.asignaciones.map(item => ({ ...item, recruitmentStage: 'contrato_firmado' }))
    await page.route('**/api/state', route => route.fulfill({ json: { state: { ...state, asignaciones: assignments, trabajadores: [longWorker, blocked] }, moduleVersions: {} } }))
  })
for (const viewport of [{ width: 2560, height: 1440 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 375, height: 812 }]) {
  test(`la tabla mantiene ocho columnas y acciones accesibles a ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/app/reclutamiento?proyecto=qa-order')
    const region = page.getByRole('region', { name: 'Candidatos y personas disponibles' })
    const coverageRegion = page.getByRole('region', { name: 'Cobertura por especialidad' })
    await expect(coverageRegion.locator('thead th')).toHaveCount(8)
    const overflowingCoverageHeaders = await coverageRegion.locator('thead').evaluate(head => [...head.querySelectorAll('th')].filter(cell => {
      const range = document.createRange()
      range.selectNodeContents(cell)
      const text = range.getBoundingClientRect(), rect = cell.getBoundingClientRect()
      return text.left < rect.left - 1 || text.right > rect.right + 1
    }).map(cell => cell.textContent.trim()))
    expect(overflowingCoverageHeaders).toEqual([])
    const coverageScrolls = await coverageRegion.evaluate(el => el.scrollWidth > el.clientWidth + 1)
    if (coverageScrolls) {
      await expect(page.locator('#staffing-coverage-scroll-hint')).toBeVisible()
      await coverageRegion.focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => coverageRegion.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
    } else {
      await expect(page.locator('#staffing-coverage-scroll-hint')).toHaveCount(0)
    }
    const table = region.locator('table')
    await expect(table.locator('tbody tr')).toHaveCount(2)
    const rosterScrolls = await region.evaluate(el => el.scrollWidth > el.clientWidth + 1)
    if (rosterScrolls) {
      await expect(page.locator('#staffing-scroll-hint')).toBeVisible()
    } else {
      await expect(page.locator('#staffing-scroll-hint')).toHaveCount(0)
    }
    await expect(table.locator('thead th')).toHaveCount(8)
    const geometry = await table.evaluate(root => {
      const within = (child, cell) => {
        const a = child.getBoundingClientRect(), b = cell.getBoundingClientRect()
        return a.left >= b.left - 1 && a.right <= b.right + 1
      }
      const headers = [...root.querySelectorAll('thead th')].map(cell => {
        const range = document.createRange()
        range.selectNodeContents(cell)
        return { text: cell.textContent.trim(), fits: within(range, cell), width: cell.getBoundingClientRect().width }
      })
      const contents = [...root.querySelectorAll('tbody td')].flatMap(cell => [...cell.querySelectorAll('.nk-badge, .nk-staffing-action-owner, .nk-staffing-actions button, .nk-disabled-action-help')].map(child => ({ text: child.textContent.trim(), fits: within(child, cell) })))
      const text = [...root.querySelectorAll('tbody td:nth-child(-n+2) .nk-control-person strong, tbody td:nth-child(-n+2) .nk-control-person span')].map(node => {
        const range = document.createRange(); range.selectNodeContents(node)
        return { text: node.textContent.trim(), fits: within(range, node.closest('td')) }
      })
      return { headers, contents, text, pageWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth }
    })
    expect(geometry.headers.filter(item => !item.fits)).toEqual([])
    expect(geometry.contents.filter(item => !item.fits)).toEqual([])
    expect(geometry.text.filter(item => !item.fits)).toEqual([])
    expect(geometry.headers[7].width).toBeGreaterThan(120)
    expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewportWidth + 1)
    const assignedRow = table.locator('tbody tr').filter({ hasText: worker.nombre })
    await expect(assignedRow.getByRole('button', { name: 'Ficha', exact: true })).toBeVisible()
    await expect(assignedRow.getByRole('button', { name: 'Avanzar', exact: true })).toBeVisible()
    await expect(assignedRow.getByRole('button', { name: 'Quitar', exact: true })).toBeVisible()
    const blockedRow = table.locator('tbody tr').filter({ hasText: 'Persona QA con restricción' })
    await expect(blockedRow.getByRole('button', { name: 'Iniciar proceso' })).toBeDisabled()
    await expect(blockedRow.locator('.nk-disabled-action-help')).toHaveText('La persona tiene un proceso en curso, una asignación incompatible o una restricción activa.')
    const rowLayout = await table.evaluate(root => [...root.querySelectorAll('tbody tr')].map(row => {
      const items = [...row.querySelectorAll('td .nk-badge, td .nk-staffing-actions button, td .nk-disabled-action-help')]
      const overlaps = items.flatMap((first, index) => items.slice(index + 1).filter(second => {
        const a = first.getBoundingClientRect(), b = second.getBoundingClientRect()
        return Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1
      }).map(second => [first.textContent.trim(), second.textContent.trim()]))
      return { height: row.getBoundingClientRect().height, overlaps }
    }))
    expect(rowLayout.flatMap(item => item.overlaps)).toEqual([])
    expect(Math.max(...rowLayout.map(item => item.height))).toBeLessThan(240)
    if (rosterScrolls) {
      await region.focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
    }
    await region.evaluate(el => { el.scrollLeft = el.scrollWidth })
    for (const row of await table.locator('tbody tr').all()) {
      const personName = await row.locator('td').first().locator('strong').innerText()
      await expect(row.locator('.nk-staffing-action-owner')).toHaveText(`Persona: ${personName}`)
      const bothVisible = await row.evaluate((tr, scrollRegion) => {
        const view = scrollRegion.getBoundingClientRect()
        return [...tr.querySelectorAll('.nk-staffing-action-owner, .nk-staffing-actions button')].every(el => {
          const rect = el.getBoundingClientRect()
          return rect.left >= view.left - 1 && rect.right <= view.right + 1
        })
      }, await region.elementHandle())
      expect(bothVisible).toBe(true)
    }
    const row = table.locator('tbody tr').filter({ hasText: worker.nombre })
    await row.getByRole('button', { name: 'Ficha', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/app/trabajadores/${worker.id}$`))
  })
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`sin coincidencias no muestra indicación de tabla vacía a ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/app/reclutamiento?proyecto=qa-order')
    await expect(page.getByRole('region', { name: 'Candidatos y personas disponibles' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Buscar persona, RUT, cargo o especialidad' }).fill('QA sin coincidencias')
    await expect(page.getByText('No hay resultados para estos criterios.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Candidatos y personas disponibles' })).toHaveCount(0)
    await expect(page.locator('#staffing-scroll-hint')).toHaveCount(0)
  })
}

})
