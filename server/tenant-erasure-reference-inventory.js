import crypto from 'node:crypto';

// Diagnostic only. PostgreSQL catalog visibility, even when every query
// succeeds, cannot establish that other tenants, JSON values, external writers,
// or in-flight object-store operations have been exhaustively accounted for.
// This module never returns authority to delete, and it is not used by the
// erasure service or its routes.
const RELATIONS = `SELECT n.nspname AS schema_name, c.relname AS relation_name,
    c.relkind AS relation_kind, c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced,
    pg_catalog.has_schema_privilege(n.oid, 'USAGE') AS schema_usage,
    pg_catalog.has_table_privilege(c.oid, 'SELECT') AS table_select
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  ORDER BY n.nspname, c.relname LIMIT 5001`;

const COLUMNS = `SELECT n.nspname AS schema_name, c.relname AS relation_name,
    c.relkind AS relation_kind, a.attname AS column_name,
    pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
    a.attnotnull AS not_null, c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced,
    pg_catalog.has_schema_privilege(n.oid, 'USAGE') AS schema_usage,
    pg_catalog.has_table_privilege(c.oid, 'SELECT') AS table_select
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY n.nspname, c.relname, a.attnum LIMIT 5001`;

const FOREIGN_KEYS = `SELECT n.nspname AS schema_name, c.relname AS relation_name,
    k.conname AS constraint_name, pg_catalog.pg_get_constraintdef(k.oid, true) AS definition
  FROM pg_catalog.pg_constraint k
  JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE k.contype = 'f' AND n.nspname <> 'information_schema'
    AND n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
  ORDER BY n.nspname, c.relname, k.conname LIMIT 5001`;

const MAX_CATALOG_ROWS = 5000;
const MAX_BASELINE_ITEMS = MAX_CATALOG_ROWS * 3;
const relationBooleanFields = ['rls_enabled', 'rls_forced', 'schema_usage', 'table_select'];

const digest = (kind, values) => crypto.createHash('sha256')
  .update(JSON.stringify([kind, ...values])).digest('hex');

function fingerprint(kind, row, fields) {
  if (!row || fields.some(field => row[field] === undefined || row[field] === null)) {
    throw new Error('INVENTORY_METADATA_INCOMPLETE');
  }
  return digest(kind, fields.map(field => row[field]));
}

function validateTypes(rows, stringFields, booleanFields) {
  for (const row of rows) {
    if (!row || stringFields.some(field => typeof row[field] !== 'string' || !row[field]) ||
        booleanFields.some(field => typeof row[field] !== 'boolean')) {
      throw new Error('INVENTORY_METADATA_INCOMPLETE');
    }
  }
}

/**
 * Query catalog metadata only and compare opaque identifiers with an earlier
 * diagnostic snapshot. No tenant rows, storage keys, names, or identifiers are
 * emitted. `baseline` is either absent or a prior `items` array; supplying a
 * baseline does not certify completeness. The caller must not use this output
 * to permit deletion.
 */
export async function inspectErasureReferenceInventory({ query, baseline } = {}) {
  const reasons = ['EXTERNAL_SOURCES_UNVERIFIED', 'GLOBAL_REFERENCE_VISIBILITY_UNVERIFIED',
    'CONCURRENT_WRITERS_UNVERIFIED', 'STORAGE_RESULTS_UNVERIFIED', 'CATALOG_SNAPSHOT_UNVERIFIED',
    'FUNCTIONS_AND_TRIGGERS_UNVERIFIED', 'JSON_CONTENT_UNVERIFIED'];
  const base = { diagnosticOnly: true, canAuthorizeErasure: false, status: 'incomplete' };
  if (typeof query !== 'function') return { ...base, reasons: ['CATALOG_ACCESS_FAILED', ...reasons] };
  if (baseline !== undefined && (!Array.isArray(baseline) || baseline.length > MAX_BASELINE_ITEMS ||
      baseline.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)))) {
    return { ...base, reasons: ['BASELINE_INVALID', ...reasons] };
  }
  try {
    const relations = await query(RELATIONS);
    if (!Array.isArray(relations?.rows) || relations.rows.length === 0) {
      throw new Error('INVENTORY_METADATA_INCOMPLETE');
    }
    if (relations.rows.length > MAX_CATALOG_ROWS) return { ...base, reasons: ['CATALOG_TOO_LARGE', ...reasons] };
    const columns = await query(COLUMNS);
    if (!Array.isArray(columns?.rows)) throw new Error('INVENTORY_METADATA_INCOMPLETE');
    if (columns.rows.length > MAX_CATALOG_ROWS) return { ...base, reasons: ['CATALOG_TOO_LARGE', ...reasons] };
    const foreignKeys = await query(FOREIGN_KEYS);
    if (!Array.isArray(foreignKeys?.rows)) throw new Error('INVENTORY_METADATA_INCOMPLETE');
    if (foreignKeys.rows.length > MAX_CATALOG_ROWS) return { ...base, reasons: ['CATALOG_TOO_LARGE', ...reasons] };
    const relationFields = ['schema_name', 'relation_name', 'relation_kind',
      'rls_enabled', 'rls_forced', 'schema_usage', 'table_select'];
    const columnFields = ['schema_name', 'relation_name', 'relation_kind', 'column_name',
      'data_type', 'not_null', 'rls_enabled', 'rls_forced', 'schema_usage', 'table_select'];
    const foreignKeyFields = ['schema_name', 'relation_name', 'constraint_name', 'definition'];
    validateTypes(relations.rows, ['schema_name', 'relation_name', 'relation_kind'], relationBooleanFields);
    validateTypes(columns.rows, ['schema_name', 'relation_name', 'relation_kind', 'column_name', 'data_type'],
      ['not_null', ...relationBooleanFields]);
    validateTypes(foreignKeys.rows, foreignKeyFields, []);
    const items = [...new Set([
      ...relations.rows.map(row => fingerprint('relation', row, relationFields)),
      ...columns.rows.map(row => fingerprint('column', row, columnFields)),
      ...foreignKeys.rows.map(row => fingerprint('foreign_key', row, foreignKeyFields)),
    ])].sort();
    const current = new Set(items), previous = new Set(baseline || []);
    const added = baseline === undefined ? [] : items.filter(id => !previous.has(id));
    const removed = baseline === undefined ? [] : [...previous].filter(id => !current.has(id)).sort();
    if (baseline === undefined) reasons.unshift('BASELINE_MISSING');
    if (added.length || removed.length) reasons.unshift('CATALOG_CHANGED');
    if (relations.rows.some(row => row.schema_usage !== true || row.table_select !== true)) {
      reasons.unshift('INSUFFICIENT_CATALOG_PRIVILEGES');
    }
    // Some global catalog tables legitimately have no tenant-level RLS. Only
    // flag an observed tenant-owned table; unknown ownership, hidden columns,
    // views and external sources still leave the overall result incomplete.
    const tenantRelations = new Set(columns.rows.filter(row => row.column_name === 'tenant_id')
      .map(row => JSON.stringify([row.schema_name, row.relation_name])));
    if (relations.rows.some(row => ['r', 'p'].includes(row.relation_kind) &&
        tenantRelations.has(JSON.stringify([row.schema_name, row.relation_name])) &&
        (row.rls_enabled !== true || row.rls_forced !== true))) {
      reasons.unshift('TABLE_RLS_NOT_FORCED');
    }
    return { ...base, reasons, items, added, removed };
  } catch {
    // Avoid returning database error text: it may contain identifiers or data.
    return { ...base, reasons: ['CATALOG_ACCESS_FAILED', ...reasons] };
  }
}
