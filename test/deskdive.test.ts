import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { localDesktopEndpoint, unpackDesktopObservation, validateDesktopAction, runDesktopTask, fingerprintDeskDiveExecutable, verifyDeskDiveSelection } from '../electron/core/deskdive'

const envelope = { session_id: 'test', generation_id: 1, seq: 1, command_id: 'test-1', observation_id: 1, scene_revision: 1 }
const observation = { content: [{ type: 'text', text: JSON.stringify({ envelope, width: 1024, height: 768, bounds: [0, 0, 1024, 768] }) }, { type: 'image', mimeType: 'image/jpeg', data: '/9j/2Q==' }] }
const click = { click: { target: { point: { x: 0.5, y: 0.5 } }, button: 'left', count: 1 } }
const call = (name: string, args: unknown) => ({ choices: [{ message: { content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] })
const finished = { choices: [{ message: { content: 'Done' } }] }
const input = { executable: '/not-run/deskdive', baseURL: 'http://127.0.0.1:1234/v1', apiKey: '', model: 'fixture', prompt: 'Inspect this test window', allowActions: true }
function setup(responses: unknown[], approved: boolean) {
  const signal = new AbortController().signal
  const event = vi.fn()
  const approve = vi.fn(async () => approved)
  const mcp = {
    connect: vi.fn(async () => {}), getServerVersion: () => ({ name: 'deskdive', version: '0.5.0' }),
    listTools: vi.fn(async () => ({ tools: ['desktop_observe','desktop_act','session_status','session_stop'].map(name => ({ name })) })),
    close: vi.fn(async () => {}),
    callTool: vi.fn(async ({name}: {name:string}) => name === 'desktop_observe' ? observation :
      { content: [{ type: 'text', text: JSON.stringify({status:'executed'}) }] }),
  }
  const model = { create: vi.fn(async () => responses.shift()) }
  const transport = { close: vi.fn(async () => {}) }
  // The actual SDK is exercised by other MCP tests; this fixture isolates the
  // desktop bridge from all real screen, pointer and model-server access.
  const deps = { mcp, model, transport } as unknown as Parameters<typeof runDesktopTask>[2]
  return { signal, event, approve, mcp, model, transport, deps }
}
describe('DeskDive desktop integration', () => {
  it('remembers the selected executable, refusing a changed binary before launch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskdive-selection-'))
    try {
      const file = join(dir, process.platform === 'win32' ? 'deskdive.exe' : 'deskdive')
      writeFileSync(file, 'fixture binary')
      const selection = fingerprintDeskDiveExecutable(file)
      expect(verifyDeskDiveSelection(selection)).toBe(file)
      writeFileSync(file, 'changed fixture binary')
      expect(() => verifyDeskDiveSelection(selection)).toThrow(/changed/)
    } finally { rmSync(dir, {recursive:true,force:true}) }
  })
  it('requires loopback, never permits cloud or userinfo endpoints', () => {
    expect(localDesktopEndpoint('http://localhost:1234/v1/')).toBe('http://127.0.0.1:1234/v1')
    expect(localDesktopEndpoint('http://[::1]:8080/v1')).toBe('http://[::1]:8080/v1')
    for (const url of ['https://api.openai.com/v1', 'http://127.0.0.1.evil.example/v1', 'http://u:p@127.0.0.1/v1', 'file:///tmp/test', 'http://192.168.1.1/v1']) {
      expect(() => localDesktopEndpoint(url)).toThrow()
    }
  })
  it('keeps observation images in vision content and rejects invalid payloads', () => {
    expect(unpackDesktopObservation(observation).image).toBe('data:image/jpeg;base64,/9j/2Q==')
    expect(unpackDesktopObservation(observation).envelope).toEqual(envelope)
    expect(() => unpackDesktopObservation({ content: [] })).toThrow()
    expect(() => unpackDesktopObservation({ isError: true, ...observation })).toThrow()
  })
  it('rejects arbitrary actions, multiple keys and out-of-bounds points', () => {
    expect(validateDesktopAction(click)).toEqual(click)
    expect(() => validateDesktopAction({ hold: { duration_ms: 500 } })).toThrow()
    expect(() => validateDesktopAction({ ...click, text: 'unexpected' })).toThrow()
    expect(() => validateDesktopAction({ click: { ...click.click, target: {point:{x:2,y:0.1}} } })).toThrow()
  })
  it('requires explicit approval, does not call action on denial, and stops', async () => {
    const f = setup([call('desktop_observe', {}), call('desktop_act', { action: click })], false)
    const result = await runDesktopTask(input, f, f.deps)
    expect(result.stopped).toBe(true)
    expect(f.approve).toHaveBeenCalledTimes(1)
    expect(f.mcp.callTool.mock.calls.map(c => c[0].name)).toEqual(['desktop_observe','session_stop'])
    expect(f.mcp.close).toHaveBeenCalled()
  })
  it('submits one approved action bound to the actual observation, then observes again', async () => {
    const f = setup([call('desktop_observe', {}), call('desktop_act', {action:click,envelope:{forged:true}}), call('desktop_observe', {}), finished], true)
    const result = await runDesktopTask(input,f,f.deps)
    expect(result.ok).toBe(true)
    expect(f.approve).toHaveBeenCalledTimes(1)
    const actionArgs = f.mcp.callTool.mock.calls[1][0] as any
    expect(actionArgs.arguments).toEqual({ action: click, envelope, post_action:'automatic', return_observation:false })
    expect(f.mcp.callTool.mock.calls.map(c => c[0].name)).toEqual(['desktop_observe','desktop_act','desktop_observe','session_stop'])
    expect(f.event.mock.calls.some(c => c[0].kind === 'observation')).toBe(true)
  })
  it('never acts in read-only mode or without a fresh observation', async () => {
    for (const allowActions of [false,true]) {
      const f=setup([call('desktop_act',{action:click})],true)
      const result=await runDesktopTask({...input,allowActions},f,f.deps)
      expect(result.ok).toBe(false)
      expect(f.approve).not.toHaveBeenCalled()
      expect(f.mcp.callTool).not.toHaveBeenCalled()
    }
  })
  it('does not connect to MCP when model endpoint is not local', async () => {
    const f=setup([],true)
    const result=await runDesktopTask({...input,baseURL:'https://api.openai.com/v1'},f,f.deps)
    expect(result.ok).toBe(false); expect(f.mcp.connect).not.toHaveBeenCalled()
  })
})

it('round-trips actual MCP stdio without touching the desktop', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js')
  const { fileURLToPath } = await import('node:url')
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('./fixtures/deskdive-mcp-fixture.mjs', import.meta.url))] })
  const mcp = new Client({name:'test',version:'1'}, {capabilities:{}})
  const requests: any[] = []
  const responses = [call('desktop_observe', {}), finished]
  const model = { create: vi.fn(async (request) => { requests.push(structuredClone(request)); return responses.shift() }) }
  const f=setup([],false)
  const deps={ mcp, transport, model } as unknown as Parameters<typeof runDesktopTask>[2]
  const result=await runDesktopTask({...input,allowActions:false},f,deps)
  expect(result.ok).toBe(true)
  expect(f.approve).not.toHaveBeenCalled()
  const next=JSON.stringify(requests[1].messages)
  expect(next).toContain('data:image/jpeg;base64,/9j/2Q==')
  expect(requests[1].messages.filter((m:any)=>m.role==='tool').some((m:any)=>m.content.includes('/9j/2Q=='))).toBe(false)
}, 15_000)
