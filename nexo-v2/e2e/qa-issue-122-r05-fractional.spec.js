import { expect, test } from '@playwright/test'

// Escenarios CSS de regresión. La aceptación final requiere QA sobre datos reales.
const examples = [
  { label: 'Documentación empresa — indicador', markup: '<div class="nk-compliance-summary"><article><strong>8</strong></article></div>', selector: '.nk-compliance-summary strong', px: 23 },
  { label: 'Inventario — indicador', markup: '<div class="nk-assets-kpis"><article><strong>12</strong></article></div>', selector: '.nk-assets-kpis strong', px: 23 },
  { label: 'Inventario — título', markup: '<div class="nk-assets-control-head"><h2>Movimientos</h2></div>', selector: '.nk-assets-control-head h2', px: 18 },
  { label: 'Inventario categoría — indicador', markup: '<div class="nk-invcat-kpis"><article><strong>12</strong></article></div>', selector: '.nk-invcat-kpis strong', px: 23 },
  { label: 'Mantenimiento — indicador', markup: '<div class="nk-maint-kpis"><article><strong>4</strong></article></div>', selector: '.nk-maint-kpis strong', px: 23 },
  { label: 'Mantenimiento — título', markup: '<div class="nk-maint-section-head"><h2>Plan de mantenimiento</h2></div>', selector: '.nk-maint-section-head h2', px: 18 },
  { label: 'Mi plan — título nivel 3', markup: '<div class="nk-subscription-page"><h3>Composición de capacidad adicional</h3></div>', selector: '.nk-subscription-page h3', px: 18 },
]

for (const width of [390, 1440]) {
  test(`QA #122 R05: roles tipográficos enteros a ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/login')
    const sizes = await page.evaluate(items => {
      const root = document.createElement('div')
      root.id = 'qa-typography-r05'
      root.style.cssText = 'font-size:14px;max-width:100%;'
      root.innerHTML = items.map(item => item.markup).join('')
      document.body.append(root)
      return items.map(item => {
        const element = root.querySelector(item.selector)
        return { label: item.label, size: Number.parseFloat(getComputedStyle(element).fontSize) }
      })
    }, examples)
    for (const [index, item] of sizes.entries()) {
      expect(item.size, item.label).toBe(examples[index].px)
      expect(Number.isInteger(item.size), item.label).toBe(true)
      expect(item.size, item.label).toBeGreaterThanOrEqual(13)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
