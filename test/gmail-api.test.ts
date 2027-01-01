import { afterEach, describe, expect, it, vi } from 'vitest'
import { GmailApi } from '../electron/core/gmailApi'
import { simpleParser } from 'mailparser'

const json = (data: unknown, status=200) => new Response(JSON.stringify(data), {status, headers:{'Content-Type':'application/json'}})
afterEach(()=>vi.unstubAllGlobals())
describe('Google Gmail REST integration',()=>{
  it('lists only bounded inbox metadata using opaque message IDs',async()=>{
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      expect(init?.headers).toMatchObject({Authorization:'Bearer fixture'})
      expect(init?.redirect).toBe('error')
      const u=new URL(url)
      expect(u.hostname).toBe('gmail.googleapis.com')
      if(u.pathname.endsWith('/messages')){
        expect(u.searchParams.get('labelIds')).toBe('INBOX')
        expect(u.searchParams.get('maxResults')).toBe('50')
        return json({messages:[{id:'abc123'}]})
      }
      expect(u.pathname.endsWith('/abc123')).toBe(true)
      expect(u.searchParams.get('format')).toBe('metadata')
      return json({id:'abc123',internalDate:'12345',labelIds:['UNREAD'],payload:{headers:[{name:'From',value:'Sender <sender@example.invalid>'},{name:'Subject',value:'Hello'}]}})
    })
    vi.stubGlobal('fetch',fetcher)
    expect(await new GmailApi('fixture').list(500)).toMatchObject([{uid:'abc123',subject:'Hello',seen:false,date:12345}])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('supports bounded Gmail Sent search and continuation without changing labels',async()=>{
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      const u=new URL(url)
      expect(init?.method).toBe('GET')
      if(u.pathname.endsWith('/messages')){
        expect(u.searchParams.get('labelIds')).toBe('SENT')
        expect(u.searchParams.get('q')).toBe('subject:review')
        expect(u.searchParams.get('pageToken')).toBe('cursor')
        return json({messages:[{id:'sent1'}],nextPageToken:'next'})
      }
      return json({id:'sent1',snippet:'Sample preview',payload:{headers:[{name:'To',value:'sample@example.invalid'},{name:'Subject',value:'Review'}]}})
    })
    vi.stubGlobal('fetch',fetcher)
    expect(await new GmailApi('fixture').listPage(50,{folder:'sent',query:'subject:review',pageToken:'cursor'})).toMatchObject({nextPageToken:'next',messages:[{from:'sample@example.invalid',subject:'Review',snippet:'Sample preview'}]})
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('decodes the selected message and marks only that message read',async()=>{
    const raw=Buffer.from('From: sender@example.invalid\r\nTo: fixture@example.invalid\r\nSubject: Test\r\n\r\nSample body').toString('base64url')
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      if(url.endsWith('/modify')){
        expect(init?.method).toBe('POST')
        expect(JSON.parse(init?.body as string)).toEqual({removeLabelIds:['UNREAD']})
        return json({id:'abcdef'})
      }
      expect(url).toMatch(/\/abcdef\?format=raw$/)
      return json({id:'abcdef',raw,labelIds:['UNREAD'],internalDate:'123'})
    })
    vi.stubGlobal('fetch',fetcher)
    expect(await new GmailApi('fixture').get('abcdef')).toMatchObject({uid:'abcdef',subject:'Test',text:'Sample body',seen:true})
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('reads a searched message without modifying unread labels in an assistant chat',async()=>{
    const raw=Buffer.from('From: sender@example.invalid\r\nSubject: Test\r\n\r\nSample body').toString('base64url')
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      expect(url).toMatch(/\/abcdef\?format=raw$/)
      expect(init?.method).toBe('GET')
      return json({id:'abcdef',raw,labelIds:['UNREAD']})
    })
    vi.stubGlobal('fetch',fetcher)
    expect(await new GmailApi('fixture').get('abcdef',false)).toMatchObject({text:'Sample body',seen:false})
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('encodes mail locally and sends exactly once to the official API',async()=>{
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
      expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
      const {raw}=JSON.parse(init?.body as string)
      const parsed=await simpleParser(Buffer.from(raw,'base64url'))
      expect(parsed.from?.text).toBe('alice@example.invalid')
      expect(parsed.subject).toBe('Test ✓')
      expect(parsed.text?.trim()).toBe('Hello')
      return json({id:'sent'})
    })
    vi.stubGlobal('fetch',fetcher)
    await new GmailApi('fixture').send('alice@example.invalid',{to:'bob@example.invalid',subject:'Test ✓',text:'Hello'})
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(new GmailApi('fixture').send('alice@example.invalid',{to:'bob@example.invalid\r\nBcc: evil@example.invalid',subject:'Test',text:'Hello'})).rejects.toThrow('valid recipient')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('refuses invalid IDs, denied access and changed accounts without leaking tokens',async()=>{
    let active=true
    const fetcher=vi.fn(async()=> {active=false;return json({messages:[{id:'abc'}]})})
    vi.stubGlobal('fetch',fetcher)
    await expect(new GmailApi('fixture').get('../settings')).rejects.toThrow('Invalid Gmail message ID')
    expect(fetcher).not.toHaveBeenCalled()
    await expect(new GmailApi('fixture',()=>{if(!active)throw Error('Account changed')}).list(1)).rejects.toThrow('Account changed')
    expect(fetcher).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch',vi.fn(async()=>json({error:'fixture token'},403)))
    await expect(new GmailApi('fixture').list(1)).rejects.toThrow('Reconnect Google')
  })
})
