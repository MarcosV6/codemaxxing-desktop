import { describe, it, expect, vi, afterEach } from 'vitest'
import { parseLMStudioV1, parseLMStudioV0, parseOpenAIModels, enrichOllamaModels } from '../electron/core/localModels'
import { detectLMStudioContextWindow, detectOllamaContextWindow } from '../electron/core/modelContext'

const payload = { models: [
  { type: 'llm', key: 'bonsai', display_name: 'Bonsai 2.5', quantization: { name: 'Q2_0' }, max_context_length: 262144, capabilities: { vision: true, trained_for_tool_use: true }, loaded_instances: [{ id: 'bonsai-loaded', config: { context_length: 8192 } }] },
  { type: 'embedding', key: 'embed' },
  { type: 'llm', key: 'mimo', max_context_length: 262144, loaded_instances: [] },
] }
afterEach(() => vi.unstubAllGlobals())
describe('local model catalog', () => {
  it('separates loaded context from trained capacity and uses the instance ID', () => {
    const models = parseLMStudioV1(payload)!
    expect(models).toHaveLength(2)
    expect(models[0]).toMatchObject({ id: 'bonsai-loaded', name: 'Bonsai 2.5', loaded: true, contextLength: 8192, maxContextLength: 262144, supportsVision: true, supportsTools: true })
    expect(models[1]).toMatchObject({ id: 'mimo', loaded: false })
    expect(models[1].contextLength).toBeUndefined()
  })
  it('distinguishes a healthy empty result from incompatible JSON', () => {
    expect(parseLMStudioV1({ models: [] })).toEqual([])
    expect(parseLMStudioV1({ error: 'unauthorized' })).toBeNull()
    expect(parseOpenAIModels({ data: [] })).toEqual([])
  })
  it('never treats the maximum supported context as loaded in legacy results', () => {
    expect(parseLMStudioV0({ data: [{ id: 'qwen', type: 'llm', max_context_length: 262144, state: 'not-loaded' }] })?.[0]).toMatchObject({ id: 'qwen', loaded: false, maxContextLength: 262144 })
  })
  it('merges Ollama runtime context and VRAM without claiming unloaded models are resident', () => {
    const models = enrichOllamaModels([{ id: 'qwen', name: 'qwen' }, { id: 'mimo', name: 'mimo' }], { models: [{ name: 'qwen', context_length: 4096, size: 9000, size_vram: 8000 }] })
    expect(models[0]).toMatchObject({ loaded: true, contextLength: 4096, runtimeBytes: 9000, gpuBytes: 8000 })
    expect(models[1].loaded).toBe(false)
    expect(enrichOllamaModels([{ id: 'x', name: 'x' }], null)[0].loaded).toBeUndefined()
  })
  it('uses the actual LM Studio v1 context before legacy endpoints', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload))))
    expect(await detectLMStudioContextWindow('http://localhost:1234/v1', 'bonsai-loaded')).toBe(8192)
  })
  it('uses Ollama runtime context rather than the advertised maximum', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ models: [{ name: 'qwen', context_length: 4096 }] }))))
    expect(await detectOllamaContextWindow('http://localhost:11434/v1', 'qwen')).toBe(4096)
  })
})


it('keeps generic provider capacity separate from Basalt runtime allocation',()=>{
  const response={data:[{id:'qwen4',context_length:131072,meta:{n_ctx_train:1048576}}]}
  expect(parseOpenAIModels(response)?.[0]).toMatchObject({id:'qwen4',maxContextLength:1048576})
  expect(parseOpenAIModels(response)?.[0].contextLength).toBeUndefined()
  expect(parseOpenAIModels(response,true)?.[0]).toMatchObject({id:'qwen4',contextLength:131072,maxContextLength:1048576})
  expect(parseOpenAIModels(response,true)?.[0].loaded).toBeUndefined()
})
