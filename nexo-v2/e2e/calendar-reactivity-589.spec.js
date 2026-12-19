import {test,expect} from '@playwright/test'

test('un cambio de zona y de día actualiza el calendario sin perder un formulario',async({page})=>{
  await page.clock.install({time:new Date('2026-12-19T14:59:58Z')})
  await page.goto('/e2e/fixtures/calendar-reactivity-harness.html')
  await expect(page.getByTestId('calendar')).toHaveText('America/Santiago|2026-12-19')
  await page.getByLabel('Texto sin guardar').fill('Borrador QA')
  await page.getByRole('button',{name:'Cambiar zona'}).click()
  await expect(page.getByTestId('calendar')).toHaveText('Asia/Tokyo|2026-12-19')
  await page.clock.runFor(3000)
  await expect(page.getByTestId('calendar')).toHaveText('Asia/Tokyo|2026-12-20')
  await expect(page.getByLabel('Texto sin guardar')).toHaveValue('Borrador QA')
})

test('Alertas recalcula al cruzar medianoche sin recargar la página',async({page})=>{
  await page.clock.install({time:new Date('2026-12-20T02:59:50Z')})
  const worker={id:'qa-person',nombre:'Persona QA',workerItems:[{id:'qa-doc',name:'Certificado AFP',type:'documento',fileId:'11111111-1111-4111-8111-111111111111',vence:'2026-12-19'}]}
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant'}}
    else if(path==='/api/settings')data={settings:{}}
    else if(path==='/api/state')data={state:{trabajadores:[worker],alertas:[]},moduleVersions:{}}
    else if(path==='/api/files/evidence-availability')data={files:{'11111111-1111-4111-8111-111111111111':'available'}}
    return route.fulfill({json:data})
  })
  await page.goto('/app/alertas')
  await page.getByRole('button',{name:/Mostrar .*alertas de Persona QA/}).click()
  await expect(page.getByText('Persona QA: Certificado AFP vence en 0d',{exact:true})).toBeVisible()
  await page.clock.runFor(11000)
  await expect(page.getByText('Persona QA: Certificado AFP vencido',{exact:true})).toBeVisible()
})
