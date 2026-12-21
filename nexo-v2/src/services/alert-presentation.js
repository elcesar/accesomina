import { alertKind } from './operational-alerts.js'

const names = { documento: 'Documento', contrato: 'Contrato', examen: 'Examen', curso: 'Curso', epp: 'EPP', persona: 'Persona', orden: 'Orden de servicio' }
const clean = value => String(value || '').trim().toLowerCase()

export function alertTitle(item) {
  const type = clean(item.tipo)
  return item.nombre || item.title || names[type] || item.descripcion || item.msg || 'Pendiente operativo'
}

export function alertMessage(item) {
  return String(item.msg || item.mensaje || item.descripcion || item.estado || 'Requiere revisión y regularización.')
    .replace(/vence en\s+(\d+)d\b/gi, (_, value) => {
      const days = Number(value)
      return days === 0 ? 'vence hoy' : `vence en ${days} ${days === 1 ? 'día' : 'días'}`
    })
}

export function alertStatus(item) {
  const urgency = clean(item.urgencia || item.estado)
  const text = String(item.msg || item.mensaje || '')
  if (urgency === 'vencido' || urgency === 'vencida') return { label: 'No habilitado · vencido', cls: 'nk-badge-error' }
  const match = text.match(/vence\s+(?:en\s+(\d+)d\b|(hoy)\b)/i)
  if (match) {
    const days = match[2] ? 0 : Number(match[1])
    return { label: days === 0 ? 'Vence hoy' : `Por vencer · ${days} ${days === 1 ? 'día' : 'días'}`, cls: alertKind(item) === 'critical' ? 'nk-badge-error' : 'nk-badge-warn' }
  }
  if (['proximo', 'próximo', 'upcoming'].includes(urgency)) return { label: 'Por vencer', cls: 'nk-badge-warn' }
  if (['critico', 'crítico', 'critical'].includes(urgency)) return { label: 'Requiere atención', cls: 'nk-badge-error' }
  if (urgency === 'revision' || urgency === 'revisión') return { label: 'Por verificar', cls: 'nk-badge-neutral' }
  return { label: 'Pendiente operativo', cls: 'nk-badge-neutral' }
}
