import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
import { BROWSER_TOOL_NAMES } from '../../src/types/browserControl.js'
import { FILE_TOOLS } from './tools.js'
import { PUBLIC_PLUGIN_TOOLS, isPublicPluginEnabled } from './publicPlugins.js'
import { creatorToolAllowed } from './creator.js'
import { CREATOR_STEP_TOOL } from './creatorSteps.js'
import { getAllMCPTools, callMCPTool, parseMCPToolName, type ConnectedServer } from './mcp.js'

export type SessionMode = 'code' | 'chat' | 'browser' | 'creator'
export type StructuredToolResult = { ok: boolean; message: string; status?: string }
export type CapabilityResult = string | StructuredToolResult
export type CapabilityCallContext = { signal?: AbortSignal; approved: boolean }
export interface CapabilityPreview { ok: boolean; message: string }

/** Application-owned extensions only. Never populate this from model output,
 * tool results, remote callers, or project files. Mutations must still pass the
 * shared policy; `approved` means an explicit, per-request approval. */
export interface AgentCapabilityExtension {
  schema: ChatCompletionFunctionTool
  modes: readonly Exclude<SessionMode, 'creator'>[]
  preview?: (args: Record<string, unknown>) => CapabilityPreview
  execute: (args: Record<string, unknown>, context: CapabilityCallContext) => CapabilityResult | Promise<CapabilityResult>
}

export interface CapabilityScope {
  mode?: SessionMode
  activeSurfaces?: readonly string[]
  scope?: string | null
  privateWorkspace?: boolean
  privateProjectRead?: boolean
  readOnlyWorker?: boolean
  scheduledReadOnly?: boolean
  /** Paired-device sessions cannot inherit local desktop extensions. */
  remote?: boolean
  mcpServers?: readonly ConnectedServer[]
  capabilities?: readonly AgentCapabilityExtension[]
}

type CapabilitySource = 'builtin' | 'plugin' | 'mcp' | 'creator' | 'extension'
interface CapabilityExecutors {
  builtin: (name: string, args: Record<string, unknown>, context:CapabilityCallContext) => Promise<string>
  creator: (args: Record<string, unknown>, context: CapabilityCallContext) => Promise<string>
}
export interface RegisteredCapability {
  schema: ChatCompletionFunctionTool
  source: CapabilitySource
  parallelSafe: boolean
  available: () => boolean
  preview?: AgentCapabilityExtension['preview']
  execute: AgentCapabilityExtension['execute']
}

interface BuiltinPolicy {
  modes: readonly SessionMode[]
  surface?: string
  scopedMemory?: boolean
  privateRead?: boolean
  privateConnection?: boolean
  workerRead?: boolean
  scheduledRead?: boolean
  parallelSafe?: boolean
  windowsOnly?: boolean
  localOnly?: boolean
}
const code = ['code', 'creator'] as const
const all = ['code', 'chat', 'browser', 'creator'] as const
const web = ['code', 'chat', 'browser'] as const
const browser = ['code', 'browser'] as const

/** Explicit per-capability metadata: there is no permissive default branch.
 * A newly implemented builtin must declare its mode/scope before it can be
 * advertised or dispatched. The actual permission decision lives separately
 * in sessionPermissions (exposure is not approval). */
const policy: Readonly<Record<string, BuiltinPolicy>> = {
  read_file:{modes:code,privateRead:true,workerRead:true,parallelSafe:true},
  list_files:{modes:code,privateRead:true,workerRead:true,parallelSafe:true},
  search_files:{modes:code,privateRead:true,workerRead:true,parallelSafe:true},
  glob:{modes:code,privateRead:true,workerRead:true,parallelSafe:true},
  write_file:{modes:code}, edit_file:{modes:code}, notebook_edit:{modes:code},
  copy_file:{modes:['code'],localOnly:true},
  inspect_local_ports:{modes:code,windowsOnly:true}, run_command:{modes:code}, run_background_command:{modes:code},
  view_image:{modes:code,workerRead:true,parallelSafe:true},
  open_preview:{modes:code}, screenshot_preview:{modes:code},
  ...Object.fromEntries(BROWSER_TOOL_NAMES.map(name=>[name,{modes:browser,surface:'browser'}])),
  pixel_match:{modes:code,surface:'browser'},
  document_read:{modes:code,surface:'documents'}, document_list:{modes:code,surface:'documents'},
  document_write:{modes:code,surface:'documents'},document_append:{modes:code,surface:'documents'},document_create:{modes:code,surface:'documents'},
  note_add:{modes:code,surface:'notes'},task_add:{modes:code,surface:'notes'},task_toggle:{modes:code,surface:'notes'},notes_list:{modes:code,surface:'notes'},
  email_search:{modes:code,surface:'email',privateConnection:true},email_read:{modes:code,surface:'email',privateConnection:true},email_send:{modes:code,surface:'email',privateConnection:true},
  calendar_list:{modes:code,surface:'calendar',privateConnection:true},calendar_add:{modes:code,surface:'calendar',privateConnection:true},
  web_fetch:{modes:web,workerRead:true,parallelSafe:true},
  web_search:{modes:web,workerRead:true,scheduledRead:true,parallelSafe:true},
  think:{modes:all,privateConnection:true,workerRead:true,scheduledRead:true,parallelSafe:true},
  create_task:{modes:code},update_task:{modes:code},exit_plan_mode:{modes:code},
  ask_user:{modes:['code','browser','creator'],privateConnection:true},
  bash_output:{modes:code,parallelSafe:true},kill_bash:{modes:code},
  remember:{modes:all,scopedMemory:true},recall:{modes:all,scopedMemory:true,parallelSafe:true},forget:{modes:all,scopedMemory:true},
  git_status:{modes:code,parallelSafe:true},git_diff:{modes:code,parallelSafe:true},git_log:{modes:code,parallelSafe:true},git_commit:{modes:code},
}

