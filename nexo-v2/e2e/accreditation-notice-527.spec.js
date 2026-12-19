import { test, expect } from '@playwright/test'

for (const width of [375, 1440]) {
  test(`bloqueo de acreditación muestra aviso visible y enfocado a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    let writes = 0
    const worker = { id: 'qa-person', nombre: 'Persona QA', especialidad: 'Otro', workerItems: [] }
    const state = { trabajadores: [worker], minas: [{id:'qa-client',nombre:'Cliente QA'}], contratos: [{id:'qa-contract',minaId:'qa-client'}], mantenciones: [{id:'qa-order',nombre:'Orden QA',minaId:'qa-client',contratoId:'qa-contract',estado:'activo'}], asignaciones: [{id:'qa-assignment',trabId:'qa-person',mantId:'qa-order',estado:'confirmado',recruitmentStage:'contrato_firmado'}], restricted: [] }
    await page.route('**/api/**', async route => {
      const req=route.request(), path=new URL(req.url()).pathname
      if (req.method() !== 'GET') writes++
      const reply = body => route.fulfill({json:body})
      if (path === '/api/auth/me') return reply({user:{id:'qa-admin',role:'client_admin',nombre:'Administrador QA'},tenant:{id:'qa-tenant',name:'Empresa QA'}})
      if (path === '/api/settings') return reply({settings:{}})
      if (path === '/api/state') return reply({state,moduleVersions:{trabajadores:1,asignaciones:1}})
      if (path === '/api/files/evidence-availability') return reply({files:{}})
      return reply({})
    })
    await page.goto('/app/reclutamiento?proyecto=qa-order')
    const row=page.locator('.nk-staffing-table tbody tr').filter({hasText:'Persona QA'})
    await expect(row).toContainText('Contrato firmado')
    const advance=row.getByRole('button',{name:'Avanzar',exact:true})
    for (let i=0;i<2;i++) {
      await advance.click()
      const alert=page.getByRole('alert').filter({hasText:'no puede enviarse a acreditación'})
      await expect(alert).toBeVisible()
      await expect(alert).toBeFocused()
      const box=await alert.boundingBox()
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y+box.height).toBeLessThanOrEqual(800)
      const header=await page.locator('.nk-global-header').boundingBox()
      expect(box.y).toBeGreaterThanOrEqual(header.y+header.height)
      expect(await alert.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})).toBe(true)
    }
    expect(writes).toBe(0)
    await expect(row).toContainText('Contrato firmado')
  })
}
