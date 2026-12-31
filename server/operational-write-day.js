import { normalizeOperationalTimeZone, operationalDay } from '../shared/operational-date.js';

// Read the zone under the same transaction as the assignment write. A missing
// settings row cannot be locked, so fail closed instead of guessing a day.
export async function assignmentWriteDay(client, tenantId, { importedSettings = null, clock = () => new Date() } = {}) {
  const result = await client.query("SELECT catalogs->>'operationalTimeZone' AS operational_time_zone FROM tenant_settings WHERE tenant_id=$1 FOR SHARE", [tenantId]);
  if (result.rows.length !== 1) throw Object.assign(new Error('La configuración de zona de la empresa no está disponible.'), { status: 409, code: 'OPERATIONAL_SETTINGS_UNAVAILABLE' });
  const zone = normalizeOperationalTimeZone(importedSettings ? importedSettings.catalogs?.operationalTimeZone : result.rows[0].operational_time_zone);
  return operationalDay(clock(), zone);
}
