import { formatRut } from '../../../shared/rut.js'
export { formatRut, isValidRut, optionalHistoricalRut, OPTIONAL_RUT_ERROR } from '../../../shared/rut.js'

// Solo formatea valores con estructura de RUT. No altera información histórica
// que no pueda interpretarse con seguridad como identificador chileno.
export function formatRutForDisplay(value) {
  const text = String(value ?? '')
  const compact = text.replace(/[.\s-]/g, '')
  if (!/^[0-9kK.\s-]+$/.test(text) || !/^\d{7,8}[0-9kK]$/.test(compact)) return text
  return formatRut(text)
}
