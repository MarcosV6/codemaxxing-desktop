import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import {
  startRemoteServer,
  type PairedDevice,
  type RemoteServerHandle,
  type RemoteServerHandlers,
} from '../electron/core/remoteServer'

const activeServers: RemoteServerHandle[] = []

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((server) => server.stop()))
})

async function makeServer() {
  const privateSessions=new Set(['private-session'])
  const bus=new EventEmitter()
  const token = 'test-token'
  const device: PairedDevice = {
    id: 'dev_test',
    label: 'Beta tester',
    platform: 'browser',
    token,
    createdAt: Date.now(),
    lastSeenAt: null,
  }
  const handlers: RemoteServerHandlers = {
    isSessionAccessible: id=>!privateSessions.has(id),
    listSessions: async () => ({ ok: true, sessions: [{ id: 'session-1' }] }),
    getSession: async (id) => ({ ok: true, id }),
    createSession: async (opts) => ({ ok: true, opts }),
    deleteSession: async (id) => ({ ok: true, id }),
    agentSend: async () => ({ ok: true }),
    agentAbort: async () => ({ ok: true }),
    agentApproval: async () => ({ ok: true }),
    listProviders: async () => ({ ok: true, providers: [] }),
    appInfo: () => ({ name: 'Codemaxxing', version: 'test', platform: process.platform }),
    resolveToken: (presented) => presented === token ? device : null,
    touchDevice: () => {},
    redeemPairing: (code) => code === 'BETA42'
      ? { ok: true, device }
      : { ok: false, error: 'Invalid or expired pairing code' },
  }
  const server = await startRemoteServer({ port: 0, bus, handlers })
  activeServers.push(server)
  return { baseUrl: `http://127.0.0.1:${server.port}`, token, bus, privateSessions }
}

describe('remote API server', () => {
  it('exposes public health, protects sessions, and accepts a paired token', async () => {
    const { baseUrl, token } = await makeServer()

    const health = await fetch(`${baseUrl}/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true })

    const denied = await fetch(`${baseUrl}/api/sessions`)
    expect(denied.status).toBe(401)

    const paired = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'beta42', label: 'Browser', platform: 'browser' }),
    })
    expect(paired.status).toBe(200)
    expect((await paired.json() as { token?: string }).token).toBe(token)

    const sessions = await fetch(`${baseUrl}/api/sessions`, {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(sessions.status).toBe(200)
    expect(await sessions.json()).toEqual({ ok: true, sessions: [{ id: 'session-1' }] })
  })


  it('denies paired devices access to private Google chat actions and targeted streams', async () => {
    const {baseUrl,token}=await makeServer()
    const headers={authorization:`Bearer ${token}`,'content-type':'application/json'}
    for (const path of ['/api/sessions/private-session','/api/events?session=private-session']) {
      expect((await fetch(baseUrl+path,{headers})).status).toBe(404)
    }
    expect((await fetch(baseUrl+'/api/sessions/private-session',{method:'DELETE',headers})).status).toBe(404)
    for(const [action,payload] of [['send',{message:'fixture'}],['abort',{}],['approval',{decision:'allow',callId:'x'}]] as const) {
      expect((await fetch(baseUrl+'/api/agent/'+action,{method:'POST',headers,body:JSON.stringify({sessionId:'private-session',...payload})})).status).toBe(404)
    }
    expect((await fetch(baseUrl+'/api/sessions/session-1',{headers})).status).toBe(200)
  })
  it('filters private and unscoped events even on existing paired SSE streams', async () => {
    const {baseUrl,token,bus,privateSessions}=await makeServer()
    const controller=new AbortController()
    const response=await fetch(baseUrl+'/api/events',{headers:{authorization:`Bearer ${token}`},signal:controller.signal})
    const reader=response.body!.getReader()
    try {
      const decoder=new TextDecoder()
      let content=decoder.decode((await reader.read()).value)
      expect(content).toContain('event: open')
      bus.emit('agent:text',{sessionId:'private-session',delta:'NEVER_GOOGLE_DATA'})
      bus.emit('agent:text',{delta:'NEVER_UNSCOPED_DATA'})
      privateSessions.add('newly-private')
      bus.emit('agent:toolCall',{sessionId:'newly-private',call:{secret:'NEVER_NEW_PRIVATE'}})
      bus.emit('agent:text',{sessionId:'session-1',delta:'PUBLIC_CONTROL'})
      for (let i=0;i<4&&!content.includes('PUBLIC_CONTROL');i++) content+=decoder.decode((await reader.read()).value)
      expect(content).toContain('PUBLIC_CONTROL')
      expect(content).not.toMatch(/NEVER_/)
    } finally { controller.abort(); await reader.cancel().catch(()=>{}) }
  })

  it('rejects oversized request bodies before JSON parsing', async () => {
    const { baseUrl } = await makeServer()
    const response = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'NOPE00', padding: 'x'.repeat(1024 * 1024) }),
    })
    expect(response.status).toBe(413)
  })

  it('throttles repeated failed pairing attempts', async () => {
    const { baseUrl } = await makeServer()
    let response: Response | null = null
    for (let attempt = 0; attempt < 21; attempt++) {
      response = await fetch(`${baseUrl}/api/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'NOPE00' }),
      })
    }
    expect(response?.status).toBe(429)
    expect(response?.headers.get('retry-after')).toBe('60')
  })
})
