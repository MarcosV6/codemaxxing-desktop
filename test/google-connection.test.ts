import { describe, expect, it } from 'vitest'
import { normalizeGoogleClient, resolveGoogleClient, parseGoogleDesktopClientJson } from '../electron/core/googleClientConfig'
const packaged = {clientId:'publisher.apps.googleusercontent.com',clientSecret:'public-installed-client-fixture'}
const stored = {clientId:'personal.apps.googleusercontent.com',clientSecret:'personal-fixture'}
describe('Google desktop client configuration', () => {
  it('supports a single-click packaged public desktop client without manual input', () => {
    expect(resolveGoogleClient(undefined, null, packaged)).toEqual(packaged)
  })
  it('preserves existing self-hosted client credentials on upgrade', () => {
    expect(resolveGoogleClient(undefined, stored, packaged)).toEqual(stored)
  })
  it('keeps custom clients explicit and never combines unrelated client fields', () => {
    expect(resolveGoogleClient({clientId: stored.clientId}, stored, packaged)).toBeNull()
    expect(resolveGoogleClient(stored, null, packaged)).toEqual(stored)
  })
  it('accepts only an installed-app JSON and ignores unrelated metadata', () => {
    expect(parseGoogleDesktopClientJson(JSON.stringify({installed:{client_id:packaged.clientId,client_secret:packaged.clientSecret,redirect_uris:['http://localhost']}}))).toEqual(packaged)
    expect(() => parseGoogleDesktopClientJson(JSON.stringify({web:{client_id:packaged.clientId,client_secret:packaged.clientSecret}}))).toThrow('Desktop app')
    expect(() => parseGoogleDesktopClientJson(JSON.stringify({installed:{client_id: 42,client_secret: []}}))).toThrow('valid Google')
    expect(() => parseGoogleDesktopClientJson(JSON.stringify({type:'authorized_user',refresh_token:'fixture'}))).toThrow('Desktop app')
    expect(() => parseGoogleDesktopClientJson('x'.repeat(65537))).toThrow('64 KB')
    expect(() => parseGoogleDesktopClientJson('{')).toThrow('not a valid')
  })
  it('does not advertise a missing or malformed client', () => {
    expect(resolveGoogleClient(undefined, null, null)).toBeNull()
    expect(normalizeGoogleClient({clientId:'bad',clientSecret:'fixture'})).toBeNull()
    expect(normalizeGoogleClient({clientId:packaged.clientId,clientSecret:''})).toBeNull()
  })
})

import { afterEach, vi } from 'vitest'
import { get } from 'node:http'
const { openExternal } = vi.hoisted(() => ({openExternal: vi.fn<(_url: string) => Promise<void>>()}))
vi.mock('electron', () => ({shell:{openExternal}}))
import { loginGoogleOAuth, revokeGoogleToken } from '../electron/core/googleOAuth'
afterEach(()=>{vi.unstubAllGlobals();vi.resetAllMocks()})
function openCallback(url: URL) {
  return new Promise<number>((resolve,reject)=>get(url, {agent:false}, res=>{res.resume();res.on('end',()=>resolve(res.statusCode!))}).on('error',reject))
}
describe('Google installed client sign-in', () => {
  async function simulate(scope?:string,verified=true,failApi?:'Gmail'|'Calendar') {
    const authUrl=new Promise<string>(resolve=>openExternal.mockImplementationOnce(async url=>{resolve(url)}))
    const request=loginGoogleOAuth(packaged.clientId,packaged.clientSecret).then(value=>({value,error:null}),error=>({value:null,error}))
    const url=new URL(await authUrl)
    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('client_id')).toBe(packaged.clientId)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events')
    const callback=new URL(url.searchParams.get('redirect_uri')!)
    expect(callback.hostname).toBe('127.0.0.1')
    const fetcher=vi.fn(async (url:string,init?:RequestInit)=>{
      if(url==='https://oauth2.googleapis.com/token') {
        const body=new URLSearchParams(init?.body as URLSearchParams)
        expect(body.get('client_id')).toBe(packaged.clientId);expect(body.get('code_verifier')).toBeTruthy()
        return new Response(JSON.stringify({access_token:'fixture-token',refresh_token:'fixture-refresh',expires_in:3600,scope}))
      }
      if (url.startsWith('https://gmail.googleapis.com/')) {
        expect(url).toContain('fields=resultSizeEstimate')
        expect((init?.headers as Record<string,string>).Authorization).toBe('Bearer fixture-token')
        return new Response('{}', {status:failApi==='Gmail'?403:200})
      }
      if (url.startsWith('https://www.googleapis.com/calendar/')) {
        expect(url).toContain('fields=kind')
        expect((init?.headers as Record<string,string>).Authorization).toBe('Bearer fixture-token')
        return new Response('{}', {status:failApi==='Calendar'?403:200})
      }
      expect(url).toBe('https://openidconnect.googleapis.com/v1/userinfo')
      expect((init?.headers as Record<string,string>).Authorization).toBe('Bearer fixture-token')
      return new Response(JSON.stringify({email:'fixture@example.invalid',email_verified:verified}))
    })
    vi.stubGlobal('fetch',fetcher)
    callback.searchParams.set('state',url.searchParams.get('state')!);callback.searchParams.set('code','fixture')
    const status=await openCallback(callback)
    return {status,result:await request}
  }
  it('reaches a real local PKCE callback and verified account identity', async()=>{
    const {status,result}=await simulate('openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events')
    expect(status).toBe(200);expect(result.value?.email).toBe('fixture@example.invalid')
  })
  it('rejects partial grants instead of saying both services are connected',async()=>{
    const {status,result}=await simulate('openid email https://www.googleapis.com/auth/gmail.modify')
    expect(status).not.toBe(200);expect(result.error?.message).toContain('did not grant both')
  })
  it('does not report successful connection when the Gmail or Calendar API is denied', async () => {
    for (const api of ['Gmail','Calendar'] as const) {
      const {status,result}=await simulate(undefined,true,api)
      expect(status).not.toBe(200)
      expect(result.error?.message).toContain(api)
    }
  })
  it('rejects accounts lacking verified email',async()=>{
    const {status,result}=await simulate(undefined,false)
    expect(status).not.toBe(200);expect(result.error?.message).toContain('verified email')
  })
})

describe('Google account revocation', () => {
  it('accurately distinguishes successful, denied and timed-out revocation', async () => {
    const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null,{status:200}))
    vi.stubGlobal('fetch', request)
    expect(await revokeGoogleToken('fixture-token')).toBe(true)
    expect(request.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/revoke')
    expect(request.mock.calls[0][1]?.method).toBe('POST')
    request.mockResolvedValueOnce(new Response(null,{status:403}))
    expect(await revokeGoogleToken('fixture-token')).toBe(false)
    request.mockRejectedValueOnce(new Error('offline'))
    expect(await revokeGoogleToken('fixture-token')).toBe(false)
  })
})
