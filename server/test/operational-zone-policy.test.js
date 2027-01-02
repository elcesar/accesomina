import test from 'node:test';
import assert from 'node:assert/strict';
import { operationalZoneStatus, planOperationalZoneUpdate } from '../operational-zone-policy.js';

test('legacy zones remain unconfirmed and effective; absent or invalid use the temporary fallback', () => {
  assert.deepEqual(operationalZoneStatus({ operationalTimeZone: 'Asia/Tokyo' }, null), { effective:'Asia/Tokyo', confirmed:false });
  assert.deepEqual(operationalZoneStatus({}, null), { effective:'America/Santiago', confirmed:false });
  assert.deepEqual(operationalZoneStatus({ operationalTimeZone:'bad/zone' }, 'America/Santiago'), { effective:'America/Santiago', confirmed:false });
  assert.deepEqual(operationalZoneStatus({ operationalTimeZone:'Asia/Tokyo' }, 'Asia/Tokyo'), { effective:'Asia/Tokyo', confirmed:true });
  assert.deepEqual(operationalZoneStatus({ operationalTimeZone:' Asia/Tokyo ' }, null), { effective:'Asia/Tokyo', confirmed:false });
  assert.equal(operationalZoneStatus({ operationalTimeZone:'Asia/Tokyo' }, 'America/Santiago').confirmed, false);
});

test('ordinary saves preserve missing, invalid and valid historical settings', () => {
  for (const current of [{}, { operationalTimeZone:'bad/zone' }, { operationalTimeZone:'Asia/Tokyo' }]) {
    const effective = operationalZoneStatus(current, null).effective;
    const result = planOperationalZoneUpdate({ currentCatalogs:current, incomingCatalogs:{ operationalTimeZone:effective, specialties:['QA'] } });
    assert.deepEqual(result.catalogs, { ...current, specialties:['QA'] });
    assert.equal(result.confirmZone, null);
  }
  assert.equal(planOperationalZoneUpdate({ currentCatalogs:{ operationalTimeZone:'Asia/Tokyo' }, incomingCatalogs:{} }).catalogs.operationalTimeZone, 'Asia/Tokyo');
});

test('a changed zone or a different zone in a backup cannot bypass explicit confirmation', () => {
  assert.throws(() => planOperationalZoneUpdate({ currentCatalogs:{ operationalTimeZone:'Asia/Tokyo' }, incomingCatalogs:{ operationalTimeZone:'America/Santiago' } }), { code:'OPERATIONAL_ZONE_CONFIRMATION_REQUIRED' });
  for (const backupZone of ['America/Santiago', 'bad/zone']) {
    const result=planOperationalZoneUpdate({ currentCatalogs:{ operationalTimeZone:'Asia/Tokyo' }, incomingCatalogs:{ operationalTimeZone:backupZone }, restore:true });
    assert.equal(result.catalogs.operationalTimeZone,'Asia/Tokyo');
    assert.equal(result.zonePreserved,true);
    assert.equal(result.confirmZone,null);
  }
  assert.throws(() => planOperationalZoneUpdate({ incomingCatalogs:{ operationalTimeZone:'bad/zone' }, explicitConfirmation:true }), { code:'INVALID_OPERATIONAL_TIME_ZONE' });
  assert.throws(() => planOperationalZoneUpdate({ incomingCatalogs:{ operationalTimeZone:'Asia/Tokyo' }, explicitConfirmation:true, restore:true }), { code:'INVALID_OPERATIONAL_TIME_ZONE' });
});

test('only explicit confirmation returns a server action to record the validated selection', () => {
  const result = planOperationalZoneUpdate({ currentCatalogs:{}, incomingCatalogs:{ operationalTimeZone:'Asia/Tokyo' }, explicitConfirmation:true });
  assert.deepEqual(result, { catalogs:{ operationalTimeZone:'Asia/Tokyo' }, confirmZone:'Asia/Tokyo' });
});

test('explicit confirmation accepts named IANA zones, not numeric UTC offsets', () => {
  for (const zone of ['+03:00', '-03', '+0530']) {
    assert.deepEqual(operationalZoneStatus({operationalTimeZone:zone}, zone), {effective:'America/Santiago', confirmed:false});
    assert.throws(() => planOperationalZoneUpdate({incomingCatalogs:{operationalTimeZone:zone}, explicitConfirmation:true}), {code:'INVALID_OPERATIONAL_TIME_ZONE'});
  }
  for (const zone of ['UTC', 'Etc/GMT+3', 'America/Santiago']) {
    assert.equal(planOperationalZoneUpdate({incomingCatalogs:{operationalTimeZone:zone}, explicitConfirmation:true}).confirmZone, zone);
  }
});
