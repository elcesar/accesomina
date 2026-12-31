import { test, expect } from '@playwright/test'

const compatible = { trabajadores: true }
const conflicting = { trabajadores: true, vehiculos: true, subcontratos: true }

async function mockBackend(page, {
  role = 'consulta', modules = conflicting,
  rejectCode, rejectModules, refreshFails = false, holdPatch = false,
} = {}) {
  const calls = []
  let reads = 0
  let failNextRefresh = false
  let releasePatch
  const patchReleased = new Promise(resolve => { releasePatch = resolve })
  let user = { id: 'qa-user', full_name: 'Persona QA', email: 'qa@example.test', role, active: true,
    permissions: { modules: { ...modules } } }
  const admin = { id: 'qa-admin', full_name: 'Admin QA', email: 'admin@example.test', role: 'client_admin', active: true, permissions: { modules: {} } }
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/api/auth/me') return json({ user: admin, tenant: { id: 'qa-tenant', name: 'Empresa QA' }, csrfToken: 'qa-csrf' })
    if (path === '/api/settings') return json({ settings: {} })
    if (path === '/api/subscription') return json({ legacy: true, canOperate: true })
    if (path === '/api/users' && req.method() === 'GET') {
      reads++
      if (failNextRefresh) {
        failNextRefresh = false
        return json({ error: 'SERVICE_UNAVAILABLE' }, 503)
      }
      return json([admin, user])
    }
    if (path === '/api/users/qa-user' && req.method() === 'PATCH') {
      const changes = req.postDataJSON()
      calls.push(changes)
      if (holdPatch) await patchReleased
      if (rejectCode && calls.length === 1) {
        if (rejectModules) user = { ...user, permissions: { modules: { ...rejectModules } } }
        if (refreshFails && rejectCode === 'MODULE_NOT_ALLOWED_FOR_ROLE') failNextRefresh = true
        return json({ error: rejectCode }, rejectCode === 'LAST_ADMIN_REQUIRED' ? 409 : 400)
      }
      const previousRole = user.role
      user = { ...user, ...changes }
      // Mirror the backend's explicit grant reset for administrator transitions.
      if (changes.role === 'client_admin') user.permissions = { modules: {} }
      else if (previousRole === 'client_admin' && changes.role) {
        user.permissions = { modules: Object.fromEntries(Object.keys(modules).map(key => [key, false])) }
      }
      return json(user)
    }
    return json({})
  })
  return {
    calls,
    releasePatch,
    get reads() { return reads },
    failRefresh() { failNextRefresh = true },
    setModules(nextModules) { user = { ...user, permissions: { modules: { ...nextModules } } } },
  }
}

const roleSelect = page => page.getByLabel('Permiso de Persona QA (qa@example.test)')
const alertMessage = page => page.locator('.nk-form-message[role="alert"]')
const statusMessage = page => page.locator('.nk-form-message[role="status"]')

// Vite runs React StrictMode in CI. Wait for both initial effect requests to
// settle before measuring a refresh or changing the server-side fixture.
async function loadedRoleSelect(page, expected = 'consulta') {
  const select = roleSelect(page)
  await expect(select).toHaveValue(expected)
  await expect(select).toBeEnabled()
  await page.waitForLoadState('networkidle')
  return select
}

