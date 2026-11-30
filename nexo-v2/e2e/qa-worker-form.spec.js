import { test, expect } from '@playwright/test'
const state={trabajadores:[{id:'qa-person',nombre:'José Peña QA',rut:'11.111.111-1',tipo:'permanente',workerItems:[],mineras:[]}],minas:[],mantenciones:[]}
test.beforeEach(async({page})=>{
 await page.route('**/api/**',route=>{
 const path=new URL(route.request().url()).pathname
 const workerId=path.startsWith('/api/state/records/trabajadores/')?decodeURIComponent(path.split('/').pop()):null
 const body=path==='/api/auth/me'?{user:{role:'client_admin'},tenant:{id:'qa'}}:path==='/api/settings'?{settings:{}}:path==='/api/state'?{state,moduleVersions:{}}:workerId?{record:state.trabajadores.find(worker=>worker.id===workerId)||null,revision:1}:{}
 return route.fulfill({json:body})
 })
})
test('underage validation has one associated error, and leaving through global actions is guarded',async({page})=>{
 await page.goto('/app/trabajadores/nuevo')
 await expect(page.getByText('Ingresa un RUT chileno válido.',{exact:true})).toHaveCount(0)
 await page.locator('#worker-name').fill('Persona QA')
 await page.locator('#worker-birth-date').fill('2012-05-10')
 await page.getByRole('button',{name:'Siguiente'}).click()
 await expect(page.getByText('La persona es menor de edad. Debe tener al menos 18 años para ser registrada.',{exact:true})).toHaveCount(1)
 await page.getByRole('button',{name:'+ Cliente',exact:true}).click()
 await expect(page.getByRole('alertdialog',{name:'Salir sin guardar'})).toBeVisible()
 await page.getByRole('button',{name:'Seguir editando'}).click()
 await expect(page.locator('#worker-name')).toHaveValue('Persona QA')
 await page.getByRole('button',{name:'+ Cliente',exact:true}).click()
 await page.getByRole('button',{name:'Salir y descartar'}).click()
 await expect(page).toHaveURL(/\/app\/clientes\/nuevo$/)
})
test('invalid worker RUT is reported on blur before advancing and preserves the visible step position', async ({ page }) => {
 await page.goto('/app/trabajadores/nuevo')
 const rut = page.locator('#worker-rut')
 const next = page.getByRole('button', { name: 'Siguiente' })
 const before = await next.boundingBox()
 await rut.fill('11.111.111-2')
 await rut.press('Tab')
 await expect(page.getByText('El RUT ingresado no es válido. Revisa sus números y dígito verificador.', { exact: true })).toHaveCount(1)
 await expect(rut).toHaveAttribute('aria-invalid', 'true')
 expect(await page.evaluate(() => window.scrollY)).toBe(0)
 await expect(next).toBeVisible()
 const after = await next.boundingBox()
 expect(Math.abs((after?.y || 0) - (before?.y || 0))).toBeLessThanOrEqual(2)
 await rut.fill('12.345.678-5')
 await rut.press('Tab')
 await expect(rut).toHaveAttribute('aria-invalid', 'false')
 const recovered = await next.boundingBox()
 expect(Math.abs((recovered?.y || 0) - (before?.y || 0))).toBeLessThanOrEqual(2)
})
test('person document form has one type selector and no redundant classification',async({page})=>{
 await page.goto('/app/trabajadores/qa-person')
 await page.getByRole('button',{name:'Documentos y aptitudes',exact:true}).click()
 await expect(page.getByRole('combobox',{name:'Tipo',exact:true})).toHaveCount(1)
 await expect(page.getByText('Clasificación documental',{exact:true})).toHaveCount(0)
})
test('person search matches accented names with normalized spaces and case',async({page})=>{
 await page.goto('/app/trabajadores')
 const search=page.locator('.nk-app-main input').first()
 await search.fill('JOSE   PEÑA')
 await expect(page.locator('tbody')).toContainText('José Peña QA')
 await search.fill('JOSE PENA')
 await expect(page.locator('tbody')).not.toContainText('José Peña QA')
})
