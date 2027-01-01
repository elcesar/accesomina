import { test, expect } from '@playwright/test'

const session = { user: { id: 'u-qa', nombre: 'QA', role: 'client_admin' }, tenant: { id: 'qa-tenant', name: 'QA Empresa' }, csrfToken: 'qa' }
async function mock(page) {
  let state = { minas: [{ id: 'a', nombre: 'Cliente QA A' }, { id: 'b', nombre: 'Cliente QA B' }], contratos: [
    { id: 'ca', numero: 'CAN-A', minaId: 'a' },
    { id: 'cb', numero: 'CAN-B', minaId: 'b' },
    { id: 'legacy-id', numero: 'LEG-ID', clienteId: 'a' },
    { id: 'legacy-cliente', numero: 'LEG-CLIENTE', cliente: 'Cliente QA A' },
    { id: 'legacy-vinculo', numero: 'LEG-VINCULO', vinculo: 'Cliente QA A' },
  ], mantenciones: [], trabajadores: [], asignaciones: [], restricted: [], eppDeliveries: [] }
  let writes = 0
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname.replace('/api','')
    const json = body => route.fulfill({contentType:'application/json',body:JSON.stringify(body)})
    if (path === '/auth/me') return json(session)
    if (path === '/settings') return json({settings:{branding:{theme:'light'}}})
    if (path === '/state' && req.method() === 'GET') return json({state, moduleVersions: {contratos:1, mantenciones:1, asignaciones:1}})
    if (path === '/state/modules' && req.method() === 'PUT') { writes++; for(const [key,value] of Object.entries(req.postDataJSON()?.changes||{})) state={...state,[key]:value.data}; return json({moduleVersions:{mantenciones:2}}) }
    return json({})
  })
  return { getWrites: () => writes, getState: () => state }
}
async function form(page) {
  await page.goto('/app/servicios/nuevo')
  await expect(page.getByRole('heading',{name:'Nueva orden de servicio'})).toBeVisible()
  return page.locator('.nk-orders-form-grid')
}
test('selección canónica, cambio de cliente y persistencia simulada', async ({page}) => {
  const api=await mock(page), f=await form(page), client=f.locator('select').nth(1), contract=f.locator('select').nth(2)
  await client.selectOption('a'); await expect(contract.locator('option[value="ca"]')).toHaveCount(1); await expect(contract.locator('option[value="cb"]')).toHaveCount(0)
  await contract.selectOption('ca'); await client.selectOption('b'); await expect(contract).toHaveValue(''); await expect(contract.locator('option[value="cb"]')).toHaveCount(1); await expect(contract.locator('option[value="ca"]')).toHaveCount(0)
  await contract.selectOption('cb'); await f.getByLabel('Nombre o código de la orden').fill('Orden ficticia QA'); await page.getByRole('button',{name:'Guardar cambios'}).click()
  await expect.poll(api.getWrites).toBe(1); expect(api.getState().mantenciones[0]).toMatchObject({minaId:'b',contratoId:'cb'})
  await expect(page).toHaveURL(/\/app\/servicios\/(?!nuevo)[^/]+$/)
  await page.reload(); await expect(f.locator('select').nth(2)).toHaveValue('cb')
})
for(const [id,label] of [['legacy-id','clienteId'],['legacy-cliente','cliente'],['legacy-vinculo','vinculo']]) {
 test(`contrato histórico por ${label} debe aparecer para su cliente`,async({page})=>{
  const api=await mock(page), f=await form(page), client=f.locator('select').nth(1), contract=f.locator('select').nth(2)
  await client.selectOption('a')
  await expect(contract.locator(`option[value="${id}"]`)).toHaveCount(1)
  await contract.selectOption(id); await f.getByLabel('Nombre o código de la orden').fill(`Orden QA ${label}`)
  await page.getByRole('button',{name:'Guardar cambios'}).click()
  await expect.poll(api.getWrites).toBe(1)
  expect(api.getState().mantenciones[0]).toMatchObject({minaId:'a',contratoId:id})
  await expect(page).toHaveURL(/\/app\/servicios\/(?!nuevo)[^/]+$/)
  await page.reload(); await expect(f.locator('select').nth(2)).toHaveValue(id)
  await client.selectOption('b'); await expect(contract).toHaveValue('')
 })
}
