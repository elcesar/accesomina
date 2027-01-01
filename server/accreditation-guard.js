import { isDeepStrictEqual } from 'node:util';
import { normalizeOperationalTimeZone, operationalDay } from '../shared/operational-date.js';
import { operationalZoneStatus } from './operational-zone-policy.js';
import { staffingAssignmentStage } from '../nexo-v2/src/services/staffing-coverage.js';
import { hasActiveRestriction } from '../nexo-v2/src/services/worker-segments.js';
import { verifiedWorkerSummary } from '../nexo-v2/src/services/verified-document-status.js';
import { workerComplianceRequirements, workerItemMatchesRequirement } from '../nexo-v2/src/services/worker-document-status.js';
import { workerDocumentFileIds } from './worker-document-evidence.js';
import { workerEvidenceAvailability } from './worker-evidence-availability.js';

const rows = value => Array.isArray(value) ? value : [];
const identity = value => String(value ?? '');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dependencies = ['asignaciones', 'trabajadores', 'restricted'];
const denied = (code = 'ACCREDITATION_EVIDENCE_REQUIRED') => Object.assign(new Error('No se puede enviar a acreditación. Revisa los antecedentes, las restricciones y vuelve a intentarlo.'), { status:409, code });

// Detect new entries, stage transitions, and replacement of the person behind an
// already accredited assignment. Old unchanged records remain editable.
export function enteringAccreditation(before, after) {
  const key = a => a?.id != null && identity(a.id) ? `id:${identity(a.id)}` : `legacy:${identity(a?.trabId)}:${identity(a?.mantId)}`;
  const old = new Map(rows(before).map(a => [key(a), a]));
  return rows(after).filter(a => {
    if (staffingAssignmentStage(a) !== 'acreditacion_enviada') return false;
    const previous = old.get(key(a));
    return !previous || staffingAssignmentStage(previous) !== 'acreditacion_enviada' || identity(previous.trabId) !== identity(a.trabId) || identity(previous.mantId) !== identity(a.mantId);
  });
}

