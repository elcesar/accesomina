import { test, expect } from '@playwright/test'

test('no confirma ni guarda ajustes con carga fallida; permite reintentar y confirmar explícitamente', async ({ page }) => {
  let failSettings = true, confirmations = 0
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json:{ csrfToken:'qa-token', user:{ id:'u1', role:'client_admin' }, tenant:{ id:'qa', operationalTimeZone:'America/Santiago', operationalTimeZoneConfirmed:false } } })
    if (path === '/api/settings/operational-time-zone/confirm') { confirmations++; return route.fulfill({ json:{ tenantId:'qa', operationalZone:{ effective:'America/Santiago', confirmed:true } } }) }
    if (path === '/api/settings' && failSettings) return route.fulfill({ status:503, json:{ error:'SERVER_ERROR' } })
    if (path === '/api/settings') return route.fulfill({ json:{ tenantId:'qa', settings:{}, operationalZone:{ effective:'America/Santiago', confirmed:false }, integrations:[] } })
    return route.fulfill({ json:path === '/api/users' ? [] : {} })
  })
  await page.goto('/app/configuracion')
  await expect(page.getByRole('button',{name:'Confirmar zona operacional'})).toBeDisabled()
  await expect(page.getByRole('button',{name:'Guardar configuración'})).toBeDisabled()
  expect(confirmations).toBe(0)
  failSettings = false
  await page.getByRole('button',{name:'Actualizar'}).click()
  await expect(page.getByText(/Sin confirmar\. Se usa/)).toBeVisible()
  await page.getByRole('button',{name:'Confirmar zona operacional'}).click()
  await expect(page.getByText('Zona operacional confirmada.')).toBeVisible()
  expect(confirmations).toBe(1)
})
