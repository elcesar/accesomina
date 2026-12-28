import {test,expect} from '@playwright/test'

test('un cambio de zona y de día actualiza el calendario sin perder un formulario',async({page})=>{
  await page.clock.install({time:new Date('2026-12-19T14:59:30Z')})
  await page.goto('/e2e/fixtures/calendar-reactivity-harness.html')
  await expect(page.getByTestId('calendar')).toHaveText('America/Santiago|2026-12-19')
  await page.getByLabel('Texto sin guardar').fill('Borrador QA')
  await page.getByRole('button',{name:'Cambiar zona'}).click()
  await expect(page.getByTestId('calendar')).toHaveText('Asia/Tokyo|2026-12-19')
  await page.clock.runFor(31000)
  await expect(page.getByTestId('calendar')).toHaveText('Asia/Tokyo|2026-12-20')
  await expect(page.getByLabel('Texto sin guardar')).toHaveValue('Borrador QA')
})

test('Alertas recalcula al cruzar medianoche sin recargar la página',async({page})=>{
  await page.clock.install({time:new Date('2026-12-20T02:59:30Z')})
  const worker={id:'qa-person',nombre:'Persona QA',workerItems:[{id:'qa-doc',name:'Certificado AFP',type:'documento',fileId:'11111111-1111-4111-8111-111111111111',vence:'2026-12-19'}]}
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant',operationalTimeZone:'America/Santiago'},csrfToken:'qa-session'}
    else if(path==='/api/settings')data={settings:{}}
    else if(path==='/api/state')data={state:{trabajadores:[worker],alertas:[]},moduleVersions:{}}
    else if(path==='/api/files/evidence-availability')data={files:{'11111111-1111-4111-8111-111111111111':'available'}}
    return route.fulfill({json:data})
  })
  await page.goto('/app/alertas')
  await page.getByRole('button',{name:/Mostrar .*alertas de Persona QA/}).click()
  await expect(page.getByText('Persona QA: Certificado AFP vence en 0d',{exact:true})).toBeVisible()
  await page.clock.runFor(31000)
  await expect(page.getByText('Persona QA: Certificado AFP vencido',{exact:true})).toBeVisible()
})

for (const [label, start, before, after] of [
  ['hora repetida de otoño', '2026-04-05T03:59:30Z', '2026-04-04', '2026-04-05'],
  ['salto de primavera', '2026-09-06T03:59:30Z', '2026-09-05', '2026-09-06'],
]) test(`actualiza el día operacional al cruzar ${label}`,async({page})=>{
  await page.clock.install({time:new Date(start)})
  await page.goto('/e2e/fixtures/calendar-reactivity-harness.html')
  await expect(page.getByTestId('calendar')).toHaveText(`America/Santiago|${before}`)
  await page.clock.runFor(31000)
  await expect(page.getByTestId('calendar')).toHaveText(`America/Santiago|${after}`)
})

test('al volver a primer plano recalcula después de una suspensión prolongada',async({page})=>{
  await page.clock.install({time:new Date('2026-12-19T15:00:00Z')})
  await page.goto('/e2e/fixtures/calendar-reactivity-harness.html')
  await page.getByLabel('Texto sin guardar').fill('Borrador QA')
  await page.clock.setFixedTime(new Date('2026-12-21T15:00:00Z'))
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByTestId('calendar')).toHaveText('America/Santiago|2026-12-21')
  await expect(page.getByLabel('Texto sin guardar')).toHaveValue('Borrador QA')
})


test('calibración de equipos cambia al día siguiente sin navegar', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-20T02:59:30Z') })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/auth/me'
      ? { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', operationalTimeZone: 'America/Santiago' }, csrfToken: 'qa-session' }
      : path === '/api/settings' ? { tenantId: 'qa-tenant', settings: {} }
      : path === '/api/state' ? { state: { inventoryItems: [{ id: 'qa-equipment', name: 'Equipo ficticio', category: 'equipos', stock: 1, calibrationDue: '2026-12-19' }] }, moduleVersions: {} }
      : {}
    return route.fulfill({ json: data })
  })
  await page.goto('/app/equipos-instrumentos')
  await expect(page.locator('tbody')).toContainText('Calibración vigente')
  await page.clock.runFor(31000)
  await expect(page.locator('tbody')).toContainText('Calibración vencida')
  await expect(page.locator('tbody')).not.toContainText('Calibración vigente')
})
