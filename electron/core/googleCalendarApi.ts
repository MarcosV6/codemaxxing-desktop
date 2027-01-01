import { parseCalendarDate } from './calendarDates.js'

export interface ConnectedCalendarEvent { summary: string; start: number; end: number; location?: string; calendar?: string; allDay?: boolean }
type GoogleEvent = { summary?: string; location?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }
export const MAX_CALENDAR_RANGE = 100 * 86400000
export function validCalendarRange(start:number,end:number) {
  return Number.isFinite(start) && Number.isFinite(end) && start > 0 && end > start && end-start <= MAX_CALENDAR_RANGE
}

/** Fixed calendar URL, bounded date range, fields and pagination. No credentials in tool results. */
export async function listPrimaryGoogleCalendar(token:string,start:number,end:number,assertCurrent:()=>void, signal?:AbortSignal):Promise<ConnectedCalendarEvent[]> {
  if (!validCalendarRange(start,end)) throw Error('Choose a date range of up to 100 days.')
  const params=new URLSearchParams({timeMin:new Date(start).toISOString(),timeMax:new Date(end).toISOString(),singleEvents:'true',orderBy:'startTime',maxResults:'250',fields:'items(summary,location,start,end),nextPageToken'})
  const items:GoogleEvent[]=[]
  for(let page=0;page<10;page++){
    assertCurrent()
    const res=await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?'+params,{
      headers:{Authorization:'Bearer '+token},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),redirect:'error'
    })
    assertCurrent()
    if(!res.ok)throw Error('Google Calendar error ('+res.status+'). Reconnect Google if access was denied.')
    const data=await res.json() as {items?:GoogleEvent[];nextPageToken?:string}
    assertCurrent()
    items.push(...(data.items??[]))
    if(!data.nextPageToken)break
    if(page===9)throw Error('Too many events in this range. Choose a shorter date range.')
    params.set('pageToken',data.nextPageToken)
  }
  return items.map(it=>({
    summary:it.summary||'(untitled)',
    start:parseCalendarDate(it.start?.dateTime??it.start?.date,!it.start?.dateTime),
    end:parseCalendarDate(it.end?.dateTime??it.end?.date,!it.end?.dateTime),
    location:it.location||'', calendar:'Google', allDay:!!it.start?.date&&!it.start?.dateTime
  })).filter(e=>e.start>0)
}
