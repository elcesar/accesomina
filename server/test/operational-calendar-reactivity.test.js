import test from 'node:test'
import assert from 'node:assert/strict'
import { operationalCalendarSnapshot, refreshOperationalCalendar, setOperationalTimeZone, subscribeOperationalCalendar } from '../../nexo-v2/src/services/calendar-date.js'

test('subscribers receive changes of zone and operational day and are cleaned up', () => {
  const NativeDate = Date
  let clock = '2026-12-19T15:30:00Z'
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [clock])) }
    static now() { return new NativeDate(clock).getTime() }
  }
  let unsubscribe
  try {
    setOperationalTimeZone('America/Santiago')
    const snapshots = []
    unsubscribe = subscribeOperationalCalendar(() => snapshots.push(operationalCalendarSnapshot()))
    assert.equal(operationalCalendarSnapshot(), 'America/Santiago|2026-12-19')
    setOperationalTimeZone('Asia/Tokyo')
    assert.deepEqual(snapshots, ['Asia/Tokyo|2026-12-20'])
    setOperationalTimeZone('Asia/Tokyo')
    assert.equal(snapshots.length, 1)
    clock = '2026-12-20T15:01:00Z'
    refreshOperationalCalendar()
    assert.deepEqual(snapshots, ['Asia/Tokyo|2026-12-20', 'Asia/Tokyo|2026-12-21'])
    unsubscribe(); unsubscribe = null
    setOperationalTimeZone('America/Santiago')
    assert.equal(snapshots.length, 2)
  } finally {
    unsubscribe?.()
    globalThis.Date = NativeDate
    setOperationalTimeZone('America/Santiago')
  }
})
