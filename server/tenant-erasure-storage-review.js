/**
 * Non-destructive review of tenant erasure storage evidence.
 *
 * This module is intentionally NOT an authorization or cleanup primitive.
 * No input supplied by a caller can turn an incomplete global inventory,
 * tenant-scoped RLS query, or storage prefix into permission to delete.
 * Production erasure remains blocked separately by TENANT_ERASURE_SAFETY_HOLD.
 *
 * Sources: #205, #535 (#537), #521 (#538), regression fixture #536.
 */
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const cleanCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function reviewTenantStorageEvidence({
  targetTenantId, manifest = [], references = [], historicalOrphans = null,
  inventoryComplete = false, crossTenantVisibilityVerified = false,
  allWritersDrained = false, pendingUploads = null,
} = {}) {
  const reasons = new Set();
  if (!isId(targetTenantId)) reasons.add('INVALID_TARGET');
  if (!Array.isArray(manifest) || !Array.isArray(references)) reasons.add('INVALID_EVIDENCE');
  const entries = Array.isArray(manifest) ? manifest : [];
  const refs = Array.isArray(references) ? references : [];
  if (!inventoryComplete) reasons.add('INVENTORY_INCOMPLETE');
  if (!crossTenantVisibilityVerified) reasons.add('GLOBAL_VISIBILITY_UNVERIFIED');
  if (!allWritersDrained) reasons.add('WRITERS_NOT_DRAINED');
  if (cleanCount(historicalOrphans) === null || historicalOrphans > 0) reasons.add('HISTORICAL_ORPHANS_UNRESOLVED');
  if (cleanCount(pendingUploads) === null || pendingUploads > 0) reasons.add('UPLOADS_UNRESOLVED');

  const candidates = entries.map((entry, index) => {
    const problems = new Set();
    if (!entry || !isId(entry.storageKey) || !['s3', 'local'].includes(entry.provider)) {
      problems.add('INVALID_MANIFEST_ENTRY');
    }
    const matches = refs.filter(ref => ref && ref.storageKey === entry?.storageKey && ref.provider === entry?.provider);
    if (!matches.length) problems.add('NO_PROVEN_REFERENCES');
    if (matches.some(ref => ref.tenantId !== targetTenantId)) problems.add('REFERENCED_BY_OTHER_TENANT');
    if (matches.some(ref => !isId(ref.tenantId))) problems.add('UNKNOWN_REFERENCE_OWNER');
    // The referenced object identifier is never returned to callers.
    return { index, retain: true, reasons: [...problems] };
  });
  if (candidates.some(item => item.reasons.length)) reasons.add('CANDIDATE_OWNERSHIP_UNVERIFIED');

  // Even a complete-looking snapshot cannot certify a concurrently mutable
  // datastore or remote object store. An audited transaction/lease and IAM/S3
  // reconciliation gate must be built and reviewed before a delete API exists.
  reasons.add('GLOBAL_DELETION_AUTHORIZATION_NOT_IMPLEMENTED');
  return {
    diagnosticOnly: true,
    canDelete: false,
    canClaimStorageComplete: false,
    reconciliationRequired: true,
    candidateCount: candidates.length,
    candidates,
    reasons: [...reasons],
  };
}
