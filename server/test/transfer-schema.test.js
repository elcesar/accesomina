import test from 'node:test'
import assert from 'node:assert/strict'
import Papa from 'papaparse'
import { csvExportShape, csvFormatVersion, normalizeCsvAliases, remapDiagnosticColumns } from '../transfer-schema.js'
import { csvFileIssues, csvTenantIssues } from '../import-diagnostics.js'

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test'
const { definitions, csvRows } = await import('../routes/data-transfer.js')

const state = {
  minas: [{ id: 'client-a', nombre: 'Cliente A' }, { id: 'client-b', nombre: 'Cliente B' }],
  trabajadores: [],
  vehiculos: [{ id: 'veh-qa', tipo: 'Camioneta', nombre: 'Vehículo QA', minaIds: ['client-a', 'client-b'], autorizacionMinera: '2030-01-01', estado: 'operativo' }],
  hoteles: [{ id: 'hotel-qa', nombre: 'Hotel QA', ciudad: 'Santiago', minaIds: ['client-a', 'client-b'] }],
}

for (const type of ['vehiculos', 'hoteles']) {
  for (const version of [1, 2]) {
    test(`${type} versión ${version}: exportar e importar conserva clientes y autorización`, () => {
      const def = definitions[type]
      const shape = csvExportShape(type, def.headers, csvRows(type, state), version)
      assert.equal(shape.fields.includes(version === 1 ? 'mineras' : 'clientes'), true)
      assert.equal(shape.fields.includes(version === 1 ? 'clientes' : 'mineras'), false)
      if (type === 'vehiculos') {
        assert.equal(shape.fields.includes(version === 1 ? 'autorizacion_minera' : 'autorizacion_cliente'), true)
      }
      const parsed = Papa.parse(Papa.unparse(shape), { header: true })
      const normalized = normalizeCsvAliases(type, parsed.meta.fields, parsed.data)
      assert.deepEqual(normalized.issues, [])
      assert.deepEqual(csvFileIssues(type, def, normalized.fields, normalized.rows), [])
      assert.deepEqual(csvTenantIssues(type, def, normalized.rows, state, 'replace'), [])
      const mapped = def.map(normalized.rows[0], state)
      assert.deepEqual(mapped.minaIds, ['client-a', 'client-b'])
      if (type === 'vehiculos') assert.equal(mapped.autorizacionMinera, '2030-01-01')
    })
  }
}

test('el archivo ambiguo con ambos nombres se rechaza y el diagnóstico indica el nombre usado', () => {
  const ambiguous = normalizeCsvAliases('vehiculos', ['tipo', 'nombre', 'clientes', 'mineras'], [{ tipo: 'Camioneta', nombre: 'QA', clientes: 'A', mineras: 'B' }])
  assert.equal(ambiguous.issues[0].code, 'AMBIGUOUS_COLUMN')
  assert.equal(ambiguous.issues[0].row, 1)
  const normalized = normalizeCsvAliases('hoteles', ['nombre', 'ciudad', 'clientes'], [{ nombre: 'Hotel', ciudad: 'Santiago', clientes: 'No existe' }])
  const issues = csvTenantIssues('hoteles', definitions.hoteles, normalized.rows, state, 'replace')
  const translated = remapDiagnosticColumns({ issues }, normalized.columnNames)
  assert.equal(translated.issues[0].column, 'clientes')
  assert.equal(csvFormatVersion(undefined), 1)
  assert.equal(csvFormatVersion('2'), 2)
  assert.equal(csvFormatVersion('3'), null)
})
