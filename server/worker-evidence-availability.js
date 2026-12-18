import path from 'node:path';
import { workerDocumentFileIds } from './worker-document-evidence.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;
const MAX_CONCURRENT = 6;
const list = value => Array.isArray(value) ? value : [];

/**
 * Internal read-side building block, not an authorization endpoint. The caller
 * must authenticate the user, scope workers and files to the same tenant, and
 * supply canRead with the same entity/subscription checks as file download.
 * No availability field is attached to worker records or persisted.
 */
export async function workerEvidenceAvailability({ tenantId, workers, requestedIds, files, canRead, statLocal, headS3, uploadDir, timeoutMs = 5000 }) {
  if (!Array.isArray(requestedIds) || requestedIds.length > MAX_IDS || requestedIds.some(id => typeof id !== 'string' || !UUID.test(id))) {
    throw Object.assign(new Error('Invalid file identifiers'), { status:400, code:'INVALID_EVIDENCE_IDS' });
  }
  const ids = [...new Set(requestedIds.map(id => id.toLowerCase()))];
  const referenced = new Set(list(workers).flatMap(worker => list(worker?.workerItems).flatMap(workerDocumentFileIds)).map(id => id.toLowerCase()));
  const records = new Map(list(files).map(file => [String(file?.id || '').toLowerCase(), file]));
  const checks = new Map();
  const status = {};
  let position = 0;
  async function one(id) {
    const file = records.get(id);
    if (!referenced.has(id) || !file || String(file.tenant_id) !== String(tenantId)) return 'unavailable';
    try { if (!canRead(file)) return 'forbidden'; } catch { return 'forbidden'; }
    if (file.deleted_at || file.malware_status !== 'clean') return 'unavailable';
    const prefix = `tenants/${tenantId}/`;
    const key = String(file.storage_key || '');
    if (!key.startsWith(prefix) || key.split('/').some(part => part === '..' || part === '.')) return 'unavailable';
    const storage = `${file.storage_provider}:${key}`;
    if (!checks.has(storage)) checks.set(storage, (async () => {
      try {
        if (file.storage_provider === 'local') {
          const base = path.resolve(uploadDir);
          const target = path.resolve(base, key);
          if (!target.startsWith(`${base}${path.sep}`)) return 'unavailable';
          const info = await statLocal(target);
          return info.isFile() ? 'available' : 'unavailable';
        }
        if (file.storage_provider === 's3') {
          const controller = new AbortController();
          let timer;
          try {
            await Promise.race([
              headS3(key, {abortSignal:controller.signal}),
              new Promise((_,reject) => { timer=setTimeout(()=>{controller.abort();reject(new Error('STORAGE_CHECK_TIMEOUT'));},timeoutMs); })
            ]);
            return 'available';
          } finally { clearTimeout(timer); }
        }
        return 'error';
      } catch (error) {
        const httpStatus = error?.$metadata?.httpStatusCode;
        if (httpStatus != null) return httpStatus === 404 ? 'unavailable' : 'error';
        if (error?.code === 'ENOENT' || error?.name === 'NotFound' || error?.name === 'NoSuchKey') return 'unavailable';
        return 'error';
      }
    })());
    return checks.get(storage);
  }
  async function consume() {
    while (position < ids.length) { const id = ids[position++]; status[id] = await one(id); }
  }
  await Promise.all(Array.from({length:Math.min(MAX_CONCURRENT, ids.length)}, consume));
  return status;
}
