import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { includesSearch } from '../services/search.js'
import { calendarDaysUntil } from '../services/calendar-date.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { IconArrowLeft, IconBuildingFactory2, IconPlus, IconRefresh, IconSearch, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { RutInput } from '../components/ui/RutInput.jsx'
import { isValidRut, REQUIRED_RUT_ERROR, REQUIRED_RUT_INVALID_ERROR } from '../services/rut.js'
import '../styles/terceros-subcontratos.css'
import '../styles/commercial-form-grid.css'

const EMPTY_FORM = {
  razon: '', rut: '', contratoId: '', servicios: '', responsable: '', contacto: '', personal: 0,
  f30: '', f301: '', cotizaciones: '', seguro: '', estado: 'vigente', observaciones: '',
}

function daysUntil(date) { return calendarDaysUntil(date) }

function expiryState(date) {
  const days = daysUntil(date)
  if (days === null) return { label: 'Sin fecha', cls: 'nk-badge-none', alert: true, days: null }
  if (days < 0) return { label: 'Vencido', cls: 'nk-badge-error', alert: true, days }
  if (days <= 30) return { label: 'Por vencer', cls: 'nk-badge-warn', alert: true, days }
  return { label: 'Vigente', cls: 'nk-badge-ok', alert: false, days }
}

function complianceAlertCount(item) {
  return ['f30', 'f301', 'cotizaciones', 'seguro'].filter(key => expiryState(item[key]).alert).length
}

function StatusBadge({ value }) {
  const map = {
    vigente: ['nk-badge-ok', 'Vigente'],
    observado: ['nk-badge-warn', 'Observado'],
    bloqueado: ['nk-badge-error', 'No habilitado'],
  }
  const [cls, label] = map[value] || ['nk-badge-none', value || 'Sin estado']
  return <span className={`nk-badge ${cls}`}>{label}</span>
}

function formatDate(value) {
  if (!value) return 'Sin fecha'
  const [year, month, day] = String(value).split('-')
  return year && month && day ? `${day}/${month}/${String(year).slice(-2)}` : value
}

function ExpiryCell({ label, value }) {
  const state = expiryState(value)
  const detail = state.days === null
    ? 'Pendiente'
    : state.days < 0
      ? `${Math.abs(state.days)} d vencido`
      : state.days === 0
        ? 'Vence hoy'
        : state.days <= 30
          ? `${state.days} d restantes`
          : formatDate(value)

  return (
    <div className={`nk-third-expiry-item ${state.alert ? 'is-alert' : 'is-ok'}`}>
      <span className={`nk-third-expiry-dot ${state.cls}`} aria-hidden="true" />
      <div className="nk-third-expiry-copy">
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
      <span className={`nk-badge ${state.cls}`}>{state.label}</span>
    </div>
  )
}

