// Version 1 remains the API default. Version 2 uses product vocabulary while
// keeping the persisted model and the version 1 contract unchanged.
const ALIASES = {
  vehiculos: { clientes: 'mineras', autorizacion_cliente: 'autorizacion_minera' },
  hoteles: { clientes: 'mineras' },
}

export function csvFormatVersion(value) {
  if (value === undefined || value === '1') return 1
  if (value === '2') return 2
  return null
}

export function csvExportShape(type, headers, rows, version) {
  const aliases = version === 2 ? ALIASES[type] || {} : {}
  const renamed = Object.fromEntries(Object.entries(aliases).map(([current, legacy]) => [legacy, current]))
  return {
    fields: headers.map(header => renamed[header] || header),
    data: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [renamed[key] || key, value]))),
  }
}

export function normalizeCsvAliases(type, fields, rows) {
  const aliases = ALIASES[type] || {}
  const seen = new Set(fields)
  const ambiguous = Object.entries(aliases).filter(([current, legacy]) => seen.has(current) && seen.has(legacy))
  if (ambiguous.length) {
    return {
      issues: ambiguous.map(([current, legacy]) => ({
        row: 1, column: current, value: '',
        code: 'AMBIGUOUS_COLUMN',
        message: `Las columnas “${current}” y “${legacy}” representan la misma información.`,
        suggestion: 'Conserva una sola de las dos columnas y vuelve a importar el archivo.',
      })),
    }
  }
  const columnNames = Object.fromEntries(Object.entries(aliases)
    .filter(([current]) => seen.has(current)).map(([current, legacy]) => [legacy, current]))
  return {
    fields: fields.map(field => aliases[field] || field),
    rows: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [aliases[key] || key, value]))),
    columnNames,
    issues: [],
  }
}

export function remapDiagnosticColumns(result, columnNames = {}) {
  return {
    ...result,
    issues: result.issues.map(issue => ({ ...issue, column: columnNames[issue.column] || issue.column })),
  }
}
