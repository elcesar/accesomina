import { randomUUID } from 'node:crypto';
import { withTenant } from './db.js';
import { inspectCrossTenantOwnership } from './tenant-erasure-cross-tenant-verifier.js';
import { probeS3Object, sameS3Identity } from './storage-reconciliation-s3-identity.js';

// No automatic cleanup, no transitions to "resolved", no deletion authority.
// Events record the evidence known at that instant; they are not certificates
// that the storage inventory, tenant ownership or concurrent writers are safe.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES = new Set(['pending_upload_intent','external_object_unattributed','registered_file_observed']);
const fail = (status, code) => Object.assign(new Error(code), { status, code });
function validate(actor, tenantId, observation, eventId, reason) {
  if (actor?.role !== 'domian_admin') throw fail(403,'PERMISSION_DENIED');
  if (![tenantId, actor?.userId, eventId, observation?.runId].every(value => UUID.test(value || ''))) {
    throw fail(400,'INVALID_RECONCILIATION_EVENT');
  }
  if (!['s3','local'].includes(observation.provider) ||
      typeof observation.namespace !== 'string' || !observation.namespace ||
      observation.namespace.length > 1024 ||
      typeof observation.key !== 'string' || !observation.key ||
      observation.key.length > 2048 || !TYPES.has(observation.type) ||
      typeof reason !== 'string' || reason.trim().length < 8 ||
      reason.length > 1000) throw fail(400,'INVALID_RECONCILIATION_EVENT');
}
function parameters(tenantId, observation) {
  return [observation.runId, tenantId, observation.provider, observation.namespace,
    observation.key, observation.type];
}
const base = event => ({
  eventId: event.id, eventType: event.event_type,
  classification: event.classification || null, decision: event.decision || null,
  evidenceCode: event.evidence_code, createdAt: event.created_at,
  reviewRequired: true, diagnosticOnly: true, canDelete: false,
  canAuthorizeErasure: false, canClaimStorageComplete: false,
});
function matches(existing, { eventType, actor, reason, observation, tenantId, decision }) {
  return existing.event_type === eventType && existing.actor_id === actor.userId &&
    existing.reason === reason.trim() && existing.tenant_id === tenantId &&
    existing.run_id === observation.runId && existing.storage_provider === observation.provider &&
    existing.storage_namespace === observation.namespace && existing.storage_key === observation.key &&
    existing.observation_type === observation.type &&
    (eventType !== 'decision' || existing.decision === decision);
}

/**
 * Isolated internal administration operation; no customer endpoint.
 * tenantQuery must provide BEGIN/set_config/COMMIT/ROLLBACK on ONE client.
 * globalConnect is optional; absent/failed/unverified => classify unverified.
 */
