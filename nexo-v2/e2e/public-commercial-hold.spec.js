import { test, expect } from '@playwright/test'
import { PUBLIC_PLANS_APPROVED } from '../src/config/public-pages.js'

// Publishing the informational pricing page does not unlock self-service registration or payment.
for (const width of [375, 1440]) {
  test(`public pricing follows the publication gate at ${width}px without enabling checkout`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/planes')
    if (PUBLIC_PLANS_APPROVED) {
      await expect(page).toHaveTitle('Nexo Klar · Planes y precios')
      await expect(page.getByText('Nexo Klar / Planes y precios', { exact: true })).toBeVisible()
      await expect(page.getByText('Semilla no cobra automáticamente: al terminar la prueba, el uso queda no habilitado hasta confirmar el pago. Tu información se conserva.', { exact: true })).toBeVisible()
      await page.getByText('¿Qué pasa al terminar los seis meses de Semilla?', { exact: true }).click()
      await expect(page.getByText('Si no hay pago confirmado, el uso queda no habilitado y tu información se conserva. Para continuar por 2 UF netas al mes más IVA, Nexo Klar confirma el pago y activa tu plan. No hay cobro automático.', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Ordena tu operación')
      await expect(page.locator('.nk-cp-plan')).toHaveCount(5)
      await expect(page.locator('.nk-cp-options input')).toHaveCount(5)
      await page.getByRole('checkbox', { name: /Rama 400/ }).check()
      await expect(page.getByRole('status')).toContainText(/1[.\s]?120 trabajadores/)
      await expect(page.getByRole('status')).toContainText('42 UF netas/mes + IVA')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.getByRole('button', { name: 'Pagar' })).toHaveCount(0)
      await page.getByRole('link', { name: 'Cotizar esta capacidad' }).click()
      await expect(page).toHaveURL(/\/contacto\?plan=Roble&rama=400$/)
      await expect(page.getByRole('link', { name: 'Escribir a contacto@nexoklar.com' })).toHaveAttribute('href', /Rama%20400/)
    } else {
      await expect(page).toHaveURL(/\/contacto$/)
      await expect(page.locator('[data-plan-code], .nk-cp-plan')).toHaveCount(0)
    }

    await page.goto('/crear-empresa')
    await expect(page.getByText(/Plan Free: hasta/)).toHaveCount(0)
    await expect(page.getByText('Las condiciones comerciales de nuevas cuentas se informarán tras la revisión y aprobación correspondiente.')).toBeVisible()
  })
}
