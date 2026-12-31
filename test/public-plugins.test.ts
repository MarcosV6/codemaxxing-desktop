import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listPublicPlugins, setPublicPlugin, callPublicPlugin, isPublicPluginEnabled } from '../electron/core/publicPlugins'

const dirs:string[]=[]
function fixture() {const dir=mkdtempSync(join(tmpdir(),'cmx-plugins-'));dirs.push(dir);return join(dir,'plugins.json')}
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})})
const ok=(data:unknown)=>({status:200,statusText:'OK',contentType:'application/json',text:JSON.stringify(data)})
describe('curated public plugins',()=>{
  it('defaults off, persists exact catalog entries, rejects arbitrary commands',()=>{
    const p=fixture()
    expect(listPublicPlugins(p).every(x=>!x.enabled)).toBe(true)
    setPublicPlugin('github',true,p)
    expect(isPublicPluginEnabled('plugin_github_repo',p)).toBe(true)
    expect(()=>setPublicPlugin('arbitrary-command',true,p)).toThrow()
    expect(()=>setPublicPlugin('github','true',p)).toThrow()
    setPublicPlugin('github',false,p)
    expect(isPublicPluginEnabled('plugin_github_repo',p)).toBe(false)
  })
  it('denies disabled and malformed repository calls before any request',async()=>{
    const p=fixture(),f=vi.fn(async()=>ok({}))
    expect(await callPublicPlugin('plugin_github_repo',{owner:'a',repo:'b'},undefined,p,f)).toContain('disabled')
    setPublicPlugin('github',true,p)
    expect(await callPublicPlugin('plugin_github_repo',{owner:'https://bad.test',repo:'..'},undefined,p,f)).toContain('Provide')
    expect(f).not.toHaveBeenCalled()
  })
  it('only reads bounded public repo metadata and README',async()=>{
    const p=fixture();setPublicPlugin('github',true,p)
    const f=vi.fn(async(url:string)=>url.endsWith('/readme')?ok({encoding:'base64',content:Buffer.from('fixture readme').toString('base64')}):ok({full_name:'a/b',private:false,stargazers_count:3}))
    const res=await callPublicPlugin('plugin_github_repo',{owner:'a',repo:'b'},undefined,p,f)
    expect(res).toContain('fixture readme');expect(f.mock.calls.map(c=>c[0])).toEqual(['https://api.github.com/repos/a/b','https://api.github.com/repos/a/b/readme'])
  })
  it('returns Wikipedia source links and strips markup',async()=>{
    const p=fixture();setPublicPlugin('wikipedia',true,p)
    const f=vi.fn(async(url:string)=>{expect(new URL(url).origin).toBe('https://en.wikipedia.org');return ok({query:{search:[{title:'A',snippet:'<b>text</b>',pageid:3}]}})})
    expect(await callPublicPlugin('plugin_wikipedia_search',{query:'test'},undefined,p,f)).toContain('https://en.wikipedia.org/?curid=3')
  })
  it('does not follow untrusted weather API URLs',async()=>{
    const p=fixture();setPublicPlugin('weather',true,p)
    const f=vi.fn(async()=>ok({properties:{forecast:'http://127.0.0.1/admin'}}))
    expect(await callPublicPlugin('plugin_us_weather',{latitude:41,longitude:-73},undefined,p,f)).toContain('No supported')
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('gets official weather periods using approximate city coordinates',async()=>{
    const p=fixture();setPublicPlugin('weather',true,p)
    const f=vi.fn(async(url:string)=>url.includes('/points/')?ok({properties:{forecast:'https://api.weather.gov/gridpoints/OKX/42,32/forecast'}}):ok({properties:{periods:[{name:'Today',temperature:42,temperatureUnit:'F',detailedForecast:'Cloudy'}]}}))
    expect(await callPublicPlugin('plugin_us_weather',{latitude:41.081234,longitude:-73.41234},undefined,p,f)).toContain('Cloudy')
    expect(f.mock.calls[0][0]).toBe('https://api.weather.gov/points/41.08,-73.41')
  })
})
