import { useOperationalCalendar } from '../services/use-operational-calendar.jsx'
import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { calendarDaysUntil } from '../services/calendar-date.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  IconChevronDown,
  IconChevronUp,
  IconDownload,
  IconFilter,
  IconSearch,
  IconUserCheck,
  IconUserOff,
  IconUsers,
  IconX,
} from '@tabler/icons-react'
import { api } from '../services/api.js'
import { formatRut } from '../services/rut.js'
import { operationalStatus, workerOperationalAssignments, workerSegment } from '../services/worker-segments.js'
import { verifiedWorkerSummary } from '../services/verified-document-status.js'
import { useEvidenceAvailability } from '../services/use-evidence-availability.jsx'
import { helmetCompliance, helmetComplianceBadgeClass } from '../services/helmet-compliance.js'
import { matchesWorkerSearch, workerClientIds, workerListCsv } from '../services/worker-list.js'
import { StatusBadge } from '../components/ui/StatusBadge.jsx'
import { workerSpecialtyLabel } from '../config/worker-catalogs.js'
import '../styles/trabajadores.css'

function acreditacionPct(persona, files) {
  return verifiedWorkerSummary(persona, files).percentage
}

function nextExpiry(persona) {
  const dates = (persona.workerItems || [])
    .map(item => item.vence)
    .filter(value => calendarDaysUntil(value) !== null && calendarDaysUntil(value) >= 0)
    .map(value => new Date(`${value}T12:00:00`))
    .filter(date => !Number.isNaN(date.getTime()))
    .sort((a, b) => a - b)

  return dates[0] || null
}

function formatShortDate(date) {
  if (!date) return ''
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' })
    .format(date)
    .replace('.', '')
}

function qualificationMatches(persona, filter) {
  if (!filter) return true
  if (filter === 'sin_evaluacion') return !persona.calificacion
  if (filter === 'historica') return Boolean(persona.calificacion) && !['insuficiente', 'en_desarrollo', 'suficiente', 'bueno', 'destacado'].includes(String(persona.calificacion))
  return String(persona.calificacion || '') === filter
}

function initials(nombre) {
  if (!nombre) return '?'
  const parts = nombre.trim().split(' ')
  return `${parts[0]?.[0] || ''}${parts[1]?.[0] || ''}`.toUpperCase()
}

function workerProjectIds(persona, asignaciones, proyectos) {
  return workerOperationalAssignments(persona, asignaciones, proyectos)
    .current
    .map(asignacion => asignacion.mantId)
}

function workerContractIds(persona, asignaciones, mantenciones) {
  const projectIds = workerProjectIds(persona, asignaciones, mantenciones)
  return [...new Set(
    projectIds
      .map(projectId => mantenciones.find(project => project.id === projectId)?.contratoId)
      .filter(Boolean)
  )]
}

function AvailabilityBadge({ value, blocked }) {
  if (blocked) return <StatusBadge value="no_habilitado" />
  return <StatusBadge value={value || 'sin_informacion'} />
}

function LinkTypeBadge({ segment }) {
  const labels = {
    planta: ['nk-badge-none', 'Trabajador fijo'],
    esporadico: ['nk-badge-warn', 'Trabajador por proyecto'],
    disponible: ['nk-badge-ok', 'Trabajador disponible'],
    bloqueados: ['nk-badge-error', 'No habilitado'],
  }
  const [className, label] = labels[segment] || labels.disponible
  return <span className={`nk-badge ${className}`}>{label}</span>
}

