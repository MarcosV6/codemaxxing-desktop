import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../src/store/appStore'
import type { Session } from '../src/types'
const session = (id:string): Session => ({id,title:id,messages:[],createdAt:1,updatedAt:1,provider:'custom',model:'local',cwd:'/demo',tokenCount:0,estimatedCost:0,mode:'chat'})
describe('chat submission safety', () => {
  let send = vi.fn()
  let compact = vi.fn()
  beforeEach(() => {
    send=vi.fn();compact=vi.fn()
    vi.stubGlobal('window',{electron:{agent:{send},sessionOps:{compact}}})
    useAppStore.setState({activeSession:session('a'),activeSessionId:'a',isRunning:false,modelSwitching:false,lastPromptTokens:null,currentStats:null,activeBrowserTabId:'tab-a'})
  })
  afterEach(()=>vi.unstubAllGlobals())
  it('handles native preflight refusals and releases composer without phantom user message',async()=>{
    send.mockResolvedValue({ok:false,error:'No credentials configured'})
    expect(await useAppStore.getState().sendMessage('message',undefined,'a')).toBe(false)
    const state=useAppStore.getState()
    expect(state.isRunning).toBe(false)
    expect(state.activeSession?.messages.map(m=>m.type)).toEqual(['error'])
  })
  it('stops after one failed auto-compaction without transmitting',async()=>{
    useAppStore.setState({lastPromptTokens:95,currentStats:{contextWindow:100,tokensPerSecond:null,isLocal:true},appConfig:{...useAppStore.getState().appConfig,autoCompactEnabled:true,autoCompactThreshold:.85}})
    compact.mockResolvedValue({ok:false,error:'compact failed'})
    expect(await useAppStore.getState().sendMessage('message',undefined,'a')).toBe(false)
    expect(compact).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    expect(useAppStore.getState().isRunning).toBe(false)
  })
  it('rejects stale composer origin before transmitting',async()=>{
    expect(await useAppStore.getState().sendMessage('message',undefined,'b')).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
  it('uses the originating session and bound browser tab and will not clear another chat on reject',async()=>{
    let finish:(result:unknown)=>void=()=>{}
    send.mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
    const pending=useAppStore.getState().sendMessage('message',undefined,'a')
    useAppStore.setState({activeSession:session('b'),activeSessionId:'b',isRunning:false,activeBrowserTabId:'tab-b'})
    finish({ok:false,error:'fixture rejected'})
    expect(await pending).toBe(false)
    expect(send.mock.calls[0][0]).toMatchObject({sessionId:'a',browserTabId:'tab-a'})
    expect(useAppStore.getState().activeSession?.messages).toEqual([])
  })
})
