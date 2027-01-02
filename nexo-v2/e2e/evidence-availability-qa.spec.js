import { test, expect } from '@playwright/test'
const FILE='11111111-1111-4111-8111-111111111111'
for(const width of [1440,375]) test(`document availability and retry ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  const worker={id:'qa-person',nombre:'Persona ficticia QA',rut:'13.848.379-7',tipo:'permanente',workerItems:[{id:'qa-doc',name:'Currículum vitae QA',type:'cv',documentType:'CV',fileId:FILE}]}
  let availability='unavailable', checks=0; const writes=[]
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    if(req.method()!=='GET')writes.push(path)
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant',name:'Empresa QA'}}
    else if(path==='/api/settings')data={settings:{}}
    else if(path==='/api/state')data={state:{trabajadores:[worker],minas:[],contratos:[],mantenciones:[],asignaciones:[],restricted:[]},moduleVersions:{}}
    else if(path==='/api/state/records/trabajadores/qa-person')data={record:worker,revision:'qa-revision'}
    else if(path==='/api/files/evidence-availability'){checks++;data={files:{[FILE]:availability}}}
    return route.fulfill({json:data})
  })
  await page.goto('/app/trabajadores/qa-person')
  await page.getByRole('button',{name:'Documentos y aptitudes',exact:true}).click()
  const table=page.locator('section.nk-person-card').filter({hasText:'Documentos cargados (1)'})
  await expect(table.getByText('Archivo no disponible',{exact:true})).toBeVisible()
  await expect(page.locator('header.nk-person-header')).toContainText('0% habilitado')
  availability='error';await page.getByRole('button',{name:'Verificar archivos nuevamente'}).click()
  await expect(table.getByText('No se pudo verificar',{exact:true})).toBeVisible()
  await expect(page.locator('header.nk-person-header')).toContainText('No se pudo verificar')
  availability='available';await page.getByRole('button',{name:'Verificar archivos nuevamente'}).click()
  await expect(table.getByText('Vigente',{exact:true})).toBeVisible()
  await expect(page.locator('header.nk-person-header')).toContainText('10% habilitado')
  expect(checks).toBeGreaterThanOrEqual(3);expect(writes).toEqual([])
})

test('alerts and reports distinguish failed verification from a missing file',async({page})=>{
  const worker={id:'qa-person',nombre:'Persona ficticia QA',workerItems:[{id:'qa-afp',name:'Certificado AFP',type:'documento',fileId:FILE}]}
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant'}}
    else if(path==='/api/settings')data={settings:{}}
    else if(path==='/api/state')data={state:{trabajadores:[worker],alertas:[]},moduleVersions:{}}
    else if(path==='/api/files/evidence-availability')data={files:{[FILE]:'error'}}
    else if(path==='/api/work-books/entries')data=[]
    return route.fulfill({json:data})
  })
  await page.goto('/app/alertas')
  const group=page.getByRole('button',{name:/Mostrar .*alertas de Persona ficticia QA/})
  await expect(group).toBeVisible();await group.click()
  await expect(page.getByText(/Certificado AFP: No se pudo verificar/)).toBeVisible()
  await expect(page.getByText(/falta Certificado AFP/)).toHaveCount(0)
  await page.goto('/app/reportes')
  await expect(page.getByRole('heading',{name:'Reportes',exact:true})).toBeVisible()
})

test('a role without Personas can use reports without a document-existence query',async({page})=>{
  let availabilityRequests=0
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-reader',role:'consulta',permissions:{modules:{trabajadores:false}}},tenant:{id:'qa-tenant'}}
    else if(path==='/api/settings')data={settings:{modules:{}}}
    else if(path==='/api/state')data={state:{alertas:[]},moduleVersions:{}}
    else if(path==='/api/work-books/entries')data=[]
    else if(path==='/api/files/evidence-availability')availabilityRequests++
    return route.fulfill({json:data})
  })
  for(const path of ['/app/alertas','/app/reportes']) {
    await page.goto(path)
    await expect(page.getByText('La disponibilidad documental no es verificable con tus permisos.')).toBeVisible()
  }
  expect(availabilityRequests).toBe(0)
})

test('batches more than 100 files and keeps an error limited to its batch',async({page})=>{
  const ids=Array.from({length:101},(_,i)=>`11111111-1111-4111-8111-${String(i+1).padStart(12,'0')}`)
  const worker={id:'qa-person',nombre:'Persona ficticia QA',workerItems:ids.map((fileId,i)=>({id:`d-${i}`,name:`Currículum QA ${i}`,type:'cv',documentType:'CV',fileId}))}
  const batches=[]
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()),path=url.pathname
    let data={}
    if(path==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant'}}
    else if(path==='/api/settings')data={settings:{}}
    else if(path==='/api/state')data={state:{trabajadores:[worker]},moduleVersions:{}}
    else if(path==='/api/state/records/trabajadores/qa-person')data={record:worker,revision:'qa'}
    else if(path==='/api/files/evidence-availability'){
      const requested=url.searchParams.get('ids').split(',');batches.push(requested)
      if(batches.length===1)return route.fulfill({status:503,json:{error:'STORAGE_NOT_CONFIGURED'}})
      data={files:Object.fromEntries(requested.map(id=>[id,'available']))}
    }
    return route.fulfill({json:data})
  })
  await page.goto('/app/trabajadores/qa-person')
  await page.getByRole('button',{name:'Documentos y aptitudes',exact:true}).click()
  const table=page.locator('section.nk-person-card').filter({hasText:'Documentos cargados (101)'})
  await expect(table.getByRole('row').filter({hasText:'Currículum QA 0'}).getByText('No se pudo verificar')).toBeVisible()
  await expect(table.getByRole('row').filter({hasText:'Currículum QA 100'}).getByText('Vigente')).toBeVisible()
  expect(batches.map(batch=>batch.length)).toEqual([100,1])
})

test('a delayed response from the previous tenant cannot update the current session',async({page})=>{
 let session=0,started=0,releaseOld
 const oldPending=new Promise(resolve=>{releaseOld=resolve})
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/api/auth/me') { session++;return route.fulfill({json:{user:{id:session===1?'qa-user-a':'qa-user-b',role:'client_admin'},tenant:{id:session===1?'qa-a':'qa-b'}}}) }
  if(path==='/api/settings')return route.fulfill({json:{settings:{}}})
  if(path==='/api/files/evidence-availability') {
   started++
   if(started===1){await oldPending;return route.fulfill({json:{files:{[FILE]:'available'}}}).catch(()=>{})}
   return route.fulfill({json:{files:{[FILE]:'unavailable'}}})
  }
  return route.fulfill({json:{}})
 })
 await page.goto('/e2e/fixtures/evidence-harness.html')
 await expect(page.getByTestId('tenant')).toHaveText('qa-a')
 await expect.poll(()=>started).toBeGreaterThan(0)
 await page.getByRole('button',{name:'Cambiar sesión QA'}).click()
 await expect(page.getByTestId('tenant')).toHaveText('qa-b')
 await expect(page.getByTestId('availability')).toHaveText('unavailable')
 releaseOld()
 await expect(page.getByTestId('availability')).toHaveText('unavailable')
})

for(const path of ['/app/alertas','/app','/app/reportes']) test(`${path}: actualizar vuelve a consultar archivos`,async({page})=>{
 let checks=0
 const worker={id:'qa-person',nombre:'Persona ficticia QA',workerItems:[{id:'qa-afp',name:'Certificado AFP',type:'documento',fileId:FILE}]}
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),endpoint=url.pathname
  let data={}
  if(endpoint==='/api/auth/me')data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant'}}
  else if(endpoint==='/api/settings')data={settings:{}}
  else if(endpoint==='/api/state')data={state:{trabajadores:[worker],alertas:[]},moduleVersions:{}}
  else if(endpoint==='/api/files/evidence-availability'){checks++;data={files:{[FILE]:'error'}}}
  else if(endpoint==='/api/work-books/entries')data=[]
  return route.fulfill({json:data})
 })
 await page.goto(path)
 await expect.poll(()=>checks).toBeGreaterThan(0)
 if(path==='/app') {
  await expect(page.getByText('Hay documentos pendientes de verificación')).toBeVisible()
  await expect(page.getByText('No hay brechas críticas detectadas.')).toHaveCount(0)
 }
 const before=checks
 await page.getByRole('button',{name:'Actualizar',exact:true}).click()
 await expect.poll(()=>checks).toBeGreaterThan(before)
})


for (const width of [1440, 375]) test(`vencimiento hoy: ficha habilitada y alerta crítica en ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:900})
  await page.clock.install({time:new Date('2026-12-20T02:59:59Z')})
  await page.clock.setFixedTime(new Date('2026-12-20T02:59:59Z'))
  const worker={id:'qa-person',nombre:'Persona ficticia QA',tipo:'permanente',workerItems:[{id:'qa-afp',name:'Certificado AFP',type:'documento',documentType:'AFP_CERTIFICATE',fileId:FILE,vence:'2026-12-19'}]}
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me') data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant',name:'Empresa QA',operationalTimeZone:'America/Santiago'},csrfToken:'qa-session'}
    else if(path==='/api/settings') data={tenantId:'qa-tenant',settings:{}}
    else if(path==='/api/state') data={state:{trabajadores:[worker],alertas:[]},moduleVersions:{}}
    else if(path==='/api/state/records/trabajadores/qa-person') data={record:worker,revision:'qa'}
    else if(path==='/api/files/evidence-availability') data={files:{[FILE]:'available'}}
    return route.fulfill({json:data})
  })
  await page.goto('/app/trabajadores/qa-person')
  await page.getByRole('button',{name:'Documentos y aptitudes',exact:true}).click()
  const table=page.locator('section.nk-person-card').filter({hasText:'Documentos cargados (1)'})
  const requirement=page.locator('section.nk-person-card').filter({hasText:'Requisitos de documentos y aptitudes'}).getByRole('row').filter({hasText:'Certificado AFP'})
  await expect(table.getByText('Por vencer · vence hoy',{exact:true})).toBeVisible()
  await expect(requirement.getByText('Por vencer · vence hoy',{exact:true})).toBeVisible()
  await page.goto('/app/alertas')
  await page.getByRole('button',{name:/Mostrar .*alertas de Persona ficticia QA/}).click()
  const expiringAlert=page.locator('li').filter({hasText:'Persona ficticia QA: Certificado AFP vence hoy'})
  await expect(expiringAlert).toBeVisible()
  await expect(expiringAlert.locator('.nk-badge-error')).toHaveText('Por vencer · vence hoy')
  await page.clock.setFixedTime(new Date('2026-12-20T03:00:00Z'))
  await page.goto('/app/trabajadores/qa-person')
  await page.getByRole('button',{name:'Documentos y aptitudes',exact:true}).click()
  await expect(table.getByText('No habilitado',{exact:true})).toBeVisible()
  await expect(requirement.getByText('No habilitado',{exact:true})).toBeVisible()
  await page.goto('/app/alertas')
  await page.getByRole('button',{name:/Mostrar .*alertas de Persona ficticia QA/}).click()
  await expect(page.getByText('Persona ficticia QA: Certificado AFP: vencido',{exact:true})).toBeVisible()
})
