import { operationalDay } from '../shared/operational-date.js';
import { operationalZoneStatus } from './operational-zone-policy.js';

// The caller must hold the tenant row lock before reading module state. That
// serializes a missing settings row with settings creation and restoration.
export async function assignmentWriteDay(client, tenantId, { importedSettings = null, clock = () => new Date() } = {}) {
  const result = await client.query("SELECT catalogs->>'operationalTimeZone' AS operational_time_zone FROM tenant_settings WHERE tenant_id=$1 FOR SHARE", [tenantId]);
  const zone = operationalZoneStatus(importedSettings ? importedSettings.catalogs : {operationalTimeZone:result.rows[0]?.operational_time_zone}, null).effective;
  return operationalDay(clock(), zone);
}
