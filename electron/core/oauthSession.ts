import { createHash } from 'node:crypto'
import type { AuthCredential } from './auth.js'

export type OAuthProvider = 'openai'
type TokenRefresh = { access:string; refresh:string; expires:number; oauthScopes?:string[]; oauthIdToken?:string }
type Dependencies = {
  read:(provider:string)=>AuthCredential|undefined
  write:(credential:AuthCredential)=>void
  refresh:(provider:OAuthProvider,token:string,credential:AuthCredential)=>Promise<TokenRefresh>
}
const normalize = (url: string | undefined) => (url ?? '').replace(/\/+$/, '')
const fingerprint = (s:string) => createHash('sha256').update(s).digest('hex')
const validProvider = (id:string):id is OAuthProvider => id==='openai'
export const isOpenAIAPI=(url:string|undefined)=>normalize(url)==='https://api.openai.com/v1'

/** Never route account credentials by the SDK transport family. */
export function isOAuthRoute(provider:string, baseUrl:string|undefined):boolean {
  return provider==='openai'&&isOpenAIAPI(baseUrl)
}
const same=(a:AuthCredential|undefined,b:AuthCredential)=>!!a&&a.provider===b.provider&&a.method===b.method&&a.baseUrl===b.baseUrl&&a.apiKey===b.apiKey&&a.refreshToken===b.refreshToken&&a.createdAt===b.createdAt
const usable=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&!/\s/.test(s)
export function parseOAuthTokenResponse(body:unknown,previousRefresh?:string):{access:string;refresh?:string;expires:number} {
  const data=body && typeof body==='object'?body as Record<string,unknown>:{}
  if(!usable(data.access_token)||typeof data.expires_in!=='number'||!Number.isFinite(data.expires_in)||data.expires_in<=0)throw Error('Provider returned an invalid OAuth token response. Please sign in again.')
  if(data.refresh_token!==undefined&&!usable(data.refresh_token))throw Error('Provider returned an invalid refresh token. Please sign in again.')
  return {access:data.access_token,refresh:(data.refresh_token as string|undefined)??previousRefresh,expires:Date.now()+data.expires_in*1000}
}

export const isOpenAIPlanCredential=(c:AuthCredential)=>c.provider==='openai'&&c.method==='oauth'&&isOpenAIAPI(c.baseUrl)&&typeof c.oauthClientId==='string'&&/^oaiapp_[A-Za-z0-9_-]+$/.test(c.oauthClientId)&&!!c.oauthSubject&&Array.isArray(c.oauthScopes)&&c.oauthScopes.includes('chatgpt.tokens.use.direct')&&c.oauthScopes.includes('resource.invoke')
export const isLegacyOpenAICredential=(c:AuthCredential)=>c.provider==='openai'&&c.method!=='api-key'&&!isOpenAIPlanCredential(c)
export const isClaudeSubscriptionCredential=(c:AuthCredential)=>c.provider==='anthropic'&&(c.method!=='api-key'||typeof c.apiKey==='string'&&c.apiKey.startsWith('sk-ant-oat'))
export const isLegacyQwenCredential=(c:AuthCredential)=>c.provider==='qwen'&&c.method!=='api-key'
export const QWEN_SUBSCRIPTION_NOTICE='Legacy Qwen CLI sign-in cannot be used as a DashScope API key. Connect a Qwen API key in Settings → Providers.'
export const CLAUDE_SUBSCRIPTION_NOTICE='Claude Pro/Max sign-in must stay inside the official Claude Code client. Use Claude Code from Settings → Providers, or connect an Anthropic API key for in-app chats.'
const ELIGIBLE=(c:AuthCredential)=>validProvider(c.provider)&&(c.provider!=='openai'||isOpenAIPlanCredential(c))&&c.method==='oauth'&&isOAuthRoute(c.provider,c.baseUrl)&&usable(c.refreshToken)&&usable(c.apiKey)
const nearExpiry=(c:AuthCredential)=>!Number.isFinite(c.oauthExpires)||c.oauthExpires!-Date.now()<=5*60_000