export function createReconciliationDecisionEngine({
  tenantQuery = withTenant,
  inspectGlobal = inspectCrossTenantOwnership,
  globalConnect,
  probeObject = probeS3Object,
} = {}) {
  async function append({ actor, tenantId, observation, eventId = randomUUID(),
    reason, eventType, decision }) {
    validate(actor,tenantId,observation,eventId,reason);
    if (eventType === 'decision' && !['retain','review_required'].includes(decision)) {
      throw fail(400,'RECONCILIATION_DECISION_NOT_ALLOWED');
    }
    try {
    return await tenantQuery(tenantId, async client => {
      // Match the upload route's advisory-lock identity and transaction scope.
      // This only coordinates code paths using the SAME lock protocol; it is
      // not an S3 fence or proof that every legacy writer participates.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [observation.key]);
      const args = parameters(tenantId,observation);
      // The row lock serializes concurrent classifications/decisions for one
      // observation, including on different application instances.
      const observed = (await client.query(`SELECT run_id
        FROM storage_reconciliation_observations
        WHERE run_id=$1 AND tenant_id=$2 AND storage_provider=$3
          AND storage_namespace=$4 AND storage_key=$5 AND observation_type=$6
        FOR UPDATE`,args)).rows[0];
      if (!observed) throw fail(404,'RECONCILIATION_OBSERVATION_NOT_FOUND');

      const previous = (await client.query(`SELECT *
        FROM storage_reconciliation_events WHERE id=$1`,[eventId])).rows[0];
      if (previous) {
        if (!matches(previous,{eventType,actor,reason,observation,tenantId,decision})) {
          throw fail(409,'RECONCILIATION_EVENT_ID_CONFLICT');
        }
        return {...base(previous), replayed: true};
      }

      // A historical observation without a generation snapshot is never evidence
      // of a stable object. It remains diagnostic-only, as before this change.
      const fence = (await client.query(`SELECT
          snap.observed_generation,
          snap.observed_global_generation,
          observed_global_storage_generation($1,$3,$5) AS current_global_generation,
          snap.s3_identity_status, snap.s3_version_id, snap.s3_etag,
          snap.s3_content_length, snap.s3_last_modified,
          COALESCE(gen.generation,0) AS current_generation
        FROM storage_reconciliation_generation_snapshots snap
        LEFT JOIN storage_object_generations gen
          ON gen.tenant_id=snap.tenant_id
         AND gen.storage_provider=snap.storage_provider
         AND gen.storage_key=snap.storage_key
        WHERE snap.tenant_id=$1 AND snap.run_id=$2
          AND snap.storage_provider=$3 AND snap.storage_namespace=$4
          AND snap.storage_key=$5 AND snap.observation_type=$6`,
        [tenantId,observation.runId,observation.provider,
          observation.namespace,observation.key,observation.type])).rows[0];
      if (fence && String(fence.observed_generation) !== String(fence.current_generation)) {
        throw fail(409,'RECONCILIATION_EVIDENCE_STALE');
      }
      // Existing observations from before 040 intentionally have NULL global
      // evidence. Only new 040 observations detect cross-tenant mutations.
      if (fence?.observed_global_generation != null &&
          String(fence.observed_global_generation) !== String(fence.current_global_generation)) {
        throw fail(409,'RECONCILIATION_GLOBAL_EVIDENCE_STALE');
      }
      // A stored HEAD is not a lock on S3. Check again immediately before the
      // new audit event. Missing permission, missing object, or changed identity
      // invalidates the old evidence. Unverified historic observations remain
      // diagnostic and never gain deletion authority.
      if (observation.provider === 's3' &&
          ['versioned','unversioned'].includes(fence?.s3_identity_status)) {
        let actual;
        try {
          actual = await probeObject({
            provider:observation.provider, namespace:observation.namespace,
            key:observation.key,
          });
        } catch { actual = null; }
        const expected = {
          status:fence.s3_identity_status, versionId:fence.s3_version_id,
          etag:fence.s3_etag, contentLength:Number(fence.s3_content_length),
          lastModified:new Date(fence.s3_last_modified).toISOString(),
        };
        if (!sameS3Identity(expected,actual)) {
          throw fail(409,'RECONCILIATION_S3_IDENTITY_STALE');
        }
      }
      let classification = null, evidenceCode;
      if (eventType === 'classification') {
        classification = 'unverified';
        evidenceCode = 'REFERENCE_COVERAGE_INCOMPLETE';
        // The #535 verifier has privileged read-only visibility across known
        // sources. Only POSITIVE evidence of sharing changes classification.
        // Negative results are never interpreted as exclusive ownership.
        try {
          if (typeof globalConnect === 'function') {
            const inspected = await inspectGlobal({
              connect: globalConnect, targetTenantId: tenantId,
              candidates: [{provider:observation.provider, storageKey:observation.key}],
            });
            if (inspected?.diagnosticOnly === true &&
                inspected?.canDelete === false &&
                inspected?.canAuthorizeErasure === false &&
                inspected?.candidates?.length === 1 &&
                inspected.candidates[0].status === 'shared' &&
                inspected.candidates[0].retain === true &&
                inspected.candidates[0].reasons?.includes('CROSS_TENANT_REFERENCE_EXISTS')) {
              classification = 'shared';
              evidenceCode = 'GLOBAL_REFERENCE_PRESENT';
            }
          }
        } catch { /* fail closed, avoid returning storage and SQL details */ }
        if (classification !== 'shared' && observation.type === 'registered_file_observed') {
          classification = 'known_reference';
          evidenceCode = 'REGISTERED_REFERENCE_OBSERVED';
        }
      } else {
        evidenceCode = decision === 'retain' ? 'MANUAL_RETENTION' : 'INSUFFICIENT_EVIDENCE';
      }

      const inserted = (await client.query(`INSERT INTO storage_reconciliation_events
        (id,tenant_id,run_id,storage_provider,storage_namespace,storage_key,
         observation_type,event_type,classification,decision,evidence_code,actor_id,reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        RETURNING *`,[
        eventId,tenantId,observation.runId,observation.provider,observation.namespace,
        observation.key,observation.type,eventType,classification,
        eventType === 'decision' ? decision : null,evidenceCode,actor.userId,reason.trim(),
      ])).rows[0];
      return {...base(inserted), replayed:false};
    });
    } catch (error) {
      // Two different observations may race to insert the same event UUID.
      // PostgreSQL's unique violation must not leak storage or SQL details.
      if (error?.code === '23505' && error?.constraint === 'storage_reconciliation_events_pkey') {
        throw fail(409, 'RECONCILIATION_EVENT_ID_CONFLICT');
      }
      throw error;
    }
  }

  return {
    classify: args => append({...args,eventType:'classification'}),
    decide: args => append({...args,eventType:'decision'}),
  };
}
