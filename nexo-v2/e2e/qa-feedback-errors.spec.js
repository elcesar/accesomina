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

for (const width of [390, 1440]) {
 test(`Nuevo tercero muestra el formulario en pantalla y permite registrar en ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 700 })
  const rows = Array.from({ length: 24 }, (_, index) => ({ id: `qa-${index}`, razon: `Tercero QA ${index}`, rut: '11.111.111-1', estado: 'vigente' }))
  let saved = null, denySave = true
  await page.route('**/api/**', route => {
   const request = route.request(), path = new URL(request.url()).pathname
   if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'qa-admin', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' } })
   if (path === '/api/state/modules' && request.method() === 'PUT') {
    if (denySave) { denySave = false; return route.fulfill({ status: 403, json: { error: 'PERMISSION_DENIED' } }) }
    saved = request.postDataJSON(); return route.fulfill({ json: { moduleVersions: { subcontratos: 2 } } })
   }
   if (path === '/api/state') return route.fulfill({ json: { state: { subcontratos: rows, contratos: [] }, moduleVersions: { subcontratos: 1 } } })
   if (path === '/api/settings') return route.fulfill({ json: { settings: { branding: {}, modules: {} }, integrations: [] } })
   if (path === '/api/subscription') return route.fulfill({ json: { legacy: true, canOperate: true } })
   return route.fulfill({ json: {} })
  })
  await page.goto('/app/subcontratos')
  await expect(page.getByText('Tercero QA 23')).toBeVisible()
  await page.getByRole('button', { name: 'Nuevo tercero', exact: true }).click()
  const field = page.getByLabel('Razón social', { exact: true })
  await expect(field).toBeVisible()
  await expect(field).toBeInViewport()
  await expect(field).toBeFocused()
  await field.fill('QA Tercero ficticio')
  await page.getByRole('button', { name: 'Nuevo tercero', exact: true }).click()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('QA Tercero ficticio')
  await page.getByLabel('RUT', { exact: true }).fill('111111111')
  await page.getByRole('button', { name: 'Registrar tercero', exact: true }).click()
  const error = page.locator('.nk-third-detail').getByRole('alert')
  await expect(error).toBeInViewport()
  await expect(error).toContainText('No tienes permisos')
  await expect(field).toHaveValue('QA Tercero ficticio')
  await page.getByRole('button', { name: 'Registrar tercero', exact: true }).click()
  await expect.poll(() => saved?.changes?.subcontratos?.data?.at(-1)?.razon).toBe('QA Tercero ficticio')
  await expect(page.getByRole('heading', { name: 'QA Tercero ficticio' })).toBeVisible()
 })
}
