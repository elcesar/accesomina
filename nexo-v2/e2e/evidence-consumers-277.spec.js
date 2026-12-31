import { test, expect } from '@playwright/test'
const FILE='11111111-1111-4111-8111-111111111111'

async function setup(page, fileState) {
  const worker={id:'qa-person',nombre:'Persona ficticia QA',rut:'13.848.379-7',tipo:'permanente',workerItems:[{id:'qa-doc',name:'Currículum vitae QA',type:'cv',documentType:'CV',fileId:FILE}]}
  const state={trabajadores:[worker],minas:[{id:'qa-client',nombre:'Cliente QA'}],contratos:[],mantenciones:[{id:'qa-order',nombre:'Orden QA',minaId:'qa-client',estado:'activo'}],asignaciones:[{id:'qa-assignment',trabId:'qa-person',mantId:'qa-order',estado:'confirmado'}],restricted:[]}
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    let data={}
    if(path==='/api/auth/me') data={user:{id:'qa-admin',role:'client_admin'},tenant:{id:'qa-tenant',name:'Empresa QA'}}
    else if(path==='/api/settings') data={settings:{}}
    else if(path==='/api/state') data={state,moduleVersions:{}}
    else if(path==='/api/files/evidence-availability') data={files:{[FILE]:fileState}}
    return route.fulfill({json:data})
  })
}
for (const view of [
  {path:'/app/trabajadores', row:'.nk-people-row'},
  {path:'/app/clientes', row:'.nk-client-card'},
  {path:'/app/reclutamiento', row:'.nk-staffing-table tbody tr'},
  {path:'/app/auditoria', row:'.nk-audit-table tbody tr'},
]) {
  test(`${view.path}: a verification failure is never presented as 0%`,async({page})=>{
    await setup(page,'error')
    await page.goto(view.path)
    const row=page.locator(view.row).filter({hasText:view.path==='/app/clientes'?'Cliente QA':'Persona ficticia QA'})
    await expect(row).toContainText('No se pudo verificar')
    await expect(row).not.toContainText('0%')
  })
  test(`${view.path}: access denied remains indeterminate`,async({page})=>{
    await setup(page,'forbidden')
    await page.goto(view.path)
    const row=page.locator(view.row).filter({hasText:view.path==='/app/clientes'?'Cliente QA':'Persona ficticia QA'})
    await expect(row).toContainText('No verificable con tus permisos')
    await expect(row).not.toContainText('0%')
  })
  test(`${view.path}: a missing file cannot count as fulfilled`,async({page})=>{
    await setup(page,'unavailable')
    await page.goto(view.path)
    const row=page.locator(view.row).filter({hasText:view.path==='/app/clientes'?'Cliente QA':'Persona ficticia QA'})
    await expect(row).toContainText('0%')
    await expect(row).not.toContainText('10%')
  })
  test(`${view.path}: a verified file produces a percentage`,async({page})=>{
    await setup(page,'available')
    await page.goto(view.path)
    const row=page.locator(view.row).filter({hasText:view.path==='/app/clientes'?'Cliente QA':'Persona ficticia QA'})
    await expect(row).toContainText('10%')
    await expect(row).not.toContainText('No se pudo verificar')
  })
}
