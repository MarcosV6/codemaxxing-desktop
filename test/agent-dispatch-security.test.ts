import { beforeEach, afterEach, vi, it, expect } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
vi.mock('better-sqlite3',()=>({default:class MockDatabase{}}))
vi.mock('../electron/core/oauthCredentials.js',()=>({oauthCredentials:{forAgent:vi.fn().mockResolvedValue(undefined)}}))
import { CodingAgent, type AgentConfig } from '../electron/core/agent'
let cwd:string
beforeEach(()=>{cwd=mkdtempSync(join(tmpdir(),'cm-dispatch-'));writeFileSync(join(cwd,'fixture.txt'),'BLOCKED_FIXTURE');vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:404})))})
afterEach(()=>{rmSync(cwd,{recursive:true,force:true});vi.unstubAllGlobals()})
const call=(id:string,name:string,args:Record<string,unknown>)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}})
function fixture(config:Partial<AgentConfig>,calls:any[]){
 const events={onToolCall:vi.fn()}
 const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'test',messages:[],...config},events)
 const stream=vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls}).mockResolvedValueOnce({text:'done',calls:[]})
 return {agent,events,stream}
}
it('refuses forged tools hidden from chat schema even in legacy full-auto',async()=>{
 const {agent,events,stream}=fixture({mode:'chat',approvalMode:'full-auto'},[call('a','write_file',{path:'forged.txt',content:'test'}),call('b','read_file',{path:'fixture.txt'})])
 await agent.run('read only')
 expect((stream.mock.calls[0][1] as any[]).some(t=>t.function.name==='write_file')).toBe(false)
 expect(existsSync(join(cwd,'forged.txt'))).toBe(false)
 expect(events.onToolCall.mock.calls.filter(c=>c[0].status==='denied')).toHaveLength(2)
})
it('legacy full-auto has no bearing on execution without approval callback',async()=>{
 const {agent,events}=fixture({mode:'code',approvalMode:'full-auto'},[call('a','write_file',{path:'forged.txt',content:'test'})])
 await agent.run('requires approval')
 expect(existsSync(join(cwd,'forged.txt'))).toBe(false)
 expect(events.onToolCall.mock.calls.some(c=>c[0].status==='denied')).toBe(true)
})
it('worker rejects writes and unknown calls while allowing scoped read',async()=>{
 const {agent,events}=fixture({mode:'code',readOnlyWorker:true},[call('a','write_file',{path:'forged.txt',content:'test'}),call('b','unknown',{}),call('c','read_file',{path:'fixture.txt'})])
 await agent.run('read only')
 expect(existsSync(join(cwd,'forged.txt'))).toBe(false)
 expect(events.onToolCall.mock.calls.filter(c=>c[0].status==='denied')).toHaveLength(2)
 expect(events.onToolCall.mock.calls.some(c=>c[0].result==='BLOCKED_FIXTURE'&&c[0].status==='done')).toBe(true)
})
it('returns denied rather than executing a parallel read after a blocking pre-hook',async()=>{
 const {agent,events}=fixture({mode:'code',enableUserHooks:true},[call('a','read_file',{path:'fixture.txt'})])
 vi.spyOn(agent as any,'runPreToolHooks').mockResolvedValue('blocked')
 await agent.run('read')
 expect(events.onToolCall.mock.calls.some(c=>c[0].status==='denied'&&c[0].result.includes('blocked'))).toBe(true)
 expect(events.onToolCall.mock.calls.some(c=>c[0].result==='BLOCKED_FIXTURE')).toBe(false)
})
it('browser mode exposes only its bound browser research actions, never file, shell, Git or unrelated surfaces',async()=>{
 const {agent,events,stream}=fixture({mode:'browser',activeSurfaces:['browser','email','calendar','documents','notes']},[call('a','read_file',{path:'fixture.txt'}),call('b','run_command',{command:'echo fixture'}),call('c','email_read',{}),call('d','git_status',{}),call('e','browser_read',{})])
 await agent.run('browse')
 const names=(stream.mock.calls[0][1] as any[]).map(t=>t.function.name)
 for(const name of ['browser_read','browser_tabs','browser_bookmarks','browser_history','browser_inspect','browser_select'])expect(names).toContain(name)
 for(const name of ['read_file','run_command','git_status','email_read','calendar_list','document_read','notes_list'])expect(names).not.toContain(name)
 expect(events.onToolCall.mock.calls.filter(c=>c[0].status==='denied')).toHaveLength(4)
})
it('omitted surface selection cannot expose global email, calendar, notes or documents',async()=>{
 const {agent,events,stream}=fixture({mode:'code'},[call('a','email_read',{}),call('b','calendar_list',{}),call('c','notes_list',{}),call('d','browser_read',{}),call('e','document_read',{})])
 await agent.run('no surface')
 const names=(stream.mock.calls[0][1] as any[]).map(t=>t.function.name)
 for (const name of ['email_read','calendar_list','notes_list','browser_read','document_read']) expect(names).not.toContain(name)
 expect(events.onToolCall.mock.calls.filter(c=>c[0].status==='denied')).toHaveLength(5)
})
it('private Google workspace tests expose only approved connector tools and reject invented external tools', async()=>{
 const {agent,events,stream}=fixture({mode:'code',privateWorkspace:true,activeSurfaces:['email','browser','documents','notes'],sessionPermission:()=> 'ask'},[call('a','web_fetch',{url:'https://example.invalid'}),call('b','run_command',{command:'echo fixture'}),call('c','remember',{content:'secret'}),call('d','calendar_list',{}),call('e','email_send',{to:'someone@example.invalid',text:'fixture'})])
 await agent.run('email task')
 const names=(stream.mock.calls[0][1] as any[]).map(t=>t.function.name)
 expect(names).toContain('email_read')
 expect(names).toContain('email_send')
 for(const name of ['web_search','web_fetch','run_command','remember','calendar_list','document_list','browser_read'])expect(names).not.toContain(name)
 expect(events.onToolCall.mock.calls.filter(c=>c[0].status==='denied')).toHaveLength(5)
})

