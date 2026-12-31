import { test, expect } from '@playwright/test'

for (const width of [375, 1440]) test(`alertas visuales ${width}`, async ({ page }) => {
  const mutations = []
  await page.setViewportSize({ width, height: 1000 })
  await page.route('**/api/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() !== 'GET') mutations.push(`${req.method()} ${path}`)
    let data = {}
    if (path === '/api/auth/me') data = { user: { id: 'admin-qa', role: 'client_admin' }, tenant: { id: 'empresa-qa', name: 'Empresa QA ficticia', operationalTimeZone: 'America/Santiago' }, csrfToken: 'qa-session' }
    else if (path === '/api/settings') data = { tenantId: 'empresa-qa', settings: {} }
    else if (path === '/api/state') data = { state: { alertas: [
      { id: 'vencido', tipo: 'documento', urgencia: 'vencido', entidad: 'Documento vencido QA', msg: 'Documento vencido' },
      { id: 'hoy', tipo: 'documento', urgencia: 'critico', entidad: 'Documento hoy QA', msg: 'Documento vence en 0d' },
      { id: 'proximo', tipo: 'documento', urgencia: 'proximo', entidad: 'Documento próximo QA', msg: 'Documento vence en 30d' },
      { id: 'falta', tipo: 'contrato', urgencia: 'falta', entidad: 'Contrato pendiente QA', msg: 'Falta contrato asociado' },
    ] }, moduleVersions: {} }
    return route.fulfill({ json: data })
  })
  await page.goto('/app/alertas')
  await page.getByRole('button', { name: 'Expandir todo' }).click()
  for (const [label, message, badge, cls] of [
    ['Documento vencido QA', 'Documento vencido', 'No habilitado · vencido', 'nk-badge-error'],
    ['Documento hoy QA', 'Documento vence hoy', 'Por vencer · vence hoy', 'nk-badge-error'],
    ['Documento próximo QA', 'Documento vence en 30 días', 'Por vencer · 30 días', 'nk-badge-warn'],
    ['Contrato pendiente QA', 'Falta contrato asociado', 'Requiere atención', 'nk-badge-error'],
  ]) {
    const group = page.locator('.nk-alert-group').filter({ hasText: label })
    await expect(group.getByText(message, { exact: true })).toBeVisible()
    const status = group.locator('.nk-badge')
    await expect(status).toHaveText(badge)
    await expect(status).toHaveClass(new RegExp(`\\b${cls}\\b`))
    const details = await status.evaluate(el => {
      const s=getComputedStyle(el),r=el.getBoundingClientRect()
      const probe=document.createElement('span')
      probe.style.color=el.classList.contains('nk-badge-error')?'var(--nk-state-error)':'var(--nk-state-warn-ink)'
      el.append(probe)
      const expectedColor=getComputedStyle(probe).color
      probe.remove()
      const luminance = value => {
        const channels=value.match(/[\d.]+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4})
        return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722
      }
      const a=luminance(s.color),b=luminance(s.backgroundColor)
      return { color:s.color, expectedColor, contrast:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05), background:s.backgroundColor, border:s.borderColor, width:r.width, scrollWidth:el.scrollWidth, height:r.height, scrollHeight:el.scrollHeight }
    })
    expect(details.color).toBe(details.expectedColor)
    expect(details.border).toBe(details.expectedColor)
    expect(details.contrast).toBeGreaterThanOrEqual(4.5)
    expect(details.scrollWidth).toBeLessThanOrEqual(details.width + 1)
    expect(details.scrollHeight).toBeLessThanOrEqual(details.height + 1)
    const overlap = await group.locator('.nk-alert-list li').evaluate(li => {
      const children = [...li.children].map(el=>el.getBoundingClientRect())
      const hits=[]
      for(let i=0;i<children.length;i++)for(let j=i+1;j<children.length;j++)if(Math.min(children[i].right,children[j].right)-Math.max(children[i].left,children[j].left)>1&&Math.min(children[i].bottom,children[j].bottom)-Math.max(children[i].top,children[j].top)>1)hits.push([i,j])
      return hits
    })
    expect(overlap).toEqual([])
  }
  const bounds = await page.evaluate(() => ({ client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth }))
  expect(bounds.scroll).toBeLessThanOrEqual(bounds.client + 1)
  expect(mutations).toEqual([])
})
