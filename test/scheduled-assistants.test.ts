import { afterAll, describe, expect, it, vi } from 'vitest'
import { rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
const {home}=await vi.hoisted(async()=>{const os=await import('node:os');const fs=await import('node:fs');const path=await import('node:path');return {home:fs.mkdtempSync(path.join(os.tmpdir(),'cmx-assistants-schedule-'))}})
vi.mock('os',()=>({homedir:()=>home}))
import * as cron from '../electron/core/cron'
import * as sessions from '../electron/core/sessions'
import * as memory from '../electron/core/memory'
import { sessionMemoryScope } from '../electron/core/memoryScope'
import { executeTool, TaskTracker } from '../electron/core/tools'
import * as publicWeb from '../electron/core/publicWeb'
import { scheduleProviderBinding, scheduleIdentityMatches } from '../electron/core/scheduledIdentity'
import type { AuthCredential } from '../electron/core/auth'
afterAll(()=>{cron.closeDb();sessions.closeDb();memory.closeDb();rmSync(home,{recursive:true,force:true})})
const input={name:'Daily briefing',prompt:'Summarize today',cwd:home,provider:'lmstudio',model:'fixture',schedule:'0 9 * * *'}
describe('personal assistants',()=>{
  it('creates, reopens, updates and preserves conversations after deletion',()=>{
    const p=sessions.saveAssistantProfile({name:'Rune',instructions:'First',provider:'lmstudio',model:'a'})
    const chat=sessions.openAssistantProfile(p.id)
    expect(chat).toMatchObject({mode:'chat',assistant_id:p.id,assistant_instructions:'First',assistant_name:'Rune',model:'a'})
    expect(sessions.openAssistantProfile(p.id).id).toBe(chat.id)
    sessions.saveAssistantProfile({...p,name:'Rune Prime',instructions:'Updated',model:'b'})
    expect(sessions.getSession(chat.id)?.assistant_instructions).toBe('Updated')
    expect(sessions.getSession(chat.id)?.assistant_name).toBe('Rune Prime')
    expect(sessions.getSession(chat.id)?.model).toBe('a')
    expect(sessions.openAssistantProfile(p.id,true)).toMatchObject({model:'b',assistant_instructions:'Updated'})
    expect(sessions.deleteAssistantProfile(p.id)).toBe(true)
    expect(sessions.getSession(chat.id)?.assistant_instructions).toBe('Updated')
    expect(sessions.listAssistantProfiles()).toEqual([])
  })
})
describe('scheduled tasks',()=>{
  it('imports legacy scheduled jobs paused into a separate database exactly once',()=>{
    const dir=join(home,'.codemaxxing-mac');mkdirSync(dir,{recursive:true})
    const old=new Database(join(dir,'cron.db'))
    old.exec(`CREATE TABLE scheduled_tasks (id TEXT PRIMARY KEY,name TEXT,schedule TEXT,cwd TEXT,provider TEXT,model TEXT,prompt TEXT,enabled INTEGER,last_run TEXT,last_status TEXT,created_at TEXT,updated_at TEXT);
      INSERT INTO scheduled_tasks VALUES ('legacy','Old task','0 9 * * *','~','lmstudio','fixture','Old prompt',1,NULL,NULL,'2026-01-01','2026-01-01');`)
    expect(cron.getScheduledTask('legacy')).toMatchObject({enabled:0,last_status:'imported-paused'})
    expect(old.prepare('SELECT enabled FROM scheduled_tasks WHERE id=?').get('legacy')).toEqual({enabled:1})
    old.close()
    expect(cron.deleteScheduledTask('legacy')).toBe(true)
    cron.closeDb()
    expect(cron.getScheduledTask('legacy')).toBeNull()
  })
  it('validates cron fields and step/range expressions',()=>{
    expect(cron.validSchedule('0 9 * * 1-5')).toBe(true)
    expect(cron.validSchedule('bad 9 * * *')).toBe(false)
    expect(cron.validSchedule('61 9 * * *')).toBe(false)
    expect(cron.validSchedule('*/0 9 * * *')).toBe(false)
    expect(cron.cronMatches('*/15 9 * * *',new Date(2027,0,4,9,15))).toBe(true)
    expect(cron.cronMatches('0 9 * * 1-5',new Date(2027,0,3,9,0))).toBe(false)
    expect(cron.validSchedule('0 9 31 2 *')).toBe(false)
    expect(cron.validSchedule('0 9 29 2 *')).toBe(true)
    expect(cron.cronMatches('0 9 1 * 1',new Date(2027,0,4,9,0))).toBe(true)
    expect(cron.cronMatches('0 9 * * 7',new Date(2027,0,3,9,0))).toBe(true)
    expect(cron.nextOccurrence('0 9 * * *',new Date(2027,0,4,9,0))?.getDate()).toBe(5)
  })
  it('claims at most once per minute across restart and retains truthful run results',()=>{
    const id=cron.createScheduledTask(input)
    const now=new Date(2027,0,4,9,0)
    const run=cron.claimRun(id,false,now)!
    expect(run.status).toBe('queued')
    expect(cron.beginRun(run.id)?.run.status).toBe('running')
    expect(cron.claimRun(id,true,now)).toBeNull()
    cron.finishRun(run.id,'error',null,'Provider offline')
    expect(cron.getScheduledTask(id)?.last_status).toBe('error')
    cron.closeDb()
    expect(cron.claimRun(id,false,now)).toBeNull()
    const retry=cron.claimRun(id,true,now)!
    expect(cron.beginRun(retry.id)?.run.status).toBe('running')
    cron.finishRun(retry.id,'ok','Real output',null)
    expect(cron.listRuns(id).map(r=>r.status).sort()).toEqual(['error','ok'])
    expect(cron.listRuns(id).find(r=>r.status==='ok')?.result).toBe('Real output')
    expect(cron.updateScheduledTask(id,{enabled:0})).toBe(true)
    expect(cron.claimRun(id,false,new Date(2027,0,5,9,0))).toBeNull()
    expect(cron.updateScheduledTask(id,{last_status:'ok'})).toBe(false)
  })
  it('runs once after a missed time, disables itself and never double-fires',()=>{
    const once=new Date(Date.now()+60000)
    const id=cron.createScheduledTask({...input,schedule:'@once '+once.toISOString()})
    expect(cron.claimRun(id,false,new Date(once.getTime()-1))).toBeNull()
    const run=cron.claimRun(id,false,new Date(once.getTime()+3600000))!
    expect(cron.getScheduledTask(id)?.enabled).toBe(1)
    expect(cron.beginRun(run.id)?.run.status).toBe('running')
    expect(cron.getScheduledTask(id)?.enabled).toBe(0)
    cron.finishRun(run.id,'ok','Done',null)
    expect(cron.claimRun(id,false,new Date(once.getTime()+3600000))).toBeNull()
    expect(()=>cron.updateScheduledTask(id,{enabled:1})).toThrow('already ran')
  })
})

describe('stabilization regressions',()=>{
  it('separates assistants, chat and home; only explicit selected global copies enter a prompt',()=>{
    const a=sessions.saveAssistantProfile({name:'Job',instructions:'one',provider:'lmstudio',model:'a'})
    const b=sessions.saveAssistantProfile({name:'Creator',instructions:'two',provider:'openai',model:'b'})
    const a1=sessions.openAssistantProfile(a.id),a2=sessions.openAssistantProfile(a.id,true),b1=sessions.openAssistantProfile(b.id)
    const sa=sessionMemoryScope(a1),sb=sessionMemoryScope(b1)
    expect(sa).toBe(sessionMemoryScope(a2));expect(sa).not.toBe(sb)
    memory.remember('fact','assistant a fixture','private job notes',{scope:sa})
    memory.remember('fact','legacy home','private legacy home data',{scope:home})
    const global=memory.remember('fact','global fixture','global secret')
    expect(memory.buildMemoryContext(sa)).toContain('private job notes')
    expect(memory.buildMemoryContext(sb)).toBeNull()
    expect(memory.buildMemoryContext(null)).toBeNull()
    expect(memory.recall('fixture',undefined,sb)).toEqual([])
    expect(memory.forgetScoped(global,sb)).toBe(false)
    expect(memory.shareGlobalMemory(global,sb)).not.toBeNull()
    expect(memory.buildMemoryContext(sb)).toContain('global secret')
    expect(memory.buildMemoryContext(sa)).not.toContain('global secret')
    const c=sessionMemoryScope({id:'plain',cwd:home,mode:'chat'})
    const d=sessionMemoryScope({id:'homecode',cwd:home,mode:'code'})
    expect(c).not.toBe(d);expect(memory.buildMemoryContext(c)).toBeNull()
  })
  it('enforces memory isolation in the actual remember, recall and forget tools',async()=>{
    const context=(scope:string|null)=>({cwd:home,scope,taskTracker:new TaskTracker()})
    const a='assistant:fixtureA', b='assistant:fixtureB'
    const args={type:'fact',key:'fixture',content:'isolated tool memory'}
    expect(await executeTool('remember',{...args,scope:b},context(a))).toContain('fixed')
    expect(await executeTool('remember',args,context(a))).toContain('Saved memory')
    const row=memory.recall('fixture',undefined,a)[0]
    expect(await executeTool('recall',{query:'fixture'},context(b))).toBe('(no matching memories)')
    expect(await executeTool('recall',{query:'fixture'},context(null))).toContain('unavailable')
    expect(await executeTool('forget',{id:row.id},context(b))).toContain('not found in this scope')
    expect(memory.getById(row.id)?.content).toBe('isolated tool memory')
    expect(await executeTool('forget',{id:row.id},context(a))).toContain('Forgot')
  })
  it('binds scheduled provider identity without treating OAuth refresh as an account switch',()=>{
    const cred:AuthCredential={provider:'openai',method:'oauth',apiKey:'fixture-old',baseUrl:'https://api.openai.com/v1',createdAt:'first',oauthClientId:'client1',oauthSubject:'user1'}
    const binding=scheduleProviderBinding('openai',cred.baseUrl,cred)
    expect(scheduleIdentityMatches(binding,'openai',cred.baseUrl,{...cred,apiKey:'fixture-refreshed'})).toBe(true)
    expect(scheduleIdentityMatches(binding,'openai',cred.baseUrl,{...cred,oauthSubject:'user2'})).toBe(false)
    expect(scheduleIdentityMatches(binding,'openai',cred.baseUrl,undefined)).toBe(false)
    expect(scheduleIdentityMatches(null,'openai',cred.baseUrl,cred)).toBe(false)
    expect(scheduleIdentityMatches(null,'lmstudio','http://127.0.0.1:1234/v1')).toBe(true)
  })
  it('persists queued work across restart, rechecks revision, and allows cancellation',()=>{
    const id=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const first=cron.claimRun(id,true)!
    cron.closeDb()
    expect(cron.queuedRuns().some(r=>r.id===first.id)).toBe(true)
    expect(cron.updateScheduledTask(id,{prompt:'revised'})).toBe(true)
    expect(cron.beginRun(first.id)).toBeNull()
    const second=cron.claimRun(id,true)!
    expect(cron.beginRun(second.id)?.task.prompt).toBe('revised')
    cron.finishRun(first.id,'ok','stale finish',null)
    expect(cron.getScheduledTask(id)?.last_status).toBe('running')
    cron.finishRun(second.id,'ok','actual',null)
    const third=cron.claimRun(id,true)!
    expect(cron.cancelQueuedTask(id)).toBe(true)
    expect(cron.beginRun(third.id)).toBeNull()
    expect(cron.getScheduledTask(id)).toMatchObject({enabled:0,last_status:'cancelled'})
  })
  it('retries interrupted one-time work on explicit resume; keeps completed work disabled',()=>{
    const date=new Date(Date.now()+120000)
    const schedule='@once '+date.toISOString(), now=new Date(date.getTime()+100)
    const id=cron.createScheduledTask({...input,schedule})
    const r=cron.claimRun(id,false,now)!
    expect(cron.beginRun(r.id)).not.toBeNull()
    cron.closeDb();expect(cron.ensureOwner()).toBe(true)
    expect(cron.getScheduledTask(id)).toMatchObject({enabled:0,last_status:'interrupted'})
    expect(cron.updateScheduledTask(id,{enabled:1})).toBe(true)
    const retry=cron.claimRun(id,false,now)!
    expect(cron.beginRun(retry.id)).not.toBeNull()
    cron.finishRun(retry.id,'ok','done',null)
    expect(cron.getScheduledTask(id)).toMatchObject({enabled:0,last_status:'ok'})
    expect(()=>cron.updateScheduledTask(id,{enabled:1})).toThrow('already ran')
  })
  it('does not steal scheduler ownership from another live process',()=>{
    cron.closeDb()
    const db=new Database(join(home,'.codemaxxing-mac','scheduled-v2.db'))
    // This process is alive. A different token represents another live owner.
    db.prepare('INSERT OR REPLACE INTO scheduler_owner(singleton,pid,token) VALUES(1,?,?)').run(process.pid,'foreign-token')
    const id=cron.createScheduledTask({...input,schedule:'* * * * *'})
    expect(cron.ensureOwner()).toBe(false)
    expect(cron.claimRun(id,true)).toBeNull()
    db.prepare("DELETE FROM scheduler_owner WHERE token='foreign-token'").run()
    expect(cron.ensureOwner()).toBe(true)
    db.close()
  })
})

describe('running scheduled cancellation',()=>{
  it('keeps the execution lease while stopping and discards a late successful result',()=>{
    const now=new Date(2027,0,6,9,0)
    const id=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const peer=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const r=cron.claimRun(id,false,now)!
    expect(cron.beginRun(r.id)).not.toBeNull()
    expect(cron.bindBackgroundAgent(r.id,'bg-stop-fixture')).toBe(true)
    expect([...cron.scheduledBackgroundIds(['bg-stop-fixture','manual-run'])]).toEqual(['bg-stop-fixture'])
    expect([...cron.scheduledBackgroundIds([])]).toEqual([])
    expect(cron.requestStop(id,'stale-id')).toBeNull()
    expect(cron.requestStop(id,r.id)).toBe('bg-stop-fixture')
    expect(cron.getScheduledTask(id)).toMatchObject({last_status:'stopping',enabled:1})
    expect(cron.claimRun(id,true,now)).toBeNull()
    expect(cron.deleteScheduledTask(id)).toBe(false)
    const other=cron.claimRun(peer,true,now)!
    expect(cron.beginRun(other.id)).toBeNull()
    expect(cron.finishRun(r.id,'ok','late provider reply',null)).toBe('cancelled')
    expect([...cron.scheduledBackgroundIds(['bg-stop-fixture','manual-run'])]).toEqual(['bg-stop-fixture'])
    expect(cron.listRuns(id)[0]).toMatchObject({status:'cancelled',result:null,error:'Stopped by user.'})
    expect(cron.getScheduledTask(id)).toMatchObject({last_status:'cancelled',enabled:1,active_run_id:null})
    expect(cron.finishRun(r.id,'error',null,'stale failure')).toBeNull()
    expect(cron.claimRun(id,false,now)).toBeNull()
    expect(cron.beginRun(other.id)).not.toBeNull()
    cron.finishRun(other.id,'ok','other completed',null)
    expect(cron.claimRun(id,false,new Date(now.getTime()+60000))).not.toBeNull()
    cron.cancelQueuedTask(id)
  })
  it('allows a cancelled one-shot to resume and keeps pause separate from stop',()=>{
    const date=new Date(Date.now()+120000)
    const now=new Date(date.getTime()+500)
    const id=cron.createScheduledTask({...input,schedule:'@once '+date.toISOString()})
    const r=cron.claimRun(id,false,now)!
    expect(cron.beginRun(r.id)).not.toBeNull()
    expect(cron.getScheduledTask(id)?.enabled).toBe(0)
    expect(cron.bindBackgroundAgent(r.id,'bg-one-shot')).toBe(true)
    expect(cron.requestStop(id,r.id)).toBe('bg-one-shot')
    expect(cron.finishRun(r.id,'error',null,'AbortError')).toBe('cancelled')
    expect(cron.getScheduledTask(id)).toMatchObject({enabled:0,last_status:'cancelled'})
    expect(cron.updateScheduledTask(id,{enabled:1})).toBe(true)
    const retry=cron.claimRun(id,false,now)!
    expect(cron.beginRun(retry.id)).not.toBeNull()
    expect(cron.finishRun(retry.id,'ok','retried',null)).toBe('ok')
    expect(()=>cron.updateScheduledTask(id,{enabled:1})).toThrow('already ran')
    const recurring=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const recurringRun=cron.claimRun(recurring,true)!
    expect(cron.beginRun(recurringRun.id)).not.toBeNull()
    expect(cron.updateScheduledTask(recurring,{enabled:0})).toBe(true)
    expect(cron.getScheduledTask(recurring)).toMatchObject({last_status:'running',enabled:0})
    expect(cron.finishRun(recurringRun.id,'ok','finished despite future pause',null)).toBe('ok')
    expect(cron.getScheduledTask(recurring)).toMatchObject({last_status:'ok',enabled:0})
  })
  it('recovers a previously requested stop as cancelled rather than interrupted',()=>{
    const id=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const r=cron.claimRun(id,true)!
    expect(cron.beginRun(r.id)).not.toBeNull()
    expect(cron.bindBackgroundAgent(r.id,'bg-crash-during-stop')).toBe(true)
    expect(cron.requestStop(id,r.id)).toBe('bg-crash-during-stop')
    cron.closeDb()
    expect(cron.ensureOwner()).toBe(true)
    expect(cron.getScheduledTask(id)).toMatchObject({last_status:'cancelled',active_run_id:null})
    expect(cron.listRuns(id)[0]).toMatchObject({status:'cancelled',result:null})
    expect(cron.takeRecoveredBackgrounds().some(r=>r.background_agent_id==='bg-crash-during-stop')).toBe(true)
  })
  it('marks an app-quit run interrupted, preserves queued jobs and rejects its late finish',()=>{
    const id=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const peer=cron.createScheduledTask({...input,schedule:'* * * * *'})
    const r=cron.claimRun(id,true)!, q=cron.claimRun(peer,true)!
    expect(cron.beginRun(r.id)).not.toBeNull()
    expect(cron.interruptOwnedRuns().some(run=>run.id===r.id)).toBe(true)
    expect(cron.getScheduledTask(id)).toMatchObject({last_status:'interrupted'})
    expect(cron.finishRun(r.id,'ok','stale',null)).toBeNull()
    expect(cron.queuedRuns().some(run=>run.id===q.id)).toBe(true)
    cron.cancelQueuedTask(peer)
  })
  it('cancels public web search via the actual tool AbortSignal, without contacting the network',async()=>{
    const controller=new AbortController()
    const fakeFetch=vi.spyOn(publicWeb,'fetchPublicWeb').mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
      init?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})
    }))
    try {
      const promise=executeTool('web_search',{query:'fixture'}, {cwd:home,scope:null,taskTracker:new TaskTracker(),abortSignal:controller.signal})
      expect(fakeFetch).toHaveBeenCalledTimes(1)
      controller.abort()
      await expect(promise).resolves.toBe('Search cancelled.')
      await expect(executeTool('web_search',{query:'second'}, {cwd:home,scope:null,taskTracker:new TaskTracker(),abortSignal:controller.signal})).resolves.toBe('Search cancelled before execution.')
      expect(fakeFetch).toHaveBeenCalledTimes(1)
    }finally{fakeFetch.mockRestore()}
  })
})
