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
