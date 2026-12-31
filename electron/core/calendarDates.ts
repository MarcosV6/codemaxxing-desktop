/** Calendar date-only values are civil days, not UTC midnight. */
export function parseCalendarDate(value?: string, dateOnly = false): number {
  if (!value) return 0
  if (dateOnly && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d).getTime()
  }
  return Date.parse(value) || 0
}

/** Parse common iCalendar local, UTC and IANA TZID timestamps. Unknown TZIDs
 * must surface as unsupported rather than silently reporting wrong time. */
export function parseIcsDate(value: string, tzid?: string): number {
  if (!value) return 0
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!m) return parseCalendarDate(value)
  const [_, y, mo, day, h = '00', mi = '00', se = '00', z] = m
  const date = `${y}-${mo}-${day}`
  if (!m[4]) return parseCalendarDate(date,true)
  const time = `${date}T${h}:${mi}:${se}`
  if (z || !tzid) return parseCalendarDate(time + (z ? 'Z' : ''))
  const wall = Date.parse(time+'Z')
  const formatter = new Intl.DateTimeFormat('en-CA',{timeZone:tzid, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
  let estimate = wall
  for (let attempt=0;attempt<4;attempt++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(estimate)).map(p=>[p.type,p.value]))
    const actual = Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second)
    if (actual===wall) return estimate
    estimate += wall-actual
  }
  throw new Error('Unsupported or nonexistent local calendar timestamp.')
}

export function parseIcsEvent(ics: string) {
  const unfolded = ics.replace(/\r?\n[ \t]/g,'').replace(/\r\n/g,'\n')
  const startPos = unfolded.indexOf('BEGIN:VEVENT')
  const endPos = unfolded.indexOf('END:VEVENT',startPos)
  const block = unfolded.slice(startPos,endPos >= 0 ? endPos : undefined)
  const get = (name:string) => block.match(new RegExp('^'+name+'(?:;[^:\\n]*)?:(.*)$','m'))?.[1]?.trim() || ''
  const date = (name:string) => {
    const m = block.match(new RegExp('^'+name+'([^:\\n]*):(.*)$','m'))
    const tzid = m?.[1].match(/(?:^|;)TZID=("[^"]+"|[^;]+)/i)?.[1]?.replace(/^"|"$/g,'')
    return parseIcsDate(m?.[2]?.trim() || '',tzid)
  }
  return {summary:get('SUMMARY')||'(untitled)',start:date('DTSTART'),end:date('DTEND'),location:get('LOCATION'),allDay:/^DTSTART(?:;[^:\n]*)?:\d{8}\s*$/m.test(block)}
}
