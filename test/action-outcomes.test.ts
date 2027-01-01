import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
vi.mock('better-sqlite3',()=>({default:class MockDB{}}))
import { executeTool, TaskTracker } from '../electron/core/tools'
import { ActionOutcomeLedger, classifyToolOutcome, formatVerifiedActionSummary, withVerifiedActionSummary } from '../electron/core/actionOutcomes'
import type { ToolOutcomeEvent } from '../electron/core/actionOutcomes'

const done=(name:string,result:unknown,args?:Record<string,unknown>):ToolOutcomeEvent=>({id:'call_fictional',name,args,status:'done',result})
describe('runtime action outcomes',()=>{
  it('gives persisted schedule state priority over misleading model wording',()=>{
    const event=done('schedule_create',JSON.stringify({ok:true,status:'ok',action:'create',message:'Pending approval',task:{enabled:false,id:'private-id',name:'Secret meeting',prompt:'my private reminder'}}))
    const outcome=classifyToolOutcome(event)
    expect(outcome).toMatchObject({status:'succeeded',kind:'action',fact:'Schedule saved and paused; it will not run until resumed.'})
    const reply=withVerifiedActionSummary('I need your approval before I can save it.',[outcome])
    expect(reply).toContain('override conflicting wording')
    expect(reply).toContain('Schedule saved and paused')
    expect(reply).not.toContain('private-id')
    expect(reply).not.toContain('Secret meeting')
  })
  it('cannot verify a schedule from success-looking prose or a mismatched row',()=>{
    expect(classifyToolOutcome(done('schedule_create','Schedule saved!')).status).toBe('unverified')
    expect(classifyToolOutcome(done('schedule_create',{ok:true,status:'ok',action:'create'})).status).toBe('unverified')
    expect(classifyToolOutcome(done('schedule_pause',{ok:true,status:'ok',action:'pause',task:{enabled:true}})).status).toBe('unverified')
    expect(classifyToolOutcome(done('schedule_resume',{ok:true,status:'ok',action:'resume',task:{enabled:false}})).status).toBe('unverified')
    expect(classifyToolOutcome(done('schedule_create',{ok:true,status:'ok',action:'list',task:{enabled:false}})).status).toBe('unverified')
  })
  it('preserves explicit denied, pending, failed, successful and uncertain outcomes',()=>{
    for(const [result,status] of [
      [{ok:false,status:'denied',action:'create'},'denied'],
      [{ok:false,status:'pending',action:'create'},'pending'],
      [{ok:false,status:'error',action:'create'},'failed'],
      [{ok:true,status:'ok',action:'create',task:{enabled:true}},'succeeded'],
      [{ok:true,status:'ok',action:'create',task:{enabled:false}},'succeeded'],
    ] as const)expect(classifyToolOutcome(done('schedule_create',result)).status).toBe(status)
    expect(classifyToolOutcome(done('schedule_create','Error: not connected')).status).toBe('failed')
    expect(classifyToolOutcome({id:'a',name:'write_file',status:'interrupted'}).status).toBe('unverified')
    expect(classifyToolOutcome({id:'a',name:'write_file',status:'running'}).status).toBe('running')
  })
  it('recognizes native receipts but not arbitrary success-looking MCP or stdout',()=>{
    expect(classifyToolOutcome(done('write_file','✅ Wrote 12 bytes to private.txt\n<<<DIFF>>>secret')).status).toBe('succeeded')
    expect(classifyToolOutcome(done('edit_file','Error editing file: secret path')).status).toBe('failed')
    expect(classifyToolOutcome(done('run_command','Done!')).status).toBe('unverified')
    expect(classifyToolOutcome(done('run_command','Command failed: access denied')).status).toBe('failed')
    expect(classifyToolOutcome(done('run_background_command','✅ Started in background (id 1, PID 4)')).fact).toContain('eventual result is not yet verified')
    expect(classifyToolOutcome(done('kill_bash','Sent SIGTERM to 001.')).fact).toContain('process exit has not been verified')
    expect(classifyToolOutcome(done('mcp_server__tool','{"ok":true,"message":"purchase complete"}')).status).toBe('unverified')
    expect(classifyToolOutcome(done('mcp_server__tool',{ok:true,message:'purchase complete'})).status).toBe('unverified')
    expect(classifyToolOutcome(done('constructor','Done!')).status).toBe('unverified')
  })
  it('distinguishes legitimate empty observations and error-looking quoted data',()=>{
    for(const [name,result] of [
      ['calendar_list','Calendar date range: Feb 1 through Mar 1.\nNo events in the selected range.'],
      ['email_search','{"messages":[],"more":false}'],
      ['web_search','No results found for "query".'],
      ['list_files',''],
      ['git_diff','diff --git a/foo b/foo\n+Error: just a line'],
      ['browser_read','# Error: this is a page title\nhttps://example.com\n\nCould not load something'],
      ['web_fetch','HTTP 200 OK\nContent-Type: text/html\n\nError: actual page body'],
      ['read_file','1\tError: this is the file content'],
      ['read_file','Error: this is the entire source file'],
      ['ask_user','Could not attend today; reschedule.'],
      ['recall','(no matching memories)'],
    ]) {
      const outcome=classifyToolOutcome(done(name,result))
      expect(outcome.status).toBe('succeeded')
      expect(outcome.kind).toBe('observation')
      expect(formatVerifiedActionSummary([outcome])).toBe('')
    }
    expect(classifyToolOutcome(done('read_file','Error: File not found: fixture')).status).toBe('failed')
    const failedCalendar=classifyToolOutcome(done('calendar_list','Could not list events: disconnected'))
    expect(failedCalendar.status).toBe('failed')
    const misleadingCalendar=withVerifiedActionSummary('Your calendar is empty.',[failedCalendar])
    expect(misleadingCalendar).toContain('Calendar lookup failed; this is not an empty result.')
    expect(misleadingCalendar).not.toContain('disconnected')
    expect(classifyToolOutcome(done('calendar_list','The Calendar workspace is not available in this environment.')).status).toBe('failed')
    expect(classifyToolOutcome(done('web_fetch','HTTP 404 Not Found\n...')).status).toBe('failed')
    expect(classifyToolOutcome(done('schedule_list',{ok:true,status:'ok',action:'list',tasks:[]})).kind).toBe('observation')
  })
  it('treats browser input as interaction, not confirmation of an external effect',()=>{
    expect(classifyToolOutcome(done('browser_click','Clicked. Use browser_read or browser_screenshot to see what changed.')).fact).toContain('external effect still needs verification')
    expect(classifyToolOutcome(done('browser_type','Typed and submitted. Now on:\nhttps://private.example')).fact).toContain('external submission outcome still needs verification')
    expect(classifyToolOutcome(done('browser_click','Could not click: no matching element.')).status).toBe('failed')
    expect(classifyToolOutcome(done('browser_tabs','[]',{operation:'list'})).kind).toBe('observation')
    expect(classifyToolOutcome(done('browser_bookmarks','Removed the pinned favorite.',{operation:'remove'})).status).toBe('succeeded')
    expect(classifyToolOutcome(done('browser_bookmarks','Removed the pinned favorite.',{operation:'save'})).status).toBe('unverified')
  })
  it('keeps only terminal status for each call and does not leak arguments, result text or auth errors',()=>{
    const ledger=new ActionOutcomeLedger()
    ledger.record({id:'write',name:'write_file',status:'pending',args:{path:'C:/private',content:'api-key-SECRET'}})
    ledger.record({id:'write',name:'write_file',status:'running'})
    ledger.record({id:'write',name:'write_file',status:'done',result:'✅ Wrote 10 bytes to C:/private\n<<<DIFF>>>private content'})
    ledger.record({id:'write',name:'write_file',status:'running'}) // late event
    ledger.record({id:'send',name:'email_send',status:'done',result:'Could not send: bearer secret-token'})
    ledger.record({id:'read',name:'calendar_list',status:'done',result:'No events in the selected range.'})
    const snapshot=ledger.snapshot()
    expect(snapshot).toHaveLength(3)
    expect(snapshot[0].status).toBe('succeeded')
    const state=JSON.stringify(snapshot)
    for(const secret of ['C:/private','api-key-SECRET','private content','secret-token'])expect(state).not.toContain(secret)
    const receipt=ledger.summary()
    expect(receipt).toContain('File write completed')
    expect(receipt).toContain('Email send did not complete successfully')
    expect(receipt).not.toContain('Calendar lookup')
    expect(withVerifiedActionSummary('Plain reply',[])).toBe('Plain reply')
  })
  it('bounds and coalesces repeated action facts',()=>{
    const ledger=new ActionOutcomeLedger()
    for(let i=0;i<550;i++)ledger.record({id:'call_'+i,name:'browser_click',status:'done',result:'Clicked. Use browser_read or browser_screenshot to see what changed.'})
    expect(ledger.snapshot()).toHaveLength(513)
    expect(ledger.summary().length).toBeLessThan(500)
    expect(ledger.summary()).toContain('Additional older action results')
    expect(ledger.summary()).toContain('512 calls')
  })
})


