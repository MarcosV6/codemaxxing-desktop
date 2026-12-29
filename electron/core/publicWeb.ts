import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

/** Public-web research must not reach local services or private networks, including
 * through redirects, unusual URL encodings, or a DNS change after validation. */
export function isPublicIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false
  const [a,b,c] = address.split('.').map(Number)
  return !(a===0 || a===10 || a===127 || a>=224 || (a===100 && b>=64 && b<=127) ||
    (a===169 && b===254) || (a===172 && b>=16 && b<=31) || (a===192 && (b===168 || b===0 || (b===88 && c===99))) ||
    (a===198 && (b===18 || b===19 || (b===51 && c===100))) || (a===203 && b===0 && c===113))
}
export function parsePublicWebUrl(raw: string): URL {
  const url=new URL(raw)
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port!==(url.protocol==='https:'?'443':'80'))) throw new Error('Public web requests require an ordinary HTTP(S) URL without credentials or custom ports.')
  const hostname=url.hostname.replace(/^\[|\]$/g,'')
  if (isIP(hostname) && !isPublicIPv4(hostname)) throw new Error('Private, reserved and IPv6 addresses are unavailable in public web research.')
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(hostname.replace(/\.$/,''))) throw new Error('Local networking is unavailable in public web research.')
  return url
}
type WebResult={status:number;statusText:string;contentType:string;text:string}
const MAX_BYTES=1024*1024
export async function fetchPublicWeb(raw: string, opts:{method?:string;headers?:Record<string,string>;signal?:AbortSignal}={}):Promise<WebResult> {
  const method=(opts.method??'GET').toUpperCase()
  if (!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(method)) throw new Error('Unsupported HTTP method.')
  const headers=opts.headers??{}
  if (Object.keys(headers).some(key=>/^(host|connection|proxy-.*|transfer-encoding|content-length|upgrade|expect|accept-encoding)$/i.test(key))) throw new Error('Unsafe HTTP header.')
  const controller=new AbortController()
  const abort=()=>controller.abort()
  const timeout=setTimeout(abort,15000)
  opts.signal?.addEventListener('abort',abort,{once:true})
  if(opts.signal?.aborted)abort()
  try {
    let url=parsePublicWebUrl(raw)
    for(let redirects=0;redirects<=5;redirects++){
      if(controller.signal.aborted)throw new Error('Web request cancelled or timed out.')
      const addresses=isIP(url.hostname)?[{address:url.hostname}]:await Promise.race([
        lookup(url.hostname,{family:4,all:true}),
        new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new Error('Web request cancelled or timed out.')),{once:true}))
      ])
      if (!addresses.length || addresses.some(x=>!isPublicIPv4(x.address))) throw new Error('Private or reserved network destination blocked.')
      const address=addresses[0].address
      const result=await new Promise<WebResult&{location?:string}>((resolve,reject)=>{
        const req=(url.protocol==='https:'?httpsRequest:httpRequest)({
          hostname:address, port:url.protocol==='https:'?443:80, servername:url.hostname,
          path:url.pathname+url.search,method,headers:{'User-Agent':'Mozilla/5.0 (compatible; CodeMaxxing/2.0)',...headers,Host:url.host,'Accept-Encoding':'identity'},
          signal:controller.signal,agent:false
        },res=>{
          const chunks:Buffer[]=[];let bytes=0;let truncated=false
          const finish=()=>resolve({status:res.statusCode??0,statusText:res.statusMessage??'',contentType:String(res.headers['content-type']??''),text:Buffer.concat(chunks).toString('utf8')+(truncated?'\n... (response truncated)':''),location:res.headers.location})
          if(res.statusCode && res.statusCode>=300 && res.statusCode<400 && res.headers.location){finish();res.destroy();return}
          res.on('data',(chunk:Buffer)=>{
            const remaining=MAX_BYTES-bytes;chunks.push(chunk.subarray(0,Math.max(0,remaining)));bytes+=chunk.length
            if(bytes>=MAX_BYTES){truncated=true;finish();res.destroy()}
          })
          res.on('end',finish);res.on('error',reject);res.on('aborted',()=>reject(new Error('Web response interrupted.')))
        })
        req.on('error',reject);req.end()
      })
      if (!result.location || result.status<300 || result.status>=400) return result
      if (!['GET','HEAD'].includes(method) || Object.keys(headers).length) throw new Error('Redirect blocked for a nonstandard or authenticated request.')
      url=parsePublicWebUrl(new URL(result.location,url).href)
    }
    throw new Error('Too many redirects.')
  } finally {clearTimeout(timeout);opts.signal?.removeEventListener('abort',abort)}
}
