export type CalendarMode = 'month' | 'week' | 'agenda'
export interface CalendarEvent { summary:string; start:number; end:number; location:string; calendar:string; allDay?:boolean }
export const dayStart = (d:Date) => new Date(d.getFullYear(),d.getMonth(),d.getDate())
export const addDays = (date:Date,count:number) => new Date(date.getFullYear(),date.getMonth(),date.getDate()+count)
export const weekStart = (date:Date) => addDays(date,-date.getDay())
export function visibleRange(date:Date,mode:CalendarMode){
  if(mode==='month'){
    const start=weekStart(new Date(date.getFullYear(),date.getMonth(),1))
    return {start,end:addDays(start,42),days:Array.from({length:42},(_,i)=>addDays(start,i))}
  }
  const start=mode==='week'?weekStart(date):dayStart(date), count=mode==='week'?7:30
  return {start,end:addDays(start,count),days:Array.from({length:count},(_,i)=>addDays(start,i))}
}
export function navigateDate(date:Date,mode:CalendarMode,direction:number){
  if(mode==='month')return new Date(date.getFullYear(),date.getMonth()+direction,1)
  return addDays(date,direction*(mode==='week'?7:30))
}
export function eventsOnDay(events:CalendarEvent[],date:Date){
  const start=dayStart(date).getTime(), end=addDays(date,1).getTime()
  return events.filter(e=>Number.isFinite(e.start)&&e.start<end&&Math.max(e.end,e.start+1)>start).sort((a,b)=>Number(!!b.allDay)-Number(!!a.allDay)||a.start-b.start)
}
export const sameDay=(a:Date,b:Date)=>dayStart(a).getTime()===dayStart(b).getTime()
export const localInput = (date:Date) => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')+'T'+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0')