describe('native dispatcher observation and mutation receipts',()=>{
  it('uses actual scoped file writes and failures, not model-produced completion claims',async()=>{
    const cwd=mkdtempSync(join(tmpdir(),'cm-outcomes-'))
    try{
      const context={cwd,taskTracker:new TaskTracker()}
      const args={path:'fixture.txt',content:'Error: legitimate text, not an engine failure'}
      const result=await executeTool('write_file',args,context)
      expect(classifyToolOutcome(done('write_file',result,args)).status).toBe('succeeded')
      expect(readFileSync(join(cwd,'fixture.txt'),'utf8')).toBe(args.content)
      const actualRead=await executeTool('read_file',{path:'fixture.txt'},context)
      expect(classifyToolOutcome(done('read_file',actualRead)).status).toBe('succeeded')
      const absent=await executeTool('read_file',{path:'absent.txt'},context)
      expect(classifyToolOutcome(done('read_file',absent)).status).toBe('failed')
      const noMatch=await executeTool('edit_file',{path:'fixture.txt',oldText:'NOT PRESENT',newText:'modified'},context)
      expect(classifyToolOutcome(done('edit_file',noMatch)).status).toBe('failed')
      expect(readFileSync(join(cwd,'fixture.txt'),'utf8')).toBe(args.content)
      // The tool failure never changes file contents or makes success claims authoritative.
      writeFileSync(join(cwd,'other.txt'),'secret content')
      const blocked=await executeTool('write_file',{path:'../unsafe-outcomes-test.txt',content:'never written'},context)
      expect(classifyToolOutcome(done('write_file',blocked)).status).toBe('failed')
      expect(withVerifiedActionSummary('Edited successfully.',[classifyToolOutcome(done('edit_file',noMatch))])).toContain('File edit did not complete successfully')
    }finally{rmSync(cwd,{recursive:true,force:true})}
  })
})
