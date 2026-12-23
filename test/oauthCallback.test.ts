import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer, get, type ServerResponse } from 'node:http'
import { renderOAuthCallbackPage, respondOAuthCallback, type CallbackProvider, type CallbackOutcome } from '../electron/core/oauthCallbackPage'

const { openExternal, saveCredential } = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => {}),
  saveCredential: vi.fn(),
}))
vi.mock('electron', () => ({ shell: { openExternal } }))
vi.mock('../electron/core/auth.js', () => ({ saveCredential }))

import { loginOpenAICodexOAuth } from '../electron/core/openaiOAuth'

function readHttp(url: string): Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    get(url, { agent: false, headers: { Connection: 'close' } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }))
      res.on('error', reject)
    }).on('error', reject)
  })
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  openExternal.mockImplementation(async () => {})
})

describe('local OAuth callback presentation', () => {
  it('renders all providers with static success and failure states and no external assets or script', () => {
    const cases: CallbackProvider[] = ['openai', 'anthropic', 'google', 'openrouter']
    const names = ['ChatGPT', 'Claude', 'Google', 'OpenRouter']
    const outcomes: CallbackOutcome[] = ['success', 'missing-code', 'state-mismatch', 'denied', 'exchange-failed']
    for (const [i, provider] of cases.entries()) {
      for (const outcome of outcomes) {
        const html = renderOAuthCallbackPage(provider, outcome)
        expect(html).toContain('<meta charset="utf-8">')
        expect(html).toContain(names[i])
        expect(html).toContain('CodeMaxxing')
        expect(html).toContain(outcome === 'success' ? "You're connected." : "Couldn't connect.")
        expect(html).not.toMatch(/<script|https?:\/\//i)
      }
    }
  })

  it('responds with real UTF-8 HTML and restrictive cache, referrer and content headers', async () => {
    const server = createServer((_req, res: ServerResponse) => respondOAuthCallback(res, 'google', 'state-mismatch'))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const addr = server.address()
      if (!addr || typeof addr === 'string') throw Error('No server address')
      const page = await readHttp(`http://127.0.0.1:${addr.port}/`)
      expect(page.status).toBe(400)
      expect(page.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(page.headers['cache-control']).toBe('no-store')
      expect(page.headers['connection']).toBe('close')
      expect(page.headers['referrer-policy']).toBe('no-referrer')
      expect(page.headers['content-security-policy']).toContain("default-src 'none'")
      expect(page.body).toContain('could not be verified')
    } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
  })
})

describe('ChatGPT loopback callback with mocked provider', () => {
  async function start() {
    const authUrl = new Promise<string>(resolve => openExternal.mockImplementationOnce(async url => resolve(url)))
    const promise = loginOpenAICodexOAuth()
    const result = promise.then(value => ({ value, error: null }), error => ({ value: null, error }))
    const url = new URL(await authUrl)
    return { result, callback: new URL(url.searchParams.get('redirect_uri')!.replace('localhost', '127.0.0.1')), state: url.searchParams.get('state')! }
  }
  it('shows success only after the local credential save succeeds', async () => {
    const token = 'fixture_access_not_real'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({access_token:token,refresh_token:'fixture_refresh',expires_in:3600}), {status:200})))
    const {result,callback,state}=await start()
    callback.searchParams.set('code','fixture_authorization_code'); callback.searchParams.set('state',state)
    const page=await readHttp(callback.toString())
    expect(page.status).toBe(200);expect(page.body).toContain("You're connected.")
    expect(page.body).not.toContain(token);expect(page.body).not.toContain('fixture_authorization_code');expect(page.body).not.toContain(state)
    expect(saveCredential).toHaveBeenCalledOnce()
    expect((await result).value?.provider).toBe('openai')
  })
  it('retains rejected state behavior without reflecting callback inputs', async () => {
    const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock)
    const {result,callback}=await start()
    callback.searchParams.set('code','fixture_code');callback.searchParams.set('state','<img src=x onerror=alert(1)>')
    const page=await readHttp(callback.toString())
    expect(page.status).toBe(400);expect(page.body).toContain("Couldn't connect.")
    expect(page.body).not.toContain('onerror');expect(fetchMock).not.toHaveBeenCalled();expect(saveCredential).not.toHaveBeenCalled()
    expect((await result).error?.message).toContain('state mismatch')
  })
  it('shows a generic error if storage fails, without exposing the storage error', async () => {
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({access_token:'fixture_access',expires_in:3600}),{status:200})))
    saveCredential.mockImplementationOnce(()=>{throw Error('<script>fixture_private_error</script>')})
    const {result,callback,state}=await start()
    callback.searchParams.set('code','fixture_code');callback.searchParams.set('state',state)
    const page=await readHttp(callback.toString())
    expect(page.status).toBe(500);expect(page.body).toContain("Couldn't connect.")
    expect(page.body).not.toContain('fixture_private_error')
    expect((await result).error?.message).toContain('fixture_private_error')
  })
})
