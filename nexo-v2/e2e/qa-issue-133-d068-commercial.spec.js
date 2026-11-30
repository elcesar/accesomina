import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

const source = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('Libro de Obra sigue sujeto al servicio comercial contratado', () => {
  const layout = source('components/layout/AppLayout.jsx')
  const sidebar = source('components/layout/Sidebar.jsx')
  expect(layout).toContain('separateServices')
  expect(layout).toContain('separateAllowed')
  expect(sidebar).toContain("'/app/libro-obra'")
  expect(sidebar).toContain('service?.enabled')
  expect(layout).not.toContain('Este módulo aún no está disponible. Nexo Klar comunicará su habilitación')
})

test('Convocatorias se registran sin afirmar que el WhatsApp se envió', () => {
  const comms = source('pages/ComunicacionesPage.jsx')
  expect(comms).toContain('destinatarios elegibles preparados')
  expect(comms).toContain("api.put('/state/modules'")
})