export function builtinPolicyNames(): string[] { return Object.keys(policy) }

function builtinVisible(name: string, config: CapabilityScope, surfaces: Set<string>, platform: NodeJS.Platform): boolean {
  const rule = policy[name]
  if (!rule) return false
  const mode = config.mode ?? 'code'
  if (rule.surface && !surfaces.has(rule.surface)) return false
  if (rule.windowsOnly && platform !== 'win32') return false
  if (rule.localOnly && config.remote) return false
  if (rule.scopedMemory && !config.scope) return false
  if (config.scheduledReadOnly && !rule.scheduledRead) return false
  if (config.readOnlyWorker && !rule.workerRead) return false
  if (config.privateWorkspace) {
    // Intersect with worker/scheduled restrictions above; private mode never
    // opens public providers, shell, plugins, browser, or user memory.
    if (mode === 'creator') return name === 'think'
    return rule.privateConnection === true || (mode === 'code' && config.privateProjectRead === true && rule.privateRead === true)
  }
  if (mode === 'creator' && !creatorToolAllowed(name)) return false
  return config.scheduledReadOnly || rule.modes.includes(mode)
}

const reserved = new Set([...FILE_TOOLS, ...PUBLIC_PLUGIN_TOOLS, CREATOR_STEP_TOOL].map(t=>t.function.name))
const validExtensionName = (name: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(name) && !reserved.has(name) && !name.startsWith('mcp_')

/** One immutable name→capability snapshot per model run. Advertisement and
 * dispatch are built from the same descriptors, not duplicate allowlists.
 * Live availability checks close revocation races after user approval/hooks. */
export class CapabilityRegistry {
  private readonly records = new Map<string, RegisteredCapability>()

  constructor(entries: readonly RegisteredCapability[]) {
    const collisions = new Set<string>()
    for (const entry of entries) {
      const name = entry.schema.function.name
      if (collisions.has(name)) continue
      if (this.records.has(name)) { this.records.delete(name); collisions.add(name); continue }
      this.records.set(name,entry)
    }
  }

  get schemas(): ChatCompletionFunctionTool[] { return [...this.records.values()].filter(entry=>entry.available()).map(entry=>entry.schema) }
  get(name: string): RegisteredCapability | undefined {
    const capability = this.records.get(name)
    return capability?.available() ? capability : undefined
  }
  /** Discovery for UI/inspection; contains descriptions only, never account
   * credentials, global connection data or tools outside the current scope. */
  discover(): {name:string;source:CapabilitySource;description:string}[] {
    return [...this.records.values()].filter(entry=>entry.available()).map(entry=>({name:entry.schema.function.name,source:entry.source,description:entry.schema.function.description ?? ''}))
  }
}

export function createCapabilityRegistry(config: CapabilityScope, executors: CapabilityExecutors, platform = process.platform): CapabilityRegistry {
  const mode = config.mode ?? 'code'
  const surfaces = new Set(config.activeSurfaces ?? [])
  const entries: RegisteredCapability[] = []
  for (const schema of FILE_TOOLS) {
    const name = schema.function.name
    if (!builtinVisible(name,config,surfaces,platform)) continue
    entries.push({schema,source:'builtin',parallelSafe:policy[name].parallelSafe===true,available:()=>true,execute:(args,context)=>executors.builtin(name,args,context)})
  }
  const interactive = !config.privateWorkspace && !config.readOnlyWorker && !config.scheduledReadOnly
  if (interactive && mode === 'creator') entries.push({schema:CREATOR_STEP_TOOL,source:'creator',parallelSafe:false,available:()=>true,execute:executors.creator})
  if (interactive && mode !== 'creator') {
    for (const schema of PUBLIC_PLUGIN_TOOLS) {
      const name = schema.function.name
      if (!isPublicPluginEnabled(name)) continue
      entries.push({schema,source:'plugin',parallelSafe:false,available:()=>isPublicPluginEnabled(name),execute:(args,context)=>executors.builtin(name,args,context)})
    }
    if (mode === 'code') {
      const servers = [...(config.mcpServers ?? [])]
      for (const schema of getAllMCPTools(servers)) {
        const name = schema.function.name
        const parsed = parseMCPToolName(name)
        if (!parsed) continue
        entries.push({schema,source:'mcp',parallelSafe:false,available:()=>getAllMCPTools(servers).some(t=>t.function.name===name),execute:(args)=>callMCPTool(parsed.serverName,parsed.toolName,args,servers)})
      }
    }
    for (const extension of config.remote ? [] : config.capabilities ?? []) {
      const name = extension.schema.function.name
      if (!validExtensionName(name) || !extension.modes.includes(mode) || typeof extension.execute !== 'function') continue
      // Copy the descriptor so model output cannot replace a registered handler.
      entries.push({schema:extension.schema,source:'extension',parallelSafe:false,available:()=>true,preview:extension.preview,execute:extension.execute})
    }
  }
  return new CapabilityRegistry(entries)
}
