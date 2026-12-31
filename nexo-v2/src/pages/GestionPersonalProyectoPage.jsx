import { useOperationalCalendar } from '../services/use-operational-calendar.jsx'
import EmptyState from '../components/ui/EmptyState.jsx'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { useConfirmation } from '../services/useConfirmation.js'
import { useModuleAccess } from '../services/module-access.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { includesSearch } from '../services/search.js'
import { localDate } from '../services/calendar-date.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { IconDownload, IconMessageCircle, IconPlus, IconRefresh, IconSearch, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { assignmentIsOperational, hasActiveRestriction } from '../services/worker-segments.js'
import { verifiedWorkerIssues, verifiedWorkerSummary } from '../services/verified-document-status.js'
import { useEvidenceAvailability } from '../services/use-evidence-availability.jsx'
import { STAFFING_FLOW, staffingAssignmentStage, staffingCoverage } from '../services/staffing-coverage.js'
import '../styles/control-workspaces.css'
import '../styles/staffing-view.css'

const rows = value => Array.isArray(value) ? value : []
const READ_ONLY_REASON = 'Tu perfil de solo lectura no permite modificar información.'
const FLOW = STAFFING_FLOW
const label = value => FLOW.find(([id]) => id === value)?.[1] || 'Sin iniciar'
const next = value => FLOW[FLOW.findIndex(([id]) => id === value) + 1]?.[0] || ''
const stage = staffingAssignmentStage
// Compare the entire JSON assignment (including follow-up history), independently
// of object property order. Array order remains meaningful.
const assignmentSnapshot = assignment => JSON.stringify(assignment, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value
)
function useHorizontalOverflow(...dependencies) {
  const ref = useRef(null), [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) { setOverflow(false); return }
    const update = () => setOverflow(element.scrollWidth > element.clientWidth + 1)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    if (element.firstElementChild) observer?.observe(element.firstElementChild)
    window.addEventListener('resize', update)
    update()
    return () => { observer?.disconnect(); window.removeEventListener('resize', update) }
  }, dependencies)
  return [ref, overflow]
}
const workerTypeValue = worker => String(worker?.tipoTrabajador || worker?.tipoContrato || worker?.modalidad || worker?.tipo || '').toLowerCase()
const typeFor = worker => /proyecto|temporal|plazo|esporadic/.test(workerTypeValue(worker)) ? 'Trabajador por proyecto' : 'Trabajador fijo'
function validation(worker, restricted, files, canVerify) {
  if (restricted) return { label: 'No habilitado', cls: 'nk-badge-error', pct: null, issues: ['Persona no habilitada'], ready: false }
  if (canVerify !== true) { const message = canVerify === false ? 'No verificable con tus permisos' : 'Verificación pendiente'; return { label: message, cls: 'nk-badge-warn', pct: null, indeterminate: true, issues: [message], ready: false } }
  const summary = verifiedWorkerSummary(worker, files)
  if (summary.percentage === null) return { label: summary.label, cls: 'nk-badge-warn', pct: null, indeterminate: true, issues: [summary.label], ready: false }
  const evidence = rows(worker.workerItems)
  if (!evidence.length) return { label: 'Sin información', cls: 'nk-badge-neutral', pct: summary.percentage, issues: ['Sin antecedentes cargados'], ready: false }
  const issues = verifiedWorkerIssues(worker, files).map(issue => issue.message)
  return issues.length
    ? { label: 'Requiere revisión', cls: 'nk-badge-warn', pct: summary.percentage, issues, ready: false }
    : { label: 'Habilitada', cls: 'nk-badge-ok', pct: summary.percentage, issues: [], ready: true }
}
function csv(name, data) { const text = data.map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(';')).join('\n'); const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url) }

