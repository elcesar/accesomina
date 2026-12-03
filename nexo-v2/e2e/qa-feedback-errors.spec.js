import {test,expect} from '@playwright/test'
let role='client_admin',status=200
test.beforeEach(async({page})=>{
 role='client_admin';status=200
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname
  const body=path==='/api/auth/me'?{user:{role},tenant:{id:'qa'}}:path==='/api/settings'?{settings:{}}:path==='/api/users'?[]:path==='/api/state'?{state:{},moduleVersions:{}}:{}
  return route.fulfill({status:path==='/api/state'?status:200,json:body})
 })
})
test('disabled primary action explains its prerequisite',async({page})=>{
 await page.goto('/app/turnos')
 const button=page.getByRole('button',{name:'Programar turno',exact:true}).first()
 await expect(button).toBeDisabled()
 const id=await button.getAttribute('aria-describedby')
 expect(id).toBeTruthy()
 await expect(page.locator(`[id="${id}"]`)).toContainText('persona habilitada')
})
test('prevención ve por qué no puede crear bodegas ni ubicaciones',async({page})=>{
 role='prevencion'
 await page.route('**/api/state',route=>route.fulfill({json:{state:{bodegas:[{id:'b1',name:'Bodega QA'}]},moduleVersions:{}}}))
 await page.goto('/app/bodegas')
 await expect(page.getByText('Bodega QA')).toBeVisible()
 await expect(page.getByRole('button',{name:'Crear bodega'})).toBeDisabled()
 await expect(page.getByRole('button',{name:'Ubicación interna'})).toBeDisabled()
 await expect(page.getByText('No tienes permiso para crear bodegas.',{exact:false})).toBeVisible()
})
test('administración puede abrir los formularios de bodega y ubicación',async({page})=>{
 await page.route('**/api/state',route=>route.fulfill({json:{state:{bodegas:[{id:'b1',name:'Bodega QA'}]},moduleVersions:{}}}))
 await page.goto('/app/bodegas')
 await page.getByRole('button',{name:'Crear bodega'}).click()
 await expect(page.getByRole('heading',{name:'Nueva bodega'})).toBeVisible()
 await page.getByRole('button',{name:'Cancelar'}).click()
 await page.getByRole('button',{name:'Ubicación interna'}).click()
 await expect(page.getByRole('heading',{name:'Nueva ubicación interna'})).toBeVisible()
})
const inventoryActions=[
 ['/app/materiales','Agregar material','.nk-invcat-editor'],
 ['/app/insumos','Agregar insumo','.nk-invcat-editor'],
 ['/app/maquinaria','Agregar maquinaria','.nk-invcat-editor'],
 ['/app/equipos-instrumentos','Agregar equipo','.nk-invcat-editor'],
 ['/app/herramientas','Agregar herramienta','.nk-invcat-editor'],
 ['/app/epp-inventario','Agregar EPP','.nk-invcat-editor'],
 ['/app/activos-inventario','Registrar activo o existencia','.nk-assets-editor'],
 ['/app/movimientos-inventario','Nuevo movimiento','.nk-mov-editor'],
 ['/app/asignaciones-prestamos','Asignar recurso','.nk-assign-editor'],
 ['/app/mantenimiento','Programar preventivo','.nk-maint-editor'],
 ['/app/mantenimiento','Registrar mantenimiento','.nk-maint-editor'],
]
for(const [path,label,editor] of inventoryActions){
 test(`Prevención no puede iniciar ${label} sin permiso de escritura`,async({page})=>{
  role='prevencion'
  await page.goto(path)
  const action=page.getByRole('button',{name:label,exact:true}).first()
  await expect(action).toBeDisabled()
  const description=await action.getAttribute('aria-describedby')
  expect(description).toBeTruthy()
  await expect(page.locator(`[id="${description}"]`)).toContainText('No tienes permiso')
  await expect(page.locator(editor)).toHaveCount(0)
 })
 test(`administración puede abrir ${label}`,async({page})=>{
  await page.goto(path)
  await page.getByRole('button',{name:label,exact:true}).first().click()
  await expect(page.locator(editor)).toBeVisible()
 })
}
for(const restrictedRole of ['rrhh','acreditacion']){
 test(`${restrictedRole} consulta inventario EPP sin ofrecer alta que no puede guardar`,async({page})=>{
  role=restrictedRole
  await page.goto('/app/epp-inventario')
  const action=page.getByRole('button',{name:'Agregar EPP',exact:true})
  await expect(action).toBeDisabled()
  const description=await action.getAttribute('aria-describedby')
  expect(description).toBeTruthy()
  await expect(page.locator(`[id="${description}"]`)).toContainText('No tienes permiso')
 })
}
test('Prevención conoce la restricción de conteos y reposiciones',async({page})=>{
 role='prevencion'
 await page.route('**/api/state',route=>route.fulfill({json:{state:{bodegas:[{id:'b1',name:'Bodega QA'}]},moduleVersions:{}}}))
 await page.goto('/app/activos-inventario')
 for(const name of ['Conteo físico','Recibir reposición']){
  const action=page.getByRole('button',{name,exact:true})
  await expect(action).toBeDisabled()
  const id=await action.getAttribute('aria-describedby')
  await expect(page.locator(`[id="${id}"]`)).toContainText('No tienes permiso')
 }
})
test('administración puede registrar EPP con Vehículos deshabilitado',async({page})=>{
 let writes=0
 await page.route('**/api/settings',route=>route.fulfill({json:{settings:{modules:{epp:true,vehiculos:false}}}}))
 await page.route('**/api/state',route=>route.fulfill({json:{state:{bodegas:[{id:'b1',name:'Bodega QA'}]},moduleVersions:{}}}))
 await page.route('**/api/state/modules',route=>{writes++;return route.fulfill({json:{moduleVersions:{inventoryItems:1}}})})
 await page.goto('/app/epp-inventario')
 await page.getByRole('button',{name:'Agregar EPP',exact:true}).click()
 const form=page.locator('.nk-invcat-editor')
 await expect(form).toBeVisible()
 await form.locator('label').filter({hasText:'Nombre'}).locator('input').fill('Casco QA')
 await form.locator('label').filter({hasText:'Bodega'}).locator('select').selectOption('b1')
 await form.getByRole('button',{name:'Guardar',exact:true}).click()
 await expect.poll(()=>writes).toBe(1)
 await expect(form).toHaveCount(0)
})
test('saving confirms success and route navigation clears feedback',async({page})=>{
 await page.goto('/app/configuracion')
 await page.getByRole('button',{name:'Guardar configuración',exact:true}).click()
 const confirmation=page.locator('.nk-form-message')
 await expect(confirmation).toHaveAttribute('role','status')
 await expect(confirmation).toContainText('Configuración guardada correctamente.')
 await expect(page.locator('.nk-operation-feedback')).toHaveCount(0)
 await page.goto('/app/turnos')
 await expect(confirmation).toHaveCount(0)
 await expect(page.locator('.nk-operation-feedback')).toHaveCount(0)
})
test('administration denial renders a clear 403 page with a return action',async({page})=>{
 role='consulta'
 await page.goto('/app/configuracion')
 await expect(page.getByText('Error 403',{exact:true})).toBeVisible()
 await expect(page.getByRole('link',{name:'Ir al panel',exact:true})).toBeVisible()
})
for(const code of [500,503])test(`state load failure shows a nonblocking ${code} alert without technical jargon and allows retry`,async({page})=>{
 // Load a valid snapshot first: Personas correctly renders a dedicated
 // initial-load error view when there is no prior state to preserve.
 await page.goto('/app/trabajadores')
 await expect(page.locator('.nk-people-page')).toBeVisible()
 status=code
 await page.evaluate(() => window.dispatchEvent(new Event('focus')))
 const alert=page.locator('.nk-operation-feedback-error')
 await expect(alert).toBeVisible()
 await expect(alert).toContainText(code===500?'No pudimos cargar la información':'El servicio no está disponible temporalmente')
 await expect(alert).not.toContainText(`Error ${code}`)
 await expect(alert).toHaveCSS('border-color', /rgb\(/)
 await expect(alert.getByRole('button',{name:'Volver a intentar'})).toBeVisible()
 await expect(alert.getByRole('button',{name:'Cerrar aviso'})).toBeVisible()
 // The module remains mounted; the error is an inline alert, not a full-page replacement.
 await expect(page.locator('.nk-people-page')).toBeVisible()
 status=200
 await alert.getByRole('button',{name:'Volver a intentar'}).click()
 await expect(alert).toHaveCount(0)
 await expect(page.locator('.nk-people-page')).toBeVisible()
})
