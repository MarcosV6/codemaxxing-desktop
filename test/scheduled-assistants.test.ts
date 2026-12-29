import { afterAll, describe, expect, it, vi } from 'vitest'
import { rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
const {home}=await vi.hoisted(async()=>{const os=await import('node:os');const fs=await import('node:fs');const path=await import('node:path');return {home:fs.mkdtempSync(path.join(os.tmpdir(),'cmx-assistants-schedule-'))}})
vi.mock('os',()=>({homedir:()=>home}))
import * as cron from '../electron/core/cron'
import * as sessions from '../electron/core/sessions'
afterAll(()=>{cron.closeDb();sessions.closeDb();rmSync(home,{recursive:true,force:true})})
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
  })
  it('claims at most once per minute across restart and retains truthful run results',()=>{
    const id=cron.createScheduledTask(input)
    const now=new Date(2027,0,4,9,0)
    const run=cron.claimRun(id,false,now)!
    expect(run.status).toBe('running')
    expect(cron.claimRun(id,true,now)).toBeNull()
    cron.finishRun(run.id,'error',null,'Provider offline')
    expect(cron.getScheduledTask(id)?.last_status).toBe('error')
    cron.closeDb()
    expect(cron.claimRun(id,false,now)).toBeNull()
    const retry=cron.claimRun(id,true,now)!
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
    expect(cron.getScheduledTask(id)?.enabled).toBe(0)
    cron.finishRun(run.id,'ok','Done',null)
    expect(cron.claimRun(id,false,new Date(once.getTime()+3600000))).toBeNull()
    expect(()=>cron.updateScheduledTask(id,{enabled:1})).toThrow('already ran')
  })
})