export default function GestionPersonalProyectoPage() {
  const operationalCalendar = useOperationalCalendar()
  const navigate = useNavigate(); const [params, setParams] = useSearchParams()
  const confirmation = useConfirmation()
  const { readOnly } = useModuleAccess()
  const writeInFlight = useRef(false)
  const [response, setResponse] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [saving, setSaving] = useState('')
  const feedbackRef = useRef(null), [errorSequence, setErrorSequence] = useState(0)
  const [query, setQuery] = useState(''), [specialty, setSpecialty] = useState(''), [stageFilter, setStageFilter] = useState(''), [availability, setAvailability] = useState('todos'), [followUp, setFollowUp] = useState(null), [follow, setFollow] = useState({ owner: '', nextDate: '', note: '' })
  useEffect(() => { if (error && !followUp) feedbackRef.current?.focus() }, [error, errorSequence, followUp])
  async function load() { setLoading(true); setError(''); try { setResponse(await api.get('/state')) } catch (cause) { setError(cause.message || 'No fue posible cargar la gestión de trabajadores por proyecto.') } finally { setLoading(false) } }
  useEffect(() => { load() }, [])
  const state = response?.state || response || {}, workers = rows(state.trabajadores), projects = rows(state.mantenciones).filter(item => item.estado !== 'cerrada'), assignments = rows(state.asignaciones), restrictions = rows(state.restricted), clients = rows(state.minas).length ? rows(state.minas) : rows(state.clientes), contracts = rows(state.contratos)
  const evidence = useEvidenceAvailability(workers)
  const projectId = params.get('proyecto') || projects[0]?.id || '', project = projects.find(item => String(item.id) === String(projectId))
  useEffect(() => { if (!params.get('proyecto') && projects[0]?.id) setParams({ proyecto: projects[0].id }, { replace: true }) }, [projects, params, setParams])
  const related = useMemo(() => assignments.filter(item => String(item.mantId) === String(projectId)), [assignments, projectId])
  const relation = useMemo(() => new Map(related.map(item => [String(item.trabId), item])), [related])
  const specialties = useMemo(() => [...new Set(workers.map(w => w.especialidad || w.cargo).filter(Boolean))].sort(), [workers])
  const roster = useMemo(() => workers.map(worker => {
    const assignment = relation.get(String(worker.id)), current = stage(assignment), restricted = Boolean(worker?.bloqueado || worker?.restringido || /bloquead|restringid/.test(String(worker?.operationalStatus || worker?.disponibilidad || '').toLowerCase()) || hasActiveRestriction(worker, restrictions)), check = validation(worker, restricted, evidence.files, evidence.canVerify)
    const elsewhere = assignments.some(item => String(item.trabId) === String(worker.id) && String(item.mantId) !== String(projectId) && assignmentIsOperational(item))
    return { worker, assignment, current, check, elsewhere, restricted }
  }).filter(item => {
    const text = query.trim().toLowerCase(), matches = !text || [item.worker.nombre, item.worker.rut, item.worker.cargo, item.worker.especialidad].some(v => includesSearch(String(v || ''), text))
    const free = !item.assignment && !item.elsewhere && !item.restricted
    return matches && (!specialty || (item.worker.especialidad || item.worker.cargo) === specialty) && (!stageFilter || item.current === stageFilter) && (availability === 'todos' || availability === 'califican' && item.check.ready && !item.elsewhere || availability === 'libres' && free || availability === 'asignados' && Boolean(item.assignment))
  }), [workers, relation, assignments, restrictions, projectId, query, specialty, stageFilter, availability, evidence.files, evidence.canVerify, operationalCalendar])
  const client = clients.find(item => String(item.id) === String(project?.minaId || project?.clienteId)), contract = contracts.find(item => String(item.id) === String(project?.contratoId)), required = Number(project?.personalReq || project?.dotacionRequerida || 0), signed = related.filter(a => ['contrato_firmado', 'acreditacion_enviada'].includes(stage(a))).length, gap = Math.max(0, required - signed)
  const coverage = useMemo(() => staffingCoverage(project, related, workers), [project, related, workers])
  const [coverageTableRef, coverageOverflow] = useHorizontalOverflow(Boolean(project), coverage.length)
  const [rosterTableRef, rosterOverflow] = useHorizontalOverflow(Boolean(project), loading, roster.length)

  async function persist(worker, transform, reason, message, { rethrow = false } = {}) {
    // A confirmation handler can outlive the render that created it.
    // Lock synchronously instead of relying on a captured saving state.
    if (readOnly || !project || writeInFlight.current) {
      const cause = new Error(readOnly ? READ_ONLY_REASON : !project ? 'Selecciona una orden de servicio antes de guardar.' : 'Hay otra operación en curso. Espera a que finalice y vuelve a intentarlo.')
      if (rethrow) throw cause
      setError(cause.message); setErrorSequence(value => value + 1)
      return
    }
    writeInFlight.current = true
    setSaving(worker.id); setError(''); setNotice('')
    try {
      const latest = await api.get('/state'), current = latest?.state || latest || {}
      const result = transform(rows(current.asignaciones), rows(current.trabajadores))
      await api.put('/state/modules', { reason, changes: { asignaciones: { version: latest?.moduleVersions?.asignaciones ?? 0, data: result.assignments }, trabajadores: { version: latest?.moduleVersions?.trabajadores ?? 0, data: result.workers } } })
      setNotice(message); await load()
    } catch (cause) {
      if (rethrow) throw cause
      setError(cause.message || 'No fue posible guardar el cambio.'); setErrorSequence(value => value + 1)
    } finally {
      writeInFlight.current = false
      setSaving('')
    }
  }
  function begin(worker) { persist(worker, (current, currentWorkers) => { if (hasActiveRestriction(worker, restrictions) || worker.bloqueado || worker.restringido) throw new Error('La persona no está habilitada y no puede incorporarse a una orden de servicio.'); if (current.some(a => String(a.mantId) === String(project.id) && String(a.trabId) === String(worker.id))) throw new Error('La persona ya está incorporada a esta orden de servicio.'); if (current.some(a => String(a.trabId) === String(worker.id) && String(a.mantId) !== String(project.id) && assignmentIsOperational(a))) throw new Error('La persona ya está comprometida en otra orden de servicio.'); return { assignments: [...current, { id: `asig_${Date.now()}`, mantId: project.id, trabId: worker.id, turno: 'Por definir', estado: 'pendiente', recruitmentStage: 'reclutamiento', recruitmentUpdatedAt: new Date().toISOString(), recruitmentFollowUps: [] }], workers: currentWorkers } }, `Inicio de gestión de ${worker.nombre} en ${project.nombre}`, `${worker.nombre} fue incorporada al flujo de esta orden de servicio.`) }
  function advance(worker, assignment) { const target = next(stage(assignment)); if (!target) return; if (target === 'acreditacion_enviada' && !validation(worker, hasActiveRestriction(worker, restrictions) || worker.bloqueado || worker.restringido, evidence.files, evidence.canVerify).ready) { setError(`${worker.nombre} no puede enviarse a acreditación mientras tenga antecedentes pendientes.`); setErrorSequence(value => value + 1); return } persist(worker, (current, currentWorkers) => ({ assignments: current.map(a => a.id === assignment.id ? { ...a, recruitmentStage: target, estado: ['contrato_firmado', 'acreditacion_enviada'].includes(target) ? 'confirmado' : 'pendiente', recruitmentUpdatedAt: new Date().toISOString() } : a), workers: currentWorkers.map(w => w.id === worker.id && ['contrato_firmado', 'acreditacion_enviada'].includes(target) ? { ...w, disponibilidad: 'asignado' } : w) }), `${label(target)}: ${worker.nombre} en ${project.nombre}`, `${worker.nombre} avanzó a ${label(target)}.`) }
  function remove(worker, assignment) {
    if (readOnly) return
    const expectedStage = stage(assignment)
    const expectedSnapshot = assignmentSnapshot(assignment)
    confirmation.ask({
      title: 'Quitar persona de la orden',
      description: `Se quitará a ${worker.nombre || 'esta persona'} de ${project.nombre || 'la orden de servicio'} y se perderá la etapa ${label(expectedStage)} y su seguimiento en esta orden. Si deseas reincorporarla, tendrás que iniciar un nuevo proceso; la etapa y el seguimiento anteriores no se recuperarán.`,
      confirmLabel: 'Quitar persona', variant: 'danger',
      onConfirm: () => persist(worker, (current, currentWorkers) => {
        const latest = current.find(a => a.id === assignment.id)
        if (!latest || assignmentSnapshot(latest) !== expectedSnapshot || String(latest.trabId) !== String(worker.id) || String(latest.mantId) !== String(project.id)) throw new Error('La asignación cambió. Actualiza la vista y vuelve a revisar antes de quitarla.')
        const nextRows = current.filter(a => a.id !== assignment.id), remains = nextRows.some(a => String(a.trabId) === String(worker.id) && assignmentIsOperational(a))
        return { assignments: nextRows, workers: currentWorkers.map(w => w.id === worker.id ? { ...w, disponibilidad: remains ? 'asignado' : 'disponible' } : w) }
      }, `Retiro de ${worker.nombre} de ${project.nombre}`, `${worker.nombre} fue retirada de la gestión de esta orden.`, { rethrow: true }),
    })
  }
  function saveFollow(event) { event.preventDefault(); if (readOnly) return; if (!follow.owner.trim() || !follow.note.trim()) { setError('Indica responsable y resultado del seguimiento.'); return } const { worker, assignment } = followUp; persist(worker, (current, currentWorkers) => ({ assignments: current.map(a => a.id === assignment.id ? { ...a, recruitmentOwner: follow.owner.trim(), recruitmentNextDate: follow.nextDate, recruitmentUpdatedAt: new Date().toISOString(), recruitmentFollowUps: [{ id: `rf_${Date.now()}`, date: localDate(), owner: follow.owner.trim(), nextDate: follow.nextDate, note: follow.note.trim() }, ...rows(a.recruitmentFollowUps)] } : a), workers: currentWorkers }), `Seguimiento de ${worker.nombre} en ${project.nombre}`, 'Seguimiento guardado.'); setFollowUp(null) }
  function exportView() { if (project) csv(`gestion_trabajadores_${String(project.nombre || 'proyecto').replaceAll(/[^a-z0-9]+/gi, '_')}.csv`, [['Orden de servicio', 'Cliente', 'Persona', 'RUT', 'Cargo', 'Especialidad', 'Etapa', 'Habilitación', 'Pendientes', 'Responsable', 'Próximo seguimiento'], ...roster.map(({ worker, assignment, current, check }) => [project.nombre, client?.nombre || '', worker.nombre, worker.rut, worker.cargo, worker.especialidad, label(current), check.label, check.issues.join(' | '), assignment?.recruitmentOwner || '', assignment?.recruitmentNextDate || ''])]) }

  return <div className="nk-control-workspace nk-staffing-workspace">
    <header className="nk-control-workspace-header"><div><h1>Gestión de trabajadores</h1><p>Organiza la dotación por orden de servicio: identifica brechas, contacta candidatos, valida antecedentes y sigue cada contratación hasta la acreditación.</p></div><div className="nk-actions"><ActionButton disabledReason="Selecciona un proyecto para exportar la vista." className="nk-button nk-button-secondary" type="button" onClick={exportView} disabled={!project}><IconDownload size={15}/>Exportar vista</ActionButton><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" type="button" onClick={() => { load(); evidence.retry() }} disabled={loading}><IconRefresh size={15}/>Actualizar</ActionButton></div></header>
    {(error || notice) && <div ref={feedbackRef} role={error ? "alert" : "status"} tabIndex={error ? -1 : undefined} className={`nk-control-feedback ${error ? 'error' : 'ok'}`}><span>{error || notice}</span><button className="nk-icon-button" type="button" onClick={() => { setError(''); setNotice('') }} aria-label="Cerrar mensaje"><IconX size={15}/></button></div>}
    <section className="nk-card nk-staffing-context"><p className="nk-control-note"><strong>Ruta recomendada:</strong> selecciona la orden de servicio, revisa cargos y brechas, contacta personas disponibles, valida antecedentes, gestiona contrato y completa la acreditación.</p><div className="nk-control-toolbar"><div className="nk-field"><label className="nk-label">Orden de servicio</label><select data-readonly-consultation aria-label="Seleccionar orden de servicio — Gestion Personal Proyecto" className="nk-select" value={projectId} onChange={e => setParams({ proyecto: e.target.value })}><option value="">Seleccionar orden de servicio</option>{projects.map(item => <option key={item.id} value={item.id}>{item.codigo ? `${item.codigo} · ` : ''}{item.nombre}</option>)}</select></div><label className="nk-search"><IconSearch size={16}/><input aria-label="Buscar persona, RUT, cargo o especialidad" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar persona, RUT, cargo o especialidad"/></label><div className="nk-field"><label className="nk-label">Especialidad</label><select aria-label="Filtrar por especialidades" className="nk-select" value={specialty} onChange={e => setSpecialty(e.target.value)}><option value="">Todas las especialidades</option>{specialties.map(item => <option key={item}>{item}</option>)}</select></div><div className="nk-field"><label className="nk-label">Etapa</label><select aria-label="Filtrar por etapas" className="nk-select" value={stageFilter} onChange={e => setStageFilter(e.target.value)}><option value="">Todas las etapas</option>{FLOW.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></div><div className="nk-field"><label className="nk-label">Disponibilidad</label><select data-readonly-consultation aria-label="Asignados y libres — Gestion Personal Proyecto" className="nk-select" value={availability} onChange={e => setAvailability(e.target.value)}><option value="todos">Asignados y libres</option><option value="califican">Solo califican</option><option value="libres">Solo libres</option><option value="asignados">Solo asignados</option></select></div></div>{project && <div className="nk-staffing-project-line"><span><strong>{client?.nombre || 'Sin cliente'}</strong> · {contract?.numero || contract?.nombre || 'Sin contrato'}</span><span>{project.nombre}</span></div>}</section>
    {!project ? <div className="nk-empty"><div className="nk-empty-title"><EmptyState title="Todavía no hay órdenes de servicio activas." /></div><p>Crea una orden de servicio para iniciar la gestión de trabajadores por proyecto.</p></div> : <><section className="nk-control-kpis nk-staffing-kpis"><div className="nk-control-kpi"><strong>{required || '—'}</strong><span>Personas requeridas</span></div><div className="nk-control-kpi"><strong>{related.length}</strong><span>En reclutamiento / asignadas</span></div><div className="nk-control-kpi"><strong>{signed}</strong><span>Disponibilidad confirmada</span></div><div className="nk-control-kpi"><strong>{related.filter(a => stage(a) === 'contrato_firmado').length}</strong><span>Contrato firmado</span></div><div className={`nk-control-kpi ${gap ? 'nk-staffing-kpi-alert' : ''}`}><strong>{required ? gap : '—'}</strong><span>Brecha por cubrir</span></div></section>
    <section className="nk-staffing-coverage-layout"><article className="nk-card nk-staffing-coverage-card"><header className="nk-control-list-head"><div><h2>Cobertura por especialidad</h2><p>Compara la dotación requerida con el avance real de contratación de esta orden.</p>{coverageOverflow && <p id="staffing-coverage-scroll-hint">Desplázate horizontalmente para ver todas las columnas.</p>}</div></header><div ref={coverageTableRef} className="nk-table-wrapper nk-staffing-scroll-region" role="region" aria-label="Cobertura por especialidad" aria-describedby={coverageOverflow ? "staffing-coverage-scroll-hint" : undefined} tabIndex={coverageOverflow ? 0 : undefined}><table className="nk-table nk-staffing-coverage-table"><caption className="nk-visually-hidden">Gestión de personal por proyecto</caption><thead><tr><th scope="col">Especialidad</th><th scope="col">Requeridas</th><th scope="col">Reclutamiento</th><th scope="col">Confirmadas</th><th scope="col">Contrato enviado</th><th scope="col">Firmado</th><th scope="col">Acreditación</th><th scope="col">Brecha</th></tr></thead><tbody>{coverage.length ? coverage.map(row => <tr key={row.specialty}><th scope="row">{row.specialty}</th><td>{row.required || '—'}</td><td>{row.recruiting}</td><td>{row.confirmed}</td><td>{row.contractSent}</td><td>{row.signed}</td><td>{row.accredited}</td><td><span className={`nk-badge ${row.gap ? 'nk-badge-warn' : 'nk-badge-ok'}`}>{row.required ? row.gap : '—'}</span></td></tr>) : <tr><td colSpan="8"><EmptyState title="Todavía no hay especialidades requeridas para esta orden." /></td></tr>}</tbody></table></div></article><article className="nk-card nk-staffing-flow-card"><header className="nk-control-list-head"><div><h2>Flujo de contratación</h2><p>Personas que alcanzaron cada etapa de esta orden de servicio.</p></div></header><div className="nk-control-service-stats">{FLOW.map(([id, name]) => <div key={id} className="nk-control-stat"><strong>{related.filter(a => stage(a) === id).length}</strong><span>{name}</span></div>)}</div></article></section>
    <section className="nk-card nk-staffing-roster-card"><header className="nk-control-list-head nk-staffing-roster-head"><div><h2>Candidatos y personas disponibles</h2><p className="nk-staffing-roster-count">{roster.length} persona{roster.length === 1 ? '' : 's'} visible{roster.length === 1 ? '' : 's'} para gestión.</p>{rosterOverflow && <p id="staffing-scroll-hint">Desplázate horizontalmente para ver todas las columnas y acciones.</p>}</div></header>{loading ? <div className="nk-empty"><p>Cargando personas…</p></div> : !roster.length ? <div className="nk-empty"><div className="nk-empty-title"><EmptyState title="No hay resultados para estos criterios." filtered description="Ajusta la búsqueda o limpia los filtros para ver más resultados." /></div><p>Revisa la especialidad, disponibilidad o etapa seleccionada.</p></div> : <div ref={rosterTableRef} className="nk-table-wrapper nk-staffing-scroll-region" role="region" aria-label="Candidatos y personas disponibles" aria-describedby={rosterOverflow ? "staffing-scroll-hint" : undefined} tabIndex={rosterOverflow ? 0 : undefined}><table className="nk-table nk-staffing-table"><caption className="nk-visually-hidden">Gestión de personal por proyecto — tabla 2</caption><thead><tr><th scope="col">Persona</th><th scope="col">Cargo / especialidad</th><th scope="col">Compatibilidad</th><th scope="col">Etapa</th><th scope="col">Habilitación</th><th scope="col">Brechas</th><th scope="col">Seguimiento</th><th scope="col">Acciones</th></tr></thead><tbody>{roster.map(({ worker, assignment, current, check, elsewhere, restricted }) => { const last = rows(assignment?.recruitmentFollowUps)[0], compatible = check.ready && !elsewhere; return <tr key={worker.id}><td><div className="nk-control-person"><strong>{worker.nombre || 'Sin nombre'}</strong><span>{worker.rut || 'Sin RUT'} · {typeFor(worker)}</span></div></td><td><div className="nk-control-person"><strong>{worker.cargo || 'Sin cargo'}</strong><span>{worker.especialidad || 'Sin especialidad'}</span></div></td><td><span className={`nk-badge ${compatible ? 'nk-badge-ok' : 'nk-badge-warn'}`}>{compatible ? 'Compatible' : elsewhere ? 'No disponible' : 'Requiere revisión'}</span></td><td><span className={`nk-badge ${current === 'acreditacion_enviada' ? 'nk-badge-ok' : current ? 'nk-badge-warn' : 'nk-badge-neutral'}`}>{label(current)}</span></td><td><span className={`nk-badge ${check.cls}`}>{check.label}{check.pct === null ? '' : ` · ${check.pct}%`}</span></td><td><span className={`nk-badge ${check.issues.length ? 'nk-badge-warn' : 'nk-badge-ok'}`} title={check.issues.join(' · ')}>{check.indeterminate ? 'Por verificar' : check.issues.length ? `${check.issues.length} pendiente${check.issues.length === 1 ? '' : 's'}` : 'Sin brechas críticas'}</span></td><td>{assignment ? <><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-quiet nk-button-sm" type="button" disabled={saving === worker.id} onClick={() => { setFollowUp({ worker, assignment }); setFollow({ owner: assignment.recruitmentOwner || '', nextDate: assignment.recruitmentNextDate || '', note: '' }) }}>Seguimiento</ActionButton><div className="nk-control-person"><span>{last ? `${last.owner || 'Sin responsable'} · ${last.nextDate || 'sin fecha'}` : 'Sin seguimiento'}</span></div></> : '—'}</td><td><div className="nk-staffing-action-owner">Persona: <strong>{worker.nombre || 'Sin nombre'}</strong></div><div className="nk-actions nk-staffing-actions"><button className="nk-button nk-button-quiet nk-button-sm" type="button" onClick={() => navigate(`/app/trabajadores/${worker.id}`)}>Ficha</button>{!assignment ? <ActionButton disabledReason={readOnly ? READ_ONLY_REASON : "La persona tiene un proceso en curso, una asignación incompatible o una restricción activa."} className="nk-button nk-button-primary nk-button-sm" type="button" disabled={readOnly || Boolean(saving) || elsewhere || restricted} data-readonly-mutation onClick={() => begin(worker)}><IconPlus size={14}/>Iniciar proceso</ActionButton> : <><ActionButton disabledReason={readOnly ? READ_ONLY_REASON : "Completa la información obligatoria y revisa las selecciones de este formulario para continuar."} className="nk-button nk-button-secondary nk-button-sm" type="button" disabled={readOnly || Boolean(saving) || !next(current)} data-readonly-mutation onClick={() => advance(worker, assignment)}>{current === 'reclutamiento' ? <><IconMessageCircle size={14}/>Contactar</> : 'Avanzar'}</ActionButton><ActionButton disabledReason={readOnly ? READ_ONLY_REASON : "Espera mientras se completa la operación en curso."} className="nk-button nk-button-quiet nk-button-sm nk-staffing-remove" type="button" disabled={readOnly || Boolean(saving)} data-readonly-mutation onClick={() => remove(worker, assignment)}>Quitar</ActionButton></>}</div></td></tr> })}</tbody></table></div>}</section></>}
    <ConfirmDialog {...confirmation.dialogProps}/>
    {followUp && <div className="nk-dialog-backdrop" onMouseDown={() => setFollowUp(null)}><form className="nk-dialog" onSubmit={saveFollow} onMouseDown={e => e.stopPropagation()}><header className="nk-dialog-header"><div><h2 className="nk-dialog-title">Seguimiento de contratación</h2><p>{followUp.worker.nombre} · {project?.nombre}</p></div><button className="nk-icon-button" type="button" onClick={() => setFollowUp(null)} aria-label="Cerrar"><IconX size={18}/></button></header><div className="nk-dialog-body"><div className="nk-field"><label className="nk-label">Responsable</label><input className="nk-input" required value={follow.owner} onChange={e => setFollow({ ...follow, owner: e.target.value })}/></div><div className="nk-field"><label className="nk-label">Próximo seguimiento</label><input className="nk-input" type="date" value={follow.nextDate} onChange={e => setFollow({ ...follow, nextDate: e.target.value })}/></div><div className="nk-field"><label className="nk-label">Resultado o nota</label><textarea className="nk-input" required rows="4" value={follow.note} onChange={e => setFollow({ ...follow, note: e.target.value })}/></div>{rows(followUp.assignment.recruitmentFollowUps).slice(0, 5).map(item => <p key={item.id} className="nk-control-note"><strong>{item.date || 'Sin fecha'} · {item.owner || 'Sin responsable'}</strong><br/>{item.note}</p>)}</div><footer className="nk-dialog-footer"><button className="nk-button nk-button-secondary" type="button" onClick={() => setFollowUp(null)}>Cancelar</button><ActionButton disabledReason={readOnly ? READ_ONLY_REASON : "Espera mientras se completa la operación en curso."} className="nk-button nk-button-primary" disabled={readOnly || Boolean(saving)} data-readonly-mutation>{saving === followUp.worker.id ? 'Guardando…' : 'Guardar seguimiento'}</ActionButton></footer></form></div>}
  </div>
}
