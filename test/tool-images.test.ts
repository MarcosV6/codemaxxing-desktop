import { describe, expect, it, vi, afterEach } from 'vitest'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
import { CodingAgent, estimateContextTokens } from '../electron/core/agent'
import { prepareToolImagesForModel, contextDigestText } from '../electron/core/toolImages'
import { classifyAgentError } from '../src/store/appStore'
const screenshot = 'A'.repeat(535096)
const image = JSON.stringify({ type:'image', mime:'image/png', base64:screenshot, source:'preview' })
const call = (id:string,name:string) => ({ id, type:'function' as const, function:{name,arguments:'{}'} })
const messages:ChatCompletionMessageParam[] = [
  {role:'user',content:'Make a website'},
  {role:'assistant',content:null,tool_calls:[call('a','screenshot_preview'), call('b','list_files')]},
  {role:'tool',tool_call_id:'a',content:image},
  {role:'tool',tool_call_id:'b',content:'index.html'},
  {role:'user',content:'How did it look?'},
]
const agent=()=>new CodingAgent({provider:'openai',model:'qwen4',baseUrl:'http://127.0.0.1:8080/v1',apiKey:'not-needed',cwd:'/',systemPrompt:'Test',messages:[]},{})
afterEach(()=>vi.unstubAllGlobals())
describe('image tool history',()=>{
  it('repairs persisted image results on the wire and does not split a tool batch',()=>{
    const wire=prepareToolImagesForModel(messages)
    expect(wire.map(m=>m.role)).toEqual(['user','assistant','tool','tool','user','user'])
    expect(wire[2].content).not.toContain(screenshot.slice(0,100))
    expect(wire[3].content).toBe('index.html')
    expect(wire[4].content).toEqual(expect.arrayContaining([{type:'image_url',image_url:{url:'data:image/png;base64,'+screenshot}}]))
    expect(messages[2].content).toBe(image)
    expect(estimateContextTokens('Test',[],messages)).toBeLessThan(5000)
    expect(contextDigestText(messages[2],800)).not.toContain(screenshot.slice(0,100))
  })
  it('omits old/off-device and orphan visuals while preserving other tool JSON',()=>{
    const legacy:ChatCompletionMessageParam[]=[{role:'tool',tool_call_id:'missing',content:image},{role:'tool',tool_call_id:'other',content:'{"foo":"bar"}'}]
    const repaired=prepareToolImagesForModel(legacy)
    expect(repaired).toHaveLength(2);expect(repaired[0].content).not.toContain(screenshot.slice(0,100));expect(repaired[1].content).toBe('{"foo":"bar"}')
    expect(prepareToolImagesForModel(messages,true,()=>false)).toHaveLength(messages.length)
    expect(prepareToolImagesForModel(messages,false)[2].content).toContain('omitted')
  })
  it('sends actual image_url, not giant text, to the current local model',async()=>{
    const seen:any[]=[]
    vi.stubGlobal('fetch',vi.fn(async(req:Request|string,init?:RequestInit)=>{
      const url=typeof req==='string'?req:req.url
      if(!url.endsWith('/chat/completions'))return new Response('{}',{status:404})
      seen.push(JSON.parse(typeof init?.body==='string'?init.body:await (req as Request).clone().text()))
      return new Response('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
    }))
    const result=await (agent() as any).streamOpenAI(messages,[])
    expect(result.text).toBe('OK')
    const body=seen[0].messages
    expect(body.filter((m:any)=>m.role==='tool').every((m:any)=>m.content.length<300)).toBe(true)
    expect(body.some((m:any)=>Array.isArray(m.content)&&m.content.some((p:any)=>p.type==='image_url'&&p.image_url.url.startsWith('data:image/png;base64,')))).toBe(true)
  })
  it('recognizes actual context overflow separately from generic model metadata errors',()=>{
    expect(classifyAgentError('400 context_length_exceeded')).toBe('context_overflow')
    expect(classifyAgentError('This request is too large for the model context')).toBe('context_overflow')
    expect(classifyAgentError('Could not report context window metadata')).toBe('generic')
  })
})

it('keeps tool results first and merges following user text with actual Anthropic image evidence',async()=>{
  const seen:any[]=[]
  vi.stubGlobal('fetch',vi.fn(async(req:Request|string,init?:RequestInit)=>{
    const url=typeof req==='string'?req:req.url
    if(!url.includes('/messages'))return new Response('{}',{status:404})
    seen.push(JSON.parse(typeof init?.body==='string'?init.body:await (req as Request).clone().text()))
    return new Response('data: {"type":"message_stop"}\n\n',{headers:{'content-type':'text/event-stream'}})
  }))
  const a=new CodingAgent({provider:'anthropic',model:'local-fixture',baseUrl:'http://127.0.0.1:1234',apiKey:'fixture',cwd:'/',systemPrompt:'Test',messages:[]},{})
  // This fixture models already-authorized visual evidence from the current
  // run; cloud history is otherwise omitted when changing providers.
  ;(a as any).currentVisualToolCalls.add('a')
  try { await (a as any).streamAnthropic(messages,[]) } catch { /* mock ends at message_stop */ }
  const last=seen[0]?.messages?.at(-1)?.content
  expect(last?.map((p:any)=>p.type)).toEqual(['tool_result','tool_result','text','text','image','text'])
  expect(last[0].content).not.toContain(screenshot.slice(0,100))
  expect(last[4].source.data).toBe(screenshot)
  expect(last[5].text).toBe('How did it look?')
})

it('keeps Responses API function-call pairing and uses input_image only for current approved visual output',async()=>{
  const seen:any[]=[]
  vi.stubGlobal('fetch',vi.fn(async(req:Request|string,init?:RequestInit)=>{
    const url=typeof req==='string'?req:req.url
    if(!url.endsWith('/responses'))return new Response('{}',{status:404})
    seen.push(JSON.parse(typeof init?.body==='string'?init.body:await (req as Request).clone().text()))
    return new Response('data: {"type":"response.output_text.delta","delta":"READY"}\n\ndata: {"type":"response.completed","response":{}}\n\n',{headers:{'content-type':'text/event-stream'}})
  }))
  const a=new CodingAgent({provider:'openai',credentialProvider:'openai',model:'gpt-fixture',baseUrl:'https://api.openai.com/v1',apiKey:'fixture',cwd:'/',systemPrompt:'Test',messages:[]},{})
  ;(a as any).currentVisualToolCalls.add('a')
  const result=await (a as any).streamOpenAIResponses(messages,[])
  expect(result.text).toBe('READY')
  const input=seen[0].input
  const calls=input.filter((i:any)=>i.type==='function_call')
  const outputs=input.filter((i:any)=>i.type==='function_call_output')
  expect(calls.map((i:any)=>i.call_id)).toEqual(outputs.map((i:any)=>i.call_id))
  expect(outputs[0].output).not.toContain(screenshot.slice(0,100))
  expect(input.some((i:any)=>Array.isArray(i.content)&&i.content.some((p:any)=>p.type==='input_image'&&p.image_url==='data:image/png;base64,'+screenshot))).toBe(true)
})
