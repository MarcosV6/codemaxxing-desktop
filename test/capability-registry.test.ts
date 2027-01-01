import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
vi.mock('better-sqlite3',()=>({default:class MockDatabase{}}))
vi.mock('../electron/core/oauthCredentials.js',()=>({oauthCredentials:{forAgent:vi.fn().mockResolvedValue(undefined)}}))
import { createCapabilityRegistry, builtinPolicyNames, type AgentCapabilityExtension, type CapabilityScope } from '../electron/core/capabilityRegistry'
import { FILE_TOOLS } from '../electron/core/tools'
import { CodingAgent, type AgentConfig, type AgentEvents } from '../electron/core/agent'

const executors={builtin:vi.fn(async()=> 'fixture'),creator:vi.fn(async()=> 'fixture')}
const schema=(name:string):ChatCompletionFunctionTool=>({type:'function',function:{name,description:'fixture capability',parameters:{type:'object',properties:{}}}})
const extension=(name:string,modes:AgentCapabilityExtension['modes']=['chat']):AgentCapabilityExtension=>({schema:schema(name),modes,execute:vi.fn(async()=> 'fixture')})
const names=(scope:CapabilityScope,platform:NodeJS.Platform='linux')=>createCapabilityRegistry(scope,executors,platform).schemas.map(s=>s.function.name)

describe('single run-scoped capability registry',()=>{
  it('requires explicit policy for every builtin, without stale metadata',()=>{
    expect(builtinPolicyNames().sort()).toEqual(FILE_TOOLS.map(t=>t.function.name).sort())
  })
  it('never grants hidden surfaces, memory scope, Windows diagnostics or creator actions by default',()=>{
    expect(names({mode:'code'})).toContain('read_file')
    for(const n of ['email_read','calendar_list','browser_read','remember','inspect_local_ports','creator_step'])expect(names({mode:'code'})).not.toContain(n)
    expect(names({mode:'code',scope:'fixture',activeSurfaces:['calendar']},'win32')).toEqual(expect.arrayContaining(['recall','remember','calendar_list','inspect_local_ports']))
    expect(names({mode:'creator'})).toContain('creator_step')
    for(const n of ['browser_read','email_read','web_search'])expect(names({mode:'creator',activeSurfaces:['browser','email']})).not.toContain(n)
  })
  it('intersects private and unattended restrictions rather than allowing one flag to bypass the other',()=>{
    const scope={mode:'code' as const,privateWorkspace:true,privateProjectRead:true,activeSurfaces:['email','calendar','browser']}
    expect(names(scope)).toEqual(expect.arrayContaining(['read_file','calendar_list','email_read','email_send']))
    expect(names({...scope,scheduledReadOnly:true})).toEqual(['think'])
    expect(names({...scope,readOnlyWorker:true}).sort()).toEqual(['glob','list_files','read_file','search_files','think'])
  })
  it('registers only application extensions in authorized interactive scopes and refuses name collisions',()=>{
    const caps=[extension('read_file'),extension('mcp_forged__tool'),extension('schedule_list'),extension('schedule_create'),extension('schedule_create'),extension('only_browser',['browser'])]
    const config={mode:'chat' as const,capabilities:caps}
    const reg=createCapabilityRegistry(config,executors)
    expect(reg.get('schedule_list')?.source).toBe('extension')
    expect(reg.discover().map(t=>t.name)).toEqual(reg.schemas.map(t=>t.function.name))
    for(const n of ['read_file','mcp_forged__tool','schedule_create','only_browser'])expect(reg.get(n)).toBeUndefined()
    for(const restricted of [{...config,privateWorkspace:true},{...config,remote:true},{...config,readOnlyWorker:true},{...config,scheduledReadOnly:true},{...config,mode:'creator' as const}])expect(names(restricted)).not.toContain('schedule_list')
  })
})

let cwd:string
beforeEach(()=>{cwd=mkdtempSync(join(tmpdir(),'cm-registry-test-'));writeFileSync(join(cwd,'source.txt'),'source fixture');vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:404})))})
afterEach(()=>{rmSync(cwd,{recursive:true,force:true});vi.unstubAllGlobals()})
const call=(id:string,name:string,args:Record<string,unknown>|string)=>({id,type:'function',function:{name,arguments:typeof args==='string'?args:JSON.stringify(args)}})
const fixture=(config:Partial<AgentConfig>,calls:any[],events:AgentEvents={})=>{
  const onToolCall=vi.fn(), onText=vi.fn(), onMessage=vi.fn()
  const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'fixture',messages:[],mode:'chat',...config},{onToolCall,onText,onMessage,...events})
  const stream=vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls}).mockResolvedValueOnce({text:'Model says approval pending.',calls:[]})
  return {agent,stream,onToolCall,onText,onMessage}
}

