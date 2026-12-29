import { describe, it, expect, vi, afterEach } from 'vitest'
import { tmpdir } from 'node:os'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'

vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
vi.mock('../electron/core/oauthCredentials.js', () => ({ oauthCredentials: { forAgent: vi.fn().mockResolvedValue(undefined) } }))
import { CodingAgent } from '../electron/core/agent'
import { detectModelContextWindow } from '../electron/core/modelContext'
import { completeInterruptedBatches } from '../electron/core/sessions'
import { executeTool, TaskTracker } from '../electron/core/tools'

afterEach(() => vi.unstubAllGlobals())
const call = (id: string, name: string, args: Record<string, unknown>) => ({ id, type:'function', function: { name, arguments: JSON.stringify(args) } })
const makeAgent = (extra: any, events: any = {}) => new CodingAgent({ provider:'openai', model:'fixture', baseUrl:'http://127.0.0.1:1234/v1', apiKey:'not-needed', cwd:tmpdir(), systemPrompt:'Test', mode:'chat', messages:[], ...extra }, events)
const noMetadata = () => vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status:404 })))

describe('run durability', () => {
  it('journals final turns independently of shrinking model context', async () => {
    noMetadata()
    const history: ChatCompletionMessageParam[] = Array.from({length:12}, (_,i) => ({role:i%2 === 0?'user':'assistant',content:'x'.repeat(4000)} as ChatCompletionMessageParam))
    const appended: ChatCompletionMessageParam[] = []
    const snapshot = vi.fn()
    const a = makeAgent({messages:history,contextWindowCap:16000}, {onMessage:(m:ChatCompletionMessageParam)=>appended.push(m),onContextSnapshot:snapshot})
    const compacted = [{role:'user',content:'recap'}, {role:'user',content:'new question'}]
    vi.spyOn(a as any,'compact').mockResolvedValue(compacted)
    const stream = vi.spyOn(a as any,'streamOpenAI').mockResolvedValue({text:'FINAL_WORK',calls:[]})
    const r = await a.run('new question')
    expect(snapshot).toHaveBeenCalledOnce()
    expect(stream.mock.calls[0][0]).toEqual([...compacted,{role:'assistant',content:'FINAL_WORK'}])
    expect(r.messages).toHaveLength(14)
    expect(appended).toEqual([{role:'assistant',content:'FINAL_WORK'}])
  })
  it('preserves a completed mutation and pairs cancelled pending calls', async () => {
    noMetadata()
    const cwd = mkdtempSync(join(tmpdir(),'cmx-runtime-'))
    try {
      const abort = new AbortController()
      const journal: ChatCompletionMessageParam[] = []
      const a = makeAgent({cwd,mode:'code',sessionPermission:()=> 'trusted',abortSignal:abort.signal},{
        onMessage:(m:ChatCompletionMessageParam)=>{ journal.push(m); if (m.role==='tool' && m.tool_call_id==='a') abort.abort() }
      })
      vi.spyOn(a as any,'streamOpenAI').mockResolvedValue({text:'',calls:[
        call('a','write_file',{path:'first.txt',content:'first'}),
        call('b','write_file',{path:'second.txt',content:'second'}),
      ]})
      const r=await a.run('write two files')
      expect(r.aborted).toBe(true)
      expect(existsSync(join(cwd,'first.txt'))).toBe(true)
      expect(existsSync(join(cwd,'second.txt'))).toBe(false)
      expect(journal.filter(m=>m.role==='tool').map(m=>(m as any).tool_call_id)).toEqual(['a','b'])
      expect((journal[journal.length-1] as any).content).toContain('Interrupted')
    } finally { rmSync(cwd,{recursive:true,force:true}) }
  })
  it('fills unknown crash-interrupted tool results without losing actual results',()=>{
    const msgs: ChatCompletionMessageParam[]=[{role:'assistant',content:null,tool_calls:[call('a','think',{}),call('b','think',{})] as any},{role:'tool',tool_call_id:'a',content:'actual'},{role:'user',content:'continue'}]
    const out=completeInterruptedBatches(msgs)
    expect(out[1]).toEqual(msgs[1])
    expect(out[2]).toEqual(expect.objectContaining({role:'tool',tool_call_id:'b',content:expect.stringContaining('No result')}))
    expect(msgs).toHaveLength(3)
  })
  it('blocks oversized first prompt before invoking model',async()=>{
    noMetadata()
    const a = makeAgent({contextWindowCap:4096})
    const stream=vi.spyOn(a as any,'streamOpenAI')
    await expect(a.run('x'.repeat(20000))).rejects.toThrow('too large')
    expect(stream).not.toHaveBeenCalled()
  })
  it('rejects a truncated SSE tool-call delta and runs no tool',async()=>{
    vi.stubGlobal('fetch',vi.fn(async (request:Request|string)=>{
      const url=typeof request==='string'?request:request.url
      if (!url.endsWith('/chat/completions')) return new Response(null,{status:404})
      return new Response('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',choices:[{index:0,delta:{tool_calls:[{index:0,...call('a','think',{})}]}}]})+'\n\n',{headers:{'content-type':'text/event-stream'}})
    }))
    const onToolCall=vi.fn()
    const a=makeAgent({}, {onToolCall})
    await expect(a.run('work')).rejects.toThrow('complete response')
    expect(onToolCall).not.toHaveBeenCalled()
  })
  it('passes selected local token to runtime probes and honors 128K Qwen4 allocation',async()=>{
    const calls:string[]=[]
    vi.stubGlobal('fetch',vi.fn(async (url:string,init?:RequestInit)=>{
      const auth=new Headers(init?.headers).get('authorization')
      calls.push(auth||'')
      if (auth!=='Bearer fixture') return new Response(null,{status:401})
      if(url.endsWith('/v1/models'))return Response.json({data:[{id:'qwen4',context_length:131072}]})
      return new Response(null,{status:404})
    }))
    expect(await detectModelContextWindow({model:'qwen4',baseUrl:'http://127.0.0.1:8080/v1',providerType:'openai',apiKey:'fixture'})).toBe(131072)
    expect(calls.every(v=>v==='Bearer fixture')).toBe(true)
  })
  it('stops a running foreground process tree promptly',async()=>{
    const abort=new AbortController()
    const start=Date.now()
    const promise=executeTool('run_command',{command:process.platform==='win32'?'ping -n 20 127.0.0.1':'sleep 20'},{cwd:tmpdir(),taskTracker:new TaskTracker(),abortSignal:abort.signal})
    setTimeout(()=>abort.abort(),100)
    expect(await promise).toContain('cancelled')
    expect(Date.now()-start).toBeLessThan(4000)
  })
})
