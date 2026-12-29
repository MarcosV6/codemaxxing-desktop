import { describe, expect, it } from 'vitest'
import { nextOccurrence } from '../electron/core/cron'
import { recurrence, schedulePreview, localInput } from '../src/components/Workspace/personalSchedule'

describe('Studio schedule preview',()=>{
  it('matches the durable scheduler for common recurring local schedules',()=>{
    const now=new Date(2027,1,12,8,37,23)
    for(const schedule of ['0 9 * * *','15 11 * * 1-5','0 9 * * 1','0 9 * * 7','0 * * * *','*/15 * * * *']){
      const preview=schedulePreview({once:false,date:'',schedule},now)
      const expected:Date[]=[]
      let cursor=now
      for(let i=0;i<3;i++){
        const hit=nextOccurrence(schedule,cursor)
        expect(hit).not.toBeNull()
        expected.push(hit!)
        cursor=hit!
      }
      expect(preview.map(d=>d.toISOString())).toEqual(expected.map(d=>d.toISOString()))
    }
  })
  it('does not invent a preview for arbitrary advanced cron',()=>{
    const now=new Date(2027,1,12,8,37)
    expect(recurrence('3 12 23 2 *').kind).toBe('custom')
    expect(schedulePreview({once:false,date:'',schedule:'3 12 23 2 *'},now)).toEqual([])
  })
  it('previews valid future one-time instants, not elapsed or invalid dates',()=>{
    const now=new Date(2027,1,12,8,37)
    const date=new Date(2027,1,14,9,17)
    const input=localInput(date.toISOString())
    expect(schedulePreview({once:true,date:input,schedule:''},now)).toEqual([date])
    expect(schedulePreview({once:true,date:input,schedule:''},new Date(2027,1,15))).toEqual([])
    expect(schedulePreview({once:true,date:'not-a-date',schedule:''},now)).toEqual([])
  })
})