it('executes a real registered extension only after explicit approval, verifies preview, and records authoritative schedule fact',async()=>{
  const execute=vi.fn(async()=>({ok:true,status:'ok',action:'create',message:'Saved fixture',task:{enabled:false}}))
  const onToolApproval=vi.fn(async()=> 'yes' as const)
  const preview=vi.fn(()=>({ok:true,message:'Save the paused fixture reminder'}))
  const {agent,stream,onToolCall,onText,onMessage}=fixture({capabilities:[{schema:schema('schedule_create'),modes:['chat'],execute,preview}],sessionPermission:()=> 'trusted'},[call('a','schedule_create',{})],{onToolApproval})
  const result=await agent.run('Create the paused fixture')
  expect(stream.mock.calls[0][1]).toEqual(expect.arrayContaining([schema('schedule_create')]))
  expect(onToolApproval).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id:'a',reason:expect.stringContaining('schedule'),preview:'Save the paused fixture reminder'}))
  expect(preview).toHaveBeenCalledTimes(2)
  expect(execute).toHaveBeenCalledExactlyOnceWith({},expect.objectContaining({approved:true}))
  expect(onToolCall.mock.calls.at(-1)?.[0]).toMatchObject({status:'done',outcome:{status:'succeeded'}})
  expect(result.text).toContain('Schedule saved and paused; it will not run until resumed.')
  expect(onText).toHaveBeenCalledWith(expect.stringContaining('Verified action and lookup status'))
  expect(onMessage).toHaveBeenLastCalledWith({role:'assistant',content:result.text})
})

it('never dispatches a private, denied, malformed or changed extension request',async()=>{
  let shown='original'
  const execute=vi.fn(async()=> 'must not execute')
  const cap={schema:schema('schedule_create'),modes:['chat'] as const,execute,preview:()=>({ok:true,message:shown})}
  const privateApproval=vi.fn(async()=> 'yes' as const)
  const p=fixture({privateWorkspace:true,capabilities:[cap]},[call('a','schedule_create',{})],{onToolApproval:privateApproval})
  await p.agent.run('private')
  expect(privateApproval).not.toHaveBeenCalled()
  const changedApproval=vi.fn(async()=>{shown='changed';return 'yes' as const})
  const c=fixture({capabilities:[cap]},[call('a','schedule_create','null'),call('b','schedule_create',{})],{onToolApproval:changedApproval})
  await c.agent.run('create')
  expect(changedApproval).toHaveBeenCalledTimes(1)
  expect(c.onToolCall.mock.calls.filter(([e])=>e.status==='denied')).toHaveLength(2)
  expect(execute).not.toHaveBeenCalled()
})

it('rejects stale approved file diff after a file changes during review',async()=>{
  const {agent,onToolCall}=fixture({mode:'code'},[call('a','write_file',{path:'source.txt',content:'desired'})],{onToolApproval:async()=>{writeFileSync(join(cwd,'source.txt'),'changed by someone else');return 'yes'}})
  await agent.run('Edit the file')
  expect(readFileSync(join(cwd,'source.txt'),'utf8')).toBe('changed by someone else')
  expect(onToolCall.mock.calls.some(([e])=>e.status==='denied'&&e.result.includes('changed after approval'))).toBe(true)
})

it('does not treat an execution failure as a successful write or invoke private user hooks',async()=>{
  const f=fixture({mode:'code',enableUserHooks:true,privateWorkspace:true,privateProjectRead:true},[call('a','read_file',{path:'source.txt'}),call('b','write_file',{path:'forged.txt',content:'secret'})])
  await f.agent.run('read private project')
  expect(existsSync(join(cwd,'forged.txt'))).toBe(false)
  expect(f.onToolCall.mock.calls.some(([e])=>e.name==='read_file'&&e.result==='source fixture')).toBe(true)
  const broken=fixture({mode:'code'},[call('a','write_file',{path:'source.txt/no-dir',content:'bad'})],{onToolApproval:async()=> 'yes'})
  await broken.agent.run('write invalid file')
  expect(broken.onToolCall.mock.calls.some(([e])=>['error','denied'].includes(e.status))).toBe(true)
})


it('rejects a repeated provider call ID without repeating an approved side effect',async()=>{
  const execute=vi.fn(async()=>({ok:true,status:'ok',action:'create',message:'Saved fixture',task:{enabled:false}}))
  const onToolApproval=vi.fn(async()=> 'yes' as const)
  const {agent,onToolCall,onMessage}=fixture({capabilities:[{schema:schema('schedule_create'),modes:['chat'],execute}]},[call('call-a','schedule_create',{}),call('call-a','schedule_create',{})],{onToolApproval})
  const result=await agent.run('Create once')
  expect(execute).toHaveBeenCalledTimes(1)
  expect(onToolApproval).toHaveBeenCalledTimes(1)
  expect(onToolCall.mock.calls.some(([e])=>e.status==='denied'&&e.result.includes('repeated'))).toBe(true)
  const batch=onMessage.mock.calls.map(([m])=>m).find(m=>m.tool_calls)?.tool_calls
  expect(new Set(batch.map((tc:any)=>tc.id)).size).toBe(2)
  expect(result.actionOutcomes.map(outcome=>outcome.status)).toEqual(['succeeded','denied'])
})
