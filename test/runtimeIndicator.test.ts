import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,it,expect,vi} from 'vitest'
import type {RuntimeTelemetry} from '../src/types/runtimeTelemetry'
const {state}=vi.hoisted(()=>({state:{activeSession:{id:'demo',provider:'custom',model:'qwen4',estimatedCost:0},currentStats:null as RuntimeTelemetry|null,credentials:[{provider:'custom',baseUrl:'http://127.0.0.1:8080/v1'}],appConfig:{},currentUsage:null,mcpStatuses:{},updateAvailable:null,setDrawer:()=>{}}}))
vi.mock('../src/store/appStore',()=>({useAppStore:(select:(data:typeof state)=>unknown)=>select(state)}))
import {RuntimeIndicator} from '../src/components/Shared/RuntimeIndicator'

describe('rendered runtime indicator',()=>{
  it('shows verified 128K context and measured local TPS in the chat',()=>{
    state.activeSession.provider='custom'
    state.currentStats={isLocal:true,contextWindowSource:'runtime',contextWindow:131072,promptTokens:900,tokensPerSecond:55.5,throughputSource:'server'}
    const html=renderToStaticMarkup(React.createElement(RuntimeIndicator))
    expect(html).toContain('900 / 128K')
    expect(html).toContain('55.5 tok/s')
  })
  it('clearly labels budget estimates and stream-estimated speed',()=>{
    state.currentStats={isLocal:true,contextWindowSource:'estimate',contextWindow:32000,promptTokens:900,tokensPerSecond:55.5,throughputSource:'observed-stream'}
    const html=renderToStaticMarkup(React.createElement(RuntimeIndicator))
    expect(html).toContain('~32k budget')
    expect(html).toContain('~55.5 tok/s')
  })
  it('does not display fabricated cloud estimates or cloud speed',()=>{
    state.activeSession.provider='openai'
    state.currentStats={isLocal:false,contextWindowSource:'estimate',contextWindow:400000,promptTokens:900,tokensPerSecond:300,throughputSource:'server'}
    const html=renderToStaticMarkup(React.createElement(RuntimeIndicator))
    expect(html).not.toContain('400k')
    expect(html).not.toContain('tok/s')
  })
})
