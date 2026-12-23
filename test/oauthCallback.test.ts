import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { createServer, get, type ServerResponse } from 'node:http'
import { renderOAuthCallbackPage, respondOAuthCallback, type CallbackProvider, type CallbackOutcome } from '../electron/core/oauthCallbackPage'

const { openExternal, saveCredential } = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => {}),
  saveCredential: vi.fn(),
}))
vi.mock('electron', () => ({ shell: { openExternal } }))
vi.mock('../electron/core/auth.js', () => ({ saveCredential, getCredential:()=>undefined, getChatGPTAccount:()=>undefined, getChatGPTHostId:()=> 'urn:uuid:11111111-1111-4111-8111-111111111111' }))

import { loginOpenAIPlanOAuth, refreshOpenAIPlanToken } from '../electron/core/openaiOAuth'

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
    const promise = loginOpenAIPlanOAuth()
    const result = promise.then(value => ({ value, error: null }), error => ({ value: null, error }))
    const url = new URL(await authUrl)
    expect(url.origin+url.pathname).toBe('https://auth.openai.com/api/accounts/authorize')
    expect(url.searchParams.get('client_id')).toBe('dynamic_agent_client')
    expect(url.searchParams.get('agent_name_hint')).toBe('CodeMaxxing Desktop')
    expect(url.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct')
    expect(url.searchParams.get('resource')).toBe('https://api.openai.com/v1')
    return { result, callback: new URL(url.searchParams.get('redirect_uri')!), state: url.searchParams.get('state')!, nonce:url.searchParams.get('nonce')! }
  }
  async function provider(nonce:string,options:{scope?:string;audience?:string}={}){
    const {privateKey,publicKey}=await generateKeyPair('RS256')
    const jwk=await exportJWK(publicKey)
    const idToken=await new SignJWT({nonce,email:'fixture@example.invalid'}).setProtectedHeader({alg:'RS256',kid:'fixture-key'}).setIssuer('https://auth.openai.com').setAudience(options.audience??'oaiapp_fixture').setSubject('fixture-subject').setIssuedAt().setExpirationTime('5m').sign(privateKey)
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      if(url.endsWith('/jwks.json'))return new Response(JSON.stringify({keys:[{...jwk,kid:'fixture-key',alg:'RS256',use:'sig'}]}))
      expect(url).toBe('https://auth.openai.com/api/accounts/oauth/token')
      expect(new URLSearchParams(init?.body as string).get('client_id')).toBe('oaiapp_fixture')
      expect(new URLSearchParams(init?.body as string).get('resource')).toBe('https://api.openai.com/v1')
      return new Response(JSON.stringify({access_token:'fixture_access_not_real',refresh_token:'fixture_refresh',id_token:idToken,token_type:'Bearer',expires_in:3600,scope:options.scope??'openid email profile offline_access resource.invoke chatgpt.tokens.use.direct'}))
    })
    vi.stubGlobal('fetch',fetcher)
  }
  it('shows success only after the local credential save succeeds', async () => {
    const token = 'fixture_access_not_real'
    const {result,callback,state,nonce}=await start()
    await provider(nonce)
    callback.searchParams.set('code','fixture_authorization_code'); callback.searchParams.set('state',state);callback.searchParams.set('client_id','oaiapp_fixture')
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
    saveCredential.mockImplementationOnce(()=>{throw Error('<script>fixture_private_error</script>')})
    const {result,callback,state,nonce}=await start()
    await provider(nonce)
    callback.searchParams.set('code','fixture_code');callback.searchParams.set('state',state);callback.searchParams.set('client_id','oaiapp_fixture')
    const page=await readHttp(callback.toString())
    expect(page.status).toBe(500);expect(page.body).toContain("Couldn't connect.")
    expect(page.body).not.toContain('fixture_private_error')
    expect((await result).error?.message).not.toContain('fixture_private_error')
  })

  it('rejects plan scope denial and mismatched signed identity before persisting',async()=>{
    for(const opts of [{scope:'openid profile email'},{audience:'oaiapp_other'}]){
      const {result,callback,state,nonce}=await start();await provider(nonce,opts)
      callback.searchParams.set('code','fixture_code');callback.searchParams.set('state',state);callback.searchParams.set('client_id','oaiapp_fixture')
      expect((await readHttp(callback.toString())).status).toBe(500)
      expect((await result).value).toBeNull()
      expect(saveCredential).not.toHaveBeenCalled()
    }
  })
})

it('renews the issued client registration via the documented endpoint without requesting broader scopes',async()=>{
  const fetcher=vi.fn(async (_url:string,_init?:RequestInit)=>new Response(JSON.stringify({access_token:'fixture-rotated',refresh_token:'fixture-refresh-new',expires_in:3600,token_type:'Bearer',scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'})))
  vi.stubGlobal('fetch',fetcher)
  const result=await refreshOpenAIPlanToken({provider:'openai',method:'oauth',baseUrl:'https://api.openai.com/v1',apiKey:'fixture-old',refreshToken:'fixture-refresh-old',oauthClientId:'oaiapp_fixture',oauthSubject:'fixture-subject',oauthScopes:['resource.invoke','chatgpt.tokens.use.direct'],createdAt:'fixture'})
  expect(result).toMatchObject({access:'fixture-rotated',refresh:'fixture-refresh-new'})
  expect(fetcher.mock.calls[0][0]).toBe('https://auth.openai.com/api/accounts/oauth/token')
  expect(Object.fromEntries(new URLSearchParams(fetcher.mock.calls[0][1]?.body as string))).toEqual({grant_type:'refresh_token',client_id:'oaiapp_fixture',refresh_token:'fixture-refresh-old',resource:'https://api.openai.com/v1'})
})
