import * as publicWeb from '../electron/core/publicWeb'
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
vi.mock('../electron/core/oauthCredentials.js', () => ({ oauthCredentials: { forAgent: vi.fn().mockResolvedValue(undefined) } }))
import { oauthCredentials } from '../electron/core/oauthCredentials'
import { CodingAgent } from '../electron/core/agent'

const tool: ChatCompletionFunctionTool = { type: 'function', function: { name: 'test', description: 'A fake tool', parameters: { type: 'object' } } }
const sse = (chunks: unknown[]) => new Response(chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
const chunk = (delta: unknown) => ({ id: 'mock', object: 'chat.completion.chunk', choices: [{ index: 0, delta }] })
const agent = (onText = vi.fn()) => new CodingAgent({ provider: 'openai', model: 'local-demo', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'not-needed', cwd: '/', systemPrompt: 'Test', messages: [], mode: 'chat' }, { onText })
afterEach(() => vi.unstubAllGlobals())

describe('local OpenAI-compatible streaming', () => {
  it('uses the exact discovered Basalt model ID, loopback chat-completions, and refuses redirects', async () => {
    const fetcher=vi.fn(async (request: Request|string,init?:RequestInit)=>{
      const url=String(typeof request==='string'?request:request.url)
      if(url==='http://127.0.0.1:8080/v1/status')return Response.json({service:'basalt',model:'actual-reported-alias',loaded:true,cache_max_tokens:131072})
      if(url==='http://127.0.0.1:8080/v1/models')return Response.json({data:[{id:'actual-reported-alias'}]})
      expect(url).toBe('http://127.0.0.1:8080/v1/chat/completions')
      expect(init?.redirect).toBe('error')
      const body=JSON.parse(typeof init?.body==='string'?init.body:await (request as Request).clone().text())
      expect(body.model).toBe('actual-reported-alias')
      return sse([chunk({content:'READY'}),{choices:[{index:0,delta:{},finish_reason:'stop'}]}])
    })
    vi.stubGlobal('fetch',fetcher)
    const a=new CodingAgent({provider:'openai',credentialProvider:'basalt',model:'actual-reported-alias',baseUrl:'http://127.0.0.1:8080/v1',apiKey:'not-needed',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat'}, {})
    expect((a as any).shouldUseResponsesAPIForCurrent()).toBe(false)
    const result=await (a as any).streamOpenAI([{role:'user',content:'Test'}], [])
    expect(result.text).toBe('READY')
    expect(fetcher.mock.calls.filter(c=>String(c[0]).endsWith('/chat/completions'))).toHaveLength(1)
  })
  it('accepts streamed text and mixed indexed/unindexed function fragments with the upgraded SDK', async () => {
    vi.stubGlobal('fetch', vi.fn(async (request: Request | string) => {
      const url = String(typeof request === 'string' ? request : request.url)
      if (!url.endsWith('/chat/completions')) return new Response('{}', {status: 404})
      return sse([
        chunk({content: 'Hello'}),
        chunk({tool_calls:[{index:0,id:'call-a',function:{name:'test',arguments:'{"a":'}}]}),
        chunk({tool_calls:[{function:{arguments:'1}'}}]}),
        chunk({tool_calls:[{id:'call-b',function:{name:'test',arguments:{b:2}}}]}),
        { choices: [{ index:0, delta: {}, finish_reason: 'tool_calls' }] },
      ])
    }))
    const a = agent()
    const result = await (a as any).streamOpenAI([{role:'user',content:'Test'}], [tool])
    expect(result.text).toBe('Hello')
    expect(result.calls.map((c: any) => [c.id, JSON.parse(c.function.arguments)])).toEqual([['call-a',{a:1}],['call-b',{b:2}]])
  })
  it('does not retry a model explicitly denied by the provider', async () => {
    const requests: string[] = []
    vi.stubGlobal('fetch',vi.fn(async (request:Request|string) => {
      const url=String(typeof request==='string'?request:request.url)
      if (!url.endsWith('/chat/completions')) return new Response('{}',{status:404})
      requests.push(url)
      return new Response(JSON.stringify({error:{code:'model_not_found',message:'Model denied-model not found'}}),{status:400,headers:{'content-type':'application/json'}})
    }))
    const a=agent()
    await expect((a as any).streamOpenAI([{role:'user',content:'Test'}],[])).rejects.toMatchObject({status:400})
    expect(requests).toHaveLength(1)
  })
  it('keeps the selected model ID and retries a chat-only model without unsupported tools', async () => {
    const bodies: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (request: Request | string, init?: RequestInit) => {
      const url = String(typeof request === 'string' ? request : request.url)
      if (!url.endsWith('/chat/completions')) return new Response('{}', {status:404})
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : await (request as Request).clone().text())
      bodies.push(body)
      if (body.tools) return new Response(JSON.stringify({error:{message:'Model does not support tools'}}),{status:400,headers:{'content-type':'application/json'}})
      return sse([{choices:[{message:{content:'Plain chat works'}}]}])
    }))
    const a = agent()
    const result = await (a as any).streamOpenAI([{role:'user',content:'Test'}], [tool])
    expect(bodies.map(b => b.model)).toEqual(['local-demo','local-demo'])
    expect(bodies[1].tools).toBeUndefined()
    expect(result.text).toContain('without web or file access')
    expect(result.text).toContain('Plain chat works')
  })
})


