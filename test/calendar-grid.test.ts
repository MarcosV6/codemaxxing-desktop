import { describe,expect,it } from 'vitest'
import { addDays, eventsOnDay, localInput, navigateDate, visibleRange } from '../src/components/Workspace/calendarGrid'
describe('calendar workspace civil-day grid',()=>{
 it('renders six complete weeks and navigates across year boundaries',()=>{
  const d=new Date(2026,11,31), r=visibleRange(d,'month')
  expect(r.days).toHaveLength(42)
  expect(r.days[0].getDay()).toBe(0)
  expect(r.end.getTime()).toBe(addDays(r.start,42).getTime())
  expect(navigateDate(d,'month',1).getMonth()).toBe(0)
  expect(navigateDate(d,'month',1).getFullYear()).toBe(2027)
 })
 it('places exclusive all-day ends on preceding days, includes overlapping events',()=>{
  const d=new Date(2027,0,4), e=addDays(d,1)
  const events=[{summary:'All day',start:d.getTime(),end:e.getTime(),calendar:'test',location:'',allDay:true},{summary:'Overnight',start:d.getTime()-3600000,end:d.getTime()+3600000,calendar:'test',location:''}]
  expect(eventsOnDay(events,d).map(e=>e.summary)).toEqual(['All day','Overnight'])
  expect(eventsOnDay(events,e)).toEqual([])
 })
 it('uses wall-clock input values and visible week/agenda bounds',()=>{
  const d=new Date(2027,2,14,9,30)
  expect(localInput(d)).toBe('2027-03-14T09:30')
  expect(visibleRange(d,'week').days).toHaveLength(7)
  expect(visibleRange(d,'agenda').days).toHaveLength(30)
 })
})
