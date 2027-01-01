import { DEFAULT_OPERATIONAL_TIME_ZONE } from '../shared/operational-date.js';

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function validOperationalZone(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const zone = value.trim();
  // Recent Intl versions also accept numeric UTC offsets; require a named IANA zone
  // so DST rules and browser/backend interpretation remain consistent.
  if (/^[+-]/.test(zone)) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(); return zone; }
  catch { return null; }
}

// A legacy value is not proof of an explicit confirmation. The confirmation
// must come from server-controlled storage, never from catalogs or a backup.
export function operationalZoneStatus(catalogs, confirmedZone) {
  const configured = validOperationalZone(record(catalogs).operationalTimeZone);
  return { effective: configured || DEFAULT_OPERATIONAL_TIME_ZONE,
    confirmed: !!configured && configured === confirmedZone };
}

function zoneError(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

// Settings and backups may replace other catalog values, but neither may
// change a zone without the distinct, validated confirmation action.
export function planOperationalZoneUpdate({ currentCatalogs, incomingCatalogs, explicitConfirmation = false, restore = false }) {
  const current = record(currentCatalogs), incoming = { ...record(incomingCatalogs) };
  const currentStatus = operationalZoneStatus(current, null);
  const provided = has(incoming, 'operationalTimeZone');
  const requested = provided ? validOperationalZone(incoming.operationalTimeZone) : null;
  if (restore && explicitConfirmation) throw zoneError('INVALID_OPERATIONAL_TIME_ZONE', 'Un respaldo no puede confirmar la zona operacional.', 400);
  const differs = provided && incoming.operationalTimeZone != null && incoming.operationalTimeZone !== '' && (!requested || requested !== currentStatus.effective);
  if (restore && differs) {
    if (has(current, 'operationalTimeZone')) incoming.operationalTimeZone = current.operationalTimeZone;
    else delete incoming.operationalTimeZone;
    return { catalogs:incoming, confirmZone:null, zonePreserved:true };
  }
  if (provided && incoming.operationalTimeZone != null && incoming.operationalTimeZone !== '' && !requested)
    throw zoneError('INVALID_OPERATIONAL_TIME_ZONE', 'Selecciona una zona horaria válida.', 400);
  if (explicitConfirmation) {
    if (restore || !requested) throw zoneError('INVALID_OPERATIONAL_TIME_ZONE', 'Selecciona una zona horaria válida para confirmar.', 400);
    incoming.operationalTimeZone = requested;
    return { catalogs: incoming, confirmZone: requested };
  }
  if (requested && requested !== currentStatus.effective)
    throw zoneError('OPERATIONAL_ZONE_CONFIRMATION_REQUIRED', 'Confirma la zona operacional en Configuración antes de aplicar el cambio.');
  if (has(current, 'operationalTimeZone')) incoming.operationalTimeZone = current.operationalTimeZone;
  else delete incoming.operationalTimeZone;
  return { catalogs: incoming, confirmZone: null };
}