describe('Responses authentication recovery',()=>{
  it('keeps a GPT-named local model on the local chat-completions route',async()=>{
    const a=new CodingAgent({provider:'openai',credentialProvider:'lmstudio',model:'gpt-fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture-local',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat'}, {})
    expect((a as any).shouldUseResponsesAPIForCurrent()).toBe(false)
    await (a as any).maybeRefreshOAuth()
    expect(oauthCredentials.forAgent).toHaveBeenLastCalledWith('lmstudio','http://127.0.0.1:1234/v1','fixture-local')
  })
  it('retries initial ChatGPT 401 once after same-account credential rotation',async()=>{
    const baseUrl='https://api.openai.com/v1'
    vi.mocked(oauthCredentials.forAgent).mockResolvedValueOnce({provider:'openai',method:'oauth',baseUrl,createdAt:'fixture',apiKey:'fixture-rotated'})
    const fetcher=vi.fn(async (_url:string,_init?:RequestInit)=>sse([{type:'response.output_text.delta',delta:'READY'},{type:'response.completed',response:{}}]))
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({error:'fixture-rejected'}),{status:401}))
    vi.stubGlobal('fetch',fetcher)
    const onText=vi.fn()
    const a=new CodingAgent({provider:'openai',credentialProvider:'openai',chatGPTPlan:true,model:'gpt-fixture',baseUrl,apiKey:'fixture-old',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat'}, {onText})
    expect((a as any).shouldUseResponsesAPIForCurrent()).toBe(true)
    const result=await (a as any).streamOpenAIResponses([{role:'user',content:'Test'}],[])
    expect(result.text).toBe('READY')
    expect(onText).toHaveBeenCalledExactlyOnceWith('READY')
    expect(oauthCredentials.forAgent).toHaveBeenLastCalledWith('openai',baseUrl,'fixture-old',true)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls.map(c=>[c[0],(c[1]?.headers as Record<string,string>).Authorization])).toEqual([[baseUrl+'/responses','Bearer fixture-old'],[baseUrl+'/responses','Bearer fixture-rotated']])
  })
})

describe('interactive agent session permissions', () => {
  it('actually executes a trusted creation, asks for shell, and honors revocation before later tools', async () => {
    const { mkdtempSync, existsSync, readFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const cwd = mkdtempSync(join(tmpdir(),'cm-agent-permissions-'))
    try {
      let mode: 'ask'|'trusted' = 'trusted'
      const approved: string[] = []
      const a = new CodingAgent({ provider:'openai',model:'local-demo',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'not-needed',cwd,systemPrompt:'Test',messages:[],mode:'code',sessionPermission:()=>mode }, {
        onToolApproval:async call=>{approved.push(call.name); mode='ask'; return 'no'},
      })
      const call=(id:string,name:string,args:Record<string,unknown>)=>({ id,type:'function',function:{name,arguments:JSON.stringify(args)} })
      vi.spyOn(a as any,'streamOpenAI')
        .mockResolvedValueOnce({text:'',calls:[call('a','write_file',{path:'auto.txt',content:'hello'}),call('b','run_command',{command:'echo not approved'}),call('c','write_file',{path:'blocked.txt',content:'no'})]})
        .mockResolvedValueOnce({text:'Done',calls:[]})
      await a.run('Perform tasks')
      expect(readFileSync(join(cwd,'auto.txt'),'utf8')).toBe('hello')
      expect(existsSync(join(cwd,'blocked.txt'))).toBe(false)
      expect(approved).toEqual(['run_command','write_file'])
    } finally { rmSync(cwd,{recursive:true,force:true}) }
  })
})


describe('unattended scheduled runs', () => {
  it('only exposes read-only research tools and denies an unadvertised write', async () => {
    const { mkdtempSync, existsSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const cwd = mkdtempSync(join(tmpdir(), 'cm-schedule-'))
    try {
      const onToolCall = vi.fn()
      const a = new CodingAgent({ provider:'openai', model:'local-demo',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'not-needed',cwd,systemPrompt:'Test',messages:[],mode:'code', scheduledReadOnly:true }, { onToolCall })
      const stream = vi.spyOn(a as any, 'streamOpenAI')
        .mockResolvedValueOnce({ text:'', calls:[{id:'write',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'blocked.txt',content:'no'})}}] })
        .mockResolvedValueOnce({ text:'Done',calls:[] })
      await a.run('Perform read-only research')
      const names = stream.mock.calls[0][1].map((t: any) => t.function.name)
      expect(names.every((name: string) => ['web_search','think'].includes(name))).toBe(true)
      expect(existsSync(join(cwd,'blocked.txt'))).toBe(false)
      expect(onToolCall).toHaveBeenCalledWith(expect.objectContaining({name:'write_file',status:'denied'}))
    } finally { rmSync(cwd,{recursive:true,force:true}) }
  })
})

