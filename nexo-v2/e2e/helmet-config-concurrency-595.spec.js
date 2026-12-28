import {test,expect} from '@playwright/test'

test('two editors detect a stale policy and retain both the remote record and local draft',async({context})=>{
  let state={trabajadores:[],minas:[],mantenciones:[],helmetColors:[{code:'blanco',label:'Blanco',active:true}],helmetPolicies:[{id:'p1',scope:'tenant',active:true,requireColor:true,requireSize:true,allowedColorCodes:[]}]}
  let versions={helmetColors:0,helmetPolicies:0}
  const attempts=[]
  await context.route('**/api/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    const json=(body,status=200)=>route.fulfill({status,json:body})
    if(path==='/api/auth/me')return json({user:{id:'qa',role:'client_admin'},tenant:{id:'tenant',name:'QA'},csrfToken:'qa'})
    if(path==='/api/settings')return json({settings:{}})
    if(path==='/api/subscription')return json({legacy:true,canOperate:true})
    if(path==='/api/state' && req.method()==='GET')return json({state,moduleVersions:versions})
    if(path==='/api/state/modules' && req.method()==='PUT'){
      const payload=req.postDataJSON(),changes=payload.changes; attempts.push(changes)
      if(payload.helmetSnapshotVersion!==1)return json({error:'HELMET_CONFIG_REFRESH_REQUIRED'},409)
      if(Object.keys(versions).some(key=>changes[key].version!==versions[key]))return json({error:'MODULE_VERSION_CONFLICT'},409)
      state={...state,helmetColors:changes.helmetColors.data,helmetPolicies:changes.helmetPolicies.data}
      versions={helmetColors:versions.helmetColors+1,helmetPolicies:versions.helmetPolicies+1}
      return json({moduleVersions:versions})
    }
    if(req.method()!=='GET')throw new Error('Unexpected simulated write')
    return json({})
  })
  const a=await context.newPage(),b=await context.newPage()
  await Promise.all([a.goto('/app/epp'),b.goto('/app/epp')])
  await a.getByRole('button',{name:'Configurar casco'}).click()
  await b.getByRole('button',{name:'Configurar casco'}).click()
  const da=a.getByRole('dialog',{name:'Configurar política de cascos'}),db=b.getByRole('dialog',{name:'Configurar política de cascos'})
  await da.getByLabel('Color',{exact:true}).uncheck()
  await db.getByLabel('Nuevo color').fill('Amarillo QA')
  await db.getByRole('button',{name:'Agregar',exact:true}).click()
  await db.getByRole('button',{name:'Guardar política de casco'}).click()
  await expect(db).toHaveCount(0)
  expect(state.helmetColors.some(c=>c.code==='amarillo-qa')).toBe(true)
  await da.getByRole('button',{name:'Guardar política de casco'}).click()
  await expect(da.getByRole('alert')).toContainText('La política cambió mientras la editabas')
  await expect(da.getByLabel('Color',{exact:true})).not.toBeChecked()
  expect(state.helmetColors.some(c=>c.code==='amarillo-qa')).toBe(true)
  expect(attempts).toHaveLength(2)
  expect(attempts[1].helmetColors.version).toBe(0)
  expect(attempts[1].helmetPolicies.version).toBe(0)
})

for(const versions of [{},{helmetColors:0},{helmetColors:0,helmetPolicies:'0'}]) {
  test(`missing or invalid versions prevent editing: ${JSON.stringify(versions)}`,async({page})=>{
    let writes=0
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,json=(body,status=200)=>route.fulfill({status,json:body})
      if(req.method()!=='GET'){writes++;return json({},403)}
      if(path==='/api/auth/me')return json({user:{id:'qa',role:'client_admin'},tenant:{id:'tenant',name:'QA'}})
      if(path==='/api/settings')return json({settings:{}})
      if(path==='/api/subscription')return json({legacy:true,canOperate:true})
      if(path==='/api/state')return json({state:{trabajadores:[],minas:[],mantenciones:[],helmetColors:[],helmetPolicies:[]},moduleVersions:versions})
      return json({})
    })
    await page.goto('/app/epp')
    await expect(page.getByRole('button',{name:'Configurar casco'})).toBeDisabled()
    await expect(page.getByText('No fue posible verificar la versión de la política. Actualiza la página para reintentar.')).toBeVisible()
    expect(writes).toBe(0)
  })
}

test('valid versions without the corresponding snapshot never permit editing',async({page})=>{
  let writes=0
  await page.route('**/api/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname,json=(body,status=200)=>route.fulfill({status,json:body})
    if(req.method()!=='GET'){writes++;return json({},403)}
    if(path==='/api/auth/me')return json({user:{id:'qa',role:'client_admin'},tenant:{id:'tenant',name:'QA'}})
    if(path==='/api/state')return json({state:{trabajadores:[],minas:[],mantenciones:[]},moduleVersions:{helmetColors:0,helmetPolicies:0}})
    return json({})
  })
  await page.goto('/app/epp')
  await expect(page.getByRole('button',{name:'Configurar casco'})).toBeDisabled()
  expect(writes).toBe(0)
})
