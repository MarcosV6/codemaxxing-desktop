import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { get } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const { home, openExternal } = await vi.hoisted(async () => {
  const fs=await import('node:fs'), os=await import('node:os'), path=await import('node:path')
  return { home:fs.mkdtempSync(path.join(os.tmpdir(),'cmx-provider-auth-')),openExternal:vi.fn(async (_url:string)=>{}) }
})
vi.mock('os',()=>({homedir:()=>home}))
vi.mock('electron',()=>({shell:{openExternal},safeStorage:{isEncryptionAvailable:()=>false}}))
import { openRouterOAuth, getCredential, deleteCredential, saveApiKey, detectQwenToken, importQwenToken, credentialDisplay, type AuthCredential } from '../electron/core/auth'
import { OAuthRefreshCoordinator } from '../electron/core/oauthSession'

function callback(url:URL):Promise<{ status:number; body:string }>{
  return new Promise((resolve,reject)=>get(url,{agent:false,headers:{Connection:'close'}},res=>{
    let body='';res.setEncoding('utf8');res.on('data',c=>body+=c)
    res.on('end',()=>resolve({status:res.statusCode!,body}));res.on('error',reject)
  }).on('error',reject))
}
async function start(){
  const opened=new Promise<string>(resolve=>openExternal.mockImplementationOnce(async url=>resolve(url)))
  const result=openRouterOAuth().then(value=>({value,error:null}),error=>({value:null,error}))
  const url=new URL(await opened)
  expect(url.origin+url.pathname).toBe('https://openrouter.ai/auth')
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(url.searchParams.get('key_label')).toBe('CodeMaxxing Desktop')
  const uri=new URL(url.searchParams.get('callback_url')!)
  expect(uri.hostname).toBe('127.0.0.1')
  uri.searchParams.set('state',url.searchParams.get('state')!)
  uri.searchParams.set('code','fixture-code')
  return {result,uri,url}
}
afterEach(()=>{
  for(const provider of ['openrouter','qwen','gemini','anthropic','openai','custom'])deleteCredential(provider)
  vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetAllMocks();openExternal.mockImplementation(async()=>{})
})
afterAll(()=>rmSync(home,{recursive:true,force:true}))

describe('supported OpenRouter OAuth PKCE',()=>{
  it('checks state, ignores stray callbacks, and exchanges only a matching code',async()=>{
    const key='sk-or-v1-fixture-key-not-real-1234567890'
    const fetcher=vi.fn(async()=>new Response(JSON.stringify({key})))
    vi.stubGlobal('fetch',fetcher)
    const {result,uri,url}=await start()
    const wrong=new URL(uri);wrong.searchParams.set('state','wrong-state')
    const unrelated=new URL('/favicon.ico',uri)
    expect((await callback(unrelated)).status).toBe(404)
    expect((await callback(wrong)).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
    await expect(openRouterOAuth()).rejects.toThrow('already in progress')
    const page=await callback(uri)
    expect(page.status).toBe(200);expect(page.body).not.toContain(key)
    expect((await result).value?.apiKey).toBe(key)
    expect(getCredential('openrouter')).toMatchObject({method:'oauth',baseUrl:'https://openrouter.ai/api/v1'})
    expect(fetcher).toHaveBeenCalledOnce()
    const [endpoint,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit]
    expect(endpoint).toBe('https://openrouter.ai/api/v1/auth/keys')
    expect(init.redirect).toBe('error')
    const payload=JSON.parse(init.body as string)
    expect(payload.code).toBe('fixture-code')
    expect(createHash('sha256').update(payload.code_verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'))
  })
  it('keeps existing credentials when exchange fails or sends an invalid key without leaking errors',async()=>{
    const prior=saveApiKey('openrouter','sk-or-existing-fixture-key-1234567890')
    for(const response of [new Response('fixture-secret-error',{status:403}),new Response(JSON.stringify({key:'invalid'}))]){
      vi.stubGlobal('fetch',vi.fn(async()=>response))
      const {result,uri}=await start()
      const page=await callback(uri)
      expect(page.status).toBe(500)
      expect(page.body).not.toContain('fixture-secret-error')
      expect((await result).error.message).not.toContain('fixture-secret-error')
      expect(getCredential('openrouter')?.apiKey).toBe(prior.apiKey)
    }
  })
  it('handles denial without state and rejects overwriting a changed connection',async()=>{
    const {result,uri}=await start()
    uri.search='?error=access_denied'
    expect((await callback(uri)).status).toBe(400)
    expect((await result).error.message).toMatch(/not completed/)
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({key:'sk-or-v1-fixture-new-123456789012345'}))))
    const next=await start()
    const selected=saveApiKey('openrouter','sk-or-v1-manually-selected-1234567890')
    expect((await callback(next.uri)).status).toBe(500)
    expect((await next.result).value).toBeNull()
    expect(getCredential('openrouter')?.apiKey).toBe(selected.apiKey)
  })
})

describe('API keys and retired Qwen CLI credentials',()=>{
  it('never loads Qwen OAuth tokens and imports only an explicitly configured DashScope key',()=>{
    vi.stubEnv('DASHSCOPE_API_KEY','')
    mkdirSync(join(home,'.qwen'),{recursive:true})
    writeFileSync(join(home,'.qwen','oauth_creds.json'),JSON.stringify({access_token:'oauth-token-not-an-api-key'}))
    expect(detectQwenToken()).toBeNull()
    expect(importQwenToken()).toBeNull()
    vi.stubEnv('DASHSCOPE_API_KEY','sk-fixture-dashscope-key-1234567')
    expect(importQwenToken()).toMatchObject({provider:'qwen',method:'api-key',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1'})
  })
  it('does not present legacy Qwen CLI tokens as usable credentials',async()=>{
    const old:AuthCredential={provider:'qwen',method:'cached-token',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',apiKey:'legacy-token',createdAt:'old'}
    const refresh=vi.fn()
    const manager=new OAuthRefreshCoordinator({read:()=>old,write:vi.fn(),refresh})
    expect(await manager.current('qwen')).toBeUndefined()
    expect(refresh).not.toHaveBeenCalled()
    expect(credentialDisplay(old)).toMatchObject({legacyQwen:true,apiKey:'••••••••'})
  })
  it('rejects credential forwarding to lookalike providers and accepts explicit local custom URL',()=>{
    expect(()=>saveApiKey('openrouter','fixture','https://openrouter.ai.example.invalid/api/v1')).toThrow(/official provider endpoint/)
    expect(()=>saveApiKey('gemini','fixture','https://api.openai.com/v1')).toThrow(/official provider endpoint/)
    expect(()=>saveApiKey('qwen','fixture','http://dashscope.aliyuncs.com/compatible-mode/v1')).toThrow(/official provider endpoint/)
    expect(()=>saveApiKey('not-real','fixture','https://example.invalid')).toThrow(/does not accept/)
    expect(saveApiKey('custom','','http://127.0.0.1:8080/v1')).toMatchObject({baseUrl:'http://127.0.0.1:8080/v1'})
  })
})
