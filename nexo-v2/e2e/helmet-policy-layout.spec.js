import { test, expect } from '@playwright/test'

for (const width of [375, 768, 1024, 1440]) {
  test(`política de cascos compacta y operable a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const writes = []
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname
      const json = (body, status = 200) => route.fulfill({ status, json: body })
      if (!['GET', 'HEAD'].includes(req.method())) { writes.push(path); return json({}, 403) }
      if (path === '/api/auth/me') return json({ user: { id: 'qa', role: 'client_admin', nombre: 'QA' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa' })
      if (path === '/api/settings') return json({ settings: { branding: { theme: 'light' } } })
      if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
      if (path === '/api/state') return json({ state: { trabajadores: [], minas: [{id:'c1',nombre:'Cliente QA'}], mantenciones: [{id:'o1',nombre:'Orden QA'}], helmetColors: [{code:'BLANCO',label:'Blanco',active:true}], helmetPolicies: [{id:'p1',scope:'tenant',active:true,requireColor:true,requireSize:true,allowedColorCodes:[]}] }, moduleVersions: { helmetColors: 0, helmetPolicies: 0 } })
      return json({})
    })
    await page.goto('/app/epp')
    const section = page.getByRole('region', { name: 'Política de cascos' })
    const toggle = section.getByRole('button', { name: 'Configurar casco' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const nextSectionY = await page.getByRole('textbox', { name: 'Buscar persona, RUT, función o EPP' }).evaluate(el => el.getBoundingClientRect().y - el.closest('.nk-epp-page').getBoundingClientRect().y)
    const geometry = await section.evaluate(el => {
      const copy = el.querySelector('.nk-epp-helmet-copy').getBoundingClientRect()
      const button = el.querySelector('button').getBoundingClientRect()
      return { overlap: Math.min(copy.right, button.right) > Math.max(copy.left, button.left) + 1 && Math.min(copy.bottom, button.bottom) > Math.max(copy.top, button.top) + 1, height: button.height, pageWidth: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }
    })
    expect(geometry.overlap).toBe(false)
    expect(geometry.height).toBeGreaterThanOrEqual(44)
    expect(geometry.pageWidth).toBeLessThanOrEqual(geometry.viewport + 1)
    await toggle.click()
    await expect(section.getByRole('button', { name: 'Cerrar configuración' })).toHaveAttribute('aria-expanded', 'true')
    const dialog = page.getByRole('dialog', { name: 'Configurar política de cascos' })
    await expect(dialog).toBeVisible()
    expect(await page.getByRole('textbox', { name: 'Buscar persona, RUT, función o EPP' }).evaluate(el => el.getBoundingClientRect().y - el.closest('.nk-epp-page').getBoundingClientRect().y)).toBe(nextSectionY)
    await expect(dialog.getByRole('button', { name: 'Cerrar configuración' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Guardar política de casco' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Cerrar configuración' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await toggle.click()
    await expect(dialog.getByLabel('Nuevo color')).toBeVisible()
    await expect(dialog.getByLabel('Política', { exact: true })).toBeVisible()
    await expect(dialog.getByLabel('Alcance')).toBeVisible()
    await dialog.getByLabel('Nuevo color').fill('Color QA')
    await dialog.getByRole('button', { name: 'Agregar', exact: true }).click()
    await expect(dialog.getByText('Color QA').first()).toBeVisible()
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('alertdialog', { name: '¿Descartar cambios?' })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByRole('button', { name: 'Seguir editando' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(confirm.getByRole('button', { name: 'Descartar cambios' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirm.getByRole('button', { name: 'Seguir editando' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(dialog.getByText('Color QA').first()).toBeVisible()
    await dialog.getByRole('button', { name: 'Cerrar configuración' }).click()
    await confirm.getByRole('button', { name: 'Descartar cambios' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await expect(page.getByRole('textbox', { name: 'Buscar persona, RUT, función o EPP' })).toBeVisible()
    expect(writes).toEqual([])
  })
}

test('error al guardar conserva cambios y no cierra el diálogo', async ({ page }) => {
  const writes = []
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, json: body })
    if (req.method() === 'PUT') { writes.push(path); return json({ error: 'TEST_FAILURE', message: 'No fue posible guardar' }, 500) }
    if (path === '/api/auth/me') return json({ user: { id: 'qa', role: 'client_admin' }, tenant: { id: 'qa', name: 'Empresa QA' }, csrfToken: 'qa' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/state') return json({ state: { trabajadores: [], minas: [], mantenciones: [], helmetColors: [], helmetPolicies: [] }, moduleVersions: { helmetColors: 0, helmetPolicies: 0 } })
    return json({})
  })
  await page.goto('/app/epp')
  await page.getByRole('button', { name: 'Configurar casco' }).click()
  const dialog = page.getByRole('dialog', { name: 'Configurar política de cascos' })
  await dialog.getByLabel('Nuevo color').fill('Color QA')
  await dialog.getByRole('button', { name: 'Agregar', exact: true }).click()
  await dialog.getByRole('button', { name: 'Guardar política de casco' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Ocurrió un problema')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByText('Color QA').first()).toBeVisible()
  expect(writes).toEqual(['/api/state/modules'])
})

test('no descarta un color escrito sin agregar', async ({ page }) => {
  const writes=[]
  await page.route('**/api/**', async route => {
    const req=route.request(), path=new URL(req.url()).pathname, json=(body,status=200)=>route.fulfill({status,json:body})
    if(!['GET','HEAD'].includes(req.method())) { writes.push(path); return json({},403) }
    if(path==='/api/auth/me') return json({user:{id:'qa',role:'client_admin'},tenant:{id:'qa',name:'Empresa QA'}})
    if(path==='/api/state') return json({state:{trabajadores:[],minas:[],mantenciones:[],helmetColors:[],helmetPolicies:[]},moduleVersions:{helmetColors:0,helmetPolicies:0}})
    if(path==='/api/subscription') return json({legacy:true,canOperate:true})
    return json({})
  })
  await page.goto('/app/epp')
  await page.getByRole('button',{name:'Configurar casco'}).click()
  const dialog=page.getByRole('dialog',{name:'Configurar política de cascos'}), field=dialog.getByLabel('Nuevo color')
  await field.fill('Color pendiente')
  await dialog.getByRole('button',{name:'Guardar política de casco'}).click()
  await expect(dialog.getByRole('alert')).toContainText('Agrega el color o vacía el campo')
  await expect(field).toHaveValue('Color pendiente')
  await expect(field).toBeFocused()
  expect(writes).toEqual([])
})

test('durante el guardado se conservan bloqueados los controles y el cierre', async ({ page }) => {
  let finish
  await page.route('**/api/**', async route => {
    const req=route.request(), path=new URL(req.url()).pathname, json=(body,status=200)=>route.fulfill({status,json:body})
    if(req.method()==='PUT') { await new Promise(resolve=>{finish=resolve}); return json({error:'TEST_FAILURE'},500) }
    if(path==='/api/auth/me') return json({user:{id:'qa',role:'client_admin'},tenant:{id:'qa',name:'Empresa QA'}})
    if(path==='/api/state') return json({state:{trabajadores:[],minas:[],mantenciones:[],helmetColors:[],helmetPolicies:[]},moduleVersions:{helmetColors:0,helmetPolicies:0}})
    if(path==='/api/subscription') return json({legacy:true,canOperate:true})
    return json({})
  })
  await page.goto('/app/epp')
  await page.getByRole('button',{name:'Configurar casco'}).click()
  const dialog=page.getByRole('dialog',{name:'Configurar política de cascos'})
  await dialog.getByRole('button',{name:'Guardar política de casco'}).click()
  await expect(dialog.getByLabel('Nuevo color')).toBeDisabled()
  await expect(dialog.getByRole('button',{name:'Cerrar configuración'})).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(dialog).toBeFocused()
  await expect.poll(()=>typeof finish).toBe('function')
  finish()
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByLabel('Nuevo color')).toBeEnabled()
})

test('la política no se configura antes de cargar datos o si falla la carga', async ({ page }) => {
  let finish
  await page.route('**/api/**', async route => {
    const path=new URL(route.request().url()).pathname, json=(body,status=200)=>route.fulfill({status,json:body})
    if(path==='/api/auth/me') return json({user:{id:'qa',role:'client_admin'},tenant:{id:'qa',name:'Empresa QA'}})
    if(path==='/api/state') { await new Promise(resolve=>{finish=resolve}); return json({error:'TEST_FAILURE'},500) }
    if(path==='/api/subscription') return json({legacy:true,canOperate:true})
    return json({})
  })
  await page.goto('/app/epp')
  const button=page.getByRole('button',{name:'Configurar casco'})
  await expect(button).toBeDisabled()
  await expect(page.getByText('Espera mientras se carga la política.')).toBeVisible()
  await expect.poll(()=>typeof finish).toBe('function')
  finish()
  await expect(button).toBeDisabled()
  await expect(page.getByText('No fue posible cargar la política. Actualiza la página para reintentar.')).toBeVisible()
})

test('guardar entrega cambios simulados y cierra correctamente', async ({ page }) => {
  const writes=[]
  await page.route('**/api/**', async route => {
    const req=route.request(),path=new URL(req.url()).pathname,json=(body,status=200)=>route.fulfill({status,json:body})
    if(req.method()==='PUT') { writes.push(req.postDataJSON()); return json({}) }
    if(path==='/api/auth/me') return json({user:{id:'qa',role:'client_admin'},tenant:{id:'qa',name:'Empresa QA'}})
    if(path==='/api/state') return json({state:{trabajadores:[],minas:[],mantenciones:[],helmetColors:[],helmetPolicies:[]},moduleVersions:{helmetColors:2,helmetPolicies:3}})
    if(path==='/api/subscription') return json({legacy:true,canOperate:true})
    return json({})
  })
  await page.goto('/app/epp')
  const opener=page.getByRole('button',{name:'Configurar casco'})
  await opener.click()
  const dialog=page.getByRole('dialog',{name:'Configurar política de cascos'})
  await dialog.getByLabel('Nuevo color').fill('Color QA')
  await dialog.getByRole('button',{name:'Agregar',exact:true}).click()
  await dialog.getByRole('button',{name:'Guardar política de casco'}).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(writes).toHaveLength(1)
  expect(writes[0].changes.helmetColors.version).toBe(2)
  expect(writes[0].changes.helmetPolicies.version).toBe(3)
  expect(writes[0].changes.helmetColors.data.some(color=>color.label==='Color QA')).toBe(true)
})

test('consulta puede leer la política sin editarla', async ({ page }) => {
  const writes=[]
  await page.route('**/api/**', async route => {
    const req=route.request(),path=new URL(req.url()).pathname,json=(body,status=200)=>route.fulfill({status,json:body})
    if(!['GET','HEAD'].includes(req.method())) { writes.push(path); return json({},403) }
    if(path==='/api/auth/me') return json({user:{id:'qa',role:'consulta'},tenant:{id:'qa',name:'Empresa QA'}})
    if(path==='/api/state') return json({state:{trabajadores:[],minas:[],mantenciones:[],helmetColors:[],helmetPolicies:[]},moduleVersions:{helmetColors:0,helmetPolicies:0}})
    if(path==='/api/subscription') return json({legacy:true,canOperate:true})
    return json({})
  })
  await page.goto('/app/epp')
  const section=page.getByRole('region',{name:'Política de cascos'})
  await expect(section.getByText('Sólo Prevención o administración puede modificar esta política.')).toBeVisible()
  await expect(section.getByRole('button',{name:'Configurar casco'})).toHaveCount(0)
  expect(writes).toEqual([])
})
