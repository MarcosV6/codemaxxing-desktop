import {describe, it, expect} from 'vitest'
import { contextReading, speedReading } from '../src/utils/runtimeTelemetry'
import type { RuntimeTelemetry } from '../src/types/runtimeTelemetry'
const stats: RuntimeTelemetry = {contextWindow:131072,isLocal:true,tokensPerSecond:55.5,contextWindowSource:'runtime',throughputSource:'server'}
describe('runtime indicator display evidence',()=>{
  it('separates actual context from estimates and does not show cloud guesses',()=>{
    expect(contextReading(stats,true)).toEqual({tokens:131072,source:'runtime',verified:true})
    expect(contextReading({...stats,contextWindowSource:'estimate'},true)?.verified).toBe(false)
    expect(contextReading({...stats,contextWindowSource:'estimate'},false)).toBeNull()
    expect(contextReading({...stats,contextWindowSource:'provider'},false)?.verified).toBe(true)
    expect(contextReading(null,true,131072)?.tokens).toBe(131072)
  })
  it('formats native speed and observed approximate stream speed separately',()=>{
    expect(speedReading(stats)?.label).toBe('55.5 tok/s')
    expect(speedReading({...stats,throughputSource:'observed-stream'})?.label).toBe('~55.5 tok/s')
    expect(speedReading({...stats,throughputSource:undefined})).toBeNull()
    expect(speedReading({...stats,isLocal:false})).toBeNull()
  })
})
