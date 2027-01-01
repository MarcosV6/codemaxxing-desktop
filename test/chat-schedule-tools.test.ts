import {afterAll,describe,expect,it,vi} from 'vitest'
import {rmSync} from 'node:fs'
const {home}=await vi.hoisted(async()=>{const os=await import('node:os');const fs=await import('node:fs');const path=await import('node:path');return {home:fs.mkdtempSync(path.join(os.tmpdir(),'cmx-chat-schedule-tools-'))}})
vi.mock('os',()=>({homedir:()=>home}))
import * as cron from '../electron/core/cron'
import {scheduleProviderBinding} from '../electron/core/scheduledIdentity'
import {CHAT_SCHEDULE_TOOLS,CHAT_SCHEDULE_TOOL_NAMES,requiresChatScheduleApproval,previewChatScheduleTool,executeChatScheduleTool,scheduleInstant,type ChatScheduleContext} from '../electron/core/chatScheduleTools'

afterAll(()=>{cron.closeDb();rmSync(home,{recursive:true,force:true})})
const ctx:ChatScheduleContext={scope:'assistant:schedule-test',cwd:home,provider:'basalt',model:'fixture',providerBinding:scheduleProviderBinding('basalt','http://127.0.0.1:8080/v1')}
const separate={...ctx,scope:'assistant:different'}
const future='2099-12-31T10:00:00-05:00'
const create=(name:string)=>({name,prompt:'Say the fictional code from this reminder',run_at:future})
const matched=(task:{id:string;name:string;revision:number})=>({id:task.id,name:task.name,revision:task.revision})
const call=(name:string,args:unknown,context=ctx,approved=false)=>executeChatScheduleTool(name,args,context,approved)

