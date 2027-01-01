import { useOperationalCalendar } from '../services/use-operational-calendar.jsx'
import { useEvidenceAvailability } from '../services/use-evidence-availability.jsx'
import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { SubscriptionCard } from '../components/ui/SubscriptionComponents.jsx'
import { localDate } from '../services/calendar-date.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { IconAlertTriangle, IconArrowRight, IconClipboardCheck, IconRefresh, IconShield, IconUsers } from '@tabler/icons-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../services/api.js'
import { useAuth } from '../services/auth.jsx'
import { alertKind, daysUntil, isRestricted, operationalAlerts, rows } from '../services/operational-alerts.js'
import { mergeCollections } from '../services/report-collections.js'
import '../styles/control-center.css'

const ACTIVE_ASSIGNMENT_STAGES = new Set(['asignado', 'habilitado', 'contrato_firmado', 'acreditacion_enviada'])

function Metric({ icon: Icon, label, value, tone = '', onClick }) {
  const content = <><Icon size={18}/><div><b>{value}</b><span>{label}</span></div></>
  return onClick
    ? <button className={`nk-dashboard-metric nk-dashboard-metric-action ${tone}`} type="button" onClick={onClick}>{content}</button>
    : <article className={`nk-dashboard-metric ${tone}`}>{content}</article>
}

function isGlobalStateFailure(cause) {
  return Number(cause?.status) >= 500 || cause?.code === 'NETWORK_ERROR'
}

function assignmentStage(assignment) {
  const explicit = String(assignment?.recruitmentStage || assignment?.estadoGestion || '').toLowerCase()
  if (explicit) return explicit
  return String(assignment?.estado || '').toLowerCase() === 'confirmado' ? 'asignado' : ''
}

function activeRestriction(item) {
  if (!item || item.activa === false) return false
  if (item.hasta) {
    const end = new Date(`${String(item.hasta).slice(0, 10)}T23:59:59`)
    if (!Number.isNaN(end.getTime()) && end < new Date()) return false
  }
  return !/levantad|cerrad|inactiv/.test(String(item.estado || '').toLowerCase())
}