function ProgressBar({ pct, label, retry, expiry, helmet }) {
  if (pct === null) return <div className="nk-people-compliance">
    <span role="status">{label || 'Verificación pendiente'}</span>
    {label === 'No se pudo verificar' && <button type="button" className="nk-button nk-button-quiet" onClick={event => { event.stopPropagation(); retry() }} onKeyDown={event => event.stopPropagation()}>Reintentar verificación</button>}
    {helmet && <span className={`nk-badge ${helmetComplianceBadgeClass(helmet)}`} title={helmet.detail}>{helmet.label}</span>}
  </div>
  const stateClass = pct >= 85 ? 'is-ok' : pct >= 60 ? 'is-warn' : 'is-error'

  return (
    <div className="nk-people-compliance">
      <div className="nk-people-progress" aria-label={`${pct}% de cumplimiento documental`}>
        <div className="nk-people-progress-track" aria-hidden="true">
          <div
            className={`nk-people-progress-bar ${stateClass}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className={`nk-people-progress-value ${stateClass}`}>{pct}%</span>
      </div>
      {helmet && <span className={`nk-badge ${helmetComplianceBadgeClass(helmet)}`} title={helmet.detail}>{helmet.label}</span>}
      <div className="nk-people-expiry">
        {expiry ? `Próx. vence: ${formatShortDate(expiry)}` : 'Sin vencimientos próximos'}
      </div>
    </div>
  )
}

const TABS = [
  { key: 'planta', label: 'Trabajador fijo', icon: IconUserCheck },
  { key: 'esporadico', label: 'Trabajador por proyecto', icon: IconUsers },
  { key: 'disponible', label: 'Trabajador disponible', icon: IconUserCheck },
  { key: 'bloqueados', label: 'No habilitados', icon: IconUserOff },
]

const TAB_LABELS = {
  planta: 'trabajadores con vínculo fijo',
  esporadico: 'trabajadores vinculados por proyecto',
  disponible: 'trabajadores disponibles',
  bloqueados: 'trabajadores no habilitados',
}

export default function TrabajadoresPage() {
  const operationalCalendar = useOperationalCalendar()
  const navigate = useNavigate()
  const [state, setState] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const loadRequestRef = useRef(0)
  const [tab, setTab] = useState('planta')
  const [search, setSearch] = useState('')
  const [specialty, setSpecialty] = useState('')
  const [availability, setAvailability] = useState('')
  const [clientId, setClientId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [contractId, setContractId] = useState('')
  const [qualification, setQualification] = useState('')
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)
  const [sortCol, setSortCol] = useState('nombre')
  const [sortAsc, setSortAsc] = useState(true)

  const applyLoadedState = useCallback(result => {
    const nextState = result?.state || result
    if (!nextState || typeof nextState !== 'object') return false
    setState(nextState)
    setLoadError(null)
    return true
  }, [])

  const loadState = useCallback(async () => {
    const requestId = ++loadRequestRef.current
    setLoading(true)
    try {
      const result = await api.get('/state')
      if (requestId !== loadRequestRef.current) return
      applyLoadedState(result)
    } catch (error) {
      if (requestId !== loadRequestRef.current) return
      setLoadError(error)
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }, [applyLoadedState])

  useEffect(() => {
    loadState()
    window.addEventListener('focus', loadState)
    return () => window.removeEventListener('focus', loadState)
  }, [loadState])

  useEffect(() => {
    const handleStateRetry = event => {
      // A retry launched by the shared alert is newer than any background refresh.
      loadRequestRef.current += 1
      if (applyLoadedState(event.detail?.result)) setLoading(false)
    }
    window.addEventListener('nexo:state-retry-succeeded', handleStateRetry)
    return () => window.removeEventListener('nexo:state-retry-succeeded', handleStateRetry)
  }, [applyLoadedState])

  const personas = state?.trabajadores || []
  const evidence = useEvidenceAvailability(personas)
  const clientes = state?.minas || []
  const proyectos = state?.mantenciones || []
  const contratos = state?.contratos || []
  const asignaciones = state?.asignaciones || []
  const restrictions = state?.restricted || []

  const specialties = useMemo(() => (
    [...new Set(personas.map(persona => persona.especialidad).filter(Boolean))].sort()
  ), [personas])

  const availableContracts = useMemo(() => (
    contratos.filter(contract => !clientId || contract.minaId === clientId)
  ), [contratos, clientId])

  const availableProjects = useMemo(() => (
    proyectos.filter(project => (
      (!clientId || project.minaId === clientId) &&
      (!contractId || project.contratoId === contractId)
    ))
  ), [proyectos, clientId, contractId])

  useEffect(() => {
    if (contractId && !availableContracts.some(contract => contract.id === contractId)) setContractId('')
  }, [availableContracts, contractId])

  useEffect(() => {
    if (projectId && !availableProjects.some(project => project.id === projectId)) setProjectId('')
  }, [availableProjects, projectId])

  const tabCount = key => {
    return personas.filter(persona => workerSegment(persona, asignaciones, proyectos, restrictions) === key).length
  }

  const getContext = persona => {
    const clientNames = workerClientIds(persona, asignaciones, proyectos)
      .map(id => clientes.find(cliente => String(cliente.id) === id)?.nombre)
      .filter(Boolean)

    const workerProjects = workerProjectIds(persona, asignaciones, proyectos)
    const projectNames = workerProjects
      .map(id => proyectos.find(project => project.id === id)?.nombre)
      .filter(Boolean)

    return {
      clients: clientNames,
      projects: projectNames,
    }
  }

  const filtered = useMemo(() => {
    let list = personas

    list = list.filter(persona => workerSegment(persona, asignaciones, proyectos, restrictions) === tab)

    if (search) list = list.filter(persona => matchesWorkerSearch(persona, search))
    if (specialty) list = list.filter(p => p.especialidad === specialty)
    if (availability) list = list.filter(persona => operationalStatus(persona, asignaciones, restrictions, proyectos) === (availability === 'bloqueado' ? 'restringido' : availability))
    if (clientId) list = list.filter(persona => workerClientIds(persona, asignaciones, proyectos).includes(clientId))
    if (projectId) list = list.filter(p => workerProjectIds(p, asignaciones, proyectos).includes(projectId))
    if (contractId) list = list.filter(p => workerContractIds(p, asignaciones, proyectos).includes(contractId))
    if (qualification) list = list.filter(p => qualificationMatches(p, qualification))

    return [...list].sort((a, b) => {
      let valueA = a[sortCol] ?? ''
      let valueB = b[sortCol] ?? ''
      if (sortCol === 'disponibilidad') {
        valueA = operationalStatus(a, asignaciones, restrictions, proyectos)
        valueB = operationalStatus(b, asignaciones, restrictions, proyectos)
      }
      if (sortCol === 'acreditacion') {
        valueA = acreditacionPct(a, evidence.files)
        valueB = acreditacionPct(b, evidence.files)
        // Unknown values remain last in either ordering; they are not 0%.
        if (valueA === null || valueB === null) return valueA === valueB ? 0 : valueA === null ? 1 : -1
      }
      if (valueA < valueB) return sortAsc ? -1 : 1
      if (valueA > valueB) return sortAsc ? 1 : -1
      return 0
    })
  }, [personas, proyectos, asignaciones, restrictions, tab, search, specialty, availability, clientId, projectId, contractId, qualification, sortCol, sortAsc, evidence.files, operationalCalendar])

  const secondaryFilters = [projectId, contractId, qualification].filter(Boolean).length
  const activeFilters = [search, specialty, availability, clientId, projectId, contractId, qualification].filter(Boolean).length
  const hasSnapshot = state !== null
  const refreshing = loading && hasSnapshot
  const exportDisabled = loading || !hasSnapshot || filtered.length === 0
  const exportDisabledReason = loading
    ? 'Espera mientras se actualiza la lista de personas.'
    : !hasSnapshot
      ? 'La lista de personas aún no está disponible. Reintenta la carga antes de exportar.'
      : personas.length === 0
        ? 'Aún no hay personas registradas para exportar.'
        : 'No hay personas en la vista actual para exportar. Ajusta la búsqueda o los filtros.'

  const toggleSort = col => {
    if (sortCol === col) setSortAsc(value => !value)
    else {
      setSortCol(col)
      setSortAsc(true)
    }
  }

  const clearFilters = () => {
    setSearch('')
    setSpecialty('')
    setAvailability('')
    setClientId('')
    setProjectId('')
    setContractId('')
    setQualification('')
  }

  const exportVisible = () => {
    const typeLabels = { planta: 'Trabajador fijo', esporadico: 'Trabajador por proyecto', disponible: 'Trabajador disponible', bloqueados: 'No habilitado' }
    const availabilityLabels = { disponible: 'Disponible', asignado: 'Asignado', vacaciones: 'Vacaciones', regularizacion: 'Requiere regularización', restringido: 'No habilitado' }
    const records = filtered.map(persona => {
      const context = getContext(persona)
      return {
        nombre: persona.nombre, rut: persona.rut, especialidad: persona.especialidad,
        tipo: typeLabels[workerSegment(persona, asignaciones, proyectos, restrictions)],
        clientes: context.clients.join(' / '), ordenes: context.projects.join(' / '),
        disponibilidad: availabilityLabels[operationalStatus(persona, asignaciones, restrictions, proyectos)],
        cumplimiento: (() => { const result = verifiedWorkerSummary(persona, evidence.files); return result.percentage === null ? result.label : `${result.percentage}%` })(),
      }
    })
    const url = URL.createObjectURL(new Blob([workerListCsv(records)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `nexo-klar-personas-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const SortIcon = ({ col }) => {
    if (sortCol !== col) return <IconChevronDown className="nk-people-sort-muted" size={11} />
    return sortAsc
      ? <IconChevronUp className="nk-people-sort-active" size={11} />
      : <IconChevronDown className="nk-people-sort-active" size={11} />
  }

  if (loading && !state) {
    return (
      <div className="nk-people-loading">
        <div className="nk-people-loading-content">
          <div className="nk-people-spinner" aria-hidden="true" />
          <span>Cargando personas…</span>
        </div>
      </div>
    )
  }

  if (!state && loadError) {
    const status = loadError.status === 500 ? 500 : 503
    const unavailable = status === 500 ? 'No pudimos cargar Personas.' : 'El servicio no está disponible temporalmente.'
    return (
      <section className="nk-module-page">
        <header className="nk-module-header">
          <div>
            <h1>Personas</h1>
            <p>La lista de personas no está disponible temporalmente.</p>
          </div>
        </header>
        <p role="alert">{unavailable} Reintenta cuando el servicio esté disponible.</p>
        <button className="nk-button nk-button-primary" type="button" onClick={loadState} disabled={loading}>
          {loading ? 'Reintentando…' : 'Volver a intentar'}
        </button>
      </section>
    )
  }

  return (
    <div className="nk-people-page">
      <section className="nk-people-header">
        <div className="nk-people-header-row">
          <div>
            <h1 className="nk-people-title">Personas</h1>
            <p className="nk-people-subtitle">
              {filtered.length} {TAB_LABELS[tab]}
              {activeFilters > 0 && ` · ${activeFilters} filtro${activeFilters > 1 ? 's' : ''} activo${activeFilters > 1 ? 's' : ''}`}
            </p>
          </div>
          <div className="nk-actions">
            <ActionButton disabledReason={exportDisabledReason} className="nk-button nk-button-secondary" type="button" onClick={exportVisible} disabled={exportDisabled}>
              <IconDownload size={15} strokeWidth={1.7} /> Exportar
            </ActionButton>
          </div>
        </div>

        <div className="nk-tabs nk-people-tabs" role="tablist" aria-label="Segmentos de personas">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button className={`nk-tab nk-people-tab ${tab === key ? 'active' : ''}`} type="button" role="tab" aria-selected={tab === key} key={key} onClick={() => setTab(key)}>
              <Icon size={14} strokeWidth={1.7} /> {label}
              <span className="nk-people-tab-count">{tabCount(key)}</span>
            </button>
          ))}
        </div>
      </section>

      {refreshing && <p className="nk-people-refreshing" role="status">Actualizando la lista de personas…</p>}

      <section className="nk-people-filters" aria-label="Filtros de personas">
        <div className="nk-search nk-people-search">
          <IconSearch size={14} strokeWidth={1.7} />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Nombre o RUT" aria-label="Buscar persona por nombre o RUT" />
          {search && <button className="nk-people-search-clear" type="button" onClick={() => setSearch('')} aria-label="Limpiar búsqueda"><IconX size={13} /></button>}
        </div>

        <select className={`nk-select nk-people-filter ${specialty ? 'is-active' : ''}`} value={specialty} onChange={event => setSpecialty(event.target.value)} aria-label="Filtrar por especialidad">
          <option value="">Especialidad</option>
          {specialties.map(item => <option key={item} value={item}>{workerSpecialtyLabel(item)}</option>)}
        </select>

        <select className={`nk-select nk-people-filter ${availability ? 'is-active' : ''}`} value={availability} onChange={event => setAvailability(event.target.value)} aria-label="Filtrar por disponibilidad">
          <option value="">Disponibilidad</option>
          <option value="disponible">Disponible</option>
          <option value="asignado">Asignado</option>
          <option value="vacaciones">Vacaciones</option>
          <option value="regularizacion">Requiere regularización</option>
          <option value="bloqueado">No habilitado</option>
        </select>

        <select className={`nk-select nk-people-filter ${clientId ? 'is-active' : ''}`} value={clientId} onChange={event => setClientId(event.target.value)} aria-label="Filtrar por cliente">
          <option value="">Cliente</option>
          {clientes.map(cliente => <option key={cliente.id} value={cliente.id}>{cliente.nombre}</option>)}
        </select>

        <div className="nk-people-more-wrap">
          <button className={`nk-button nk-button-secondary nk-people-more-button ${secondaryFilters ? 'is-active' : ''}`} type="button" aria-expanded={moreFiltersOpen} aria-controls="nk-people-more-filters" onClick={() => setMoreFiltersOpen(value => !value)}>
            <IconFilter size={14} strokeWidth={1.7} />
            Más filtros{secondaryFilters ? ` (${secondaryFilters})` : ''}
            <IconChevronDown className={moreFiltersOpen ? 'is-open' : ''} size={13} strokeWidth={1.7} />
          </button>

          {moreFiltersOpen && (
            <div className="nk-people-more-panel" id="nk-people-more-filters">
              <div className="nk-people-more-grid">
                <label className="nk-field">
                  <span className="nk-label">Orden de servicio</span>
                  <select className="nk-select" value={projectId} onChange={event => setProjectId(event.target.value)}>
                    <option value="">Todas las órdenes de servicio</option>
                    {availableProjects.map(project => <option key={project.id} value={project.id}>{project.nombre}</option>)}
                  </select>
                </label>
                <label className="nk-field">
                  <span className="nk-label">Contrato</span>
                  <select className="nk-select" value={contractId} onChange={event => setContractId(event.target.value)}>
                    <option value="">Todos los contratos</option>
                    {availableContracts.map(contract => <option key={contract.id} value={contract.id}>{contract.nombre}</option>)}
                  </select>
                </label>
                <label className="nk-field">
                  <span className="nk-label">Calificación</span>
                  <select className="nk-select" value={qualification} onChange={event => setQualification(event.target.value)}>
                    <option value="">Todas las calificaciones</option>
                    <option value="sin_evaluacion">Sin evaluación</option>
                    <option value="insuficiente">Insuficiente</option>
                    <option value="en_desarrollo">En desarrollo</option>
                    <option value="suficiente">Suficiente</option>
                    <option value="bueno">Bueno</option>
                    <option value="destacado">Destacado</option>
                    <option value="historica">Calificación histórica</option>
                  </select>
                </label>
              </div>
              <div className="nk-people-more-actions">
                {activeFilters > 0 && <button className="nk-button nk-button-quiet" type="button" onClick={clearFilters}>Limpiar filtros ({activeFilters})</button>}
                <button className="nk-button nk-button-secondary" type="button" onClick={() => setMoreFiltersOpen(false)}>Cerrar</button>
              </div>
            </div>
          )}
        </div>

        {activeFilters > 0 && (
          <button className="nk-button nk-button-quiet nk-people-clear-filters" type="button" onClick={clearFilters}>
            <IconX size={14} strokeWidth={1.7} /> Limpiar ({activeFilters})
          </button>
        )}
      </section>

      <main className="nk-people-content">
        <div className="nk-table-wrapper">
          <table className="nk-table nk-people-table"><caption className="nk-visually-hidden">Personas</caption>
            <thead>
              <tr>
                <th scope="col"><button className="nk-people-sort-button" type="button" onClick={() => toggleSort('nombre')}>Persona <SortIcon col="nombre" /></button></th>
                <th scope="col"><button className="nk-people-sort-button" type="button" onClick={() => toggleSort('especialidad')}>Especialidad <SortIcon col="especialidad" /></button></th>
                <th scope="col">Tipo</th>
                <th scope="col">Contexto operacional</th>
                <th scope="col"><button className="nk-people-sort-button" type="button" onClick={() => toggleSort('disponibilidad')}>Disponibilidad <SortIcon col="disponibilidad" /></button></th>
                <th scope="col"><button className="nk-people-sort-button" type="button" onClick={() => toggleSort('acreditacion')}>Cumplimiento <SortIcon col="acreditacion" /></button></th>
                <th scope="col" aria-label="Acciones" />
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td className="nk-people-empty-cell" colSpan={7}>
                    <div className="nk-empty">
                      <IconUsers className="nk-people-empty-icon" size={32} strokeWidth={1.3} />
                      {personas.length === 0 ? <>
                        <EmptyState objectLabel="personas registradas" description="Usa + Persona en el encabezado para crear la primera." />
                        
                      </> : activeFilters > 0 ? <>
                        <EmptyState filtered onAction={clearFilters} actionLabel="Limpiar filtros" />
                        
                      </> : <>
                        <EmptyState title={`Todavía no hay personas en ${TAB_LABELS[tab]}.`} description="Cambia de vista para revisar personas registradas en otros segmentos." />
                        
                      </>}
                    </div>
                  </td>
                </tr>
              ) : filtered.map(persona => {
                const segment = workerSegment(persona, asignaciones, proyectos, restrictions)
                const verified = verifiedWorkerSummary(persona, evidence.files)
                const pct = verified.percentage
                const helmet = helmetCompliance(persona,state)
                const expiry = nextExpiry(persona)
                const context = getContext(persona)
                const primaryClient = context.clients[0]
                const primaryProject = context.projects[0]
                const extraContext = Math.max(context.clients.length, context.projects.length) - 1

                return (
                  <tr className="nk-people-row" key={persona.id} tabIndex={0} onClick={() => navigate(`/app/trabajadores/${persona.id}`)} onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      navigate(`/app/trabajadores/${persona.id}`)
                    }
                  }}>
                    <td>
                      <div className="nk-people-person">
                        <div className="nk-people-avatar" aria-hidden="true">{initials(persona.nombre)}</div>
                        <div>
                          <div className="nk-people-name">{persona.nombre || 'Sin nombre'}</div>
                          <div className="nk-people-rut">{persona.rut ? formatRut(persona.rut) : 'Sin RUT'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="nk-people-cell-muted">{workerSpecialtyLabel(persona.especialidad) || '—'}</td>
                    <td><LinkTypeBadge segment={segment} /></td>
                    <td>
                      <div className="nk-people-context-primary">{primaryClient || '—'}</div>
                      {primaryProject && <div className="nk-people-muted">{primaryProject}{extraContext > 0 ? ` · +${extraContext} más` : ''}</div>}
                    </td>
                    <td><AvailabilityBadge value={operationalStatus(persona, asignaciones, restrictions, proyectos)} blocked={segment === 'bloqueados'} /></td>
                    <td><ProgressBar pct={pct} label={verified.label} retry={evidence.retry} expiry={expiry} helmet={helmet} /></td>
                    <td onClick={event => event.stopPropagation()}>
                      <button className="nk-button nk-button-quiet" type="button" onClick={() => navigate(`/app/trabajadores/${persona.id}`)}>Ficha</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  )
}