describe('schedule tool capability surface',()=>{
  it('has unique declarative schemas; every mutation requires explicit approval',()=>{
    expect(CHAT_SCHEDULE_TOOL_NAMES.size).toBe(CHAT_SCHEDULE_TOOLS.length)
    expect([...CHAT_SCHEDULE_TOOL_NAMES]).toEqual(['schedule_list','schedule_create','schedule_pause','schedule_resume'])
    expect(requiresChatScheduleApproval('schedule_list')).toBe(false)
    for(const n of ['schedule_create','schedule_pause','schedule_resume'])expect(requiresChatScheduleApproval(n)).toBe(true)
    expect(CHAT_SCHEDULE_TOOL_NAMES.has('schedule_run')).toBe(false)
  })
  it('previews exact approved local and UTC times, but does not write on preview or denial',()=>{
    const args=create('Preview only')
    const preview=previewChatScheduleTool('schedule_create',args,ctx)
    expect(preview).toMatchObject({ok:true})
    expect(preview.message).toContain('PAUSED')
    expect(preview.message).toContain(future)
    expect(preview.message).toContain('2099-12-31T15:00:00.000Z')
    expect(preview.message).toContain(args.prompt)
    expect(preview.message).toContain('Nothing has been saved yet')
    expect(call('schedule_create',args)).toMatchObject({ok:false,status:'denied',changed:false})
    expect(cron.listChatScheduledTasks(ctx.scope).tasks).toHaveLength(0)
  })
  it('rejects invalid calendar dates, absent/unknown offsets and expired instants',()=>{
    const now=Date.parse('2027-01-01T00:00:00Z')
    expect(scheduleInstant('2027-02-03T09:00-05:00',now)).toBe('@once 2027-02-03T14:00:00.000Z')
    expect(scheduleInstant('2027-02-03T09:00:00.1Z',now)).toBe('@once 2027-02-03T09:00:00.100Z')
    for(const date of ['2027-02-30T09:00:00Z','2027-02-03T24:00:00Z','2027-02-03T09:00:00','2027-02-03T09:00:00-00:00','2027-02-03T09:00:00+14:01','2027-02-03T09:00:00+03:61','2026-12-31T10:00:00Z'])expect(()=>scheduleInstant(date,now)).toThrow()
  })
  it('rejects unknown arguments, missing context, malformed identities and non-local providers',()=>{
    expect(call('schedule_create',{...create('Injected'),scope:'global'},ctx,true).status).toBe('error')
    expect(call('schedule_create',{...create('Injected'),provider:'openai'},ctx,true).status).toBe('error')
    expect(call('schedule_create',{...create('Injected'),deliver:'email'},ctx,true).status).toBe('error')
    expect(call('schedule_create',{...create('Injected'),start_paused:'yes'},ctx,true).status).toBe('error')
    expect(call('schedule_create',create('No scope'),{...ctx,scope:''},true).status).toBe('error')
    expect(call('schedule_list',{}, {...ctx,providerBinding:'unknown'}).status).toBe('error')
    expect(call('schedule_create',create('Cloud'),{...ctx,provider:'openai'},true).status).toBe('error')
    expect(call('schedule_run',{},ctx,true).ok).toBe(false)
    expect(cron.listChatScheduledTasks(ctx.scope).tasks).toHaveLength(0)
  })
})
describe('actual scheduler SQLite persistence and scoped mutations',()=>{
  it('inserts paused atomically, verifies canonical state, and never automatically claims it',()=>{
    const args=create('Paused reminder')
    const made=call('schedule_create',args,ctx,true)
    expect(made).toMatchObject({ok:true,status:'ok',changed:true,task:{enabled:false,revision:0,schedule:'@once 2099-12-31T15:00:00.000Z',next_run:null}})
    const id=made.task!.id
    cron.closeDb()
    expect(cron.getScheduledTask(id)).toMatchObject({enabled:0,chat_scope:ctx.scope,provider:'basalt',model:'fixture',next_run:null})
    expect(cron.dueTasks(new Date('2100-01-01T00:00:00Z')).some(t=>t.id===id)).toBe(false)
    expect(cron.claimRun(id,false,new Date('2100-01-01T00:00:00Z'))).toBeNull()
    expect(cron.listRuns(id)).toHaveLength(0)
    const same=call('schedule_create',args,ctx,true)
    expect(same).toMatchObject({ok:true,changed:false,task:{id,enabled:false}})
    expect(same.message).toContain('no duplicate')
    const attemptEnable=call('schedule_create',{...args,start_paused:false},ctx,true)
    expect(attemptEnable).toMatchObject({ok:true,changed:false,task:{id,enabled:false}})
  })
  it('creates ACTIVE only after approval, pauses/cancels queued work, resumes with new revision',()=>{
    const args={...create('Active reminder'),start_paused:false}
    expect(call('schedule_create',args)).toMatchObject({status:'denied'})
    const made=call('schedule_create',args,ctx,true)
    expect(made).toMatchObject({ok:true,task:{enabled:true,next_run:'2099-12-31T15:00:00.000Z'}})
    const task=made.task!,id=task.id
    const queued=cron.claimRun(id,false,new Date('2099-12-31T15:00:00Z'))!
    expect(queued.status).toBe('queued')
    expect(call('schedule_pause',matched(task))).toMatchObject({status:'denied'})
    const paused=call('schedule_pause',matched(task),ctx,true)
    expect(paused).toMatchObject({ok:true,changed:true,task:{enabled:false,revision:1,last_status:'cancelled',next_run:null}})
    expect(cron.beginRun(queued.id)).toBeNull()
    expect(cron.listRuns(id)[0].status).toBe('cancelled')
    expect(call('schedule_resume',matched(paused.task!))).toMatchObject({status:'denied'})
    const resumed=call('schedule_resume',matched(paused.task!),ctx,true)
    expect(resumed).toMatchObject({ok:true,changed:true,task:{enabled:true,revision:2}})
    expect(cron.listRuns(id)).toHaveLength(1)
  })
  it('keeps assistant/project/chat scopes isolated, never exposes credentials or UI-created jobs',()=>{
    const unscoped=cron.createScheduledTask({name:'UI only',schedule:'@once 2099-12-31T11:00:00Z',cwd:home,model:'fixture',provider:'basalt',prompt:'secret unscoped text',provider_binding:ctx.providerBinding})
    const other=call('schedule_create',create('Different assistant'),separate,true).task!
    const result=call('schedule_list',{})
    expect(result.ok).toBe(true)
    expect(result.tasks!.some(t=>t.id===other.id||t.id===unscoped)).toBe(false)
    expect(JSON.stringify(result)).not.toContain(ctx.providerBinding)
    expect(JSON.stringify(result)).not.toContain('secret unscoped text')
    expect(JSON.stringify(result)).not.toContain(ctx.scope)
    expect(call('schedule_pause',matched(other),ctx,true).ok).toBe(false)
    expect(call('schedule_resume',matched(other),ctx,true).ok).toBe(false)
    expect(call('schedule_list',{},separate).tasks!.map(t=>t.id)).toEqual([other.id])
  })
  it('rechecks revision and current provider identity after approval',()=>{
    const made=call('schedule_create',create('Freshness reminder'),ctx,true).task!
    expect(previewChatScheduleTool('schedule_resume',matched(made),ctx).ok).toBe(true)
    cron.updateScheduledTask(made.id,{prompt:'Edited while approval was open'})
    expect(call('schedule_resume',matched(made),ctx,true)).toMatchObject({ok:false,changed:false})
    const fresh=call('schedule_list',{}).tasks!.find(t=>t.id===made.id)!
    expect(previewChatScheduleTool('schedule_resume',matched(fresh),ctx).message).toContain('Edited while approval was open')
    expect(call('schedule_resume',matched(fresh),{...ctx,providerBinding:scheduleProviderBinding('basalt','http://127.0.0.1:9090/v1')},true).ok).toBe(false)
    expect(call('schedule_resume',matched(fresh),{...ctx,model:'another'},true).ok).toBe(false)
    expect(cron.getScheduledTask(made.id)?.enabled).toBe(0)
  })
  it('blocks resuming a stale one-time reminder',()=>{
    vi.useFakeTimers()
    try{
      const now=Date.parse('2027-01-01T00:00:00Z')
      vi.setSystemTime(now)
      const made=call('schedule_create',{name:'Short reminder',prompt:'Test',run_at:'2027-01-01T00:01:00Z'},ctx,true).task!
      vi.setSystemTime(now+120000)
      expect(call('schedule_resume',matched(made),ctx,true)).toMatchObject({ok:false,changed:false})
      expect(cron.getScheduledTask(made.id)?.enabled).toBe(0)
    }finally{vi.useRealTimers()}
  })
  it('does not immediately auto-run when activated or resumed inside an already-started cron minute',()=>{
    vi.useFakeTimers()
    try{
      const start=new Date(2027,0,1,9,0,30)
      vi.setSystemTime(start)
      const args={name:'Current minute should not fire',prompt:'Test only',cron:'0 9 * * *',timezone:cron.machineTimezone(),start_paused:false}
      const task=call('schedule_create',args,ctx,true).task!
      const matching=new Date(2027,0,1,9,0,40)
      expect(cron.dueTasks(matching).some(t=>t.id===task.id)).toBe(false)
      expect(cron.claimRun(task.id,false,matching)).toBeNull()
      const paused=call('schedule_pause',matched(task),ctx,true).task!
      const resumed=call('schedule_resume',matched(paused),ctx,true).task!
      expect(resumed.enabled).toBe(true)
      expect(cron.claimRun(task.id,false,matching)).toBeNull()
      expect(cron.claimRun(task.id,false,new Date(2027,0,2,9,0))?.status).toBe('queued')
    }finally{vi.useRealTimers()}
  })
  it('pins recurring timezone, cancels a queued auto-run if TZ changes and never runs it early',()=>{
    const timezone=cron.machineTimezone()
    const now=new Date(2099,1,3,9,0)
    const cronExpr=now.getMinutes()+' '+now.getHours()+' * * *'
    const args={name:'Recurring reminder',prompt:'Test only',cron:cronExpr,timezone,start_paused:false}
    const badZone=timezone==='UTC'?'America/New_York':'UTC'
    expect(call('schedule_create',{...args,timezone:badZone},ctx,true).ok).toBe(false)
    expect(call('schedule_create',{...args,timezone:undefined},ctx,true).ok).toBe(false)
    expect(call('schedule_create',{...args,run_at:future},ctx,true).ok).toBe(false)
    const made=call('schedule_create',args,ctx,true).task!
    expect(made.timezone).toBe(timezone)
    const queued=cron.claimRun(made.id,false,now)!
    expect(queued.status).toBe('queued')
    const real=Intl.DateTimeFormat
    const replacement=function(...args:Parameters<typeof Intl.DateTimeFormat>){
      const f=new real(...args)
      return Object.assign(f,{resolvedOptions:()=>({...real.prototype.resolvedOptions.call(f),timeZone:badZone})})
    } as unknown as typeof Intl.DateTimeFormat
    const spy=vi.spyOn(Intl,'DateTimeFormat').mockImplementation(replacement)
    try{
      const persisted=cron.getScheduledTask(made.id)!
      expect(persisted.schedule_error).toContain('timezone changed')
      expect(persisted.next_run).toBeNull()
      expect(cron.beginRun(queued.id)).toBeNull()
      expect(cron.dueTasks(now).some(t=>t.id===made.id)).toBe(false)
    }finally{spy.mockRestore()}
    expect(cron.listRuns(made.id)[0].status).toBe('cancelled')
  })
})
