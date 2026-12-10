// Version 1 remains the API default. Version 2 uses product vocabulary while
// keeping the persisted model and the version 1 contract unchanged.
const ALIASES = {
  minas: { empresa: 'mandante' },
  contratos: { cliente: 'minera' },
  mantenciones: { cliente: 'minera' },
  vehiculos: { clientes: 'mineras', autorizacion_cliente: 'autorizacion_minera' },
  hoteles: { clientes: 'mineras' },
  credenciales: { persona: 'trabajador', cliente: 'minera' },
  turnos: { persona: 'trabajador', orden_servicio: 'proyecto' },
  epp: { persona: 'trabajador', orden_servicio: 'proyecto' },
}

export const CSV_PUBLIC_NAMES = Object.freeze({
  trabajadores: 'personas',
  minas: 'clientes',
  contratos: 'contratos',
  mantenciones: 'ordenes_de_servicio',
  vehiculos: 'vehiculos',
  hoteles: 'alojamientos',
  credenciales: 'credenciales',
  turnos: 'turnos',
  epp: 'entregas_epp',
  oportunidades: 'oportunidades',
})

export function csvDownloadName(type, version = 1) {
  return version === 2 ? (CSV_PUBLIC_NAMES[type] || type) : type
}

const OPPORTUNITY_LABELS = {
  tipo: {
    nuevo_cliente: 'Nuevo cliente',
    nuevo_contrato: 'Nuevo contrato',
    nuevo_servicio: 'Nuevo proyecto / servicio',
  },
  etapa: {
    prospecto: 'Nuevo lead',
    contactada: 'Contactado',
    reunion: 'Reunión agendada',
    levantamiento: 'Levantamiento',
    propuesta: 'Propuesta enviada',
    negociacion: 'Negociación',
    ganada: 'Ganada',
    perdida: 'Perdida',
    pausa: 'En pausa',
  },
}
const displayOpportunityValue = (field, value) => OPPORTUNITY_LABELS[field]?.[value] || value
const parseOpportunityValue = (field, value) => {
  const text = String(value ?? '').trim().toLocaleLowerCase('es')
  return Object.entries(OPPORTUNITY_LABELS[field] || {})
    .find(([, label]) => label.toLocaleLowerCase('es') === text)?.[0] || value
}

export function csvFormatVersion(value) {
  if (value === undefined || value === '1') return 1
  if (value === '2') return 2
  return null
}

// Prefer readable names, but never export a name that the CSV importer could
// split or resolve to a different client. Identifiers remain accepted in v1.
export function clientReferenceExporter(clients = []) {
  const byId = new Map(clients.map(row => [String(row.id), row]))
  const nameCounts = new Map()
  for (const row of clients) {
    const name = String(row.nombre || '').trim().toLowerCase()
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1)
  }
  return ids => (ids || []).map(value => {
    const id = String(value)
    const client = byId.get(id)
    if (!client) {
      const error = new Error('No se puede exportar porque hay relaciones con clientes que ya no existen. Revisa las relaciones del módulo antes de volver a intentarlo.')
      error.status = 409
      error.code = 'CSV_MISSING_CLIENT_REFERENCE'
      throw error
    }
    const name = String(client?.nombre || '')
    const key = name.trim().toLowerCase()
    const collidesWithId = byId.has(name.trim()) && name.trim() !== id
    const safeName = name && !/[;,]/.test(name) && nameCounts.get(key) === 1 && !collidesWithId
    const result = safeName ? name : id
    if (!result || /[;,]/.test(result) || (!safeName && result.trim() !== result)) {
      const error = new Error('No se puede exportar una referencia de cliente de forma inequívoca. Revisa el identificador del cliente.')
      error.status = 409
      error.code = 'CSV_UNSAFE_CLIENT_REFERENCE'
      throw error
    }
    return result
  }).join(';')
}

export function csvExportShape(type, headers, rows, version) {
  const aliases = version === 2 ? ALIASES[type] || {} : {}
  const renamed = Object.fromEntries(Object.entries(aliases).map(([current, legacy]) => [legacy, current]))
  return {
    fields: headers.map(header => renamed[header] || header),
    data: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [
      renamed[key] || key, version === 2 && type === 'oportunidades' ? displayOpportunityValue(key, value) : value,
    ]))),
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
    rows: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [
      aliases[key] || key, type === 'oportunidades' ? parseOpportunityValue(key, value) : value,
    ]))),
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
