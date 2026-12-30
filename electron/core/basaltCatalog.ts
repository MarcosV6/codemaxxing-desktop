import { BASALT_ENDPOINT } from '../../src/types/basalt'
import type { LocalModelInfo } from '../../src/types/localModels'
import { parseBasaltStatus } from './basaltControl.js'
import { parseOpenAIModels } from './localModels.js'

export type BasaltCatalog = {ok:true;models:LocalModelInfo[]}|{ok:false;error:string}
const root = BASALT_ENDPOINT.replace(/\/v1$/, '')

/** Fixed loopback, no credentials, no redirects. Only identity and model catalog
 * reads; never starts the engine or triggers a generation. A different local
 * service on port 8080 is NOT accepted just because it exposes /v1/models. */
export async function discoverBasaltModels(request:typeof fetch=fetch):Promise<BasaltCatalog> {
  const read = async (path:string, allowStarting=false):Promise<unknown|null> => {
    try {
      const response=await request(root+path,{signal:AbortSignal.timeout(1500),redirect:'error'})
      return response.ok || (allowStarting&&response.status===503) ? await response.json() : null
    } catch { return null }
  }
  let payload=await read('/v1/status',true)
  let status=parseBasaltStatus(payload)
  if(!status){payload=await read('/health',true);status=parseBasaltStatus(payload)}
  if(!status)return {ok:false,error:'Basalt is not detected on this PC. Open Local models → Runtime control and start Basalt. No server URL or API key is needed.'}
  const models=parseOpenAIModels(await read('/v1/models'),true)
  if(!models)return {ok:false,error:status.loading?'Basalt is starting. Models will appear as soon as the engine reports them.':'Basalt is detected, but its model catalog is not available yet. Refresh once the model server is ready.'}
  const reportedLoaded=payload && typeof payload==='object' && 'loaded' in payload && typeof payload.loaded==='boolean' ? payload.loaded:undefined
  return {ok:true,models:models.map(m=>{
    // Status describes the active/default model. Do not assign one model's
    // load state or cache context to other aliases on a multi-model server.
    if(m.id!==status.model&&models.length!==1)return m
    return {...m,...(reportedLoaded!==undefined?{loaded:reportedLoaded}:{}),
      ...(reportedLoaded===true&&Number.isSafeInteger(status.context)&&status.context!>0?{contextLength:status.context}:{})}
  })}
}
