import { describe,it,expect } from 'vitest'
import { BASALT_DEFAULTS } from '../src/types/basalt'
import { validateBasaltSettings,buildBasaltConfig,parseBasaltStatus } from '../electron/core/basaltControl'
const s={...BASALT_DEFAULTS,model:'C:\\Users\\Test User\\Basalt\\models\\Qwen4.basalt'}
describe('Basalt runtime settings',()=>{
  it('uses the verified 128K INT8 baseline on loopback, not a shell command',()=>{
    const c=buildBasaltConfig(s)
    expect(c.server).toEqual({host:'127.0.0.1',port:8080})
    expect(c.models[0]).toMatchObject({model:s.model,'max-context':131072,kv:'int8','resident-budget-gib':10,'vram-reserve-mib':768,'max-running':1,'kv-pool':'full',alias:'qwen4',vision:'dynamic'})
  })
  it('rejects non-model files, invalid ranges, and arbitrary choice strings',()=>{
    for(const changes of [{context:1},{kv:'foo'},{ramBudget:-1},{vramReserve:0},{effort:'invalid'},{vision:'dynamic'},{idleUnload:-3},{model:17}])expect(()=>validateBasaltSettings({...s,...changes})).toThrow()
    expect(()=>buildBasaltConfig({...s,model:'C:\\x.exe'})).toThrow()
  })
  it('drops arbitrary renderer fields and encodes allowed settings only',()=>{
    const input=validateBasaltSettings({...s,host:'0.0.0.0',port:9999,shell:'malicious',effort:'low',idleUnload:120})
    expect(buildBasaltConfig(input).server).toEqual({host:'127.0.0.1',port:8080})
    expect(buildBasaltConfig(input).models[0]).toMatchObject({'reasoning-effort':'low','idle-unload':120})
    expect(input).not.toHaveProperty('shell')
  })
  it('rejects another service and displays no fabricated timing',()=>{
    expect(parseBasaltStatus({service:'other',loaded:true})).toBeNull()
    expect(parseBasaltStatus({service:'basalt',loaded:false})?.lastTps).toBeUndefined()
  })
  it('reads server allocation, completion rate, and request count only when reported',()=>{
    const p=parseBasaltStatus({service:'basalt',model:'qwen4',loaded:true,cache_max_tokens:131072,activity:{in_flight:1},last_timings:{predicted_per_second:41.5,prompt_per_second:840,predicted_n:40}})
    expect(p).toMatchObject({model:'qwen4',loaded:true,context:131072,busy:1,lastTps:41.5,lastPrefill:840,lastTokens:40})
  })
  it('handles startup and rejects invalid metrics',()=>{
    const p=parseBasaltStatus({service:'basalt',status:'starting',percent:12,last_timings:{predicted_per_second:-1}})
    expect(p).toMatchObject({loading:true,progress:12,loaded:false})
    expect(p?.lastTps).toBeUndefined()
  })
})
