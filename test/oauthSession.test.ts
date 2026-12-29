import { describe, expect, it, vi } from 'vitest'
import type { AuthCredential } from '../electron/core/auth'
import { OAuthRefreshCoordinator, parseOAuthTokenResponse } from '../electron/core/oauthSession'

const baseUrl='https://api.openai.com/v1'
const createCredential=(overrides:Partial<AuthCredential>={}):AuthCredential=>({
  provider:'openai',method:'oauth',baseUrl,oauthClientId:'oaiapp_fixture',oauthSubject:'fixture-sub',oauthScopes:['chatgpt.tokens.use.direct','resource.invoke'],apiKey:'fixture-old',refreshToken:'fixture-refresh',
  oauthExpires:Date.now()-1000,createdAt:'fixture-created',...overrides,
})
const refreshed=()=>({access:'fixture-new',refresh:'fixture-refresh-new',expires:Date.now()+3600_000})
function setup(initial=createCredential()){
  let stored:AuthCredential|undefined=initial
  const read=vi.fn((_provider:string)=>stored)
  const write=vi.fn((next:AuthCredential)=>{stored=next})
  const refresh=vi.fn(async (_provider:string,_refresh:string)=>refreshed())
  return {read,write,refresh,manager:new OAuthRefreshCoordinator({read,write,refresh}),replace:(next:AuthCredential|undefined)=>{stored=next}}
}

describe('account-isolated OAuth rotation',()=>{
  it('never reads account credentials for local or unrelated transport providers',async()=>{
    const {manager,read,refresh}=setup()
    for(const provider of ['lmstudio','ollama','custom','openrouter',undefined]){
      expect(await manager.forAgent(provider,'http://127.0.0.1:1234/v1','fixture-local',true)).toBeUndefined()
    }
    expect(await manager.forAgent('openai','http://127.0.0.1:1234/v1','fixture-local',true)).toBeUndefined()
    expect(await manager.forAgent('openai','https://chatgpt.com.example.com/backend-api','fixture-old',true)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })
  it('shares a single refresh across discovery and concurrent agents',async()=>{
    const {manager,refresh,write}=setup()
    const results=await Promise.all([manager.current('openai'),manager.forAgent('openai',baseUrl,'fixture-old'),manager.forAgent('openai',baseUrl,'fixture-old',true)])
    expect(results.map(c=>c?.apiKey)).toEqual(['fixture-new','fixture-new','fixture-new'])
    expect(refresh).toHaveBeenCalledExactlyOnceWith('openai','fixture-refresh',expect.objectContaining({oauthClientId:'oaiapp_fixture'}))
    expect(write).toHaveBeenCalledTimes(1)
    expect((await manager.forAgent('openai',baseUrl,'fixture-old',true))?.apiKey).toBe('fixture-new')
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('refreshes a rejected token even before expiry; never refreshes an API key',async()=>{
    const {manager,refresh,replace}=setup(createCredential({oauthExpires:Date.now()+3600_000}))
    expect((await manager.current('openai'))?.apiKey).toBe('fixture-old')
    expect(refresh).not.toHaveBeenCalled()
    expect((await manager.forAgent('openai',baseUrl,'fixture-old',true))?.apiKey).toBe('fixture-new')
    replace(createCredential({method:'api-key',apiKey:'fixture-key'}))
    expect(await manager.forAgent('openai',baseUrl,'fixture-key',true)).toBeUndefined()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('does not overwrite a reconnect or adopt another account while refreshing',async()=>{
    const {manager,refresh,write,replace}=setup()
    let finish!: (value:ReturnType<typeof refreshed>)=>void
    refresh.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const flight=manager.current('openai')
    await Promise.resolve()
    replace(createCredential({apiKey:'fixture-other-account',createdAt:'different-login'}))
    finish(refreshed())
    expect(await flight).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
    expect(await manager.forAgent('openai',baseUrl,'fixture-old',true)).toBeUndefined()
  })
  it('ignores malformed refresh responses and allows a later retry',async()=>{
    const {manager,refresh,write}=setup()
    refresh.mockImplementationOnce(()=>{throw Error('fixture error')})
    expect((await manager.current('openai'))?.apiKey).toBe('fixture-old')
    refresh.mockResolvedValueOnce({access:'',refresh:'',expires:NaN})
    expect((await manager.current('openai'))?.apiKey).toBe('fixture-old')
    expect(write).not.toHaveBeenCalled()
    expect((await manager.current('openai'))?.apiKey).toBe('fixture-new')
  })
  it('parses validated exchange metadata without echoing provider secrets',()=>{
    expect(parseOAuthTokenResponse({access_token:'fixture-access',expires_in:3600},'fixture-refresh')).toMatchObject({access:'fixture-access',refresh:'fixture-refresh'})
    for(const data of [{access_token:'',expires_in:3600},{access_token:'fixture-private value',expires_in:3600},{access_token:'fixture-private',expires_in:0},{access_token:'fixture-private',expires_in:3600,refresh_token:''}]){
      expect(()=>parseOAuthTokenResponse(data)).toThrow(/invalid/)
      try{parseOAuthTokenResponse(data)}catch(e){expect(String(e)).not.toContain('fixture-private')}
    }
  })
})

it('does not refresh or return retired Claude subscription credentials',async()=>{
  for(const method of ['oauth','setup-token','api-key'] as const){
    const {manager,refresh,write}=setup(createCredential({provider:'anthropic',method,baseUrl:'https://api.anthropic.com',apiKey:'sk-ant-oat-fixture'}))
    expect(await manager.current('anthropic')).toBeUndefined()
    expect(await manager.forAgent('anthropic','https://api.anthropic.com','sk-ant-oat-fixture',true)).toBeUndefined()
    expect(refresh).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  }
})
