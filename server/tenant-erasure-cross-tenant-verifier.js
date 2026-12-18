/**
 * #535 — privileged, read-only cross-tenant reference inspection.
 *
 * NOT an erasure authorization gate. This diagnostic deliberately fails closed:
 * even an apparently exclusive object cannot be deleted on its evidence alone.
 * Only a dedicated, audited database connection with global row visibility may
 * execute it. Never expose this API through a tenant HTTP route.
 */
const SOURCES = Object.freeze([
  { table: 'file_objects', key: 'storage_key', provider: 'storage_provider' },
  { table: 'worker_documents', key: 's3_key', provider: null },
  { table: 'occupational_exams', key: 's3_key', provider: null },
  { table: 'courses', key: 's3_key', provider: null },
  { table: 'worker_items', key: 's3_key', provider: null },
  { table: 'digital_signatures', key: 's3_key', provider: null },
  { table: 'file_upload_intents', key: 'storage_key', provider: 'storage_provider' },
]);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const MAX_ITEMS = 100;
const BASE = Object.freeze({
  diagnosticOnly: true,
  canDelete: false,
  canAuthorizeErasure: false,
  inventoryComplete: false,
  requiresReconciliation: true,
});

function invalid(reason) { return { ...BASE, status: 'unverified', reasons: [reason], candidates: [] }; }
function pair(item) {
  return item && ['s3', 'local'].includes(item.provider) &&
    typeof item.storageKey === 'string' && item.storageKey.length > 0 &&
    item.storageKey.length <= 2048;
}

/** queryClient must be a NEW dedicated connection; no tenant-scoped transaction. */
export async function inspectCrossTenantOwnership({
  connect, targetTenantId, candidates,
} = {}) {
  if (!UUID.test(targetTenantId || '') || !Array.isArray(candidates) ||
      candidates.length === 0 || candidates.length > MAX_ITEMS || !candidates.every(pair)) {
    return invalid('INVALID_INSPECTION_INPUT');
  }
  if (typeof connect !== 'function') return invalid('DEDICATED_CONNECTION_REQUIRED');
  let client;
  let transaction = false;
  try {
    client = await connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') {
      return invalid('DEDICATED_CONNECTION_REQUIRED');
    }
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transaction = true;
    // A tenant-scoped role and a table owner with FORCE RLS cannot see other
    // tenants. Merely supplying an app.current_tenant_id does not elevate it.
    const roleResult = await client.query(`SELECT current_user AS current_role,
      r.rolsuper AS is_superuser, r.rolbypassrls AS bypass_rls,
      current_setting('transaction_read_only') AS read_only
      FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`);
    const role = roleResult.rows?.[0];
    if (!role || role.read_only !== 'on' ||
        (role.bypass_rls !== true && role.is_superuser !== true)) {
      return invalid('GLOBAL_RLS_VISIBILITY_NOT_PROVEN');
    }
    // Explicitly refuse unknown schema versions: never use a missing table as
    // evidence that no other company refers to an object.
    const required = SOURCES.flatMap(s => [
      [s.table, 'tenant_id'], [s.table, s.key],
      ...(s.provider ? [[s.table, s.provider]] : []),
    ]);
    const schemaResult = await client.query(`SELECT c.relname AS table_name, a.attname AS column_name
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
        AND a.attnum>0 AND NOT a.attisdropped
        AND c.relname=ANY($1::text[])`,
      [SOURCES.map(s => s.table)]);
    const found = new Set((schemaResult.rows || []).map(r => `${r.table_name}.${r.column_name}`));
    if (required.some(([table, column]) => !found.has(`${table}.${column}`))) {
      return invalid('REFERENCE_SCHEMA_INCOMPLETE');
    }
    const results = [];
    for (const item of candidates) {
      let crossTenant = false, withinTarget = false;
      for (const s of SOURCES) {
        // Whitelisted identifiers only, never interpolated caller-controlled.
        // For legacy S3 references without bucket identity, matching the key
        // across buckets errs toward retention instead of false exclusivity.
        const providerCondition = s.provider ? `AND ${s.provider}=$3` : "AND $3='s3'";
        const result = await client.query(`SELECT
          EXISTS(SELECT 1 FROM public.${s.table}
            WHERE ${s.key}=$1 AND tenant_id<>$2::uuid ${providerCondition}) AS foreign_reference,
          EXISTS(SELECT 1 FROM public.${s.table}
            WHERE ${s.key}=$1 AND tenant_id=$2::uuid ${providerCondition}) AS target_reference`,
          [item.storageKey, targetTenantId, item.provider]);
        const row = result.rows?.[0];
        if (typeof row?.foreign_reference !== 'boolean' ||
            typeof row.target_reference !== 'boolean') return invalid('REFERENCE_QUERY_INVALID');
        crossTenant ||= row.foreign_reference;
        withinTarget ||= row.target_reference;
      }
      // Do not reveal keys, tenant IDs, table names or object locations.
      results.push({
        index: results.length,
        status: crossTenant ? 'shared' : 'unverified',
        retain: true,
        reasons: crossTenant ? ['CROSS_TENANT_REFERENCE_EXISTS'] :
          [withinTarget ? 'GLOBAL_SOURCE_COVERAGE_INCOMPLETE' : 'NO_PROVEN_REFERENCE'],
      });
    }
    return { ...BASE, status: 'incomplete', reasons: [
      'GLOBAL_SOURCE_COVERAGE_INCOMPLETE',
      'CONCURRENT_WRITERS_UNVERIFIED',
      'STORAGE_INVENTORY_UNVERIFIED',
    ], candidates: results };
  } catch {
    return invalid('CROSS_TENANT_INSPECTION_FAILED');
  } finally {
    if (client) {
      if (transaction) await client.query('ROLLBACK').catch(() => {});
      await client.release();
    }
  }
}
