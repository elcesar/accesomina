// Shared worker catalogs. Values preserve stored records; labels define the visible vocabulary.
export const WORKER_SPECIALTIES = [
  { value: 'Mecánico Industrial', label: 'Mecánico/a industrial' },
  { value: 'Soldador 6G', label: 'Soldador/a 6G' },
  { value: 'Eléctrico', label: 'Eléctrico/a' },
  { value: 'Instrumentista', label: 'Instrumentista' },
  { value: 'Rigger', label: 'Rigger' },
  { value: 'Calderero', label: 'Calderero/a' },
  { value: 'Maestro Andamios', label: 'Maestro/a andamios' },
  { value: 'Operador de equipos', label: 'Operador/a de equipos' },
  { value: 'Prevencionista', label: 'Prevencionista' },
  { value: 'Supervisor', label: 'Supervisor/a' },
  { value: 'Técnico electrónico', label: 'Técnico/a electrónico/a' },
  { value: 'Pintor industrial', label: 'Pintor/a industrial' },
  { value: 'Operadora', label: 'Operador/a' },
  { value: 'Enfermero/a', label: 'Enfermero/a' },
  { value: 'Paramédico', label: 'Paramédico/a' },
  { value: 'Conductor', label: 'Conductor/a' },
  { value: 'Administrativo', label: 'Administrativo/a' },
  { value: 'Otro', label: 'Otra especialidad' },
]

export function workerSpecialtyLabel(value) {
  const raw = String(value || '').trim()
  return WORKER_SPECIALTIES.find(item => item.value === raw)?.label || raw
}

export const WORKER_REGIMENS = [
  { value: '5x2', label: '5×2' },
  { value: '4x3', label: '4×3' },
  { value: '6x1', label: '6×1' },
  { value: '7x7', label: '7×7' },
  { value: '10x10', label: '10×10' },
  { value: '14x14', label: '14×14' },
  { value: 'otro', label: 'Turno especial' },
]

export const WORKER_ASSIGNMENT_SHIFTS = [
  { value: 'día', label: 'Día' },
  { value: 'noche', label: 'Noche' },
  { value: 'ambos', label: 'Ambos' },
]

const REGIMEN_ALIASES = new Map([
  ['turno_especial', 'otro'],
  ['otro tipo de turno', 'otro'],
])

export function normalizeWorkerRegimen(value) {
  const raw = String(value || '').trim()
  return REGIMEN_ALIASES.get(raw.toLocaleLowerCase('es-CL')) || raw
}

export function workerRegimenMatches(value, filter) {
  return normalizeWorkerRegimen(value) === normalizeWorkerRegimen(filter)
}

export function isCanonicalWorkerRegimen(value) {
  return WORKER_REGIMENS.some(item => item.value === value)
}

export function workerRegimenLabel(value) {
  const canonical = normalizeWorkerRegimen(value)
  return WORKER_REGIMENS.find(item => item.value === canonical)?.label || String(value || '').trim()
}
