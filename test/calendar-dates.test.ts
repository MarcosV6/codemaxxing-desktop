import { describe, expect, it } from 'vitest'
import { parseCalendarDate, parseIcsDate, parseIcsEvent } from '../electron/core/calendarDates'
describe('calendar civil dates and IANA zones', () => {
  it('keeps date-only values on their own local civil day', () => {
    const d = new Date(parseCalendarDate('2027-01-05',true))
    expect([d.getFullYear(),d.getMonth(),d.getDate(),d.getHours()]).toEqual([2027,0,5,0])
  })
  it('resolves timezone-aware iCalendar wall time on winter and summer days', () => {
    expect(parseIcsDate('20270105T090000','America/Los_Angeles')).toBe(Date.parse('2027-01-05T17:00:00Z'))
    expect(parseIcsDate('20270705T090000','America/Los_Angeles')).toBe(Date.parse('2027-07-05T16:00:00Z'))
  })
  it('preserves TZID from event properties and rejects unknown zones', () => {
    expect(parseIcsEvent('BEGIN:VEVENT\nDTSTART;TZID=America/Los_Angeles:20270105T090000\nEND:VEVENT').start).toBe(Date.parse('2027-01-05T17:00:00Z'))
    expect(()=>parseIcsDate('20270105T090000','NoSuch/Zone')).toThrow()
  })
})
