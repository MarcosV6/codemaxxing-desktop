import { describe,it,expect,vi } from 'vitest'
import { discoverBasaltModels } from '../electron/core/basaltCatalog'
import { BASALT_ENDPOINT } from '../src/types/basalt'
import { isKnownProviderBaseUrl } from '../electron/core/providerEndpoints'
import { creatorEndpoint } from '../electron/core/creator'

const modelList={data:[{id:'Qwen4-local-alias'},{id:'second-local-model'}]}
const loaded={service:'basalt',model:'Qwen4-local-alias',loaded:true,cache_max_tokens:131072}
const fixture=(responses:Record<string,unknown>)=>vi.fn(async (url:RequestInfo|URL)=>{
  const target=new URL(String(url));expect(target.origin).toBe('http://127.0.0.1:8080')
  if(!(target.pathname in responses))throw new Error('Offline')
  return Response.json(responses[target.pathname])
})
describe('first-class Basalt provider discovery',()=>{
  it('uses the real server IDs, enriches only the matching model, and never sends credentials',async()=>{
    const request=fixture({'/v1/status':loaded,'/v1/models':modelList})
    const report=await discoverBasaltModels(request as typeof fetch)
    expect(report).toEqual({ok:true,models:[
      {id:'Qwen4-local-alias',name:'Qwen4-local-alias',loaded:true,contextLength:131072},
      {id:'second-local-model',name:'second-local-model'},
    ]})
    expect(request.mock.calls.map(c=>String(c[0]))).toEqual([BASALT_ENDPOINT+'/status',BASALT_ENDPOINT+'/models'])
    for(const [,init] of request.mock.calls as unknown as Array<[unknown,RequestInit]>){
      expect(init.redirect).toBe('error');expect(init.headers).toBeUndefined()
    }
  })
  it('rejects an unrelated OpenAI server and never trusts its catalog',async()=>{
    const request=fixture({'/v1/status':{service:'other'},'/v1/models':modelList})
    expect(await discoverBasaltModels(request as typeof fetch)).toMatchObject({ok:false})
    expect(request.mock.calls.some(c=>String(c[0]).endsWith('/models'))).toBe(false)
  })
  it('does not advertise fake IDs when offline, starting or catalog unavailable',async()=>{
    expect(await discoverBasaltModels(fixture({}) as typeof fetch)).toMatchObject({ok:false})
    const starting=vi.fn(async(input:RequestInfo|URL)=> String(input).endsWith('/status')?Response.json({service:'basalt',status:'starting'},{status:503}):Response.json({error:'starting'},{status:503}))
    expect(await discoverBasaltModels(starting as typeof fetch)).toEqual({ok:false,error:'Basalt is starting. Models will appear as soon as the engine reports them.'})
    expect(await discoverBasaltModels(fixture({'/health':{service:'basalt'},'/v1/models':{data:[]}}) as typeof fetch)).toEqual({ok:true,models:[]})
  })
  it('discovers an externally started, unloaded model and does not initiate loading',async()=>{
    const request=fixture({'/health':{service:'basalt',loaded:false},'/v1/models':{data:[{id:'custom-alias'}]}})
    expect(await discoverBasaltModels(request as typeof fetch)).toEqual({ok:true,models:[{id:'custom-alias',name:'custom-alias',loaded:false}]})
    expect(request.mock.calls.map(c=>new URL(String(c[0])).pathname)).toEqual(['/v1/status','/health','/v1/models'])
  })
  it('pins Basalt to its dedicated loopback without affecting custom provider routes',()=>{
    expect(isKnownProviderBaseUrl('basalt',BASALT_ENDPOINT)).toBe(true)
    for(const url of ['http://localhost:8080/v1','https://somewhere.invalid/v1','http://127.0.0.1:1234/v1'])
      expect(isKnownProviderBaseUrl('basalt',url)).toBe(false)
    expect(isKnownProviderBaseUrl('custom','http://localhost:8080/v1')).toBe(true)
    expect(creatorEndpoint('basalt',BASALT_ENDPOINT)).toBe(BASALT_ENDPOINT)
    expect(()=>creatorEndpoint('basalt','http://127.0.0.1:1234/v1')).toThrow()
  })
})
