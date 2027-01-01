import type { AgentCapabilityExtension } from './capabilityRegistry.js'
import { CHAT_SCHEDULE_TOOLS, executeChatScheduleTool, previewChatScheduleTool, type ChatScheduleContext } from './chatScheduleTools.js'
import { creatorEndpoint } from './creator.js'
import { sessionMemoryScope } from './memoryScope.js'

type BridgeConfig = {
  session: { id:string; cwd:string; mode:string; provider:string; model:string; assistant_id?:string|null }
  privateWorkspace:boolean
  remote:boolean
  baseUrl:string
  providerBinding:string
  // Recheck the same session, scope and model identity at both preview and execution.
  validate: () => boolean
  onChanged: (taskId:string) => void
}

export function createChatScheduleCapabilities(config:BridgeConfig):AgentCapabilityExtension[] {
  const {session,privateWorkspace,remote,baseUrl,providerBinding}=config
  if (privateWorkspace || remote || !['chat','code','browser'].includes(session.mode) || !['lmstudio','ollama','basalt'].includes(session.provider)) return []
  // Metadata labels such as "local" cannot authorize a non-loopback route.
  try { creatorEndpoint(session.provider,baseUrl) } catch { return [] }
  const ctx:ChatScheduleContext={scope:sessionMemoryScope(session),cwd:session.cwd,provider:session.provider,model:session.model,providerBinding}
  const invalid=()=>({ok:false,message:'Schedule not changed. Session or model connection changed; start a new request.'})
  return CHAT_SCHEDULE_TOOLS.map(schema=>{
    const name=schema.function.name
    return {
      schema,modes:['chat','code','browser'],
      preview:(args)=>config.validate()?previewChatScheduleTool(name,args,ctx):invalid(),
      execute:(args,{approved,signal})=>{
        if(signal?.aborted||!config.validate())return invalid()
        const result=executeChatScheduleTool(name,args,ctx,approved)
        if(result.ok&&name!=='schedule_list')config.onChanged(result.task?.id??'')
        return result
      },
    }
  })
}
