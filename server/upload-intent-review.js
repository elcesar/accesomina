import { withTenant } from './db.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * Read-only, tenant-scoped inspection of pending upload intents.
 *
 * This is NOT a reconciler: a pending intent may represent a remote write that
 * is still running, and an empty result cannot rule out older unrecorded files.
 * It must never mutate a record, read or delete an object, or claim erasure is
 * complete. Object keys and storage locations are intentionally not returned.
 */
export function createUploadIntentReview({ tenantQuery = withTenant } = {}) {
  return async function listPendingUploadIntents({ actor, tenantId, cursor, limit } = {}) {
    if (actor?.role !== 'domian_admin') {
      throw error(403, 'PERMISSION_DENIED', 'No tienes permiso para revisar estas cargas.');
    }
    if (typeof tenantId !== 'string' || !uuid.test(tenantId)) {
      throw error(400, 'INVALID_TENANT_ID', 'Selecciona una empresa válida.');
    }
    if (cursor !== undefined && (typeof cursor !== 'string' || !uuid.test(cursor))) {
      throw error(400, 'INVALID_UPLOAD_INTENT_CURSOR', 'El marcador de página no es válido.');
    }
    const validLimitType = limit === undefined || typeof limit === 'number' || (typeof limit === 'string' && /^\d+$/.test(limit));
    const size = limit === undefined ? 50 : Number(limit);
    if (!validLimitType || !Number.isInteger(size) || size < 1 || size > 100) {
      throw error(400, 'INVALID_UPLOAD_INTENT_LIMIT', 'El tamaño de página debe estar entre 1 y 100.');
    }

    const result = await tenantQuery(tenantId, client => client.query(`
      WITH cursor_position AS (
        SELECT created_at, id FROM file_upload_intents
        WHERE tenant_id=$1 AND state='pending' AND id=$2::uuid
      )
      SELECT page.id, page.storage_provider, page.created_at, page.updated_at,
             ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM cursor_position)) AS cursor_valid
      FROM (VALUES (1)) AS marker(value)
      LEFT JOIN LATERAL (
        SELECT id, storage_provider, created_at, updated_at
        FROM file_upload_intents
        WHERE tenant_id=$1 AND state='pending'
          AND ($2::uuid IS NULL OR (created_at, id) < (SELECT created_at, id FROM cursor_position))
        ORDER BY created_at DESC, id DESC
        LIMIT $3
      ) AS page ON true
      ORDER BY page.created_at DESC NULLS LAST, page.id DESC NULLS LAST`, [tenantId, cursor ?? null, size + 1]));
    if (!result.rows.length || typeof result.rows[0].cursor_valid !== 'boolean') {
      throw error(503, 'UPLOAD_INTENT_REVIEW_UNAVAILABLE', 'No fue posible revisar los intentos pendientes.');
    }
    if (!result.rows[0].cursor_valid) {
      throw error(400, 'INVALID_UPLOAD_INTENT_CURSOR', 'El marcador de página ya no está disponible.');
    }
    const rows = result.rows.filter(row => row.id !== null);
    const hasMore = rows.length > size;
    const items = rows.slice(0, size).map(row => ({
      id: row.id,
      provider: row.storage_provider,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
    return {
      items,
      nextCursor: hasMore ? items.at(-1).id : null,
      hasMore,
      inventoryComplete: false,
      requiresReview: true,
      message: 'Esta lista cubre solo intentos registrados. No confirma el estado del almacenamiento ni autoriza a eliminar archivos.',
    };
  };
}

export const listPendingUploadIntents = createUploadIntentReview();
