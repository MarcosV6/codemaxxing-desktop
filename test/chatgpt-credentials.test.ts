import { afterAll, describe, expect, it, vi } from 'vitest'
import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
const {home}=await vi.hoisted(async()=>{const os=await import('node:os');const fs=await import('node:fs');const path=await import('node:path');return {home:fs.mkdtempSync(path.join(os.tmpdir(),'codemaxxing-chatgpt-store-fixture-'))}})
vi.mock('os',()=>({homedir:()=>home}))
vi.mock('electron',()=>({shell:{},safeStorage:{isEncryptionAvailable:()=>false}}))
import { credentialDisplay, getChatGPTHostId, listChatGPTAccounts, getChatGPTAccount, getCredential, saveCredential, deleteCredential, type AuthCredential } from '../electron/core/auth'
afterAll(()=>rmSync(home,{recursive:true,force:true}))
const account=(id:string):AuthCredential=>({provider:'openai',method:'oauth',baseUrl:'https://api.openai.com/v1',apiKey:'fixture-secret-'+id,refreshToken:'fixture-refresh-'+id,oauthIdToken:'fixture-id-'+id,oauthClientId:'oaiapp_'+id,oauthSubject:'subject-'+id,oauthScopes:['chatgpt.tokens.use.direct','resource.invoke'],label:'Fixture '+id,createdAt:id})
describe('protected ChatGPT account registrations',()=>{
  it('keeps host ID stable, account tokens separate, and IPC summaries token-free',()=>{
    const host=getChatGPTHostId()
    expect(host).toMatch(/^urn:uuid:/)
    saveCredential(account('first'));saveCredential(account('second'))
    expect(getChatGPTHostId()).toBe(host)
    expect(getCredential('openai')?.oauthClientId).toBe('oaiapp_second')
    expect(getChatGPTAccount('oaiapp_first')?.apiKey).toBe('fixture-secret-first')
    expect(listChatGPTAccounts()).toEqual([{clientId:'oaiapp_first',label:'Fixture first',active:false},{clientId:'oaiapp_second',label:'Fixture second',active:true}])
    expect(JSON.stringify(credentialDisplay(account('second')))).not.toContain('fixture-secret')
    expect(credentialDisplay(account('second'))).not.toHaveProperty('refreshToken')
    expect(credentialDisplay(account('second'))).not.toHaveProperty('oauthIdToken')
    expect(JSON.stringify(listChatGPTAccounts())).not.toContain('fixture-refresh')
    saveCredential({...account('second'),apiKey:'fixture-rotated'})
    expect(getChatGPTAccount('oaiapp_second')?.apiKey).toBe('fixture-rotated')
    expect(deleteCredential('openai')).toBe(true)
    expect(getCredential('openai')).toBeUndefined()
    expect(getChatGPTAccount('oaiapp_second')).toMatchObject({apiKey:'',oauthClientId:'oaiapp_second',oauthSubject:'subject-second'})
    expect(getChatGPTAccount('oaiapp_second')?.refreshToken).toBeUndefined()
    expect(getChatGPTAccount('oaiapp_first')?.apiKey).toBe('fixture-secret-first')
    if(process.platform!=='win32')expect(statSync(join(home,'.codemaxxing-mac','auth.json')).mode&0o777).toBe(0o600)
  })
})
