import { documentEvidenceMessage, documentRule, hasRequiredEvidence } from './worker-document-rules.js'
import { calendarDaysUntil } from './calendar-date.js'


// Central policy: every screen that reports accreditation uses this same
// requirement catalog, evidence rule, expiry rule and rounding.
export const WORKER_COMPLIANCE_REQUIREMENTS = [
  { type: 'documento', documentType: 'IDENTITY_CARD', name: 'Cédula de identidad' },
  { type: 'contrato', documentType: 'EMPLOYMENT_CONTRACT', name: 'Contrato de trabajo' },
  { type: 'contrato', documentType: 'SERVICE_ANNEX', name: 'Anexo asociado al servicio' },
  { type: 'documento', documentType: 'AFP_CERTIFICATE', name: 'Certificado AFP' },
  { type: 'documento', documentType: 'AFC_CERTIFICATE', name: 'Certificado AFC' },
  { type: 'documento', documentType: 'HEALTH_INSURANCE_CERTIFICATE', name: 'Certificado Fonasa/Isapre' },
  { type: 'examen', documentType: 'MEDICAL_EXAM', name: 'Examen preocupacional' },
  { type: 'curso', documentType: 'ODI_ACKNOWLEDGMENT', name: 'ODI / Derecho a Saber' },
  { type: 'curso', documentType: 'INTERNAL_REGULATION_ACKNOWLEDGMENT', name: 'Reglamento Interno' },
  { type: 'documento', documentType: 'CV', name: 'CV actualizado' },
]

export const WORKER_COMPLIANCE_REQUIREMENTS_BY_SPECIALTY = {
  Eléctrico: [{ type: 'curso', name: 'Arc Flash' }, { type: 'certificacion', name: 'Certificación eléctrica' }],
  Instrumentista: [{ type: 'curso', name: 'LOTO / Bloqueo y Etiquetado' }],
  'Mecánico Industrial': [{ type: 'curso', name: 'LOTO / Bloqueo y Etiquetado' }],
  'Soldador 6G': [{ type: 'curso', name: 'Trabajos en caliente' }, { type: 'certificacion', name: 'Calificación soldador 6G' }],
  Rigger: [{ type: 'certificacion', name: 'Certificación Rigger' }, { type: 'curso', name: 'Izaje de cargas' }],
  'Maestro Andamios': [{ type: 'curso', name: 'Trabajo en altura física' }],
}

export function daysUntilExpiry(expiry, today = new Date(), timeZone) {
  return calendarDaysUntil(expiry, today, timeZone)
}

export function documentStatus(item, today = new Date(), timeZone) {
  if (!item) return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: 'faltante' }
  if (!hasRequiredEvidence(item)) return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: documentEvidenceMessage(item) }
  const rule = documentRule(item.type, item.name, item.documentType)
  if (rule.expiration === 'required' && !item.vence) return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: 'falta fecha de vencimiento' }
  if (String(item.estado || '').trim().toLowerCase() === 'rechazado') return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: 'rechazado' }
  if (item.vence) {
    const days = daysUntilExpiry(item.vence, today, timeZone)
    if (days === null) return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: 'fecha inválida' }
    if (days < 0) return { ok: false, label: 'No habilitado', className: 'nk-badge-error', source: 'vencido' }
    // Day zero is still habilitado; only the warning label changes.
    if (days === 0) return { ok: true, label: 'Por vencer · vence hoy', className: 'nk-badge-warn', source: 'cargado' }
    if (days <= 30) return { ok: true, label: 'Por vencer', className: 'nk-badge-warn', source: 'cargado' }
  }
  return { ok: true, label: 'Vigente', className: 'nk-badge-ok', source: 'cargado' }
}

export function requirementStatus(items, today = new Date(), timeZone) {
  const statuses = (items || []).map(item => documentStatus(item, today, timeZone))
  return statuses.find(status => status.ok) || statuses[0] || documentStatus(null, today, timeZone)
}

export function requirementSummary(requirementItems, today = new Date(), timeZone) {
  const statuses = (requirementItems || []).map(items => requirementStatus(items, today, timeZone))
  const total = statuses.length
  const fulfilled = statuses.filter(status => status.ok).length
  return { total, fulfilled, percentage: total ? Math.round(fulfilled / total * 100) : 0 }
}

function normalized(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
}

export function workerComplianceRequirements(worker = {}) {
  return [
    ...WORKER_COMPLIANCE_REQUIREMENTS,
    ...(WORKER_COMPLIANCE_REQUIREMENTS_BY_SPECIALTY[worker?.especialidad] || []),
  ]
}

export function workerItemMatchesRequirement(item, requirement) {
  if (!item || !requirement) return false
  if (requirement.documentType && item.documentType) return requirement.documentType === item.documentType

  const expectedName = normalized(requirement.name).split('/')[0].trim()
  const isCvRequirement = requirement.type === 'documento' && expectedName.startsWith('cv')
  const typeMatches = item.type === requirement.type || (isCvRequirement && item.type === 'cv')
  return typeMatches && normalized(item.name || item.nombre).includes(expectedName)
}

export function workerRequirementStatus(worker, requirement, today = new Date(), timeZone) {
  const items = Array.isArray(worker?.workerItems) ? worker.workerItems : []
  return requirementStatus(items.filter(item => workerItemMatchesRequirement(item, requirement)), today, timeZone)
}

export function workerComplianceSummary(worker, today = new Date(), timeZone) {
  const requirements = workerComplianceRequirements(worker)
  const checks = requirements.map(requirement => ({
    requirement,
    status: workerRequirementStatus(worker, requirement, today, timeZone),
  }))
  const total = checks.length
  const fulfilled = checks.filter(check => check.status.ok).length
  return { requirements, checks, total, fulfilled, percentage: total ? Math.round(fulfilled / total * 100) : 0 }
}

export function workerComplianceIssues(worker, today = new Date(), timeZone) {
  return workerComplianceSummary(worker, today, timeZone).checks
    .filter(check => !check.status.ok)
    .map(({ requirement, status }) => ({
      requirement,
      status,
      message: status.source === 'faltante'
        ? `Falta: ${requirement.name}`
        : `${requirement.name}: ${status.source}`,
    }))
}
