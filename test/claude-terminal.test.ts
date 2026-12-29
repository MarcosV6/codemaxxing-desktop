import { describe, it, expect, vi } from 'vitest'
import { ClaudeTerminalHost, OFFICIAL_WINGET_ARGS, checkedTerminalSize, checkedTerminalCwd } from '../electron/core/claudeTerminal'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IPty } from 'node-pty'

const id='claude_session_123456789'
const other='claude_session_987654321'
function fixture(){
  let data:((text:string)=>void)|undefined,exit:((ev:{exitCode:number;signal?:number})=>void)|undefined
  const write=vi.fn(),resize=vi.fn(),kill=vi.fn()
  const dataDispose=vi.fn(()=>{data=undefined}),exitDispose=vi.fn(()=>{exit=undefined})
  const pty:Pick<IPty,'write'|'resize'|'kill'|'onData'|'onExit'>={
    write,resize,kill,
    onData:cb=>{data=cb;return {dispose:dataDispose}},
    onExit:cb=>{exit=cb;return {dispose:exitDispose}},
  }
  const spawn=vi.fn(async()=>pty),find=vi.fn(async()=>resolve('fixture-claude')),installer=vi.fn(async()=>resolve('fixture-winget'))
  const host=new ClaudeTerminalHost(find,spawn,installer)
  const events={data:vi.fn(),exit:vi.fn()}
  const request={id,cwd:tmpdir(),cols:100,rows:35}
  return {host,events,request,spawn,find,installer,pty,write,resize,kill,dataDispose,exitDispose,emitData:(t:string)=>data?.(t),emitExit:(exitCode:number)=>exit?.({exitCode})}
}
describe('native terminal routing and lifecycle',()=>{
  it('passes the installed executable directly and never injects a prompt, token or permission flag',async()=>{
    const f=fixture();await f.host.start(f.request,f.events)
    expect(f.spawn).toHaveBeenCalledExactlyOnceWith(resolve('fixture-claude'),checkedTerminalCwd(tmpdir()),{cols:100,rows:35},[])
    expect(f.installer).not.toHaveBeenCalled()
    f.emitData('official CLI output')
    expect(f.events.data).toHaveBeenCalledExactlyOnceWith(id,'official CLI output')
    expect(f.host.write(other,'wrong session')).toBe(false)
    expect(f.host.write(id,'hello\r')).toBe(true)
    expect(f.write).toHaveBeenCalledExactlyOnceWith('hello\r')
    expect(f.host.resize(id,{cols:120,rows:45})).toBe(true)
    expect(f.resize).toHaveBeenCalledExactlyOnceWith(120,45)
    expect(f.host.resize(other,{cols:120,rows:45})).toBe(false)
    expect(f.host.write(id,'x'.repeat(16_385))).toBe(false)
    expect(f.host.resize(id,{cols:0,rows:10})).toBe(false)
    expect(f.host.stop(other)).toBe(false)
    expect(f.host.stop(id)).toBe(true)
    expect(f.kill).toHaveBeenCalledTimes(1)
    expect(f.host.write(id,'after stop')).toBe(false)
    expect(f.dataDispose).toHaveBeenCalledTimes(1)
    expect(f.exitDispose).toHaveBeenCalledTimes(1)
  })
  it('reports real exit and allows a new session; denies overlapping starts',async()=>{
    const f=fixture();await f.host.start(f.request,f.events)
    await expect(f.host.start({...f.request,id:other},f.events)).rejects.toThrow('already open')
    f.emitExit(0)
    expect(f.events.exit).toHaveBeenCalledExactlyOnceWith(id,{exitCode:0})
    await f.host.start({...f.request,id:other},f.events)
    expect(f.spawn).toHaveBeenCalledTimes(2)
    f.host.stop()
  })
  it('cancels a pending native spawn and kills it if it arrives late',async()=>{
    const f=fixture()
    let finish!:(pty:typeof f.pty)=>void
    f.spawn.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const pending=f.host.start(f.request,f.events)
    await Promise.resolve();await Promise.resolve()
    expect(f.host.stop(id)).toBe(true)
    finish(f.pty)
    await expect(pending).rejects.toThrow('cancelled')
    expect(f.kill).toHaveBeenCalledTimes(1)
    expect(f.host.write(id,'no input')).toBe(false)
    expect(f.events.data).not.toHaveBeenCalled()
  })
  it('allows only the fixed official WinGet package and does not auto-accept agreements',async()=>{
    const f=fixture();await f.host.start(f.request,f.events,'install')
    expect(f.find).not.toHaveBeenCalled()
    expect(f.spawn).toHaveBeenCalledExactlyOnceWith(resolve('fixture-winget'),checkedTerminalCwd(tmpdir()),{cols:100,rows:35},[...OFFICIAL_WINGET_ARGS])
    expect(OFFICIAL_WINGET_ARGS).toEqual(['install','--id','Anthropic.ClaudeCode','--exact'])
    f.host.stop()
  })
  it('rejects nonexistent folders, invalid session dimensions, and missing clients',async()=>{
    expect(()=>checkedTerminalCwd(join(tmpdir(),'CMX_NO_SUCH_DIRECTORY_123456789'))).toThrow()
    expect(()=>checkedTerminalSize({cols:401,rows:30})).toThrow()
    expect(()=>checkedTerminalSize({cols:100,rows:2.5})).toThrow()
    const f=fixture();f.find.mockResolvedValueOnce(null as unknown as string)
    await expect(f.host.start(f.request,f.events)).rejects.toThrow('Install the official')
    expect(f.spawn).not.toHaveBeenCalled()
  })
})
