import { describe, expect, it } from 'vitest'
import { fetchPublicWeb,isPublicIPv4,parsePublicWebUrl } from '../electron/core/publicWeb'
describe('public web research',()=>{
  it('blocks local and special use destinations',async()=>{
    for(const host of ['127.0.0.1','localhost','0x7f000001','2130706433','169.254.169.254','10.0.0.5','192.168.0.1','172.16.0.1','100.64.0.1','[::1]','[::ffff:127.0.0.1]','192.0.2.1']){
      await expect(fetchPublicWeb('http://'+host)).rejects.toThrow()
    }
  })
  it('blocks credentials and nonstandard ports',()=>{
    expect(()=>parsePublicWebUrl('https://user:secret@example.com')).toThrow()
    expect(()=>parsePublicWebUrl('https://example.com:8080')).toThrow()
    expect(isPublicIPv4('8.8.8.8')).toBe(true)
    expect(parsePublicWebUrl('https://example.com/path').hostname).toBe('example.com')
  })
})