describe('scheduled stop through agent loop',()=>{
  it('aborts an in-flight research call and does not issue another model request',async()=>{
    const controller=new AbortController()
    const progress=vi.fn()
    let started!:()=>void
    const searchStarted=new Promise<void>(resolve=>{started=resolve})
    const searchFetch=vi.spyOn(publicWeb,'fetchPublicWeb').mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
      started()
      init?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})
    }))
    vi.stubGlobal('fetch',vi.fn(()=>Promise.resolve(new Response('{}',{status:404}))))
    const worker=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat',scheduledReadOnly:true,abortSignal:controller.signal},{onToolCall:progress})
    const stream=vi.spyOn(worker as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls:[{id:'public-search',type:'function',function:{name:'web_search',arguments:JSON.stringify({query:'fictional fixture'})}}]})
    const result=worker.run('Test stop')
    await searchStarted
    controller.abort()
    expect((await result).aborted).toBe(true)
    expect(searchFetch).toHaveBeenCalledTimes(1)
    searchFetch.mockRestore()
    expect(stream).toHaveBeenCalledTimes(1)
  })
})


describe('local runtime telemetry through real stream parser',()=>{
  it('reports actual native generation speed and last input count',async()=>{
    vi.stubGlobal('fetch',vi.fn(async(request:Request|string)=>{
      const url=typeof request==='string'?request:request.url
      if(url.endsWith('/v1/models'))return new Response(JSON.stringify({data:[{id:'local-demo',context_length:131072}]}))
      if(!url.endsWith('/chat/completions'))return new Response(null,{status:404})
      return sse([chunk({content:'READY'}),{choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:12345,completion_tokens:12},timings:{predicted_per_second:74.25}}])
    }))
    const onStats=vi.fn()
    const a=new CodingAgent({provider:'openai',model:'local-demo',baseUrl:'http://localhost:8080/v1',apiKey:'not-needed',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat'},{onStats})
    const result=await a.run('Ready?')
    expect(result).toMatchObject({contextWindow:131072,contextWindowSource:'runtime',promptTokens:12345,tokensPerSecond:74.25,throughputSource:'server',isLocal:true})
    expect(onStats).toHaveBeenLastCalledWith(expect.objectContaining({contextWindow:131072,promptTokens:12345,tokensPerSecond:74.25}))
  })
  it('withholds speed without reported output count and never estimates from text length',async()=>{
    vi.stubGlobal('fetch',vi.fn(async(request:Request|string)=>{
      const url=typeof request==='string'?request:request.url
      if(!url.endsWith('/chat/completions'))return new Response(null,{status:404})
      return sse([chunk({content:'A'.repeat(900)}),chunk({content:'B'.repeat(900)}),{choices:[{index:0,delta:{},finish_reason:'stop'}]}])
    }))
    const result=await agent().run('Ready?')
    expect(result).toMatchObject({contextWindowSource:'estimate',tokensPerSecond:null,promptTokens:null})
  })
  it('never measures cloud TPS, even if a custom stream includes timing fields',async()=>{
    const a=new CodingAgent({provider:'openai',model:'test',baseUrl:'https://api.openai.com/v1',apiKey:'fixture',cwd:'/',systemPrompt:'Test',messages:[],mode:'chat'}, {})
    vi.stubGlobal('fetch',vi.fn(async()=>sse([chunk({content:'READY'}),{choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:12345,completion_tokens:12},timings:{predicted_per_second:74.25}}])))
    const result=await a.run('Ready?')
    expect(result).toMatchObject({isLocal:false,tokensPerSecond:null,contextWindowSource:'estimate'})
  })
})
