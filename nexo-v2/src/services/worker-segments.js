import { operationalDay } from '../../../shared/operational-date.js'

export { operationalDay }

const CLOSED_PROJECT_STATES = new Set([
  'cerrada', 'cerrado', 'cancelada', 'cancelado', 'finalizada', 'finalizado',
])

const OPERATIONAL_PROJECT_STATES = new Set([
  'activa', 'activo', 'en_curso', 'en curso', 'confirmada', 'confirmado',
])

const SCHEDULED_PROJECT_STATES = new Set(['programada', 'programado'])
const OPERATIONAL_ASSIGNMENT_STATES = new Set([
  'asignado', 'habilitado', 'confirmado', 'activa', 'activo', 'en_curso',
  'contrato_enviado', 'contrato_firmado', 'acreditado', 'acreditacion_enviada',
])

const CLOSED_RESTRICTION_STATES = new Set(['levantada', 'cerrada', 'inactiva'])
const normalized = value => String(value || '').trim().toLocaleLowerCase()

// Historic service orders use both grammatical genders for terminal states.
// Pending and other non-terminal states retain their existing behaviour.
export function projectIsClosed(project) {
  return CLOSED_PROJECT_STATES.has(normalized(project?.estado))
}

const localDay = operationalDay

function dateValue(record, keys) {
  return keys.map(key => record?.[key]).find(Boolean) || ''
}

function windowState(record, today = localDay()) {
  const start = dateValue(record, ['inicio', 'fechaInicio', 'startDate', 'desde'])
  const end = dateValue(record, ['termino', 'fechaTermino', 'endDate', 'hasta'])
  if (start && start > today) return 'future'
  if (end && end < today) return 'past'
  return 'current'
}

export function restrictionIsActive(restriction, today = localDay()) {
  if (restriction?.activa === false) return false
  if (restriction?.hasta && String(restriction.hasta) < today) return false
  return !CLOSED_RESTRICTION_STATES.has(normalized(restriction?.estado))
}

export function hasActiveRestriction(worker, restrictions = [], today = localDay()) {
  return restrictions.some(restriction => (
    restrictionIsActive(restriction, today) &&
    String(restriction.workerId || restriction.trabId || restriction.personaId) === String(worker.id)
  ))
}

export function assignmentWorkflowState(assignment) {
  return normalized(assignment?.recruitmentStage || assignment?.estadoGestion || assignment?.estado)
}

export function assignmentIsOperational(assignment) {
  return OPERATIONAL_ASSIGNMENT_STATES.has(assignmentWorkflowState(assignment))
}

export function projectIsOperational(project, today = localDay()) {
  return Boolean(project) &&
    OPERATIONAL_PROJECT_STATES.has(normalized(project.estado)) &&
    windowState(project, today) === 'current'
}

export function projectCanAcceptAssignment(project, today = localDay()) {
  if (!project || projectIsClosed(project)) return false
  const timing = windowState(project, today)
  return timing !== 'past' && (
    OPERATIONAL_PROJECT_STATES.has(normalized(project.estado)) ||
    (SCHEDULED_PROJECT_STATES.has(normalized(project.estado)) && timing === 'future')
  )
}

function isAssignmentCurrent(assignment, project, today) {
  return windowState(assignment, today) === 'current' && projectIsOperational(project, today)
}

function isAssignmentScheduled(assignment, project, today) {
  return projectCanAcceptAssignment(project, today) && (
    windowState(assignment, today) === 'future' || windowState(project, today) === 'future'
  )
}

// Returns current, future and data-quality assignment groups without changing history.
export function workerOperationalAssignments(worker, assignments = [], projects = [], today = localDay()) {
  const result = { current: [], scheduled: [], inconsistent: [] }

  for (const assignment of assignments) {
    if (String(assignment.trabId) !== String(worker.id) || !assignmentIsOperational(assignment)) continue

    const project = projects.find(item => String(item.id) === String(assignment.mantId))
    if (!project) {
      result.inconsistent.push(assignment)
      continue
    }

    if (CLOSED_PROJECT_STATES.has(normalized(project.estado)) || windowState(project, today) === 'past' || windowState(assignment, today) === 'past') continue
    if (isAssignmentCurrent(assignment, project, today)) {
      result.current.push(assignment)
      continue
    }
    if (isAssignmentScheduled(assignment, project, today)) {
      result.scheduled.push(assignment)
      continue
    }
    result.inconsistent.push(assignment)
  }

  return result
}

export function hasOperationalProjectAssignment(worker, assignments = [], projects = [], today = localDay()) {
  return workerOperationalAssignments(worker, assignments, projects, today).current.length > 0
}

export function employmentRelationship(worker) {
  const profile = normalized(worker.employmentProfile || worker.tipo)
  if (['permanente', 'fijo', 'planta'].includes(profile)) return 'fijo'
  if (['esporadico', 'temporal', 'proyecto'].includes(profile)) return 'proyecto'
  return 'sin_definir'
}

export function operationalStatus(worker, assignments = [], restrictions = [], projects = [], today = localDay()) {
  if (worker.bloqueado || normalized(worker.disponibilidad) === 'bloqueado' || hasActiveRestriction(worker, restrictions, today)) return 'restringido'
  if (normalized(worker.disponibilidad) === 'vacaciones') return 'vacaciones'

  const assignmentGroups = workerOperationalAssignments(worker, assignments, projects, today)
  if (assignmentGroups.current.length > 0) return 'asignado'
  if (assignmentGroups.inconsistent.length > 0) return 'regularizacion'
  return 'disponible'
}

// Each person belongs to one visible segment. Restrictions take precedence.
export function workerSegment(worker, assignments = [], projects = [], restrictions = []) {
  if (operationalStatus(worker, assignments, restrictions, projects) === 'restringido') return 'bloqueados'

  // An explicit lifecycle is authoritative and independent from operational
  // availability. A newly imported project worker can therefore be available
  // while remaining visible under "Trabajador por proyecto".
  const explicitProfile = normalized(worker.employmentProfile)
  if (['permanente', 'fijo', 'planta'].includes(explicitProfile)) return 'planta'
  if (['esporadico', 'temporal', 'proyecto'].includes(explicitProfile)) return 'esporadico'

  // Preserve the historic interpretation of rows that only carry tipo: fixed
  // workers belong to Planta; a legacy project type becomes project-visible when
  // it has an operational assignment, otherwise it remains available.
  if (employmentRelationship(worker) === 'fijo') return 'planta'
  if (hasOperationalProjectAssignment(worker, assignments, projects)) return 'esporadico'
  return 'disponible'
}
