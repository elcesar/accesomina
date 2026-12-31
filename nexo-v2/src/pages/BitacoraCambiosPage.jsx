import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { IconRefresh } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { auditEventLabel, auditEventEntity, auditEventDetail } from '../services/audit-event-labels.js'
import '../styles/audit-log.css'

const PAGE_SIZE = 200

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('es-CL', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date)
}

export default function BitacoraCambiosPage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)

  const loadAudit = useCallback(async (append = false) => {
    setLoading(true)
    setError('')
    try {
      const offset = append ? rows.length : 0
      const data = await api.get(`/audit?limit=${PAGE_SIZE}&offset=${offset}`)
      const next = Array.isArray(data) ? data : []
      setRows(current => append ? [...current, ...next] : next)
      setHasMore(next.length === PAGE_SIZE)
    } catch (err) {
      setError(err?.message || 'No fue posible cargar la bitácora.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadAudit() }, [])

  const total = rows.length
  const users = useMemo(() => new Set(rows.map(row => row.user_email || row.user_name).filter(Boolean)).size, [rows])

  return (
    <section className="nk-module-page nk-audit-page">
      <header className="nk-module-header">
        <div>
          <h1>Bitácora de cambios</h1>
          <p>Quién cambió qué, cuándo y dentro de la empresa actual.</p>
        </div>
        <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" onClick={loadAudit} disabled={loading}>
          <IconRefresh size={16}/>{loading ? 'Actualizando…' : 'Actualizar'}
        </ActionButton>
      </header>

      {error && <p className="nk-form-message">{error}</p>}

      <section className="nk-module-card nk-audit-card">
        <header className="nk-audit-card-head">
          <div>
            <h2>Eventos de seguridad y operación</h2>
            <p>Los eventos productivos se almacenan en el servidor y no pueden editarse ni eliminarse.</p>
          </div>
          <div className="nk-audit-meta">
            <span>{total} eventos</span>
            <span>{users} usuarios</span>
          </div>
        </header>

        <div className="nk-audit-table-wrap">
          <table className="nk-audit-table"><caption className="nk-visually-hidden">Bitácora de cambios</caption>
            <thead>
              <tr>
                <th scope="col">Fecha y hora</th>
                <th scope="col">Usuario</th>
                <th scope="col">Evento</th>
                <th scope="col">Entidad</th>
                <th scope="col">Detalle</th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 ? (
                <tr><td colSpan="5" className="nk-audit-empty">Cargando eventos…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan="5" className="nk-audit-empty"><EmptyState title="Todavía no hay eventos registrados." /></td></tr>
              ) : rows.map(row => (
                <tr key={row.id}>
                  <td>{formatDate(row.created_at)}</td>
                  <td>
                    <strong>{row.user_name || row.user_email || 'Sistema'}</strong>
                    {row.user_name && row.user_email && <small>{row.user_email}</small>}
                  </td>
                  <td><span className="nk-audit-action">{auditEventLabel(row)}</span></td>
                  <td>
                    <strong>{auditEventEntity(row)}</strong>
                    {/* Los identificadores internos permanecen en el registro y la API; no son una descripción para usuarios. */}
                  </td>
                  <td>{auditEventDetail(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && hasMore && <footer className="nk-audit-card-footer"><button className="nk-button nk-button-secondary" type="button" onClick={() => loadAudit(true)}>Cargar más eventos</button></footer>}
      </section>
    </section>
  )
}
