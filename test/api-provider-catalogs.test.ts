import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AuthCredential } from '../electron/core/auth'
import { isKnownProviderBaseUrl, isCatalogProvider, qwenKeyMatchesPlan, requireQwenInteractiveUsage } from '../electron/core/providerEndpoints'
import { listCloudModels, ModelAccessCatalog } from '../electron/core/providerModels'
import { getJson } from '../electron/core/localModels'

const response = (data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
const credential=(provider:string,baseUrl:string,method:AuthCredential['method']='api-key'):AuthCredential=>({provider,baseUrl,method,apiKey:'fixture-key',createdAt:'fixture'})
afterEach(()=>vi.unstubAllGlobals())

describe('provider-owned endpoints',()=>{
  it('pins keys to their official vendor and allows explicit custom local URLs',()=>{
    expect(isKnownProviderBaseUrl('gemini','https://generativelanguage.googleapis.com/v1beta/openai/')).toBe(true)
    expect(isKnownProviderBaseUrl('gemini','https://api.openai.com/v1')).toBe(false)
    expect(isKnownProviderBaseUrl('openrouter','https://openrouter.ai/api/v1')).toBe(true)
    expect(isKnownProviderBaseUrl('openrouter','https://openrouter.ai.example/api/v1')).toBe(false)
    expect(isKnownProviderBaseUrl('openai','https://api.openai.com/v1?target=other')).toBe(false)
    expect(isKnownProviderBaseUrl('anthropic','https://api.anthropic.com@attacker.example')).toBe(false)
    expect(isKnownProviderBaseUrl('custom','http://127.0.0.1:8080/v1')).toBe(true)
    expect(isKnownProviderBaseUrl('custom','https://private.example/v1')).toBe(true)
    expect(isKnownProviderBaseUrl('custom','http://user:password@127.0.0.1:8080/v1')).toBe(false)
    expect(isKnownProviderBaseUrl('lmstudio','http://[::1]:1234/v1')).toBe(true)
    expect(isKnownProviderBaseUrl('ollama','http://localhost:11434/v1')).toBe(true)
    expect(isKnownProviderBaseUrl('ollama','https://example.com/v1')).toBe(false)
    expect(isCatalogProvider('constructor')).toBe(false)
    expect(isKnownProviderBaseUrl('unknown','https://api.openai.com/v1')).toBe(false)
  })
  it('accepts documented Qwen API regions and plans, not lookalike or arbitrary paths',()=>{
    for(const url of [
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
      'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1',
      'https://workspace-12.us-east-1.maas.aliyuncs.com/compatible-mode/v1',
      'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
      'https://coding-intl.dashscope.aliyuncs.com/v1',
    ]) expect(isKnownProviderBaseUrl('qwen',url)).toBe(true)
    for(const url of [
      'https://dashscope.aliyuncs.com.fake.org/compatible-mode/v1',
      'https://workspace-12.fake-region.maas.aliyuncs.com/compatible-mode/v1',
      'https://dashscope.aliyuncs.com/v1',
      'https://coding-intl.dashscope.aliyuncs.com/compatible-mode/v1',
      'http://dashscope.aliyuncs.com/compatible-mode/v1',
    ]) expect(isKnownProviderBaseUrl('qwen',url)).toBe(false)
  })
})

describe('authenticated catalogs',()=>{
  it('uses OpenRouter user-scoped catalog, filters unsupported modalities and never queries the public list',async()=>{
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>response({data:[
      {id:'vendor/real-model',name:'Real',architecture:{output_modalities:['text']},endpoints:['/api/v1/chat/completions']},
      {id:'vendor/only-images',architecture:{output_modalities:['image']}},
      {id:'vendor/no-chat',architecture:{output_modalities:['text']},endpoints:['/api/v1/responses']},
      {id:'bad <model>'},
    ]}))
    vi.stubGlobal('fetch',fetcher)
    const cred=credential('openrouter','https://openrouter.ai/api/v1','oauth')
    expect(await listCloudModels('openrouter',cred,'test',new ModelAccessCatalog())).toEqual({ok:true,models:[{id:'vendor/real-model',name:'Real'}]})
    expect(String(fetcher.mock.calls[0][0])).toBe('https://openrouter.ai/api/v1/models/user')
    expect(fetcher.mock.calls[0][1]).toMatchObject({headers:{Authorization:'Bearer fixture-key'},redirect:'error'})
  })
  it('uses Gemini’s documented OpenAI-compatible model list with exact IDs and filters common non-chat modalities',async()=>{
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>response({data:[{id:'gemini-fixture'},{id:'gemini-embedding'},{id:'veo-fixture'},{id:'imagen-fixture'}]}))
    vi.stubGlobal('fetch',fetcher)
    const cred=credential('gemini','https://generativelanguage.googleapis.com/v1beta/openai/')
    expect(await listCloudModels('gemini',cred,'test')).toEqual({ok:true,models:[{id:'gemini-fixture',name:'gemini-fixture'}]})
    expect(String(fetcher.mock.calls[0][0])).toBe('https://generativelanguage.googleapis.com/v1beta/openai/models')
  })
  it('uses the exact configured Qwen region or plan endpoint, reports unavailable catalogs without guessing',async()=>{
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>response({data:[{id:'qwen-fixture'}]}))
    vi.stubGlobal('fetch',fetcher)
    const cred=credential('qwen','https://dashscope-us.aliyuncs.com/compatible-mode/v1')
    expect(await listCloudModels('qwen',cred,'test')).toEqual({ok:true,models:[{id:'qwen-fixture',name:'qwen-fixture'}]})
    expect(String(fetcher.mock.calls[0][0])).toBe('https://dashscope-us.aliyuncs.com/compatible-mode/v1/models')
    fetcher.mockResolvedValueOnce(response({error:'unsupported model listing'},404))
    expect(await listCloudModels('qwen',cred,'test')).toMatchObject({ok:false,error:expect.stringContaining('region/plan URL')})
  })
  it('rejects legacy/wrong-host credentials without network access and distinguishes auth, scope and rate limits',async()=>{
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>response({error:'sensitive body'},401))
    vi.stubGlobal('fetch',fetcher)
    const gemini=credential('gemini','https://generativelanguage.googleapis.com/v1beta/openai')
    expect(await listCloudModels('gemini',{...gemini,baseUrl:'https://api.openai.com/v1'},'test')).toMatchObject({ok:false,reason:'auth'})
    expect(await listCloudModels('qwen',credential('qwen','https://dashscope.aliyuncs.com/compatible-mode/v1','cached-token'),'test')).toMatchObject({ok:false,reason:'auth'})
    expect(fetcher).not.toHaveBeenCalled()
    expect(await listCloudModels('gemini',gemini,'test')).toMatchObject({ok:false,reason:'auth',error:expect.stringContaining('(401)')})
    fetcher.mockResolvedValueOnce(response({error:'sensitive body'},403))
    expect(await listCloudModels('gemini',gemini,'test')).toMatchObject({ok:false,error:expect.stringContaining('(403)')})
    fetcher.mockResolvedValueOnce(response({error:'sensitive body'},429))
    const limited=await listCloudModels('gemini',gemini,'test')
    expect(limited).toMatchObject({ok:false,error:expect.stringContaining('(429)')})
    expect(JSON.stringify(limited)).not.toContain('sensitive body')
  })
  it('does not follow untrusted redirects during local authenticated metadata probes',async()=>{
    const fetcher=vi.fn(async (_url:string,_init?:RequestInit)=>response({},302))
    vi.stubGlobal('fetch',fetcher)
    expect(await getJson('http://127.0.0.1:8080/v1/models','local-token')).toBeNull()
    expect(fetcher.mock.calls[0][1]).toMatchObject({redirect:'error',headers:{Authorization:'Bearer local-token'}})
  })
})

it('keeps Qwen subscription keys separate and prevents unattended subscription inference',()=>{
  const standard='https://dashscope-us.aliyuncs.com/compatible-mode/v1'
  const plan='https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1'
  expect(qwenKeyMatchesPlan('sk-sp-fixture',plan)).toBe(true)
  expect(qwenKeyMatchesPlan('sk-sp-fixture',standard)).toBe(false)
  expect(qwenKeyMatchesPlan('sk-standard-fixture',plan)).toBe(false)
  expect(qwenKeyMatchesPlan('sk-standard-fixture',standard)).toBe(true)
  expect(()=>requireQwenInteractiveUsage('qwen','sk-sp-fixture',plan)).toThrow(/interactive/)
  expect(()=>requireQwenInteractiveUsage('qwen','sk-standard-fixture',standard)).not.toThrow()
})
