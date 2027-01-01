import {afterEach,describe,expect,it,vi} from 'vitest'
import {selectGoogleConnectionMode,requestsConnectedAccount} from '../src/types/connectedIntent'
import {listPrimaryGoogleCalendar,validCalendarRange} from '../electron/core/googleCalendarApi'
const base={prompt:'What do I have on my calendar in February?',alreadyPrivate:false,emailSurface:false,calendarSurface:false,emailConnected:true,calendarConnected:true,provider:'basalt',remote:false,creator:false}
afterEach(()=>vi.unstubAllGlobals())
describe('private Google access from any interactive local chat',()=>{
 it('selects both connected accounts without an open workspace',()=>{
   expect(selectGoogleConnectionMode(base)).toMatchObject({privateMode:true,email:true,calendar:true})
   expect(selectGoogleConnectionMode({...base,prompt:'@google what do I have in February?',provider:'lmstudio'})).toMatchObject({privateMode:true,email:true,calendar:true})
   expect(selectGoogleConnectionMode({...base,prompt:'Find my email from Riley',provider:'ollama'})).toMatchObject({privateMode:true,email:true,calendar:true})
 })
 it('keeps ordinary project work in its original mode and avoids unconnected account claims',()=>{
   for(const prompt of ['Add a calendar tab to QuoteForge','Fix the Gmail connector','Build the email component','Draft an email about this project'])expect(requestsConnectedAccount(prompt)).toBe(false)
   expect(selectGoogleConnectionMode({...base,prompt:'Build QuoteForge'})).toMatchObject({privateMode:false,email:false,calendar:false})
   expect(selectGoogleConnectionMode({...base,emailConnected:false,calendarConnected:false,prompt:'@google Check February'}).error).toContain('Connect Google')
   expect(selectGoogleConnectionMode({...base,emailConnected:false,calendarConnected:true})).toMatchObject({email:false,calendar:true})
 })
 it('maintains local-only isolation across follow-ups, cloud, remote and Creator requests',()=>{
   expect(selectGoogleConnectionMode({...base,prompt:'What about March?',alreadyPrivate:true})).toMatchObject({privateMode:true,email:true,calendar:true})
   expect(selectGoogleConnectionMode({...base,provider:'openai'}).error).toContain('local model')
   expect(selectGoogleConnectionMode({...base,provider:'custom'}).error).toContain('local model')
   expect(selectGoogleConnectionMode({...base,provider:'openai',alreadyPrivate:true,prompt:'hello'}).error).toContain('local model')
   expect(selectGoogleConnectionMode({...base,remote:true})).toMatchObject({privateMode:false,email:false,calendar:false})
   expect(selectGoogleConnectionMode({...base,remote:true,alreadyPrivate:true}).error).toContain('remotely')
   expect(selectGoogleConnectionMode({...base,creator:true}).error).toContain('local model')
   expect(selectGoogleConnectionMode({...base,prompt:'hello',alreadyPrivate:true,emailConnected:false,calendarConnected:false})).toMatchObject({privateMode:true,email:false,calendar:false})
 })
})
describe('native Google calendar date ranges and account boundary',()=>{
 const start=Date.parse('2027-02-01T00:00:00-05:00'),end=Date.parse('2027-03-01T00:00:00-05:00')
 it('uses February rather than an unrelated UI cache and follows pagination',async()=>{
   const calls=vi.fn(async(url:string,init:RequestInit)=>{
     const u=new URL(url)
     expect(u.origin+u.pathname).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events')
     expect(u.searchParams.get('timeMin')).toBe(new Date(start).toISOString())
     expect(u.searchParams.get('timeMax')).toBe(new Date(end).toISOString())
     expect(u.searchParams.get('fields')).toBe('items(summary,location,start,end),nextPageToken')
     expect(init.redirect).toBe('error')
     expect(init.headers).toMatchObject({Authorization:'Bearer fixture'})
     return new Response(JSON.stringify(u.searchParams.has('pageToken')?{items:[{summary:'All day fixture',start:{date:'2027-02-21'},end:{date:'2027-02-22'}}]}:{items:[{summary:'Review fixture',start:{dateTime:'2027-02-03T11:00:00-05:00'},end:{dateTime:'2027-02-03T12:00:00-05:00'}}],nextPageToken:'next'}))
   })
   vi.stubGlobal('fetch',calls)
   const events=await listPrimaryGoogleCalendar('fixture',start,end,()=>{})
   expect(events).toMatchObject([{summary:'Review fixture',start:Date.parse('2027-02-03T11:00:00-05:00'),allDay:false},{summary:'All day fixture',allDay:true}])
   expect(calls).toHaveBeenCalledTimes(2)
 })
 it('rejects invalid ranges, account switches and denied access before reporting data',async()=>{
   expect(validCalendarRange(start,start)).toBe(false)
   expect(validCalendarRange(start,start+101*86400000)).toBe(false)
   let active=true
   const fetcher=vi.fn(async()=>{active=false;return new Response(JSON.stringify({items:[{summary:'Wrong account'}]}))})
   vi.stubGlobal('fetch',fetcher)
   await expect(listPrimaryGoogleCalendar('fixture',start,start,()=>{})).rejects.toThrow('date range')
   expect(fetcher).not.toHaveBeenCalled()
   await expect(listPrimaryGoogleCalendar('fixture',start,end,()=>{if(!active)throw Error('Account changed')})).rejects.toThrow('Account changed')
   expect(fetcher).toHaveBeenCalledTimes(1)
   vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:403})))
   await expect(listPrimaryGoogleCalendar('fixture',start,end,()=>{})).rejects.toThrow('Reconnect Google')
 })
})
