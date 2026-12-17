import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../services/api.js'
import { formatUploadReviewDate, isUploadReviewId, readUploadReviewPage, uploadReviewError } from './uploadIntentReviewModel.js'
import '../../styles/admin-clients.css'

const blank = tenantId => ({ tenantId, items: [], nextCursor: null, loading: false, loaded: false, error: '' })

/**
 * Read-only support view. Mount only in global administration and pass
 * enabled={isNexoAdmin}; the server must independently enforce that role.
 */
export default function UploadIntentReview({ tenantId, enabled = false }) {
  const headingId = useId()
  const generation = useRef(0)
  const [view, setView] = useState(() => blank(null))
  const allowed = enabled && isUploadReviewId(tenantId)

  const load = useCallback(async (target, cursor = null) => {
    const sequence = ++generation.current
    setView(previous => ({ ...(previous.tenantId === target && cursor ? previous : blank(target)), tenantId: target, loading: true, error: '' }))
    try {
      const query = `?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const page = readUploadReviewPage(await api.get(`/tenants/${encodeURIComponent(target)}/upload-intents${query}`), cursor)
      if (sequence !== generation.current) return
      setView(previous => {
        if (previous.tenantId !== target) return previous
        const prior = cursor ? previous.items : []
        const ids = new Set(prior.map(item => item.id))
        return { tenantId: target, items: [...prior, ...page.items.filter(item => !ids.has(item.id))], nextCursor: page.nextCursor, loading: false, loaded: true, error: '' }
      })
    } catch (error) {
      if (sequence !== generation.current) return
      setView(previous => previous.tenantId === target ? { ...previous, loading: false, error: uploadReviewError(error) } : previous)
    }
  }, [])

  useEffect(() => {
    if (allowed) load(tenantId)
    else { generation.current++; setView(blank(null)) }
    return () => { generation.current++ }
  }, [allowed, tenantId, load])

  if (!enabled) return null
  if (!isUploadReviewId(tenantId)) return <p>Selecciona una empresa para consultar sus cargas pendientes.</p>
  const active = view.tenantId === tenantId
  const loading = !active || view.loading
  const rows = active ? view.items : []
  const error = active ? view.error : ''

  return <section className="nk-module-card nk-admin-clients-card nk-admin-cleanups" aria-labelledby={headingId} aria-busy={loading}>
    <header className="nk-admin-clients-card-head"><div>
      <h2 id={headingId}>Cargas pendientes de revisión</h2>
      <p>Este listado es parcial: solo incluye intentos registrados para esta empresa. Una lista vacía no confirma que no existan otros archivos o cargas pendientes y no autoriza borrar archivos ni empresas.</p>
    </div></header>
    <div className="nk-admin-cleanups-body">
      {loading && <p role="status">Consultando cargas pendientes…</p>}
      {error && <p className="nk-field-error" role="alert">{error}</p>}
      {active && view.loaded && !loading && !error && !rows.length && <p>No hay cargas pendientes registradas en esta consulta.</p>}
      {!!rows.length && <ul className="nk-admin-cleanup-list">{rows.map(item => <li key={item.id}><div>
        <strong>Carga pendiente de revisión</strong>
        <p>Referencia: <code>{item.id}</code></p>
        <p>Registrada: {formatUploadReviewDate(item.createdAt)}</p>
        <small>Última actualización: {formatUploadReviewDate(item.updatedAt)}</small>
      </div></li>)}</ul>}
      <div className="nk-admin-clients-actions">
        <button type="button" className="nk-button nk-button-secondary" disabled={loading} onClick={() => load(tenantId)}>{error ? 'Reintentar desde el inicio' : 'Actualizar listado'}</button>
        {active && view.nextCursor && !error && <button type="button" className="nk-button nk-button-secondary" disabled={loading} onClick={() => load(tenantId, view.nextCursor)}>Mostrar más cargas</button>}
      </div>
    </div>
  </section>
}
