import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthCredential } from '../electron/core/auth'
import { isModelUnavailableError, listCloudModels, ModelAccessCatalog, ModelUnavailableError, modelUnavailableMessage, parseCodexModels } from '../electron/core/providerModels'
import { chatWithResponsesAPI } from '../electron/core/responsesApi'

function credential(provider: 'openai' | 'anthropic', token: string, method: AuthCredential['method'] = 'oauth'): AuthCredential {
  return { provider, apiKey: token, method, baseUrl: provider === 'openai' ? 'https://chatgpt.com/backend-api' : 'https://api.anthropic.com', createdAt: '2026-12-23' }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const jsonResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

describe('account-scoped cloud model discovery', () => {
  it('requests first-party Codex catalog using the connected subscription token and actual client version; never adds marketplace or hidden models', async () => {
    const fetcher = vi.fn(async (_url: URL | string, _init?: RequestInit) => jsonResponse({ models: [
      { slug: 'gpt-fixture-allowed', visibility: 'list' },
      { slug: 'gpt-fixture-hidden', visibility: 'hidden' },
      { slug: 'gpt-fixture-unsupported', visibility: 'other' },
      { slug: 'bad <value>', visibility: 'list' },
    ] }))
    vi.stubGlobal('fetch', fetcher)
    const result = await listCloudModels('openai', credential('openai', 'fixture-account-token'), '2.0.0-beta.2', new ModelAccessCatalog())
    expect(result).toEqual({ ok: true, models: [{ id: 'gpt-fixture-allowed', name: 'gpt-fixture-allowed' }] })
    expect(String(fetcher.mock.calls[0][0])).toBe('https://chatgpt.com/backend-api/codex/models?client_version=2.0.0-beta.2')
    expect(fetcher.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer fixture-account-token', 'User-Agent': 'CodeMaxxing/2.0.0-beta.2' }, redirect: 'error' })
    expect(parseCodexModels({ data: [{ id: 'untrusted-other-schema' }] })).toBeNull()
  })

  it('uses direct Anthropic model listing with appropriate API-key or OAuth auth', async () => {
    const fetcher = vi.fn(async (_url: URL | string, _init?: RequestInit) => jsonResponse({ data: [{ type: 'model', id: 'claude-fixture' }, { type: 'other', id: 'not-a-model' }] }))
    vi.stubGlobal('fetch', fetcher)
    for (const [token, method, expectedHeader] of [
      ['sk-ant-fixture', 'api-key', { 'x-api-key': 'sk-ant-fixture' }],
      ['sk-ant-oat-fixture', 'oauth', { Authorization: 'Bearer sk-ant-oat-fixture' }],
    ] as const) {
      const result = await listCloudModels('anthropic', credential('anthropic', token, method), '2.0.0', new ModelAccessCatalog())
      expect(result).toEqual({ ok: true, models: [{ id: 'claude-fixture', name: 'claude-fixture' }] })
      expect(String(fetcher.mock.lastCall?.[0])).toBe('https://api.anthropic.com/v1/models?limit=1000')
      expect(fetcher.mock.lastCall?.[1]).toMatchObject({ headers: { ...expectedHeader, 'anthropic-version': '2023-06-01' }, redirect: 'error' })
    }
  })

  it('distinguishes an ordinary OpenAI API key from a ChatGPT subscription', async () => {
    const fetcher = vi.fn(async (_url: URL | string, _init?: RequestInit) => jsonResponse({ data: [{ id: 'gpt-fixture' }, { id: 'embedding-fixture' }] }))
    vi.stubGlobal('fetch', fetcher)
    const result = await listCloudModels('openai', credential('openai', 'sk-fixture', 'api-key'), '2.0.0', new ModelAccessCatalog())
    expect(result).toEqual({ ok: true, models: [{ id: 'gpt-fixture', name: 'gpt-fixture' }] })
    expect(String(fetcher.mock.calls[0][0])).toBe('https://api.openai.com/v1/models')
  })

  it('does not expose catalog guesses on failure; recent success evidence is credential-specific and rejects expire', async () => {
    vi.useFakeTimers()
    const access = new ModelAccessCatalog()
    const a = credential('openai', 'fixture-account-a')
    const b = credential('openai', 'fixture-account-b')
    access.recordSuccess(a, 'previously-worked')
    access.recordRejection(a, 'denied-model')
    const fetcher = vi.fn(async (_url: URL | string, _init?: RequestInit) => jsonResponse({ error: 'fixture-private-provider-response' }, 403))
    vi.stubGlobal('fetch', fetcher)
    expect(await listCloudModels('openai', a, '2.0.0', access)).toEqual({ ok: true, models: [{ id: 'previously-worked', name: 'previously-worked (recently worked)' }] })
    const result = await listCloudModels('openai', b, '2.0.0', access)
    expect(result).toEqual({ ok: false, error: expect.stringContaining('Enter an exact model ID') })
    expect(JSON.stringify(result)).not.toContain('fixture-private-provider-response')
    expect(await listCloudModels('openai', undefined, '2.0.0', access)).toEqual({ ok: false, error: expect.stringContaining('Connect') })
    expect(fetcher).toHaveBeenCalledTimes(2)
    const models = [{ id: 'denied-model', name: 'denied-model' }, { id: 'available-model', name: 'available-model' }]
    expect(access.filter(a, models)).toEqual([models[1]])
    expect(access.filter(b, models)).toEqual(models)
    vi.advanceTimersByTime(10 * 60_000)
    expect(access.recentSuccesses(a)).toEqual([])
    expect(access.filter(a, models)).toEqual(models)
  })
})

describe('model denial handling', () => {
  it('recognizes subscription, Anthropic and direct SDK errors, not rate limits, authentication failures or modality restrictions', () => {
    expect(isModelUnavailableError({ status: 400, error: { error: { code: 'model_not_found', subreason: 'model_not_in_accessible_catalog' } } })).toBe(true)
    expect(isModelUnavailableError({ status: 404, error: { type: 'error', error: { type: 'not_found_error', message: 'model: claude-fixture' } } })).toBe(true)
    expect(isModelUnavailableError({ status: 403, error: { message: 'You do not have access to the model gpt-test.' }, code: 'model_not_found' })).toBe(true)
    expect(isModelUnavailableError({ status: 401, error: { code: 'invalid_api_key' } })).toBe(false)
    expect(isModelUnavailableError({ status: 429, message: 'Rate limit exceeded for model: fixture' })).toBe(false)
    expect(isModelUnavailableError({ status: 400, message: 'Audio input is not supported by this model.' })).toBe(false)
    expect(modelUnavailableMessage('openai', credential('openai', 'private-account-token'))).toContain('Choose another model')
    expect(modelUnavailableMessage('openai', credential('openai', 'private-account-token'))).not.toContain('private-account-token')
  })

  it('converts the actual Responses API HTTP model-not-in-accessible-catalog response to a clean typed failure', async () => {
    const fetcher = vi.fn(async (_url: URL | string, _init?: RequestInit) => jsonResponse({
      detail: 'The model is not supported when using Codex with a ChatGPT account.',
      error: { type: 'invalid_request_error', code: 'model_not_found', message: 'fixture private error', subreason: 'model_not_in_accessible_catalog' },
    }, 400))
    vi.stubGlobal('fetch', fetcher)
    await expect(chatWithResponsesAPI({
      baseUrl: 'https://chatgpt.com/backend-api', apiKey: 'fixture-token', model: 'gpt-fixture-denied',
      maxTokens: 256, systemPrompt: 'test', messages: [{ role: 'user', content: 'hello' }], tools: [],
    })).rejects.toBeInstanceOf(ModelUnavailableError)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('authentication rejection',()=>{
  const token='e30.'+Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'fixture-account'}})).toString('base64url')+'.c2ln'
  it('distinguishes catalog 401 from missing model access, even with previous success',async()=>{
    const access=new ModelAccessCatalog()
    const cred=credential('openai',token)
    access.recordSuccess(cred,'fixture-worked')
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>jsonResponse({error:'fixture-private-body'},401))
    vi.stubGlobal('fetch',fetcher)
    const result=await listCloudModels('openai',cred,'2.0.0-beta.2',access)
    expect(result).toEqual({ok:false,reason:'auth',error:expect.stringContaining('Model availability has not been established')})
    expect(fetcher.mock.calls[0][1]).toMatchObject({headers:{'ChatGPT-Account-ID':'fixture-account'},redirect:'error'})
    expect(JSON.stringify(result)).not.toContain('fixture-private-body')
  })
  it('redacts initial Responses authentication errors and never redirects a local model',async()=>{
    const fetcher=vi.fn(async (_url:URL|string,_init?:RequestInit)=>jsonResponse({error:'fixture-private-body'},401))
    vi.stubGlobal('fetch',fetcher)
    const options={baseUrl:'https://chatgpt.com/backend-api',apiKey:token,model:'fixture-model',maxTokens:256,systemPrompt:'test',messages:[{role:'user',content:'hello'}],tools:[]}
    await expect(chatWithResponsesAPI(options)).rejects.toMatchObject({status:401,message:expect.stringContaining('Reconnect')})
    expect(fetcher.mock.calls[0][1]).toMatchObject({headers:{'ChatGPT-Account-ID':'fixture-account'},redirect:'error'})
    await expect(chatWithResponsesAPI({...options,baseUrl:'http://127.0.0.1:1234/v1'})).rejects.toThrow('requires the selected OpenAI provider endpoint')
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(chatWithResponsesAPI({...options,baseUrl:'https://api.openai.com/v1'})).rejects.toMatchObject({status:401})
    expect(fetcher.mock.calls[1][1]?.headers).not.toHaveProperty('ChatGPT-Account-ID')
  })
})