/** One refresh coordinator shared by discovery and every live agent.
 * Only rotate the actual selected account. Account replacement/reconnect
 * invalidates old in-flight work instead of silently sending it elsewhere. */
export class OAuthRefreshCoordinator {
  private readonly flights=new Map<string,Promise<AuthCredential|undefined>>()
  private readonly rotations=new Map<string,{provider:string;next:string;createdAt:string;time:number}>()
  constructor(private readonly deps:Dependencies){}
  private knowsRotation(provider:string,old:string,current:AuthCredential):boolean {
    let key=fingerprint(old)
    const goal=fingerprint(current.apiKey)
    for(let i=0;i<16;i++){
      if(key===goal)return true
      const edge=this.rotations.get(key)
      if(!edge||edge.provider!==provider||edge.createdAt!==current.createdAt||Date.now()-edge.time>30*60_000)return false
      key=edge.next
    }
    return false
  }
  private async renew(cred:AuthCredential):Promise<AuthCredential|undefined>{
    if(!validProvider(cred.provider)||!ELIGIBLE(cred))return cred
    const provider=cred.provider, key=provider+':'+fingerprint(cred.apiKey)
    const existing=this.flights.get(key)
    if(existing)return existing
    const p=Promise.resolve().then(async()=>{
      try{
        const r=await this.deps.refresh(provider,cred.refreshToken!,cred)
        if(!usable(r.access)||!usable(r.refresh)||!Number.isFinite(r.expires)||r.expires<=Date.now())throw Error('invalid OAuth response')
        if(!same(this.deps.read(provider),cred))return undefined // user reconnected/removed meanwhile
        const updated={...cred,apiKey:r.access,refreshToken:r.refresh,oauthExpires:r.expires,...(r.oauthScopes?{oauthScopes:r.oauthScopes}:{}),...(r.oauthIdToken?{oauthIdToken:r.oauthIdToken}:{})}
        this.deps.write(updated)
        this.rotations.set(fingerprint(cred.apiKey),{provider,next:fingerprint(updated.apiKey),createdAt:cred.createdAt,time:Date.now()})
        while(this.rotations.size>128)this.rotations.delete(this.rotations.keys().next().value!)
        return updated
      }catch{
        // Never print raw OAuth responses or hand back a different account.
        return same(this.deps.read(provider),cred)?cred:undefined
      }finally{this.flights.delete(key)}
    })
    this.flights.set(key,p)
    return p
  }
  async current(provider:string):Promise<AuthCredential|undefined>{
    const cred=this.deps.read(provider)
    if(!cred)return cred
    if(cred.provider==='copilot'||isLegacyQwenCredential(cred)||isClaudeSubscriptionCredential(cred)||isLegacyOpenAICredential(cred)||cred.method==='oauth'&&!usable(cred.apiKey))return undefined
    if(!ELIGIBLE(cred)||!nearExpiry(cred))return cred
    return this.renew(cred)
  }
  async forAgent(provider:string|undefined,baseUrl:string|undefined,observedAccess:string,force=false):Promise<AuthCredential|undefined>{
    if(!provider||!validProvider(provider)||!isOAuthRoute(provider,baseUrl))return undefined
    const cred=this.deps.read(provider)
    if(!cred||!ELIGIBLE(cred)||normalize(cred.baseUrl)!==normalize(baseUrl))return undefined
    if(cred.apiKey!==observedAccess) return this.knowsRotation(provider,observedAccess,cred)?cred:undefined
    return force||nearExpiry(cred)?this.renew(cred):cred
  }
}

export class ProviderAuthenticationError extends Error {
  readonly status=401
  constructor(){super('Authentication rejected (401). Reconnect the selected provider in Settings → Providers.');this.name='ProviderAuthenticationError'}
}
