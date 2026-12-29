/** Supported Sign in with ChatGPT for locally hosted open-source apps.
 * https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 * Token exchange/refresh and identity validation are main-process only.
 */
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'
import { shell } from 'electron'
import { saveCredential, getCredential, getChatGPTAccount, getChatGPTHostId, type AuthCredential } from './auth.js'
import { respondOAuthCallback } from './oauthCallbackPage.js'
import { parseOAuthTokenResponse } from './oauthSession.js'

const ISSUER='https://auth.openai.com'
const AUTHORIZE_URL=ISSUER+'/api/accounts/authorize'
const TOKEN_URL=ISSUER+'/api/accounts/oauth/token'
const RESOURCE='https://api.openai.com/v1'
const SCOPE='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
const planScope='chatgpt.tokens.use.direct'
const validClient=(id:unknown):id is string=>typeof id==='string'&&/^oaiapp_[A-Za-z0-9_-]{1,256}$/.test(id)
const random=()=>randomBytes(32).toString('base64url')
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'?value as Record<string,unknown>:{}
const safeFetch=(url:string,init:RequestInit={})=>fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(15_000)})

async function exchange(params:Record<string,string>){
  const res=await safeFetch(TOKEN_URL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,resource:RESOURCE}).toString()})
  if(!res.ok)throw Error('ChatGPT sign-in or renewal was rejected ('+res.status+'). Reconnect in Settings.')
  return object(await res.json())
}
export async function validateChatGPTIdentity(idToken:string,clientId:string,nonce?:string,subject?:string){
  const res=await safeFetch(ISSUER+'/.well-known/jwks.json')
  if(!res.ok)throw Error('Unable to verify ChatGPT identity. Try again.')
  const keys=await res.json() as JSONWebKeySet
  const {payload}=await jwtVerify(idToken,createLocalJWKSet(keys),{issuer:ISSUER,audience:clientId,algorithms:['RS256'],requiredClaims:['sub','exp','iat']})
  if(!payload.sub || (nonce!==undefined&&payload.nonce!==nonce) || (subject!==undefined&&payload.sub!==subject))throw Error('ChatGPT identity could not be verified.')
  // If multiple audiences are listed, OpenID Connect also requires the selected authorized party.
  if(Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==clientId)throw Error('ChatGPT identity audience could not be verified.')
  return {subject:payload.sub,email:typeof payload.email==='string'?payload.email:undefined}
}
function scopesFor(body:Record<string,unknown>,previous?:string[]){
  const scopes=typeof body.scope==='string'?body.scope.split(/\s+/).filter(Boolean):previous??[]
  if(!scopes.includes(planScope)||!scopes.includes('resource.invoke'))throw Error('ChatGPT plan access was not granted. Reconnect and approve plan usage, or use an API key.')
  if(typeof body.token_type!=='string'||body.token_type.toLowerCase()!=='bearer')throw Error('ChatGPT returned an invalid token type.')
  return scopes
}

export async function refreshOpenAIPlanToken(cred:AuthCredential){
  if(!validClient(cred.oauthClientId)||!cred.oauthSubject||!cred.refreshToken)throw Error('Reconnect ChatGPT to use the supported sign-in flow.')
  const body=await exchange({grant_type:'refresh_token',client_id:cred.oauthClientId,refresh_token:cred.refreshToken})
  const token=parseOAuthTokenResponse(body,cred.refreshToken)
  const scopes=scopesFor(body,cred.oauthScopes)
  let idToken=cred.oauthIdToken
  if(typeof body.id_token==='string'){
    await validateChatGPTIdentity(body.id_token,cred.oauthClientId,undefined,cred.oauthSubject)
    idToken=body.id_token
  }
  return {access:token.access,refresh:token.refresh!,expires:token.expires,oauthIdToken:idToken,oauthScopes:scopes}
}

export async function revokeOpenAIPlanToken(cred:AuthCredential):Promise<boolean>{
  if(!validClient(cred.oauthClientId)||!cred.refreshToken)return true
  try{
    const discovery=await safeFetch(ISSUER+'/.well-known/openid-configuration')
    if(!discovery.ok)return false
    const metadata=object(await discovery.json())
    if(metadata.issuer!==ISSUER||typeof metadata.revocation_endpoint!=='string')return false
    const target=new URL(metadata.revocation_endpoint)
    if(target.origin!==ISSUER||target.username||target.password||target.search||target.hash)return false
    const response=await safeFetch(target.toString(),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cred.oauthClientId,token:cred.refreshToken,token_type_hint:'refresh_token'}).toString()})
    return response.ok
  }catch{return false}
}

