import { test, expect } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`pie de acceso cumple contraste mínimo en ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'AUTH_REQUIRED' } }))
    await page.goto('/login')
    const footer = page.locator('.nk-login-footer p')
    await expect(footer).toBeVisible()
    const ratio = await footer.evaluate(el => {
      const rgb = value => {
        const match = value.match(/rgba?\(([^)]+)\)/)
        if (!match) throw new Error(`Unsupported color: ${value}`)
        return match[1].split(',').map(Number)
      }
      let parent = el
      let background
      while (parent) {
        const color = rgb(getComputedStyle(parent).backgroundColor)
        if (color.length < 4 || color[3] > 0) {
          if (color.length > 3 && color[3] !== 1) throw new Error('Background transparency requires compositing')
          background = color
          break
        }
        parent = parent.parentElement
      }
      if (!background) throw new Error('No opaque background found')
      const foreground = rgb(getComputedStyle(el).color)
      const luminance = color => color.slice(0, 3).map(value => {
        const c = value / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
      const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
      return (light + 0.05) / (dark + 0.05)
    })
    expect(ratio).toBeGreaterThanOrEqual(4.5)
  })
}
