import { alertKind } from './operational-alerts.js'

const names = { documento: 'Documento', contrato: 'Contrato', examen: 'Examen', curso: 'Curso', epp: 'EPP', persona: 'Persona', orden: 'Orden de servicio' }
const clean = value => String(value || '').trim().toLowerCase()
const daySuffix = days => `${days} ${days === 1 ? 'día' : 'días'}`
const badgeClass = kind => kind === 'critical' ? 'nk-badge-error' : kind === 'upcoming' ? 'nk-badge-warn' : 'nk-badge-neutral'

export function alertTitle(item) {
  const type = clean(item.tipo)
  return item.nombre || item.title || (Object.hasOwn(names, type) ? names[type] : '') || item.descripcion || item.msg || 'Pendiente operativo'
}

export function alertMessage(item) {
  const message = item.msg || item.mensaje || item.descripcion
  if (!message) return item.estado ? alertStatus(item).label : 'Requiere revisión y regularización.'
  return String(message).replace(/vence en\s+(\d+)d\b/gi, (_, value) => {
    const days = Number(value)
    return days === 0 ? 'vence hoy' : `vence en ${daySuffix(days)}`
  })
}

export function alertStatus(item) {
  const urgency = clean(item.urgencia || item.estado)
  const kind = urgency === 'critical' ? 'critical' : alertKind(item)
  const cls = badgeClass(kind)
  const text = String(item.msg || item.mensaje || item.descripcion || '')
  if (urgency === 'vencido' || urgency === 'vencida') return { label: 'No habilitado · vencido', cls: 'nk-badge-error' }
  if (item.requirementStatus === 'missing') return { label: 'No habilitado · faltante', cls: 'nk-badge-error' }
  const match = text.match(/vence\s+(?:en\s+(\d+)(?:d\b|\s+días?\b)|(hoy)\b)/i)
  if (match) {
    const days = match[2] ? 0 : Number(match[1])
    return { label: days === 0 ? 'Por vencer · vence hoy' : `Por vencer · ${daySuffix(days)}`, cls }
  }
  if (urgency === 'revision' || urgency === 'revisión') return { label: 'Por verificar', cls }
  if (kind === 'critical') return { label: 'Requiere atención', cls: 'nk-badge-error' }
  if (kind === 'upcoming') return { label: 'Por vencer', cls }
  return { label: 'Pendiente operativo', cls }
}
