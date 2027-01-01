import { configDirectory } from './profilePaths.js'
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
import { PUBLIC_PLUGIN_CATALOG, type PublicPluginId, type PublicPluginRecord } from '../../src/types/pluginCatalog.js'
import { fetchPublicWeb } from './publicWeb.js'
const configPath = () => join(configDirectory(), 'public-plugins.json')
const catalog = PUBLIC_PLUGIN_CATALOG
export function listPublicPlugins(path = configPath()): PublicPluginRecord[] {
  let enabled: unknown = []
  try { if (existsSync(path)) enabled = JSON.parse(readFileSync(path, 'utf8')).enabled } catch { /* fail closed */ }
  return catalog.map(p => ({ ...p, enabled: Array.isArray(enabled) && enabled.includes(p.id) }))
}
export function setPublicPlugin(id: unknown, enabled: unknown, path = configPath()): PublicPluginRecord[] {
  if (typeof enabled !== 'boolean' || !catalog.some(p => p.id === id)) throw Error('Unknown plugin or invalid setting.')
  const active = new Set(listPublicPlugins(path).filter(p => p.enabled).map(p => p.id))
  if (enabled) active.add(id as PublicPluginId); else active.delete(id as PublicPluginId)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path+'.tmp'
  writeFileSync(temp, JSON.stringify({ enabled: [...active] }, null, 2), { mode: 0o600 })
  renameSync(temp, path)
  return listPublicPlugins(path)
}
export const PUBLIC_PLUGIN_TOOLS: ChatCompletionFunctionTool[] = [
  { type:'function',function:{name:'plugin_wikipedia_search',description:'Search Wikipedia for public reference articles. Send only the public search terms the user requested, not private chat or files.',parameters:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false}}},
  { type:'function',function:{name:'plugin_github_repo',description:'Read public GitHub repository metadata and README. Supply owner and repo (e.g. facebook/react), never private credentials.',parameters:{type:'object',properties:{owner:{type:'string'},repo:{type:'string'}},required:['owner','repo'],additionalProperties:false}}},
  { type:'function',function:{name:'plugin_us_weather',description:'Get an official US forecast for a known approximate city latitude/longitude. Never use private precise coordinates without requesting consent. Use confirmed public city coordinates.',parameters:{type:'object',properties:{latitude:{type:'number'},longitude:{type:'number'}},required:['latitude','longitude'],additionalProperties:false}}},
]
export const isPublicPluginTool = (name: string) => catalog.some(x => x.tool === name)
export const isPublicPluginEnabled = (name: string, path = configPath()) => listPublicPlugins(path).some(x => x.tool === name && x.enabled)
type Fetcher = typeof fetchPublicWeb
const plain = (v: unknown, length = 600) => typeof v === 'string' ? v.replace(/<[^>]*>/g,'').slice(0,length) : ''
async function getJson(url: string, fetcher: Fetcher, signal?: AbortSignal): Promise<any> {
  if (signal?.aborted) throw Error('Request cancelled.')
  const r = await fetcher(url, { signal })
  if (r.status !== 200) throw Error(`Provider returned HTTP ${r.status}. Try again later.`)
  return JSON.parse(r.text)
}
export async function callPublicPlugin(name: string, args: Record<string, unknown>, signal?: AbortSignal, path = configPath(), fetcher = fetchPublicWeb): Promise<string> {
  if (!isPublicPluginEnabled(name,path)) return 'Plugin is disabled. Enable it in Settings → Plugins.'
  try {
    if (name === 'plugin_wikipedia_search') {
      const q=typeof args.query==='string'?args.query.trim():''
      if (!q || q.length > 250) return 'Enter a public search query under 250 characters.'
      const url=new URL('https://en.wikipedia.org/w/api.php')
      url.search=new URLSearchParams({action:'query',list:'search',srsearch:q,srlimit:'5',format:'json'}).toString()
      const data=await getJson(url.href,fetcher,signal)
      const rows=Array.isArray(data.query?.search)?data.query.search.slice(0,5):[]
      return rows.length ? JSON.stringify(rows.map((r:any)=>({title:plain(r.title),snippet:plain(r.snippet),source:`https://en.wikipedia.org/?curid=${Number(r.pageid)}`}))) : 'No Wikipedia articles found.'
    }
    if (name === 'plugin_github_repo') {
      const valid = (v:unknown):v is string=>typeof v==='string' && /^[A-Za-z0-9_.-]{1,100}$/.test(v) && v!=='.' && v!=='..'
      if (!valid(args.owner)||!valid(args.repo)) return 'Provide a public GitHub owner and repository name.'
      const base='https://api.github.com/repos/'+encodeURIComponent(args.owner)+'/'+encodeURIComponent(args.repo)
      const data=await getJson(base,fetcher,signal)
      if(data.private===true) return 'Only public repositories are supported.'
      let readme=''
      try {
        const r=await getJson(base+'/readme',fetcher,signal)
        if(r.encoding==='base64'&&typeof r.content==='string') readme=Buffer.from(r.content,'base64').toString('utf8').slice(0,10000)
      } catch { /* Metadata is still useful if README is unavailable. */ }
      return JSON.stringify({name:plain(data.full_name),description:plain(data.description),stars:data.stargazers_count,language:plain(data.language),updatedAt:plain(data.updated_at),source:`https://github.com/${args.owner}/${args.repo}`,readme})
    }
    if (name === 'plugin_us_weather') {
      const lat=args.latitude,lon=args.longitude
      if(typeof lat!=='number'||!Number.isFinite(lat)||lat < -90||lat > 90||typeof lon!=='number'||!Number.isFinite(lon)||lon < -180||lon > 180) return 'Provide valid city latitude and longitude.'
      const point=await getJson(`https://api.weather.gov/points/${lat.toFixed(2)},${lon.toFixed(2)}`,fetcher,signal)
      const url=String(point.properties?.forecast??'')
      if(!/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast$/.test(url)) return 'No supported US forecast for this location.'
      const d=await getJson(url,fetcher,signal)
      const periods=Array.isArray(d.properties?.periods)?d.properties.periods.slice(0,8):[]
      return JSON.stringify({source:url,updated:plain(d.properties?.updateTime),periods:periods.map((p:any)=>({name:plain(p.name),temperature:p.temperature,unit:plain(p.temperatureUnit),forecast:plain(p.detailedForecast,1000)}))})
    }
    return 'Unknown plugin.'
  } catch(e) { return 'Plugin request failed: '+(e instanceof Error?e.message:'Unknown error') }
}
