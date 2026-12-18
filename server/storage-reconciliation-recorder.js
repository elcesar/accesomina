import { randomUUID } from 'node:crypto';
import { withTenant } from './db.js';
import { probeS3Object } from './storage-reconciliation-s3-identity.js';

// #521: durable, append-only *observation* of unverified storage objects.
// No deletion, finalization, status transition or authorization to erase exists
// in this module. An inventory supplied by a caller is not trusted as complete.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LIMIT = 1000;
const fail = (status, code) => Object.assign(new Error(code), { status, code });
function validItem(item) {
  return item && ['s3', 'local'].includes(item.provider) &&
    typeof item.namespace === 'string' && item.namespace.length > 0 && item.namespace.length <= 1024 &&
    typeof item.key === 'string' && item.key.length > 0 && item.key.length <= 2048;
}
function signature(item) { return JSON.stringify([item.provider, item.namespace, item.key]); }

/**
 * The inventory is a *supplied observation*, not a verified complete scan.
 * Run in a global administrator-only, manually initiated review workflow,
 * never in a tenant API or background auto-cleanup.
 *
 * tenantQuery must start a tenant-scoped transaction; caller must separately
 * prove the scope and origin of any inventory supplied by an external scanner.
 */
export function createStorageReconciliationRecorder({ tenantQuery = withTenant, probeObject = probeS3Object } = {}) {
  return async function record({
    actor, tenantId, runId = randomUUID(), scope = 'intent_review', inventory = [],
  } = {}) {
    if (actor?.role !== 'domian_admin') throw fail(403, 'PERMISSION_DENIED');
    if (!UUID.test(tenantId || '') || !UUID.test(actor?.userId || '') || !UUID.test(runId)) {
      throw fail(400, 'INVALID_RECONCILIATION_ID');
    }
    if (!['intent_review', 'external_inventory_review'].includes(scope) ||
      !Array.isArray(inventory) || inventory.length > LIMIT || inventory.some(item => !validItem(item)) ||
      (scope === 'intent_review' && inventory.length)) {
      throw fail(400, 'INVALID_RECONCILIATION_EVIDENCE');
    }
    const distinct = [...new Map(inventory.map(item => [signature(item), item])).values()];
    const summary = await tenantQuery(tenantId, async client => {
      const inserted = await client.query(`INSERT INTO storage_reconciliation_runs
        (id,tenant_id,requested_by,scan_scope)
        VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [runId, tenantId, actor.userId, scope]);
      if (!inserted.rows.length) {
        const previous = (await client.query(`SELECT id FROM storage_reconciliation_runs
          WHERE id=$1 AND tenant_id=$2 AND requested_by=$3 AND scan_scope=$4`,
        [runId, tenantId, actor.userId, scope])).rows[0];
        if (!previous) throw fail(409, 'RECONCILIATION_RUN_CONFLICT');
        const counts = (await client.query(`SELECT
          count(*) FILTER (WHERE observation_type='pending_upload_intent')::int AS pending,
          count(*) FILTER (WHERE observation_type='external_object_unattributed')::int AS unattributed,
          count(*) FILTER (WHERE observation_type='registered_file_observed')::int AS registered
          FROM storage_reconciliation_observations WHERE run_id=$1 AND tenant_id=$2`,
        [runId, tenantId])).rows[0];
        return { pending: counts.pending, unattributed: counts.unattributed,
          registered: counts.registered, replayed: true };
      }
      const intents = (await client.query(`SELECT storage_provider,storage_namespace,storage_key
        FROM file_upload_intents WHERE tenant_id=$1 AND state='pending'
        ORDER BY created_at,id LIMIT $2`, [tenantId, LIMIT + 1])).rows;
      if (intents.length > LIMIT) throw fail(409, 'RECONCILIATION_INTENT_LIMIT');
      const registered = (await client.query(`SELECT storage_provider,storage_key
        FROM file_objects WHERE tenant_id=$1 AND storage_key IS NOT NULL LIMIT $2`, [tenantId, LIMIT + 1])).rows;
      if (registered.length > LIMIT) throw fail(409, 'RECONCILIATION_REGISTERED_LIMIT');
      const fileRefs = new Set(registered.map(row =>
        JSON.stringify([row.storage_provider, row.storage_key])));
      const observations = [
        ...intents.map(row => ({ provider: row.storage_provider,
          namespace: row.storage_namespace, key: row.storage_key,
          type: 'pending_upload_intent' })),
        ...distinct.map(item => ({ ...item,
          type: fileRefs.has(JSON.stringify([item.provider,item.key])) ?
            'registered_file_observed' : 'external_object_unattributed' })),
      ];
      for (const item of observations) {
        await client.query(`INSERT INTO storage_reconciliation_observations
          (run_id,tenant_id,storage_provider,storage_namespace,storage_key,observation_type)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [runId, tenantId, item.provider, item.namespace, item.key, item.type]);
        // Probe current physical identity while the observation is created.
        // Failure means "unverified", never "object absent" or "safe".
        const physical = item.provider === 's3'
          ? await probeObject(item).catch(() => null) : null;
        const identity = physical && ['versioned','unversioned'].includes(physical.status) &&
          typeof physical.etag === 'string' && physical.etag.length > 0 &&
          Number.isSafeInteger(physical.contentLength) && physical.contentLength >= 0 &&
          typeof physical.lastModified === 'string' &&
          Number.isFinite(Date.parse(physical.lastModified)) &&
          (physical.status !== 'versioned' ||
            (typeof physical.versionId === 'string' && physical.versionId.length > 0))
          ? physical : null;
        // A missing generation row is zero; old runs are never backfilled.
        await client.query(`INSERT INTO storage_reconciliation_generation_snapshots
          (tenant_id,run_id,storage_provider,storage_namespace,storage_key,
           observation_type,observed_generation,s3_identity_status,s3_version_id,
           s3_etag,s3_content_length,s3_last_modified,s3_checked_at,
           observed_global_generation)
          VALUES ($1,$2,$3,$4,$5,$6,
            COALESCE((SELECT generation FROM storage_object_generations
              WHERE tenant_id=$1 AND storage_provider=$3 AND storage_key=$5),0),
            $7,$8,$9,$10,$11,
            CASE WHEN $7='unverified' THEN NULL ELSE now() END,
            observed_global_storage_generation($1,$3,$5))
          ON CONFLICT DO NOTHING`,
        [tenantId,runId,item.provider,item.namespace,item.key,item.type,
          identity?.status ?? 'unverified',identity?.versionId ?? null,
          identity?.etag ?? null,identity?.contentLength ?? null,
          identity?.lastModified ?? null]);
      }
      return { pending: intents.length,
        unattributed: distinct.filter(item => !fileRefs.has(JSON.stringify([item.provider,item.key]))).length,
        registered: distinct.filter(item => fileRefs.has(JSON.stringify([item.provider,item.key]))).length,
        replayed: false };
    });
    // Intentionally omit keys, namespaces, object IDs and raw DB errors.
    return {
      runId, ...summary, status: 'review_required', diagnosticOnly: true,
      storageReconciliationRequired: true, inventoryComplete: false,
      canDelete: false, canClaimStorageComplete: false,
      message: 'Evidencia registrada. Revisión de titularidad y almacenamiento pendiente; no se eliminó ningún objeto.',
    };
  };
}