it('browser auto approval actually dispatches clicks, typing and selection, and revocation restores prompts',async()=>{
  let mode:'browser-auto'|'ask'='browser-auto'
  const prompts:string[]=[]
  const browserCommands:string[]=[]
  const onBrowserCommand=vi.fn(async(cmd:any)=>{browserCommands.push(cmd.action);if(cmd.action==='select')mode='ask';return {ok:true}})
  const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'test',messages:[],mode:'browser',activeSurfaces:['browser'],sessionPermission:()=>mode},{
    onBrowserCommand,onToolApproval:async c=>{prompts.push(c.name);return 'no'}
  })
  vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls:[
    call('a','browser_click',{selector:'#fixture-link'}),
    call('b','browser_type',{selector:'#fixture-search',text:'test query',submit:true}),
    call('c','browser_select',{selector:'#fixture-select',value:'b'}),
    call('d','browser_click',{selector:'#after-revoke'}),
    call('e','run_command',{command:'echo fixture'}),
  ]}).mockResolvedValueOnce({text:'done',calls:[]})
  await agent.run('Browse local fixture')
  expect(browserCommands).toEqual(['click','type','select'])
  expect(prompts).toEqual(['browser_click'])
})

it('routes CEO calendar and Gmail lookups through the real agent with no workspace open while writes remain gated',async()=>{
 const approvals:string[]=[]
 const onCalendarOp=vi.fn(async()=>({ok:true,events:[{summary:'Synthetic February meeting',start:Date.parse('2027-02-04T12:00:00Z'),end:Date.parse('2027-02-04T13:00:00Z')}]}))
 const onEmailOp=vi.fn(async()=>({ok:true,messages:[{uid:'abc',from:'fixture@example.invalid',subject:'Synthetic email',date:Date.now()}]}))
 const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'private',messages:[],mode:'code',privateWorkspace:true,activeSurfaces:['email','calendar'],sessionPermission:()=> 'trusted'},{onCalendarOp,onEmailOp,onToolApproval:async c=>{approvals.push(c.name);return 'no'}})
 const stream=vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls:[
  call('a','calendar_list',{start:'2027-02-01T00:00:00-05:00',end:'2027-03-01T00:00:00-05:00'}),
  call('b','email_search',{query:'subject:fixture'}),
  call('c','email_send',{to:'fixture@example.invalid',text:'test'}),
  call('d','calendar_add',{summary:'Test',start:'2027-02-04T15:00:00Z'}),
  call('e','run_command',{command:'echo should-not-run'})
 ]}).mockResolvedValueOnce({text:'done',calls:[]})
 await agent.run('Check my calendar in February and my inbox')
 const names=(stream.mock.calls[0][1] as any[]).map(t=>t.function.name)
 expect(names).toEqual(expect.arrayContaining(['calendar_list','email_search','email_read','email_send','calendar_add']))
 expect(names).not.toContain('run_command')
 expect(names).not.toContain('web_fetch')
 expect(onCalendarOp).toHaveBeenCalledWith({action:'list',start:Date.parse('2027-02-01T00:00:00-05:00'),end:Date.parse('2027-03-01T00:00:00-05:00')})
 expect(onEmailOp).toHaveBeenCalledWith(expect.objectContaining({action:'search',query:'subject:fixture'}))
 expect(approvals).toEqual(['email_send','calendar_add'])
 expect(onEmailOp).toHaveBeenCalledTimes(1)
 expect(onCalendarOp).toHaveBeenCalledTimes(1)
})

it('private local coding assistants can read the chosen project but cannot edit, execute or browse',async()=>{
 const {agent,events,stream}=fixture({mode:'code',privateWorkspace:true,privateProjectRead:true,activeSurfaces:['calendar']},[
  call('a','read_file',{path:'fixture.txt'}),call('b','write_file',{path:'forged.txt',content:'secret'}),
  call('c','run_command',{command:'echo fixture'}),call('d','web_search',{query:'fixture'})
 ])
 await agent.run('Read the project notes and plan my calendar')
 const names=(stream.mock.calls[0][1] as any[]).map(t=>t.function.name)
 expect(names).toContain('read_file')
 expect(names).toContain('calendar_list')
 for(const name of ['write_file','run_command','web_search'])expect(names).not.toContain(name)
 expect(events.onToolCall.mock.calls.some(c=>c[0].result==='BLOCKED_FIXTURE'&&c[0].status==='done')).toBe(true)
 expect(existsSync(join(cwd,'forged.txt'))).toBe(false)
})
