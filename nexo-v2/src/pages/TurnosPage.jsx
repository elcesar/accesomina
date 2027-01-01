import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { formatChileDate } from '../services/chile-format.js'
import { localDate } from '../services/calendar-date.js'
import { cloneElement, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { IconClock, IconPlus, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { useAuth } from '../services/auth.jsx'
import { WORKER_ASSIGNMENT_SHIFTS, WORKER_REGIMENS, workerRegimenLabel, workerRegimenMatches } from '../config/worker-catalogs.js'
import '../styles/turnos.css'

const ASISTENCIAS = [
  { value: 'presente', label: 'Presente' },
  { value: 'ausente', label: 'Ausente' },
  { value: 'licencia', label: 'Licencia' },
  { value: 'permiso', label: 'Permiso' },
  { value: 'observado', label: 'Observado' },
]
// Match stateRouter editors and enforceStateScope: acreditacion cannot write turnos.
const SCHEDULE_ROLES = new Set(['domian_admin', 'client_admin', 'rrhh', 'prevencion'])
const PERMISSION_REASON = 'Tu perfil no permite programar jornadas. Solicita ayuda al administrador de tu empresa.'
const SAVING_REASON = 'Se está guardando la jornada. Espera a que termine la operación.'
const RECOVERING_REASON = 'Se están actualizando las jornadas después de un conflicto. Espera a que termine la consulta.'
const CONFLICT_BLOCKED_REASON = 'No fue posible actualizar las jornadas. Actualiza los datos antes de volver a guardar; tu formulario se conserva.'

const hoy = () => localDate()

function initials(nombre) {
  if (!nombre) return '?'
  const parts = nombre.trim().split(/\s+/)
  return `${parts[0]?.[0] || ''}${parts[1]?.[0] || ''}`.toUpperCase()
}
const isRestricted = trabajador => Boolean(trabajador?.bloqueado || trabajador?.restringido || /bloquead|restringid/.test(String(trabajador?.operationalStatus || trabajador?.disponibilidad || '').toLowerCase()))

function AsistenciaBadge({ value }) {
  const classes = {
    presente: 'nk-badge-ok',
    ausente: 'nk-badge-error',
    licencia: 'nk-badge-warn',
    permiso: 'nk-badge-warn',
    observado: 'nk-badge-none',
  }
  const label = ASISTENCIAS.find(item => item.value === value)?.label || value || 'Sin información'
  return <span className={`nk-badge ${classes[value] || 'nk-badge-none'}`}>{label}</span>
}

function turnoLabel(value) {
  return WORKER_ASSIGNMENT_SHIFTS.find(item => item.value === value)?.label || value || '—'
}

function CoberturaBadge({ status }) {
  const map = {
    ok: ['Completa', 'nk-badge-ok'],
    warn: ['Casi completa', 'nk-badge-warn'],
    err: ['Brecha', 'nk-badge-error'],
  }
  const [label, cls] = map[status] || ['Sin información', 'nk-badge-none']
  return <span className={`nk-badge ${cls}`}>{label}</span>
}

function KPI({ value, label, tone = '' }) {
  return (
    <div className="nk-card nk-turnos-kpi">
      <p className={`nk-turnos-kpi-value ${tone}`}>{value}</p>
      <p className="nk-turnos-kpi-label">{label}</p>
    </div>
  )
}

function Field({ label, children, wide = false }) {
  const id = useId()
  return (
    <div className={`nk-field ${wide ? 'nk-turnos-modal-wide' : ''}`}>
      <label className="nk-label" htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  )
}

function ModalNuevoTurno({ trabajadores, mantenciones, canSchedule, saving, recovering, conflictBlocked, error, onSave, onClose, onRefresh, openerRef }) {
  const [form, setForm] = useState({
    trabId: '',
    mantId: '',
    regimen: '7x7',
    turno: 'día',
    fecha: hoy(),
    asistencia: 'presente',
    ingreso: '08:00',
    salida: '20:00',
    hh: 12,
  })

  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const missingFields = [!form.trabId && 'la persona', !form.mantId && 'la orden de servicio', !form.fecha && 'la fecha'].filter(Boolean)
  const canSave = canSchedule && !conflictBlocked && !recovering && missingFields.length === 0
  const busy = saving || recovering
  const busyReason = recovering ? RECOVERING_REASON : SAVING_REASON
  const dialogRef = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const opener = openerRef.current
    const dialog = dialogRef.current
    const closeButton = dialog?.querySelector('.nk-turnos-close:not([disabled])')
    const initialFocus = closeButton || dialog
    initialFocus?.focus()
    return () => { if (opener?.isConnected && !opener.disabled) opener.focus() }
  }, [openerRef])

  useEffect(() => {
    const dialog = dialogRef.current
    // During save/recovery all interactive controls are disabled; retain focus in the dialog.
    if (busy) dialog?.focus()

    const keydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const nodes = Array.from(dialog.querySelectorAll('button,input,select,textarea,a[href],[tabindex]'))
        .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length)
      if (!nodes.length) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = nodes[0], last = nodes[nodes.length - 1], active = document.activeElement
      if ((event.shiftKey && active === first) || (!event.shiftKey && active === last)
        || active === dialog || !dialog.contains(active)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next.focus()
      }
    }
    document.addEventListener('keydown', keydown, true)
    return () => document.removeEventListener('keydown', keydown, true)
  }, [busy])

  const missingFieldsText = missingFields.length <= 1
    ? missingFields.join('')
    : `${missingFields.slice(0, -1).join(', ')} y ${missingFields.at(-1)}`
  const disabledReason = !canSchedule ? PERMISSION_REASON : busy ? busyReason : conflictBlocked ? CONFLICT_BLOCKED_REASON : `Completa ${missingFieldsText} antes de guardar la jornada.`
  const close = () => { if (!busy) onClose() }

  return (
    <div className="nk-dialog-backdrop" role="presentation" onMouseDown={e => e.target === e.currentTarget && close()}>
      <div className="nk-dialog" role="dialog" aria-modal="true" aria-labelledby="nuevo-turno-title" aria-busy={busy} ref={dialogRef} tabIndex={-1}>
        <div className="nk-dialog-header">
          <div>
            <h2 id="nuevo-turno-title" className="nk-dialog-title">Programar jornada</h2>
            <p className="nk-card-description">Registra la jornada de una persona dentro de su proyecto o servicio.</p>
          </div>
          <button className="nk-icon-button nk-turnos-close" type="button" onClick={close} disabled={busy} aria-describedby={busy ? 'turno-saving-status' : undefined} title={busy ? busyReason : undefined} aria-label="Cerrar">
            <IconX size={18} />
          </button>
        </div>

        <div className="nk-dialog-body nk-turnos-modal-grid">
          <Field label="Persona" wide>
            <select aria-label="Selecciona una persona — Turnos" className="nk-select" value={form.trabId} disabled={busy || !canSchedule} onChange={e => set('trabId', e.target.value)}>
              <option value="">Selecciona una persona</option>
              {trabajadores.map(t => <option key={t.id} value={t.id}>{t.nombre} · {t.especialidad || 'Sin especialidad'}</option>)}
            </select>
          </Field>
          <Field label="Proyecto / servicio" wide>
            <select aria-label="Selecciona una orden de servicio — Turnos" className="nk-select" value={form.mantId} disabled={busy || !canSchedule} onChange={e => set('mantId', e.target.value)}>
              <option value="">Selecciona una orden de servicio</option>
              {mantenciones.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </select>
          </Field>
          <Field label="Régimen">
            <select className="nk-select" value={form.regimen} disabled={busy || !canSchedule} onChange={e => set('regimen', e.target.value)}>
              {WORKER_REGIMENS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Turno">
            <select className="nk-select" value={form.turno} disabled={busy || !canSchedule} onChange={e => set('turno', e.target.value)}>
              {WORKER_ASSIGNMENT_SHIFTS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Fecha">
            <input className="nk-input" type="date" value={form.fecha} disabled={busy || !canSchedule} onChange={e => set('fecha', e.target.value)} />
          </Field>
          <Field label="Asistencia">
            <select className="nk-select" value={form.asistencia} disabled={busy || !canSchedule} onChange={e => set('asistencia', e.target.value)}>
              {ASISTENCIAS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Ingreso">
            <input className="nk-input" type="time" value={form.ingreso} disabled={busy || !canSchedule} onChange={e => set('ingreso', e.target.value)} />
          </Field>
          <Field label="Salida">
            <input className="nk-input" type="time" value={form.salida} disabled={busy || !canSchedule} onChange={e => set('salida', e.target.value)} />
          </Field>
          <Field label="Horas-persona reales" wide>
            <input className="nk-input nk-turnos-modal-hh" type="number" min="0" step="0.5" value={form.hh} disabled={busy || !canSchedule} onChange={e => set('hh', e.target.value)} />
          </Field>
        </div>

        {error && <p className="nk-form-error" role="alert">{error}</p>}
        {busy && <p id="turno-saving-status" className="nk-field-help" role="status">{busyReason}</p>}
        {conflictBlocked && !busy && <p className="nk-field-help">Conserva esta ventana abierta y utiliza “Actualizar jornadas” para recuperar los datos sin perder el formulario. Si necesitas recargar toda la página, copia antes lo ingresado.</p>}
        <div className="nk-dialog-footer">
          <button className="nk-button nk-button-secondary" type="button" onClick={close} disabled={busy} title={busy ? busyReason : undefined} aria-describedby={busy ? 'turno-saving-status' : undefined}>Cancelar</button>
          {conflictBlocked && <ActionButton className="nk-button nk-button-secondary" type="button" disabled={busy} disabledReason={busyReason} onClick={onRefresh}>Actualizar jornadas</ActionButton>}
          <ActionButton disabledReason={busy ? undefined : disabledReason} aria-describedby={busy ? 'turno-saving-status' : undefined} className="nk-button nk-button-primary" type="button" disabled={!canSave || busy} onClick={() => { if (canSave && !busy) onSave(form) }}>
            {recovering ? 'Actualizando…' : saving ? 'Guardando…' : 'Guardar jornada'}
          </ActionButton>
        </div>
      </div>
    </div>
  )
}

export default function TurnosPage() {
  const navigate = useNavigate()
  const { session } = useAuth()
  const canSchedule = SCHEDULE_ROLES.has(session?.user?.role)
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const readVersionRef = useRef(0)
  const recoveryRef = useRef(false)
  const programButtonRef = useRef(null)
  const [state, setState] = useState(null)
  const [moduleVersions, setModuleVersions] = useState({})
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('jornadas')
  const [showModal, setShowModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveMessage, setSaveMessage] = useState('')
  const [loadError, setLoadError] = useState('')
  const [recovering, setRecovering] = useState(false)
  const [conflictBlocked, setConflictBlocked] = useState(false)
  const [filtMant, setFiltMant] = useState('')
  const [filtRegimen, setFiltRegimen] = useState('')
  const [filtTurno, setFiltTurno] = useState('')
  const [filtMina, setFiltMina] = useState('')

  const load = () => {
    const readVersion = ++readVersionRef.current
    setLoading(true)
    setLoadError('')
    return api.get('/state')
      .then(response => {
        if (!mountedRef.current || readVersion !== readVersionRef.current) return
        setState(response?.state || response)
        setModuleVersions(response?.moduleVersions || {})
        setConflictBlocked(false)
        })
      .catch(error => {
        if (!mountedRef.current || readVersion !== readVersionRef.current) return
        setLoadError('No fue posible cargar las personas y órdenes de servicio. Usa “Reintentar carga” antes de programar.')
        // HTTP 5xx already publishes this event in api.js; include network failures.
        if (!error.status || error.status < 500) window.dispatchEvent(new CustomEvent('nexo:load-failed', { detail: { status: 503 } }))
      })
      .finally(() => { if (mountedRef.current && readVersion === readVersionRef.current) setLoading(false) })
  }
  useEffect(() => {
    mountedRef.current = true
    load()
    const onRetry = event => {
      const response = event.detail?.result
      const recoveredState = response?.state || response
      // A global retry may succeed for another module without a usable Turnos version.
      // Keep a blocked draft blocked until both the data and its exact version are valid.
      if (!recoveredState || !Array.isArray(recoveredState.turnos) || !Number.isSafeInteger(response?.moduleVersions?.turnos) || response.moduleVersions.turnos < 0) return
      // A global retry supersedes any slower page-level read.
      readVersionRef.current += 1
      setState(recoveredState)
      setModuleVersions(response?.moduleVersions || {})
      setLoading(false)
      setLoadError('')
      setConflictBlocked(false)
      setSaveError(current => current === CONFLICT_BLOCKED_REASON
        ? 'Las jornadas se actualizaron. Tu formulario se conserva. Revisa los datos y guarda nuevamente.'
        : current)
    }
    window.addEventListener('nexo:state-retry-succeeded', onRetry)
    return () => { mountedRef.current = false; readVersionRef.current++; window.removeEventListener('nexo:state-retry-succeeded', onRetry) }
  }, [])

  const refreshConflict = async () => {
    if (recoveryRef.current) return false
    recoveryRef.current = true
    setRecovering(true)
    const readVersion = ++readVersionRef.current
    try {
      const response = await api.get('/state')
      if (!mountedRef.current || readVersion !== readVersionRef.current) return false
      if (!response?.state || !Number.isSafeInteger(response.moduleVersions?.turnos) || !Array.isArray(response.state.turnos)) throw new Error('Invalid refreshed shift state')
      setState(response.state)
      setModuleVersions(response.moduleVersions)
      setConflictBlocked(false)
      setLoadError('')
      setSaveError('Las jornadas y su versión se actualizaron. Tu formulario se conserva. Revisa los datos y pulsa “Guardar jornada” para confirmar nuevamente; todavía no se ha registrado tu jornada.')
      return true
    } catch {
      if (mountedRef.current && readVersion === readVersionRef.current) {
        setConflictBlocked(true)
        setSaveError(CONFLICT_BLOCKED_REASON)
        setLoadError(CONFLICT_BLOCKED_REASON)
      }
      return false
    } finally {
      recoveryRef.current = false
      if (mountedRef.current) setRecovering(false)
    }
  }

  const trabajadores = state?.trabajadores || []
  const trabajadoresProgramables = trabajadores.filter(trabajador => !isRestricted(trabajador))
  const mantenciones = state?.mantenciones || []
  const minas = state?.minas || []
  const turnos = state?.turnos || []
  const asignaciones = state?.asignaciones || []
  const programDisabledReason = !canSchedule ? PERMISSION_REASON : recovering ? RECOVERING_REASON : saving ? SAVING_REASON : conflictBlocked ? CONFLICT_BLOCKED_REASON : loadError || (!trabajadoresProgramables.length && !mantenciones.length
    ? 'Necesitas una persona habilitada y una orden de servicio para programar un turno.'
    : !trabajadoresProgramables.length ? 'Necesitas una persona habilitada para programar un turno.'
      : !mantenciones.length ? 'Necesitas una orden de servicio para programar un turno.' : '')

  const cobertura = useMemo(() => {
    const activas = mantenciones.filter(m => m.estado !== 'cerrada')
    return activas.map(m => {
      const asigs = asignaciones.filter(a => a.mantId === m.id)
      const jornadasHoy = turnos.filter(t => t.mantId === m.id && t.fecha === hoy())
      const present = jornadasHoy.filter(t => t.asistencia === 'presente').length
      const ausentes = jornadasHoy.filter(t => t.asistencia && t.asistencia !== 'presente').length
      const pending = Math.max(0, (m.personalReq || 0) - present)
      const status = pending === 0 ? 'ok' : pending <= 2 ? 'warn' : 'err'
      return { m, asigs: asigs.length, present, ausentes, pending, status }
    })
  }, [mantenciones, asignaciones, turnos])

  const jornadasFiltradas = useMemo(() => {
    let list = [...turnos]
    if (filtMant) list = list.filter(t => t.mantId === filtMant)
    if (filtRegimen) list = list.filter(t => workerRegimenMatches(t.regimen, filtRegimen))
    if (filtTurno) list = list.filter(t => t.turno === filtTurno)
    if (filtMina) {
      const mantsCliente = mantenciones.filter(m => m.minaId === filtMina).map(m => m.id)
      list = list.filter(t => mantsCliente.includes(t.mantId))
    }
    return list
  }, [turnos, filtMant, filtRegimen, filtTurno, filtMina, mantenciones])

  const hhTotal = jornadasFiltradas.reduce((sum, turno) => sum + (Number(turno.hh) || 0), 0)
  const presentes = jornadasFiltradas.filter(t => t.asistencia === 'presente').length
  const ausentes = jornadasFiltradas.filter(t => t.asistencia !== 'presente').length
  const trabajadorPorId = id => trabajadores.find(t => String(t.id) === String(id))
  const mantNombre = id => mantenciones.find(m => m.id === id)?.nombre || id

  const handleSave = async form => {
    if (savingRef.current || recoveryRef.current || conflictBlocked) return
    if (!canSchedule) { setSaveError(PERMISSION_REASON); return }
    const trabajador = trabajadores.find(item => String(item.id) === String(form.trabId))
    if (!trabajador || !mantenciones.some(item => String(item.id) === String(form.mantId)) || !form.fecha) {
      setSaveError('Completa la persona, la orden de servicio y la fecha antes de guardar la jornada.')
      return
    }
    if (isRestricted(trabajador)) {
      setSaveError('La persona no está habilitada y no puede programarse en un turno.')
      return
    }
    savingRef.current = true
    setSaving(true)
    setSaveError('')
    try {
      const nuevo = { id: `turno_${Date.now()}`, ...form, hh: Number(form.hh) || 0 }
      const nuevosTurnos = [...turnos, nuevo]
      const result = await api.put('/state/modules', {
        changes: { turnos: { version: Number(moduleVersions.turnos || 0), data: nuevosTurnos } },
        reason: 'Nueva jornada registrada',
      }, { feedback: false })
      setState(current => ({ ...current, turnos: nuevosTurnos }))
      setModuleVersions(current => ({ ...current, ...result.moduleVersions }))
      setShowModal(false)
      setSaveMessage('Jornada guardada correctamente.')
      requestAnimationFrame(() => programButtonRef.current?.focus())
    } catch (error) {
      console.error('No fue posible guardar la jornada', error)
      if (error.code === 'MODULE_VERSION_CONFLICT') {
        setConflictBlocked(true)
        await refreshConflict()
      } else setSaveError(error.message || 'No fue posible guardar la jornada.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="nk-turnos-loading"><div className="nk-turnos-spinner" aria-label="Cargando turnos" /></div>
  }

  return (
    <div className="nk-turnos-page">
      <header className="nk-turnos-head">
        <div>
          <h1 className="nk-turnos-title">Turnos y asistencia</h1>
          <p className="nk-turnos-subtitle">Planifica cobertura, registra asistencia y controla horas hombre con foco en las personas.</p>
        </div>
        <ActionButton ref={programButtonRef} disabledReason={programDisabledReason} className="nk-button nk-button-primary" type="button" onClick={() => { if (!programDisabledReason) { setSaveError(''); setSaveMessage(''); setShowModal(true) } }} disabled={Boolean(programDisabledReason)}>
          <IconPlus size={16} strokeWidth={2} /> Programar turno
        </ActionButton>
      </header>
      {saveMessage && <p className="nk-form-message" role="status" aria-live="polite">{saveMessage}</p>}
      {loadError && <div className="nk-form-message" role="alert"><p id="turnos-load-error">{recovering ? RECOVERING_REASON : loadError}</p><button className="nk-button nk-button-secondary" type="button" onClick={() => showModal && conflictBlocked ? refreshConflict() : load()} disabled={recovering} title={recovering ? RECOVERING_REASON : undefined} aria-describedby={recovering ? 'turnos-load-error' : undefined}>Reintentar carga</button></div>}

      <div className="nk-tabs" role="tablist" aria-label="Vistas de turnos">
        <button className={`nk-tab ${tab === 'cobertura' ? 'active' : ''}`} type="button" role="tab" aria-selected={tab === 'cobertura'} onClick={() => setTab('cobertura')}>Cobertura diaria</button>
        <button className={`nk-tab ${tab === 'jornadas' ? 'active' : ''}`} type="button" role="tab" aria-selected={tab === 'jornadas'} onClick={() => setTab('jornadas')}>Registro de jornadas</button>
      </div>

      <div className="nk-section">
        {tab === 'cobertura' && (
          <>
            <div className="nk-turnos-kpis">
              <KPI value={mantenciones.filter(m => m.estado !== 'cerrada').length} label="Servicios activos" />
              <KPI value={asignaciones.length} label="Personas asignadas" tone="ok" />
              <KPI value={cobertura.filter(c => c.pending > 0).length} label="Servicios con brecha" tone="error" />
              <KPI value={cobertura.filter(c => c.status === 'ok').length} label="Cobertura completa" tone="accent" />
            </div>

            <div className="nk-card nk-turnos-table-card">
              <div className="nk-table-wrapper">
                <table className="nk-table"><caption className="nk-visually-hidden">Jornadas y turnos</caption>
                  <thead><tr><th scope="col">Proyecto / servicio</th><th scope="col">Cliente</th><th scope="col">Asignados</th><th scope="col">Presentes hoy</th><th scope="col">Brecha</th><th scope="col">Estado</th></tr></thead>
                  <tbody>
                    {cobertura.length === 0 ? (
                      <tr><td colSpan={6} className="nk-turnos-empty-cell"><div className="nk-empty"><span className="nk-empty-title">Sin servicios activos</span><div className="nk-empty-description"><EmptyState title="Todavía no hay proyectos o servicios abiertos para calcular cobertura." /></div></div></td></tr>
                    ) : cobertura.map(({ m, asigs, present, pending, status }) => {
                      const mina = minas.find(current => current.id === m.minaId)
                      return (
                        <tr key={m.id}>
                          <td><span className="nk-turnos-primary">{m.nombre}</span><div className="nk-turnos-sub">{m.area || 'Sin área informada'}</div></td>
                          <td>{mina?.nombre || '—'}</td>
                          <td>{asigs}</td>
                          <td>{present}</td>
                          <td>{pending > 0 ? <span className="nk-turnos-gap">Faltan {pending}</span> : <span className="nk-turnos-ok-text">Sin brecha</span>}</td>
                          <td><CoberturaBadge status={status} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === 'jornadas' && (
          <>
            <div className="nk-turnos-kpis">
              <KPI value={jornadasFiltradas.length} label="Jornadas" />
              <KPI value={presentes} label="Presentes" tone="ok" />
              <KPI value={hhTotal} label="Horas-persona reales" tone="warn" />
              <KPI value={ausentes} label="Ausencias / excepciones" tone="error" />
            </div>

            <div className="nk-turnos-filters" aria-label="Filtros de jornadas">
              <select className="nk-select" aria-label="Filtrar jornadas por cliente" value={filtMina} onChange={e => setFiltMina(e.target.value)}><option value="">Todos los clientes</option>{minas.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</select>
              <select className="nk-select" aria-label="Filtrar jornadas por proyecto o servicio" value={filtMant} onChange={e => setFiltMant(e.target.value)}><option value="">Todos los proyectos</option>{mantenciones.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}</select>
              <select className="nk-select" aria-label="Filtrar jornadas por régimen" value={filtRegimen} onChange={e => setFiltRegimen(e.target.value)}><option value="">Todos los regímenes</option>{WORKER_REGIMENS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
              <select className="nk-select" aria-label="Filtrar jornadas por turno" value={filtTurno} onChange={e => setFiltTurno(e.target.value)}><option value="">Todos los turnos</option>{WORKER_ASSIGNMENT_SHIFTS.filter(item => item.value !== 'ambos').map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
            </div>

            <div className="nk-card nk-turnos-table-card">
              <div className="nk-table-wrapper">
                <table className="nk-table"><caption className="nk-visually-hidden">Jornadas y turnos — tabla 2</caption>
                  <thead><tr><th scope="col">Persona</th><th scope="col">Proyecto / servicio</th><th scope="col">Fecha</th><th scope="col">Régimen · turno</th><th scope="col">Ingreso</th><th scope="col">Salida</th><th scope="col">Horas-persona reales</th><th scope="col">Asistencia</th></tr></thead>
                  <tbody>
                    {jornadasFiltradas.length === 0 ? (
                      <tr><td colSpan={8} className="nk-turnos-empty-cell"><div className="nk-empty nk-turnos-empty"><IconClock size={28} /><div className="nk-empty-title"><EmptyState title="Todavía no hay jornadas registradas." /></div><span className="nk-empty-description">Programa una jornada para comenzar el registro de asistencia.</span></div></td></tr>
                    ) : jornadasFiltradas.map(t => (
                      <tr key={t.id}>
                        <td>
                          {(() => {
                            const persona = trabajadorPorId(t.trabId)
                            return (
                              <button className="nk-turnos-person" type="button" onClick={() => navigate(`/app/trabajadores/${t.trabId}`)} aria-label={`Abrir ficha de ${persona?.nombre || 'persona'}`}>
                                <span className="nk-turnos-person-avatar" aria-hidden="true">{initials(persona?.nombre)}</span>
                                <span className="nk-turnos-person-copy">
                                  <span className="nk-turnos-person-name">{persona?.nombre || 'Sin nombre'}</span>
                                  <span className="nk-turnos-person-rut">{persona?.rut || 'Sin RUT'}</span>
                                </span>
                              </button>
                            )
                          })()}
                        </td>
                        <td>{mantNombre(t.mantId)}</td>
                        <td className="nk-turnos-nowrap">{formatChileDate(t.fecha || '—')}</td>
                        <td><span className="nk-turnos-primary">{workerRegimenLabel(t.regimen) || '—'}</span> <span className="nk-turnos-sub">· {turnoLabel(t.turno)}</span></td>
                        <td>{t.ingreso || '—'}</td><td>{t.salida || '—'}</td><td className="nk-turnos-hh">{t.hh || 0}</td><td><AsistenciaBadge value={t.asistencia} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {showModal && <ModalNuevoTurno openerRef={programButtonRef} trabajadores={trabajadoresProgramables} mantenciones={mantenciones} canSchedule={canSchedule} saving={saving} recovering={recovering} conflictBlocked={conflictBlocked} error={saveError} onSave={handleSave} onRefresh={refreshConflict} onClose={() => { if (!savingRef.current && !recoveryRef.current) { setSaveError(''); setShowModal(false) } }} />}
    </div>
  )
}