export default function DashboardPage() {
  const operationalCalendar = useOperationalCalendar()
  const { session } = useAuth()
  const navigate = useNavigate()
  const [response, setResponse] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState(null)
  const requestId = useRef(0)

  async function load() {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const next = await api.get('/state')
      if (currentRequest !== requestId.current) return
      setResponse(next)
      setUpdatedAt(new Date())
    } catch (cause) {
      // The application feedback owns 5xx/network recovery. Keep a page-level
      // message only for failures that do not produce that global alert.
      if (currentRequest === requestId.current && !isGlobalStateFailure(cause)) {
        setError(cause.message || 'No fue posible cargar el panel de control.')
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    const recovered = event => {
      const next = event.detail?.result
      if (!next) return
      // Invalidate a prior page request and apply the same state returned by the
      // global retry without reloading or remounting the dashboard.
      requestId.current += 1
      setResponse(next)
      setUpdatedAt(new Date())
      setError('')
      setLoading(false)
    }
    window.addEventListener('nexo:state-retry-succeeded', recovered)
    load()
    return () => {
      requestId.current += 1
      window.removeEventListener('nexo:state-retry-succeeded', recovered)
    }
  }, [])
  const state = response?.state || response || {}
  const hasRetainedData = response !== null
  const evidence = useEvidenceAvailability(rows(state.trabajadores))

  const derived = useMemo(() => {
    const people = rows(state.trabajadores)
    const alerts = operationalAlerts(state,evidence.files)
    const restrictions = rows(state.restricted).filter(activeRestriction)
    const deliveries = mergeCollections(state, 'eppDeliveries', 'eppEntregas')
    const assignments = rows(state.asignaciones)
    const shifts = rows(state.turnos)
    const orders = rows(state.mantenciones).filter(item => !['cerrada', 'cancelada'].includes(String(item.estado || '').toLowerCase()))
    const today = localDate()

    const restrictedIds = new Set(restrictions.map(item => item.workerId || item.trabId || item.personaId).filter(Boolean).map(String))
    people.forEach(person => { if (isRestricted(person)) restrictedIds.add(String(person.id)) })

    const assignedIds = new Set(assignments.filter(item => ACTIVE_ASSIGNMENT_STAGES.has(assignmentStage(item))).map(item => String(item.trabId)).filter(Boolean))
    const presentIds = new Set(shifts.filter(item => (item.fecha || item.date) === today && String(item.asistencia || item.estado || item.status || '').toLowerCase() === 'presente').map(item => String(item.trabId || item.workerId)).filter(Boolean))
    const eppDue = deliveries.filter(item => {
      const days = daysUntil(item.replaceAt)
      return days !== null && days <= 30
    }).length

    const alertCounts = alerts.reduce((out, item) => {
      out[alertKind(item)] += 1
      return out
    }, { critical: 0, upcoming: 0, operation: 0 })

    return {
      people,
      alerts,
      alertCounts,
      restricted: restrictedIds.size,
      assigned: assignedIds.size,
      presentToday: presentIds.size,
      orders: orders.length,
      eppDue,
    }
  }, [state,evidence.files,operationalCalendar])

  const verificationAlert = derived.alerts.find(item => item.advisory && /Verificación pendiente|No se pudo verificar|No verificable con tus permisos/.test(item.msg || ''))
  const priorities = [
    evidence.canVerify === false && {label:'La documentación no es verificable con tus permisos',to:'/app/alertas'},
    verificationAlert && {label:'Hay documentos pendientes de verificación',to:'/app/alertas'},
    derived.alertCounts.critical > 0 && { label: `${derived.alertCounts.critical} alerta${derived.alertCounts.critical === 1 ? '' : 's'} crítica${derived.alertCounts.critical === 1 ? '' : 's'} o vencida${derived.alertCounts.critical === 1 ? '' : 's'}`, to: '/app/alertas?categoria=critical' },
    derived.restricted > 0 && { label: `${derived.restricted} persona${derived.restricted === 1 ? '' : 's'} no habilitada${derived.restricted === 1 ? '' : 's'}`, to: '/app/bloqueados' },
    derived.alertCounts.upcoming > 0 && { label: `${derived.alertCounts.upcoming} alerta${derived.alertCounts.upcoming === 1 ? '' : 's'} próxima${derived.alertCounts.upcoming === 1 ? '' : 's'} a vencer`, to: '/app/alertas?categoria=upcoming' },
    derived.eppDue > 0 && { label: `${derived.eppDue} entrega${derived.eppDue === 1 ? '' : 's'} EPP requiere${derived.eppDue === 1 ? '' : 'n'} reposición`, to: '/app/epp' },
    derived.alertCounts.operation > 0 && { label: `${derived.alertCounts.operation} pendiente${derived.alertCounts.operation === 1 ? '' : 's'} operacional${derived.alertCounts.operation === 1 ? '' : 'es'}`, to: '/app/alertas?categoria=operation' },
  ].filter(Boolean).slice(0, 5)

  const role = session?.user?.role || 'consulta'
  const roleFocus = {
    rrhh: { title: 'Personas y asignaciones', copy: 'Revisa disponibilidad, habilitación y personas que requieren intervención.', action: 'Ver personas', to: '/app/trabajadores' },
    prevencion: { title: 'Cumplimiento preventivo', copy: 'Prioriza EPP, restricciones y alertas antes de la operación.', action: 'Ver alertas', to: '/app/alertas' },
    acreditacion: { title: 'Habilitación y evidencia', copy: 'Revisa vencimientos y brechas que pueden impedir la habilitación.', action: 'Ver habilitación', to: '/app/habilitacion-cliente' },
    client_admin: { title: 'Control de la empresa', copy: 'Mantén visibles operación, dotación y brechas críticas desde una sola vista.', action: 'Ver centro operativo', to: '/app/operaciones' },
    domian_admin: { title: 'Control de la empresa', copy: 'Mantén visibles operación, dotación y brechas críticas desde una sola vista.', action: 'Ver centro operativo', to: '/app/operaciones' },
    consulta: { title: 'Consulta de operación', copy: 'Revisa el estado actualizado de personas, órdenes y alertas.', action: 'Ver alertas', to: '/app/alertas' },
  }[role] || { title: 'Control de la empresa', copy: 'Revisa brechas y prioridades operativas.', action: 'Ver centro operativo', to: '/app/operaciones' }

  return <section className="nk-dashboard" aria-busy={loading}>
    {evidence.canVerify === false && <p role="status">La disponibilidad documental no es verificable con tus permisos.</p>}
    <SubscriptionCard compact />
    <header className="nk-module-header"><div><h1>Estado de la operación</h1><p>Identifica rápidamente la capacidad operativa, las restricciones y las alertas que requieren atención.</p>{updatedAt && <small className="nk-dashboard-updated">Actualizado a las {updatedAt.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</small>}{loading && hasRetainedData && <small className="nk-dashboard-updating" role="status">Actualizando indicadores…</small>}</div><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" type="button" onClick={() => { evidence.retry(); load() }} disabled={loading}><IconRefresh size={16}/>Actualizar</ActionButton></header>
    {error && <div className="nk-control-feedback" role="alert" aria-live="assertive"><span>{error}</span><button className="nk-button nk-button-quiet" type="button" onClick={load}>Reintentar</button></div>}
    <div className="nk-dashboard-grid"><Metric icon={IconUsers} label="Personas registradas" value={hasRetainedData ? derived.people.length : '…'} onClick={() => navigate('/app/trabajadores')}/><Metric icon={IconShield} label="Personas no habilitadas" value={hasRetainedData ? derived.restricted : '…'} tone="error" onClick={() => navigate('/app/bloqueados')}/><Metric icon={IconClipboardCheck} label="Órdenes de servicio activas" value={hasRetainedData ? derived.orders : '…'} tone="teal" onClick={() => navigate('/app/operaciones')}/><Metric icon={IconAlertTriangle} label="Alertas pendientes" value={hasRetainedData ? derived.alerts.length : '…'} tone="amber" onClick={() => navigate('/app/alertas')}/></div>
    <section className="nk-role-focus"><div><p className="nk-module-kicker">Tu prioridad hoy</p><h2>{roleFocus.title}</h2><span>{roleFocus.copy}</span></div><button className="nk-button nk-button-primary" type="button" onClick={() => navigate(roleFocus.to)}>{roleFocus.action}<IconArrowRight size={16}/></button></section>
    <div className="nk-dashboard-columns"><article className="nk-module-card"><h2>Requiere atención</h2><p>Brechas derivadas desde Alertas, Personas y EPP.</p>{priorities.length ? <ul className="nk-dashboard-list">{priorities.map(item => <li key={item.label}><button className="nk-button nk-button-quiet" type="button" onClick={() => navigate(item.to)}>{item.label}<IconArrowRight size={14}/></button></li>)}</ul> : <div className="nk-module-empty"><EmptyState title="No hay brechas críticas detectadas." description="Las restricciones, vencimientos y reposiciones aparecerán aquí." /></div>}</article><article className="nk-module-card"><h2>Operación hoy</h2><p>Indicadores rápidos de dotación y ejecución.</p><ol className="nk-dashboard-route"><li>{derived.assigned} {derived.assigned === 1 ? 'persona asignada o habilitada' : 'personas asignadas o habilitadas'}</li><li>{derived.presentToday} {derived.presentToday === 1 ? 'persona presente registrada hoy' : 'personas presentes registradas hoy'}</li><li>{derived.orders} {derived.orders === 1 ? 'orden de servicio activa' : 'órdenes de servicio activas'}</li><li>{derived.eppDue} {derived.eppDue === 1 ? 'reposición EPP próxima o vencida' : 'reposiciones EPP próximas o vencidas'}</li></ol></article></div>
  </section>
}
