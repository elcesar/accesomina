const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUploadReviewId = value => typeof value === 'string' && UUID.test(value)

// Deliberately allow-list data: object keys, storage locations, server error
// details and any future sensitive fields must never reach the view state.
export function readUploadReviewPage(data, previousCursor = null) {
  if (!data || !Array.isArray(data.items) || data.items.length > 25 || typeof data.hasMore !== 'boolean') throw new Error('INVALID_UPLOAD_REVIEW_PAGE')
  const items = data.items.map(item => {
    if (!item || !isUploadReviewId(item.id)) throw new Error('INVALID_UPLOAD_REVIEW_PAGE')
    return { id: item.id, createdAt: safeDate(item.createdAt), updatedAt: safeDate(item.updatedAt) }
  })
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('INVALID_UPLOAD_REVIEW_PAGE')
  if (data.hasMore && (!items.length || !isUploadReviewId(data.nextCursor) || data.nextCursor !== items.at(-1).id || data.nextCursor === previousCursor)) throw new Error('INVALID_UPLOAD_REVIEW_PAGE')
  if (!data.hasMore && data.nextCursor != null) throw new Error('INVALID_UPLOAD_REVIEW_PAGE')
  return { items, nextCursor: data.hasMore ? data.nextCursor : null }
}

function safeDate(value) {
  if (typeof value !== 'string' || value.length > 60 || Number.isNaN(Date.parse(value))) return null
  return new Date(value).toISOString()
}

export function formatUploadReviewDate(value) {
  if (!value) return 'Fecha no disponible'
  return new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function uploadReviewError(error) {
  if (error?.status === 403) return 'No tienes permiso para consultar las cargas pendientes.'
  if (error?.code === 'INVALID_UPLOAD_INTENT_CURSOR') return 'El listado cambió mientras lo consultabas. Actualiza para comenzar nuevamente.'
  return 'No fue posible consultar las cargas pendientes. Inténtalo nuevamente.'
}