for (const width of [375, 1440]) {
  test.describe(`cambio de permiso a ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('explica módulos incompatibles y mantiene el permiso sin enviar cambios', async ({ page }) => {
      const mock = await mockBackend(page)
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      const readsBefore = mock.reads
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('Flota y equipos móviles')
      await expect(alertMessage(page)).toContainText('Terceros y subcontratos')
      await expect(alertMessage(page)).toContainText('Configuración de la empresa → Accesos por persona')
      await expect(select).toHaveValue('consulta')
      expect(mock.calls).toEqual([])
      expect(mock.reads).toBe(readsBefore + 1)
    })

    test('permite el cambio compatible y confirma el permiso guardado', async ({ page }) => {
      const mock = await mockBackend(page, { modules: compatible })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      await select.selectOption('rrhh')
      await expect(select).toHaveValue('rrhh')
      await expect(statusMessage(page)).toContainText('Personas y operación')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('bloquea las acciones mientras se guarda el permiso', async ({ page }) => {
      const mock = await mockBackend(page, { modules: compatible, holdPatch: true })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      try {
        await select.selectOption('rrhh')
        await expect.poll(() => mock.calls.length).toBe(1)
        await expect(select).toBeDisabled()
        await expect(page.getByRole('button', { name: 'Dar acceso' })).toBeDisabled()
        await expect(page.getByRole('button', { name: 'Actualizar' })).toBeDisabled()
        await expect(page.getByRole('button', { name: 'Suspender' })).toBeDisabled()
        expect(mock.calls).toEqual([{ role: 'rrhh' }])
      } finally {
        mock.releasePatch()
      }
      await expect(select).toHaveValue('rrhh')
      await expect(select).toBeEnabled()
      await expect(statusMessage(page)).toContainText('Personas y operación')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('actualiza los accesos tras el rechazo del servidor y no repite el PATCH incompatible', async ({ page }) => {
      const mock = await mockBackend(page, { modules: compatible, rejectCode: 'MODULE_NOT_ALLOWED_FOR_ROLE', rejectModules: conflicting })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      const readsBefore = mock.reads
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('Flota y equipos móviles')
      await expect(alertMessage(page)).toContainText('Terceros y subcontratos')
      await expect(alertMessage(page)).toContainText('Configuración de la empresa → Accesos por persona')
      await expect(select).toHaveValue('consulta')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
      expect(mock.reads).toBe(readsBefore + 1)
      const readsAfterRejection = mock.reads
      await expect(select).toBeEnabled()
      await select.selectOption('rrhh')
      await expect.poll(() => mock.reads).toBe(readsAfterRejection + 1)
      await expect(alertMessage(page)).toContainText('Flota y equipos móviles')
      await expect(select).toHaveValue('consulta')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('si los accesos se corrigieron externamente exige una nueva selección explícita', async ({ page }) => {
      const mock = await mockBackend(page)
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      const readsBefore = mock.reads
      mock.setModules(compatible)
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('Los accesos de esta cuenta cambiaron')
      expect(mock.reads).toBe(readsBefore + 1)
      await expect(select).toHaveValue('consulta')
      expect(mock.calls).toEqual([])
      await expect(select).toBeEnabled()
      await select.selectOption('rrhh')
      await expect(select).toHaveValue('rrhh')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('permite degradar un administrador con permisos históricos dormidos', async ({ page }) => {
      const mock = await mockBackend(page, { role: 'client_admin' })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page, 'client_admin')
      await select.selectOption('rrhh')
      await expect(select).toHaveValue('rrhh')
      await expect(statusMessage(page)).toContainText('Personas y operación')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('permite promover a administrador sin reescribir módulos desde el frontend', async ({ page }) => {
      const mock = await mockBackend(page)
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      await select.selectOption('client_admin')
      await expect(select).toHaveValue('client_admin')
      await expect(statusMessage(page)).toContainText('Administrador')
      expect(mock.calls).toEqual([{ role: 'client_admin' }])
    })

    test('preserva el rechazo del servidor relativo al último administrador activo', async ({ page }) => {
      const mock = await mockBackend(page, { role: 'client_admin', rejectCode: 'LAST_ADMIN_REQUIRED' })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page, 'client_admin')
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('La empresa debe mantener al menos un administrador activo')
      await expect(select).toHaveValue('client_admin')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
    })

    test('si falla la relectura no presenta datos obsoletos como actuales ni reintenta el guardado', async ({ page }) => {
      const mock = await mockBackend(page, { modules: compatible, rejectCode: 'MODULE_NOT_ALLOWED_FOR_ROLE', rejectModules: conflicting, refreshFails: true })
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      const readsBefore = mock.reads
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('No se pudieron actualizar los datos de la cuenta')
      await expect(alertMessage(page)).not.toContainText('Flota y equipos móviles')
      await expect(select).toHaveValue('consulta')
      expect(mock.calls).toEqual([{ role: 'rrhh' }])
      expect(mock.reads).toBe(readsBefore + 1)
    })

    test('si falla la relectura del conflicto local aclara que la información es anterior', async ({ page }) => {
      const mock = await mockBackend(page)
      await page.goto('/app/usuarios')
      const select = await loadedRoleSelect(page)
      const readsBefore = mock.reads
      mock.failRefresh()
      await select.selectOption('rrhh')
      await expect(alertMessage(page)).toContainText('Según la última carga')
      await expect(alertMessage(page)).toContainText('No se pudieron verificar los accesos actuales')
      await expect(select).toHaveValue('consulta')
      expect(mock.reads).toBe(readsBefore + 1)
      expect(mock.calls).toEqual([])
    })
  })
}
