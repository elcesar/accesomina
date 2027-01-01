import { test, expect } from '@playwright/test'

test('MESA-03: ficha muestra la escala aprobada y conserva la calificación histórica sin conversión', async ({ page }) => {
 const worker={ id:'qa-mesa03', nombre:'Persona QA', rut:'11.111.111-1', calificacion:'7' }
 const patches=[]
 await page.route('**/api/**',route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path==='/api/auth/me')return route.fulfill({json:{user:{id:'qa',role:'client_admin'},tenant:{id:'qa',name:'Empresa QA'}}})
  if(path==='/api/settings')return route.fulfill({json:{settings:{}}})
  if(path==='/api/state')return route.fulfill({json:{state:{minas:[],contratos:[],mantenciones:[],asignaciones:[]},moduleVersions:{}}})
  if(path==='/api/state/records/trabajadores/qa-mesa03'){
   if(req.method()==='PATCH'){patches.push(req.postDataJSON());return route.fulfill({json:{record:{...worker,...patches.at(-1).patch},revision:'new-revision'}})}
   return route.fulfill({json:{record:worker,revision:'qa-revision'}})
  }
  return route.fulfill({json:{}})
 })
 await page.goto('/app/trabajadores/qa-mesa03')
 const select=page.getByLabel('Evaluación de desempeño — Ficha Trabajador')
 await expect(select).toBeVisible()
 await expect(select).toHaveAccessibleDescription('Selecciona la evaluación de desempeño. Los valores históricos se conservan sin cambios hasta que selecciones una nueva evaluación.')
 const options=select.locator('option')
 await expect(options).toHaveText([
  'Sin evaluación','Insuficiente','Suficiente','Cumple','Destacado','Excepcional',
  'Valor histórico sin equivalencia: 7'
 ])
 await expect(select).toHaveValue('7')
 await select.selectOption('cumple')
 await expect(select).toHaveValue('cumple')
 await expect(options).toHaveCount(6)
 await expect(page.getByRole('option',{name:'En desarrollo'})).toHaveCount(0)
 await expect(page.getByRole('option',{name:'Bueno'})).toHaveCount(0)
})