let loginActive=false
export async function loginOpenAIPlanOAuth(onStatus?:(message:string)=>void,selection?:string):Promise<AuthCredential>{
  if(loginActive)throw Error('A ChatGPT sign-in is already in progress.')
  loginActive=true
  try{
    // undefined = reconnect active registration, 'new' = explicitly add account.
    const activeAtStart=getCredential('openai')
    const previous=selection==='new'?undefined:selection?getChatGPTAccount(selection):activeAtStart
    if(selection&&selection!=='new'&&!previous)throw Error('Saved ChatGPT account not found.')
    const existing=previous&&validClient(previous.oauthClientId)&&previous.oauthSubject?previous:undefined
    const host=getChatGPTHostId(), state=random(), nonce=random(), verifier=random()
    const challenge=createHash('sha256').update(verifier).digest('base64url')
    return await new Promise<AuthCredential>((resolve,reject)=>{
      let timer:ReturnType<typeof setTimeout>|undefined, consumed=false, redirectUri=''
      const stop=()=>{if(timer)clearTimeout(timer);server.close()}
      const fail=(msg:string)=>{stop();reject(Error(msg))}
      const server=createServer(async(req,res)=>{
        const url=new URL(req.url??'/','http://127.0.0.1')
        if(req.method!=='GET'||url.pathname!=='/auth/callback'){res.writeHead(404);res.end();return}
        if(consumed){res.writeHead(409);res.end();return}
        if(url.searchParams.get('state')!==state){respondOAuthCallback(res,'openai','state-mismatch');fail('OAuth state mismatch');return}
        consumed=true
        if(timer)clearTimeout(timer)
        const code=url.searchParams.get('code')
        if(!code||url.searchParams.has('error')){respondOAuthCallback(res,'openai',url.searchParams.has('error')?'denied':'missing-code');fail('ChatGPT authorization was not completed.');return}
        const returned=url.searchParams.get('client_id')
        const clientId=existing?.oauthClientId??returned
        try{
          if(!validClient(clientId)||(existing&&returned&&returned!==clientId))throw Error('ChatGPT returned an unexpected client registration.')
          onStatus?.('Verifying ChatGPT plan authorization…')
          const body=await exchange({grant_type:'authorization_code',client_id:clientId,code,code_verifier:verifier,redirect_uri:redirectUri})
          const tokens=parseOAuthTokenResponse(body)
          const scopes=scopesFor(body)
          if(typeof body.id_token!=='string'||!tokens.refresh)throw Error('ChatGPT did not provide a renewable verified session.')
          const identity=await validateChatGPTIdentity(body.id_token,clientId,nonce,existing?.oauthSubject)
          const cred:AuthCredential={provider:'openai',method:'oauth',baseUrl:RESOURCE,apiKey:tokens.access,refreshToken:tokens.refresh,
            oauthExpires:tokens.expires,oauthClientId:clientId,oauthSubject:identity.subject,oauthEmail:identity.email,oauthIdToken:body.id_token,oauthScopes:scopes,
            label:'ChatGPT · '+(identity.email||'Account')+' · '+clientId.slice(-6),createdAt:new Date().toISOString()}
          const activeNow=getCredential('openai')
          // An account switch/removal while the browser was open invalidates
          // this transaction. A routine refresh of the same login does not.
          if(activeNow?.createdAt!==activeAtStart?.createdAt||activeNow?.method!==activeAtStart?.method||activeNow?.oauthClientId!==activeAtStart?.oauthClientId
            ||(activeNow?.method==='api-key'&&activeNow.apiKey!==activeAtStart?.apiKey))throw Error('The account changed during sign-in.')
          saveCredential(cred)
          respondOAuthCallback(res,'openai','success');stop();resolve(cred)
        }catch{
          respondOAuthCallback(res,'openai','exchange-failed');fail('ChatGPT sign-in could not be verified or saved. Please reconnect and approve plan usage.')
        }
      })
      server.on('error',()=>fail('Could not start the local sign-in listener.'))
      server.listen(0,'127.0.0.1',()=>{
        const address=server.address()
        if(!address||typeof address==='string'){fail('Could not start the local sign-in listener.');return}
        redirectUri='http://127.0.0.1:'+address.port+'/auth/callback'
        const params=new URLSearchParams({client_id:existing?.oauthClientId??'dynamic_agent_client',ext_agent_host_id:host,redirect_uri:redirectUri,scope:SCOPE,
          resource:RESOURCE,response_type:'code',state,nonce,code_challenge:challenge,code_challenge_method:'S256'})
        if(!existing)params.set('agent_name_hint','CodeMaxxing Desktop')
        else if(existing.oauthIdToken)params.set('id_token_hint',existing.oauthIdToken)
        onStatus?.('Opening browser for ChatGPT sign-in…')
        timer=setTimeout(()=>fail('ChatGPT sign-in timed out.'),10*60_000)
        void shell.openExternal(AUTHORIZE_URL+'?'+params.toString()).catch(()=>fail('Could not open ChatGPT sign-in browser.'))
      })
    })
  }finally{loginActive=false}
}