export default function TercerosSubcontratosPage() {
  const navigate = useNavigate()
  const [response, setResponse] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [contractFilter, setContractFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [rutValidationRequested, setRutValidationRequested] = useState(false)
  const [rutServerError, setRutServerError] = useState('')
  const [nameError, setNameError] = useState('')
  const nameInputRef = useRef(null)
  const newThirdButtonRef = useRef(null)

  async function load() {
    setLoading(true)
    setError('')
    try {
      setResponse(await api.get('/state'))
    } catch (cause) {
      setError(cause.message || 'No fue posible cargar terceros y subcontratos.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const state = response?.state || response || {}
  const moduleVersions = response?.moduleVersions || {}
  const rows = Array.isArray(state.subcontratos) ? state.subcontratos : []
  const contracts = Array.isArray(state.contratos) ? state.contratos : []

  const selected = rows.find(item => String(item.id) === String(selectedId)) || null

  useEffect(() => {
    if (creating) setForm(EMPTY_FORM)
    else if (selected) {
      setForm({
        razon: selected.razon || selected.nombre || '',
        rut: selected.rut || '',
        contratoId: selected.contratoId || '',
        servicios: selected.servicios || selected.servicio || '',
        responsable: selected.responsable || '',
        contacto: selected.contacto || selected.email || selected.telefono || '',
        personal: Number(selected.personal || selected.dotacion || 0),
        f30: selected.f30 || '',
        f301: selected.f301 || '',
        cotizaciones: selected.cotizaciones || '',
        seguro: selected.seguro || '',
        estado: selected.estado || 'vigente',
        observaciones: selected.observaciones || selected.observacion || '',
      })
    }
  }, [creating, selectedId])

  // The editor is below the table: focus brings it into view for both mouse
  // and keyboard users, including when many existing rows are present.
  useEffect(() => { if (creating) nameInputRef.current?.focus() }, [creating])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return rows.filter(item => {
      const matchesText = !term || [item.razon, item.nombre, item.rut, item.responsable, item.servicios, item.servicio]
        .some(value => includesSearch(String(value || ''), term))
      return matchesText && (!contractFilter || String(item.contratoId) === String(contractFilter)) && (!statusFilter || item.estado === statusFilter)
    })
  }, [rows, query, contractFilter, statusFilter])

  const summary = useMemo(() => filtered.reduce((acc, item) => {
    acc.total += 1
    if (!complianceAlertCount(item)) acc.ok += 1
    else acc.alerts += 1
    acc.people += Number(item.personal || item.dotacion || 0)
    return acc
  }, { total: 0, ok: 0, alerts: 0, people: 0 }), [filtered])

  const contractName = id => {
    const item = contracts.find(contract => String(contract.id) === String(id))
    return item?.numero || item?.codigo || item?.nombre || '—'
  }

  function openNew() {
    if (creating) {
      nameInputRef.current?.focus()
      return
    }
    setSelectedId(null)
    setRutValidationRequested(false)
    setRutServerError('')
    setNameError('')
    setError('')
    setCreating(true)
  }

  function openDetail(id) {
    setCreating(false)
    setRutValidationRequested(false)
    setRutServerError('')
    setNameError('')
    setSelectedId(id)
  }

  function closeDetail() {
    setSelectedId(null)
    setCreating(false)
    setRutValidationRequested(false)
    setRutServerError('')
    setNameError('')
    setForm(EMPTY_FORM)
    newThirdButtonRef.current?.focus()
  }

  async function save(event) {
    event?.preventDefault()
    setRutValidationRequested(true)
    setRutServerError('')
    setNameError('')
    if (!form.razon.trim()) {
      setNameError('Ingresa la razón social.')
      nameInputRef.current?.focus()
      return
    }
    if (!isValidRut(form.rut) || saving) return
    setSaving(true)
    setError('')
    try {
      const current = Array.isArray(state.subcontratos) ? state.subcontratos : []
      const record = {
        ...(selected || {}),
        id: selected?.id || `subc_${Date.now()}`,
        razon: form.razon.trim(),
        rut: form.rut.trim(),
        contratoId: form.contratoId || '',
        servicios: form.servicios.trim(),
        responsable: form.responsable.trim(),
        contacto: form.contacto.trim(),
        personal: Number(form.personal) || 0,
        f30: form.f30,
        f301: form.f301,
        cotizaciones: form.cotizaciones,
        seguro: form.seguro,
        estado: form.estado,
        observaciones: form.observaciones.trim(),
      }
      const next = selected
        ? current.map(item => String(item.id) === String(selected.id) ? record : item)
        : [...current, record]

      const result = await api.put('/state/modules', {
        reason: selected ? `Ficha de tercero actualizada: ${record.razon}` : `Nuevo tercero registrado: ${record.razon}`,
        changes: { subcontratos: { version: Number(moduleVersions.subcontratos || 0), data: next } },
      })
      setResponse(currentResponse => ({
        ...(currentResponse || {}),
        state: { ...(currentResponse?.state || state), subcontratos: next },
        moduleVersions: { ...(currentResponse?.moduleVersions || moduleVersions), ...(result?.moduleVersions || {}) },
      }))
      setSelectedId(record.id)
      setCreating(false)
    } catch (cause) {
      if (cause?.code === 'INCOMPLETE_SUBCONTRACTOR_RUT') {
        setRutServerError(REQUIRED_RUT_ERROR)
        return
      }
      if (cause?.code === 'INVALID_SUBCONTRACTOR_RUT') {
        setRutServerError(REQUIRED_RUT_INVALID_ERROR)
        return
      }
      setError(cause.message || 'No fue posible guardar el tercero.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="nk-third-page">
      <header className="nk-third-header">
        <div>
          <h1>Terceros y subcontratos</h1>
          <p>Empresas colaboradoras, contratos asociados, dotación y control laboral/previsional.</p>
        </div>
        <div className="nk-actions">
          <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" type="button" onClick={load} disabled={loading}><IconRefresh size={15} /> Actualizar</ActionButton>
          <button ref={newThirdButtonRef} className="nk-button nk-button-primary" type="button" onClick={openNew}><IconPlus size={15} /> Nuevo tercero</button>
        </div>
      </header>

      {error && !(selected || creating) && <div className="nk-third-feedback error" role="alert"><span>{error}</span><button className="nk-icon-button" type="button" onClick={() => setError('')} aria-label="Cerrar aviso"><IconX size={15} /></button></div>}

      <section className="nk-third-filters nk-card" aria-label="Filtros de terceros">
        <label className="nk-search"><IconSearch size={16} /><input aria-label="Razón social, RUT o servicio" value={query} onChange={event => setQuery(event.target.value)} placeholder="Razón social, RUT o servicio" /></label>
        <select aria-label="Filtrar por contratos" className="nk-select" value={contractFilter} onChange={event => setContractFilter(event.target.value)}>
          <option value="">Todos los contratos</option>
          {contracts.map(contract => <option key={contract.id} value={contract.id}>{contract.numero || contract.codigo || contract.nombre}</option>)}
        </select>
        <select aria-label="Filtrar por estados" className="nk-select" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
          <option value="">Todos los estados</option>
          <option value="vigente">Vigente</option>
          <option value="observado">Observado</option>
          <option value="bloqueado">No habilitado</option>
        </select>
      </section>

      <section className="nk-third-summary" aria-label="Resumen de terceros">
        <article className="nk-third-kpi"><strong>{loading ? '…' : summary.total}</strong><span>Subcontratistas</span></article>
        <article className="nk-third-kpi"><strong>{loading ? '…' : summary.ok}</strong><span>Cumplimiento vigente</span></article>
        <article className="nk-third-kpi"><strong>{loading ? '…' : summary.alerts}</strong><span>Con alertas</span></article>
        <article className="nk-third-kpi"><strong>{loading ? '…' : summary.people}</strong><span>Dotación</span></article>
      </section>

      <section className="nk-card nk-third-table-card">
        {loading ? (
          <div className="nk-empty nk-third-empty"><IconBuildingFactory2 size={30} /><p className="nk-empty-title">Cargando terceros…</p></div>
        ) : filtered.length === 0 ? (
          <div className="nk-empty nk-third-empty"><IconBuildingFactory2 size={30} /><div className="nk-empty-title"><EmptyState title="Todavía no hay terceros." /></div><p className="nk-empty-description">Ajusta los filtros o registra una empresa colaboradora.</p></div>
        ) : (
          <div className="nk-table-wrapper">
            <table className="nk-table"><caption className="nk-visually-hidden">Terceros y subcontratos</caption>
              <thead><tr><th scope="col">Empresa</th><th scope="col">Contrato</th><th scope="col">Servicio</th><th scope="col">Responsable</th><th scope="col">Vencimientos</th><th scope="col">Dotación</th><th scope="col">Estado</th><th scope="col" /></tr></thead>
              <tbody>{filtered.map(item => (
                <tr key={item.id}>
                  <td><button className="nk-third-link nk-third-company" type="button" onClick={() => openDetail(item.id)} aria-label={`Abrir ficha de ${item.razon || item.nombre || 'empresa colaboradora'}`}><strong>{item.razon || item.nombre}</strong><span>{item.rut || 'Sin RUT'}</span></button></td>
                  <td>{item.contratoId ? <button className="nk-third-link" type="button" onClick={() => navigate(`/app/contratos/${encodeURIComponent(item.contratoId)}`)}>{contractName(item.contratoId)}</button> : '—'}</td>
                  <td>{item.servicios || item.servicio || '—'}</td>
                  <td>{item.responsable || '—'}</td>
                  <td>
                    <div className="nk-third-expiry-list">
                      <ExpiryCell label="F30" value={item.f30} />
                      <ExpiryCell label="F30-1" value={item.f301} />
                      <ExpiryCell label="Cotizaciones" value={item.cotizaciones} />
                      <ExpiryCell label="Seguro" value={item.seguro} />
                    </div>
                  </td>
                  <td>{Number(item.personal || item.dotacion || 0)}</td>
                  <td><StatusBadge value={item.estado} /></td>
                  <td />
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {(selected || creating) && (
        <section className="nk-card nk-third-detail">
          <form className="nk-third-detail-form" noValidate onSubmit={save}>
          <div className="nk-third-detail-head">
            <div><button className="nk-third-back" type="button" onClick={closeDetail}><IconArrowLeft size={16} />Volver a terceros y subcontratos</button><p className="nk-third-eyebrow">{creating ? 'Nuevo tercero' : 'Ficha del tercero'}</p><h2>{creating ? 'Registrar tercero' : form.razon || 'Empresa colaboradora'}</h2></div>
            <div className="nk-actions"><ActionButton disabledReason="Completa la información obligatoria y revisa las selecciones de este formulario para continuar." className="nk-button nk-button-primary" type="submit" disabled={saving}>{saving ? 'Guardando…' : creating ? 'Registrar tercero' : 'Guardar cambios'}</ActionButton></div>
          </div>

          {error && <div className="nk-third-feedback error" role="alert"><span>{error}</span><button className="nk-icon-button" type="button" onClick={() => setError('')} aria-label="Cerrar aviso"><IconX size={15} /></button></div>}

          <div className="nk-commercial-form-grid">
            <div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="third-party-name">Razón social</label><input ref={nameInputRef} id="third-party-name" name="razon" className="nk-input" required aria-invalid={Boolean(nameError)} aria-describedby={nameError ? 'third-party-name-error' : undefined} value={form.razon} onChange={e => { setNameError(''); setForm(current => ({ ...current, razon: e.target.value })) }} />{nameError && <p id="third-party-name-error" className="nk-field-error" role="alert">{nameError}</p>}</div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-rut">RUT</label><RutInput id="third-party-rut" name="rut" required validateOnBlur value={form.rut} error={rutServerError || undefined} validationRequested={rutValidationRequested} onChange={value => { setRutServerError(''); setForm(current => ({ ...current, rut: value })) }} /></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-status">Estado</label><select id="third-party-status" name="estado" className="nk-select" value={form.estado} onChange={e => setForm(current => ({ ...current, estado: e.target.value }))}><option value="vigente">Vigente</option><option value="observado">Observado</option><option value="bloqueado">No habilitado</option></select></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-contract">Contrato asociado</label><select id="third-party-contract" name="contratoId" className="nk-select" value={form.contratoId} onChange={e => setForm(current => ({ ...current, contratoId: e.target.value }))}><option value="">Sin contrato</option>{contracts.map(contract => <option key={contract.id} value={contract.id}>{contract.numero || contract.codigo || contract.nombre}</option>)}</select></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-staffing">Dotación</label><input id="third-party-staffing" name="personal" className="nk-input" type="number" min="0" value={form.personal} onChange={e => setForm(current => ({ ...current, personal: e.target.value }))} /></div>
            <div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="third-party-services">Servicios</label><input id="third-party-services" name="servicios" className="nk-input" value={form.servicios} onChange={e => setForm(current => ({ ...current, servicios: e.target.value }))} /></div>
            <div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="third-party-manager">Responsable</label><input id="third-party-manager" name="responsable" className="nk-input" value={form.responsable} onChange={e => setForm(current => ({ ...current, responsable: e.target.value }))} /></div>
            <div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="third-party-contact">Contacto</label><input id="third-party-contact" name="contacto" className="nk-input" value={form.contacto} onChange={e => setForm(current => ({ ...current, contacto: e.target.value }))} /></div>
          </div>

          <div className="nk-third-section-title"><h3>Control laboral y previsional</h3><p>Fechas de vigencia utilizadas para detectar alertas operacionales.</p></div>
          <div className="nk-third-compliance-grid">
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-f30">F30</label><input id="third-party-f30" name="f30" className="nk-input" type="date" value={form.f30} onChange={e => setForm(current => ({ ...current, f30: e.target.value }))} /></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-f301">F30-1</label><input id="third-party-f301" name="f301" className="nk-input" type="date" value={form.f301} onChange={e => setForm(current => ({ ...current, f301: e.target.value }))} /></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-contributions">Cotizaciones</label><input id="third-party-contributions" name="cotizaciones" className="nk-input" type="date" value={form.cotizaciones} onChange={e => setForm(current => ({ ...current, cotizaciones: e.target.value }))} /></div>
            <div className="nk-field"><label className="nk-label" htmlFor="third-party-insurance">Seguro</label><input id="third-party-insurance" name="seguro" className="nk-input" type="date" value={form.seguro} onChange={e => setForm(current => ({ ...current, seguro: e.target.value }))} /></div>
            <div className="nk-field nk-third-compliance-wide"><label className="nk-label" htmlFor="third-party-notes">Observaciones</label><textarea id="third-party-notes" name="observaciones" className="nk-textarea" rows="3" value={form.observaciones} onChange={e => setForm(current => ({ ...current, observaciones: e.target.value }))} /></div>
          </div>
          </form>
        </section>
      )}
    </div>
  )
}
