import { describe, it, expect, vi, afterEach } from 'vitest'
import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
import { CodingAgent } from '../electron/core/agent'

const tool: ChatCompletionFunctionTool = { type: 'function', function: { name: 'test', description: 'A fake tool', parameters: { type: 'object' } } }
const sse = (chunks: unknown[]) => new Response(chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
const chunk = (delta: unknown) => ({ id: 'mock', object: 'chat.completion.chunk', choices: [{ index: 0, delta }] })
const agent = (onText = vi.fn()) => new CodingAgent({ provider: 'openai', model: 'local-demo', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'not-needed', cwd: '/', systemPrompt: 'Test', messages: [], mode: 'chat' }, { onText })
afterEach(() => vi.unstubAllGlobals())

describe('local OpenAI-compatible streaming', () => {
  it('accepts streamed text and mixed indexed/unindexed function fragments with the upgraded SDK', async () => {
    vi.stubGlobal('fetch', vi.fn(async (request: Request | string) => {
      const url = String(typeof request === 'string' ? request : request.url)
      if (!url.endsWith('/chat/completions')) return new Response('{}', {status: 404})
      return sse([
        chunk({content: 'Hello'}),
        chunk({tool_calls:[{index:0,id:'call-a',function:{name:'test',arguments:'{"a":'}}]}),
        chunk({tool_calls:[{function:{arguments:'1}'}}]}),
        chunk({tool_calls:[{id:'call-b',function:{name:'test',arguments:{b:2}}}]}),
      ])
    }))
    const a = agent()
    const result = await (a as any).streamOpenAI([{role:'user',content:'Test'}], [tool])
    expect(result.text).toBe('Hello')
    expect(result.calls.map((c: any) => [c.id, JSON.parse(c.function.arguments)])).toEqual([['call-a',{a:1}],['call-b',{b:2}]])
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
