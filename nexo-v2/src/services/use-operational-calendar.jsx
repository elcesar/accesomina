import { useSyncExternalStore } from 'react'
import { operationalCalendarSnapshot, subscribeOperationalCalendar } from './calendar-date.js'

export function useOperationalCalendar() {
  return useSyncExternalStore(subscribeOperationalCalendar, operationalCalendarSnapshot, operationalCalendarSnapshot)
}