// Snapshot logical state in a short transaction, then contact object storage with
// no database locks. The write transaction subsequently checks the snapshot.
export async function prepareAccreditation({ auth, changes, withTenant, assertModuleAccess, assertEntityTypeAccess, assertSubscriptionFileAccess, statLocal, headS3, uploadDir, deadlineMs = 12000, clock = () => new Date() }) {
  if (!Object.hasOwn(changes, 'asignaciones')) return null;
  // Resolve the authenticated tenant's civil day for every request; never a process-global zone.
  const timeZone = normalizeOperationalTimeZone(auth.operationalTimeZone);
  const today = operationalDay(clock(), timeZone);
  const snapshot = await withTenant(auth.tenantId, async client => {
    const states = (await client.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key=ANY($2::text[])', [auth.tenantId, dependencies])).rows;
    const state = Object.fromEntries(states.map(x => [x.module_key, x.data]));
    const versions = Object.fromEntries(dependencies.map(k => [k, Number(states.find(s => s.module_key === k)?.version || 0)]));
    const assignments = changes.asignaciones?.data;
    const transitions = enteringAccreditation(state.asignaciones, assignments);
    if (!transitions.length) return null;
    assertModuleAccess(auth, 'trabajadores');
    const workers = changes.trabajadores?.data ?? state.trabajadores;
    const restrictions = changes.restricted?.data ?? state.restricted;
    const targets = transitions.map(a => rows(workers).find(w => identity(w?.id) === identity(a.trabId)));
    if (targets.some(w => !w)) throw denied();
    if (targets.some(w => w.bloqueado || w.restringido || /bloquead|restringid/.test(String(w.operationalStatus || w.disponibilidad || '').toLowerCase()) || hasActiveRestriction(w, rows(restrictions), today))) throw denied();
    const ids = [...new Set(targets.flatMap(w => rows(w.workerItems).filter(item => workerComplianceRequirements(w).some(requirement => workerItemMatchesRequirement(item,requirement))).flatMap(workerDocumentFileIds)).filter(id => uuid.test(id)).map(id => id.toLowerCase()))];
    if (ids.length > 1000) throw denied('ACCREDITATION_TOO_MANY_EVIDENCES');
    const files = ids.length ? (await client.query('SELECT id,tenant_id,entity_type,storage_provider,storage_key,malware_status,deleted_at FROM file_objects WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [auth.tenantId,ids])).rows : [];
    return { versions, workers, restrictions, assignments, targets, ids, files };
  });
  if (!snapshot) return null;
  // Request-scoped identity/zone from the authenticated tenant, never a process-global setter.
  const statuses = {};
  let expired = false, timer;
  const verify = async () => {
    // Small batches bound background work if the overall deadline expires.
    for (let i=0; i<snapshot.ids.length && !expired; i+=6) Object.assign(statuses, await workerEvidenceAvailability({ tenantId:auth.tenantId, workers:snapshot.targets, requestedIds:snapshot.ids.slice(i,i+6), files:snapshot.files, uploadDir, statLocal, headS3, canRead:file => { assertEntityTypeAccess(auth,file.entity_type); assertSubscriptionFileAccess(auth,file.entity_type); return true; } }));
  };
  try {
    await Promise.race([verify(), new Promise((_, reject) => { timer=setTimeout(() => { expired=true; reject(denied('ACCREDITATION_VERIFICATION_TIMEOUT')); }, deadlineMs); })]);
  } finally { expired=true; clearTimeout(timer); }

  const evaluatedAt = clock();
  for (const worker of snapshot.targets) if (verifiedWorkerSummary(worker,statuses,evaluatedAt,timeZone).checks.some(check => !check.status.ok)) throw denied();
  return { ...snapshot, timeZone, statuses };
}

// Compare all relevant state under row locks, and lock referenced file metadata
// against deletion or malware-state change until the write commits. A storage
// HEAD remains an instant-in-time observation, not a distributed transaction.
export async function assertAccreditationSnapshot(client, tenantId, snapshot, current, clean, versions, clock = () => new Date()) {
  if (!snapshot) return;
  for (const key of dependencies) {
    if (Number(snapshot.versions[key]) !== Number(versions[key] || 0)) throw denied('ACCREDITATION_VERSION_CONFLICT');
  }
  const transitions = value => enteringAccreditation(current.asignaciones,value).map(a => [identity(a.id),identity(a.trabId),identity(a.mantId)]);
  if (!isDeepStrictEqual(transitions(snapshot.assignments), transitions(clean.asignaciones))) throw denied('ACCREDITATION_VERSION_CONFLICT');
  if (!isDeepStrictEqual(rows(snapshot.restrictions),rows(clean.restricted))) throw denied('ACCREDITATION_VERSION_CONFLICT');
  const relevant = w => ({id:w?.id,especialidad:w?.especialidad,workerItems:w?.workerItems,bloqueado:w?.bloqueado,restringido:w?.restringido,operationalStatus:w?.operationalStatus,disponibilidad:w?.disponibilidad});
  for (const worker of snapshot.targets) {
    const saved = rows(clean.trabajadores).find(w => identity(w.id) === identity(worker.id));
    if (!saved || !isDeepStrictEqual(relevant(worker),relevant(saved))) throw denied('ACCREDITATION_VERSION_CONFLICT');
  }
  if (snapshot.ids.length) {
    const files = (await client.query('SELECT id,tenant_id,entity_type,storage_provider,storage_key,malware_status,deleted_at FROM file_objects WHERE tenant_id=$1 AND id=ANY($2::uuid[]) FOR SHARE',[tenantId,snapshot.ids])).rows;
    const canonical = value => rows(value).map(f => ({...f, id:identity(f.id), tenant_id:identity(f.tenant_id), deleted_at:f.deleted_at ? String(f.deleted_at) : null})).sort((a,b)=>a.id.localeCompare(b.id));
    if (!isDeepStrictEqual(canonical(snapshot.files),canonical(files))) throw denied('ACCREDITATION_VERSION_CONFLICT');
  }
  // Recheck the operational zone under a row lock and the civil day after
  // metadata locks; an expiry at midnight between verification and write must not pass.
  const zoneRow = (await client.query("SELECT catalogs->>'operationalTimeZone' AS operational_time_zone FROM tenant_settings WHERE tenant_id=$1 FOR SHARE", [tenantId])).rows[0];
  const effectiveZone = operationalZoneStatus({operationalTimeZone:zoneRow?.operational_time_zone},null).effective;
  if (effectiveZone !== snapshot.timeZone) throw denied('ACCREDITATION_VERSION_CONFLICT');
  const evaluatedAt = clock();
  const today = operationalDay(evaluatedAt, effectiveZone);
  for (const worker of snapshot.targets) {
    if (hasActiveRestriction(worker, rows(clean.restricted), today)) throw denied();
    if (verifiedWorkerSummary(worker,snapshot.statuses,evaluatedAt,effectiveZone).checks.some(check => !check.status.ok)) throw denied();
  }
}
