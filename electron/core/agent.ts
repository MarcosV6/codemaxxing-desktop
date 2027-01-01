import type { BrowserCommand, BrowserResult } from '../../src/types/browserControl.js'
import { decideSessionPermission, type SessionPermission } from './sessionPermissions.js'
import { creatorClient } from './creator.js'
import { createCapabilityRegistry, type AgentCapabilityExtension, type SessionMode } from './capabilityRegistry.js'
import { ActionOutcomeLedger, withVerifiedActionSummary, type ActionOutcome, type ToolOutcomeEvent } from './actionOutcomes.js'
import { contextDigestText, prepareToolImagesForModel, isVisionUnsupportedError } from './toolImages.js'
import { canTrustCreatorStep, creatorRenderRequested, runCreatorStep } from './creatorSteps.js'
import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import type {
  ChatCompletionMessageParam,
  ChatCompletionFunctionTool,
  ChatCompletionMessageFunctionToolCall,
} from 'openai/resources/chat/completions'
import { executeTool, getExistingContent, generateDiff, TaskTracker, type Task, type EmailToolRequest, type EmailToolResult, type CalendarToolRequest, type CalendarToolResult } from './tools.js'
import type { ConnectedServer } from './mcp.js'
import { runHooksForEvent } from './hooks.js'
import {
  detectModelContext,
  isLocalProvider as isLocalProviderUrl,
  getStaticContextWindow,
} from './modelContext.js'
import { oauthCredentials } from './oauthCredentials.js'
import type { ContextWindowSource, RuntimeTelemetry, ThroughputSource } from '../../src/types/runtimeTelemetry'
import { isModelUnavailableError } from './providerModels.js'
import { isOpenAIAPI, ProviderAuthenticationError, CLAUDE_SUBSCRIPTION_NOTICE } from './oauthSession.js'
import {
  chatWithResponsesAPI,
  shouldUseResponsesAPI,
  toChatCompletionToolCalls,
} from './responsesApi.js'


/**
 * Pick the split index for compaction so the kept tail NEVER starts with
 * orphaned `role:'tool'` replies — providers reject histories where a tool
 * message has no preceding assistant tool_calls (and compaction now fires
 * automatically mid-run, so a naive fixed-count cut would land inside a
 * tool-call pair sooner or later). Prefer sliding the cut forward (the whole
 * pair falls into the summarized side); if that would empty the tail, slide
 * backward to include the owning assistant message instead.
 */
export function cleanCompactCut(msgs: ChatCompletionMessageParam[], keepRecent: number): number {
  let cut = Math.max(0, msgs.length - keepRecent)
  let fwd = cut
  while (fwd < msgs.length && msgs[fwd].role === 'tool') fwd++
  if (fwd < msgs.length) return fwd
  // Whole tail was tool replies (degenerate) — back up to their assistant.
  while (cut > 0 && msgs[cut].role === 'tool') cut--
  return cut
}

export function estimateContextTokens(system: string, tools: unknown[], messages: ChatCompletionMessageParam[]): number {
  let imageTokens = 0
  const encoded = JSON.stringify([system, tools, prepareToolImagesForModel(messages)], (key, value) => {
    if (key === 'url' && typeof value === 'string' && value.startsWith('data:image/')) {
      imageTokens += 2048
      return '[image]'
    }
    return value
  })
  return Math.ceil(encoded.length / 3) + imageTokens + messages.length * 8
}

const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'notebook_edit'])
// Hard cap on tool-call rounds per user message. Prevents runaway loops on
// pathological prompts. Bumped from 25 → 75 since real agentic work (large
// refactors, multi-file changes, parallel exploration) regularly exceeded 25
// and made the agent appear to "randomly stop" mid-task. When this cap is hit
// we now surface an explicit message instead of returning empty text.
const MAX_ITERATIONS = 75

export type ApprovalResult = 'yes' | 'no' | 'always'
export type ApprovalMode = 'suggest' | 'auto-edit' | 'full-auto'
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high' | 'max'

const REASONING_BUDGET: Record<ReasoningEffort, number> = {
  off: 0,
  low: 2048,
  medium: 6000,
  high: 12000,
  max: 24000,
}

export type AgentStats = RuntimeTelemetry

export interface AgentEvents {
  // Journal only actual new turns, independently of the compacted model context.
  onMessage?: (message: ChatCompletionMessageParam) => void
  onContextSnapshot?: (messages: ChatCompletionMessageParam[]) => void
  onText?: (delta: string) => void
  onThinking?: (delta: string) => void
  onToolCall?: (call: { id: string; name: string; args: Record<string, unknown>; status: 'pending' | 'running' | 'done' | 'error' | 'denied'; result?: string; diff?: string | null; reason?: string; preview?: string; outcome?: ActionOutcome }) => void
  onToolApproval?: (call: { id: string; name: string; args: Record<string, unknown>; diff?: string | null; reason?: string; preview?: string }) => Promise<ApprovalResult>
  onAskUser?: (question: string, options?: string[]) => Promise<string>
  onPlanExit?: (plan: string) => void
  onTaskChange?: (tasks: Task[]) => void
  onIteration?: (n: number) => void
  onUsage?: (u: { promptTokens: number; completionTokens: number }) => void
  onStats?: (s: AgentStats) => void
  // Preview bridges (wired in main; let the agent show + see its running work)
  onOpenPreview?: (url: string) => void
  onCapturePreview?: (url?: string) => Promise<{ ok: boolean; mime?: string; base64?: string; error?: string }>
  // Built-in browser bridge — agent drives the same webview the user sees.
  onBrowserCommand?: (cmd: BrowserCommand) => Promise<BrowserResult>
  // Visual pixel-match — diff the running UI against a target design image.
  onPixelMatch?: (opts: { url?: string; targetPath: string }) => Promise<{ ok: boolean; matchPercent?: number; diffPercent?: number; regions?: Array<{ name: string; diffPercent: number }>; error?: string }>
  // Documents workspace — read/write the open document.
  onDocumentOp?: (op: { action: 'list' | 'read' | 'write' | 'append' | 'create'; id?: string; title?: string; content?: string; text?: string }) => Promise<{ ok: boolean; documents?: { id: string; title: string }[]; doc?: { id: string; title: string; content: string }; error?: string }>
  // Notes workspace — add/list notes & tasks.
  onNotesOp?: (op: { action: 'list' | 'add_note' | 'add_task' | 'toggle_task'; text?: string; id?: string }) => Promise<{ ok: boolean; notes?: { id: string; text: string }[]; tasks?: { id: string; text: string; done: boolean }[]; error?: string }>
  // Email workspace — read the open message + send mail.
  onEmailOp?: (op: EmailToolRequest) => Promise<EmailToolResult>
  // Calendar workspace — list events + add an event.
  onCalendarOp?: (op: CalendarToolRequest) => Promise<CalendarToolResult>
}

export type { SessionMode } from './capabilityRegistry.js'

export interface AgentConfig {
  provider: 'anthropic' | 'openai'
  /** Actual selected credential provider, NOT the SDK transport type. */
  credentialProvider?: string
  chatGPTPlan?: boolean
  model: string
  baseUrl?: string
  apiKey: string
  cwd: string
  systemPrompt: string
  messages: ChatCompletionMessageParam[] // prior history
  /** Legacy — prefer approvalMode. */
  autoApprove?: boolean
  approvalMode?: ApprovalMode
  sessionPermission?: () => SessionPermission
  scheduledReadOnly?: boolean
  /** Unattended workers can inspect a project but may not execute or mutate. */
  readOnlyWorker?: boolean
  /** Private connected-account tasks never advertise network, shell, memory or other workspace tools. */
  privateWorkspace?: boolean
  /** A private local code chat may read its already-selected project, but never write or run commands. */
  privateProjectRead?: boolean
  /** Only explicit native interactive coding sessions use user-configured global hooks. */
  enableUserHooks?: boolean
  mcpServers?: ConnectedServer[]
  /** Application-owned, run-scoped capabilities. Not user/project/model supplied. */
  capabilities?: readonly AgentCapabilityExtension[]
  /** Never grant local desktop extensions to a paired remote request. */
  remote?: boolean
  reasoningEffort?: ReasoningEffort
  scope?: string | null
  abortSignal?: AbortSignal
  /**
   * Session mode. `code` (default) gets the full coding tool surface; `chat`
   * gets only read-only research tools (web_search, web_fetch, view_image,
   * think) so users can have a plain conversation without the agent ever
   * touching the filesystem.
   */
  mode?: SessionMode
  /**
   * Which full-page surfaces (browser/documents/email/calendar/notes) are
   * currently open. Their tools are only sent when active — this keeps the
   * tool payload lean (the ChatGPT Codex OAuth backend rejects large requests).
   * Undefined/empty means no connected workspace surface (fail closed).
   */
  activeSurfaces?: string[]
  /** Hard ceiling on the effective context window, when the backend enforces
   *  less than the model advertises (e.g. ChatGPT-subscription Codex ≈32k
   *  despite gpt-5.5's 400k). Applied over both static and detected values. */
  contextWindowCap?: number
}

export interface RunResult {
  text: string
  messages: ChatCompletionMessageParam[] // full updated message array
  iterations: number
  aborted: boolean
  totalPromptTokens: number
  totalCompletionTokens: number
  tokensPerSecond: number | null
  contextWindow: number
  isLocal: boolean
  contextWindowSource: ContextWindowSource
  throughputSource?: ThroughputSource
  promptTokens: number | null
  actionOutcomes: readonly ActionOutcome[]
}

function toolMessage(callId: string, content: string): ChatCompletionMessageParam {
  return { role: 'tool', tool_call_id: callId, content } as any
}

/**
 * Coerce a chat-completions message array into a shape strict OpenAI-compat
 * servers (llama.cpp, vLLM, some forks of text-generation-webui) accept.
 *
 * Specifically: an assistant message that ONLY made tool calls has
 * `content: null` per the OpenAI spec. OpenAI's own API accepts that;
 * llama.cpp's request validator returns 500 with "Expected 'content' to be
 * a string or an array". Same shape comes from Anthropic adapters too.
 *
 * Fix: replace `null`/`undefined` content with an empty string. Doesn't
 * change semantics — the assistant didn't say anything textual on that
 * turn. Done in one place at the request boundary so we don't have to
 * remember at every messages.push() site.
 *
 * Also strips top-level `null` content on tool messages, just in case.
 */
function sanitizeMessagesForChatCompletions(
  messages: ChatCompletionMessageParam[],
): ChatCompletionMessageParam[] {
  return messages.map((m) => {
    const msg = m as any
    if (msg.content == null) {
      return { ...msg, content: '' } as ChatCompletionMessageParam
    }
    return m
  })
}

/**
 * Parse tool-call arguments produced by the model, forgiving common quirks
 * from local inference servers (Ollama, LM Studio, llama.cpp). Tries, in order:
 *   1. Plain JSON.parse
 *   2. Trailing-comma repair
 *   3. Extract the first balanced {…} or […] span (for models that wrap JSON
 *      in "Here are the args: {…}" narration)
 *   4. Trailing-comma repair on the extracted span
 * Falls back to a sentinel object so the tool invocation still gets a response.
 */
function safeParseJSON(s: string): Record<string, unknown> {
  if (!s || s.trim() === '') return {}
  const trimmed = s.trim()
  try { return JSON.parse(trimmed) } catch {}
  try { return JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1')) } catch {}
  // Extract the largest object/array span in case the model added narration.
  const firstObj = trimmed.indexOf('{')
  const lastObj = trimmed.lastIndexOf('}')
  const firstArr = trimmed.indexOf('[')
  const lastArr = trimmed.lastIndexOf(']')
  const candidates: string[] = []
  if (firstObj >= 0 && lastObj > firstObj) candidates.push(trimmed.slice(firstObj, lastObj + 1))
  if (firstArr >= 0 && lastArr > firstArr) candidates.push(trimmed.slice(firstArr, lastArr + 1))
  for (const c of candidates) {
    try { return JSON.parse(c) } catch {}
    try { return JSON.parse(c.replace(/,\s*([}\]])/g, '$1')) } catch {}
  }
  return { __parseError: true, __raw: s }
}

/**
 * Tag the last content block of an Anthropic message with `cache_control:
 * { type: 'ephemeral' }`. Used to add a cache breakpoint at the end of the
 * conversation prefix so subsequent iterations within the same agentic loop
 * (and same-prefix runs within ~5min) reuse the cached KV state.
 *
 * Returns a *copy*; the persisted message history is never mutated.
 */
function markLastBlockCacheable(msg: Anthropic.Messages.MessageParam): Anthropic.Messages.MessageParam {
  if (typeof msg.content === 'string') {
    if (!msg.content) return msg
    return {
      ...msg,
      content: [{ type: 'text', text: msg.content, cache_control: { type: 'ephemeral' } } as any],
    }
  }
  if (!Array.isArray(msg.content) || msg.content.length === 0) return msg
  const blocks = [...(msg.content as any[])]
  const last = blocks[blocks.length - 1]
  blocks[blocks.length - 1] = { ...last, cache_control: { type: 'ephemeral' } }
  return { ...msg, content: blocks as any }
}

function stripDiffMarkers(result: string): { summary: string; diff: string | null } {
  const m = result.match(/<<<DIFF>>>([\s\S]*?)<<<END_DIFF>>>/)
  if (!m) return { summary: result, diff: null }
  return {
    summary: result.replace(/<<<DIFF>>>[\s\S]*?<<<END_DIFF>>>/, '').trim(),
    diff: m[1].trim(),
  }
}

function renderDiffForApproval(name: string, args: Record<string, unknown>, cwd: string): string | null {
  if (name === 'write_file') {
    const path = String((args.path ?? args.file_path ?? args.filepath ?? args.filename ?? '') as string)
    const content = String((args.content ?? args.text ?? args.data ?? '') as string)
    const existing = getExistingContent(path, cwd)
    if (existing === null || Buffer.byteLength(content,'utf8') > 1024*1024) return null
    return generateDiff(existing, content, path)
  }
  if (name === 'edit_file') {
    const path = String((args.path ?? args.file_path ?? args.filepath ?? args.filename ?? '') as string)
    const oldText = String(args.oldText ?? '')
    const newText = String(args.newText ?? '')
    const existing = getExistingContent(path, cwd)
    if (existing === null) return null
    if (!existing.includes(oldText)) return null
    const replaceAll = Boolean(args.replaceAll)
    const next = replaceAll ? existing.split(oldText).join(newText) : existing.replace(oldText, newText)
    return generateDiff(existing, next, path)
  }
  return null
}

export class CodingAgent {
  private config: AgentConfig
  private events: AgentEvents
  private taskTracker = new TaskTracker()
  private promptTokens = 0
  private completionTokens = 0
  private streamedText = ''
  private editedPaths: string[] = []
  private lastTokensPerSecond: number | null = null
  private throughputSource: ThroughputSource | undefined
  private lastReportedPromptTokens: number | null = null
  private contextWindowSource: ContextWindowSource = 'estimate'
  private contextWindow: number
  private contextWindowReady: Promise<void>
  private readonly currentVisualToolCalls = new Set<string>()
  private toolImagesUnavailable = false

  private modelMessages(messages: ChatCompletionMessageParam[], includeToolImages = true): ChatCompletionMessageParam[] {
    // Do not resend historical local screenshots if a session is switched to
    // a cloud provider. For the currently selected model, only visual actions
    // executed in this run are eligible off-device.
    return prepareToolImagesForModel(messages, includeToolImages && !this.toolImagesUnavailable,
      id => this.isLocal() || this.currentVisualToolCalls.has(id))
  }

  constructor(config: AgentConfig, events: AgentEvents) {
    this.config = config
    this.events = events
    // Seed with static guess so callers get a sane number even before detection finishes.
    this.contextWindow = this.capWindow(
      getStaticContextWindow(config.model) ?? (config.provider === 'anthropic' ? 200_000 : 128_000),
    )
    this.contextWindowReady = this.initContextWindow()
  }

  /** Backends can enforce a smaller window than the model advertises — the
   *  ChatGPT-subscription Codex backend rejects around ~32k even though
   *  gpt-5.5 claims 400k. The cap makes stats (and therefore the renderer's
   *  auto-compact pre-flight) honest about the REAL ceiling. */
  private capWindow(w: number): number {
    const cap = this.config.contextWindowCap
    return cap && cap > 0 ? Math.min(w, cap) : w
  }

  private async initContextWindow(): Promise<void> {
    try {
      const detected = await detectModelContext({
        model: this.config.model,
        baseUrl: this.config.baseUrl ?? '',
        providerType: this.config.provider,
        apiKey: this.config.apiKey,
      })
      if (detected.tokens > 0) {
        this.contextWindow = this.capWindow(detected.tokens)
        this.contextWindowSource = this.contextWindow < detected.tokens ? 'app-limit' : detected.source
      }
      this.emitStats()
    } catch { /* keep static fallback */ }
  }

  private emitStats(): void {
    this.events.onStats?.({
      tokensPerSecond: this.lastTokensPerSecond,
      contextWindow: this.contextWindow,
      contextWindowSource: this.contextWindowSource,
      throughputSource: this.throughputSource,
      promptTokens: this.lastReportedPromptTokens,
      isLocal: this.isLocal(),
    })
  }

  getLastTokensPerSecond(): number | null { return this.lastTokensPerSecond }
  getContextWindow(): number { return this.contextWindow }
  isLocal(): boolean { return isLocalProviderUrl(this.config.provider, this.config.baseUrl) }

  /**
   * Proactively refresh OAuth tokens that are about to expire.
   *
   * Mirrors the CLI behavior at ~/Projects/codemaxxing/src/core/agent.ts so a
   * long-running session never hits the 401 cliff mid-tool-call. Only fires
   * when the credential on disk has refresh metadata (`refreshToken` and
   * `oauthExpires`) — pure API-key creds skip silently.
   */
  private async maybeRefreshOAuth(): Promise<void> {
    const cred=await oauthCredentials.forAgent(this.config.credentialProvider,this.config.baseUrl,this.config.apiKey)
    if(this.config.chatGPTPlan&&!cred)throw new ProviderAuthenticationError()
    if(cred&&cred.apiKey!==this.config.apiKey)this.config={...this.config,apiKey:cred.apiKey}
  }

  /** One forced refresh for an explicit provider's rejected OAuth token. */
  private async refreshOAuthNow(): Promise<boolean> {
    const cred=await oauthCredentials.forAgent(this.config.credentialProvider,this.config.baseUrl,this.config.apiKey,true)
    if(!cred||cred.apiKey===this.config.apiKey)return false
    this.config={...this.config,apiKey:cred.apiKey}
    return true
  }

  /**
   * Sniff whether an SDK error reads as "your credentials are bad" — covers
   * HTTP 401, OpenAI's `invalid_api_key`, and the various flavors Anthropic
   * uses when an OAuth access token expires mid-stream. We're deliberately
   * loose here: a false positive just means we waste one refresh round-trip.
   */
  private isAuthError(err: any): boolean {
    const status = err?.status ?? err?.response?.status ?? err?.cause?.status
    if (status === 401) return true
    const code = String(err?.code ?? err?.error?.code ?? '')
    if (/invalid_api_key|unauthorized|expired_token/i.test(code)) return true
    const msg = String(err?.message ?? err?.error?.message ?? '')
    return /unauthor|invalid.*api.*key|invalid.*token|expired.*token|could not.*parse.*token/i.test(msg)
  }

  async run(
    userMessage: string,
    images?: Array<{ id?: string; dataUrl: string; mediaType: string; name?: string }>,
  ): Promise<RunResult> {
    // Best-effort: let context-window detection finish so the first stats
    // emitted during this run are already accurate. Capped internally by
    // fetchWithTimeout (2s), so this never stalls long runs.
    await this.contextWindowReady.catch(() => {})

    const messages: ChatCompletionMessageParam[] = [...this.config.messages]
    // When images are attached we build the OpenAI-style multi-part content
    // array so downstream provider adapters (Anthropic, Responses API) can
    // recognize image parts. The shape mirrors what main.ts persists, so the
    // run-time message and the saved message stay byte-identical.
    if (images && images.length > 0) {
      messages.push({
        role: 'user',
        content: [
          ...(userMessage ? [{ type: 'text' as const, text: userMessage }] : []),
          ...images.map(img => ({
            type: 'image_url' as const,
            image_url: { url: img.dataUrl },
          })),
        ],
      })
    } else {
      messages.push({ role: 'user', content: userMessage })
    }

    const transcript = [...messages]
    // Correlation IDs are not permission tokens. A repeated ID from a buggy
    // provider must never repeat a previous side effect; journal a unique
    // rejected call ID instead, keeping tool history valid for the next turn.
    const seenCallIds = new Set<string>()
    for (const m of transcript) {
      if (m.role === 'tool') seenCallIds.add(m.tool_call_id)
      if (m.role === 'assistant' && 'tool_calls' in m) for (const tc of m.tool_calls ?? []) seenCallIds.add(tc.id)
    }
    let rejectedCallIndex = 0
    const append = (message: ChatCompletionMessageParam) => {
      // Persist before executing further effects.
      this.events.onMessage?.(message)
      if (message.role === 'tool') this.currentVisualToolCalls.add(message.tool_call_id)
      transcript.push(message)
      messages.push(message)
    }

    const isCreator = this.config.mode === 'creator'
    const isBrowser = this.config.mode === 'browser'
    const registry = createCapabilityRegistry(this.config, {
      builtin: (name, args, context) => executeTool(name, args, {...this.execContext(),newFileOnly:name==='write_file'&&!context.approved}),
      creator: (args) => runCreatorStep(args, this.config.cwd, this.config.baseUrl ?? '', this.config.model, this.config.abortSignal),
    })
    const ledger = new ActionOutcomeLedger()
    const emitToolCall = (event: Omit<ToolOutcomeEvent,'result'|'args'> & {args:Record<string,unknown>;result?:string;diff?:string|null;reason?:string;preview?:string}, authoritativeResult?: unknown) => {
      const outcome = ledger.record({...event,result:authoritativeResult??event.result})
      this.events.onToolCall?.({ ...event, status: outcome.status === 'failed' ? 'error' : outcome.status === 'denied' ? 'denied' : event.status === 'interrupted' ? 'error' : event.status, outcome })
      return outcome
    }
    const permissionDecision = (name: string, args: Record<string, unknown>) => {
      const decision = decideSessionPermission(this.config.sessionPermission?.() ?? 'ask', name, args, this.config.cwd,
        { creator: isCreator, browser: isBrowser, privateWorkspace: this.config.privateWorkspace, registered: !!registry.get(name) })
      if (decision.decision !== 'deny' && isCreator && name === 'creator_step') {
        if (this.config.sessionPermission?.() === 'trusted' && (args.action !== 'render' || creatorRenderRequested(userMessage)) && canTrustCreatorStep(args, this.config.cwd, this.config.baseUrl ?? '', this.config.model)) {
          return { ...decision, decision: 'allow' as const, reason: 'Trusted local Creator operation within the selected workspace.' }
        }
        return { ...decision, decision: 'ask' as const, reason: 'Review this Creator operation before it runs.' }
      }
      return decision
    }
    const modelArgs = (tc: ChatCompletionMessageFunctionToolCall): Record<string, unknown> | undefined => {
      const args = safeParseJSON(tc.function.arguments || '{}')
      return args && typeof args === 'object' && !Array.isArray(args) && !args.__parseError ? args : undefined
    }

    // All paths, including parallel reads, use the same capability snapshot,
    // policy and execution routine. An earlier automatic decision may never
    // bypass revocation while waiting for approval or a hook.
    const runCall = async (tc: ChatCompletionMessageFunctionToolCall, mayAsk: boolean, advertised: ReadonlySet<string>, rejected: ReadonlySet<string>): Promise<void> => {
      const id = tc.id, name = tc.function.name, args = modelArgs(tc)
      const deny = (msg: string, diff?: string | null) => {
        emitToolCall({id,name,args:args??{},status:'denied',result:msg,diff})
        append(toolMessage(id,msg))
      }
      if (rejected.has(id)) { deny(`Tool '${name}' was refused because its call ID was invalid or repeated. Request a new call.`); return }
      if (!args) { deny(`Tool '${name}' received invalid JSON object arguments. Correct them and try again.`); return }
      if (this.config.abortSignal?.aborted) return
      const registered = registry.get(name)
      if (!registered || !advertised.has(name)) { deny(`Tool '${name}' is not available in this session.`); return }
      let decision = permissionDecision(name,args)
      if (decision.decision === 'deny') { deny(decision.reason); return }
      let preview: string | undefined
      try {
        const checked = registered.preview?.(args)
        if (checked && !checked.ok) { deny(checked.message); return }
        preview = checked?.message
      } catch (e) { deny(`Tool preview could not be validated: ${e instanceof Error ? e.message : String(e)}`); return }
      let approvalGranted = false
      let approvedDiff: string | null | undefined
      let diffPresented = false
      if (decision.decision === 'ask') {
        if (!mayAsk) { deny('Permission changed before the action ran. Retry for review.'); return }
        // Do not render the contents of credential-related files in a review card.
        diffPresented = decision.code !== 'credential-related' && EDIT_TOOLS.has(name)
        approvedDiff = diffPresented ? renderDiffForApproval(name,args,this.config.cwd) : null
        emitToolCall({id,name,args,status:'pending',diff:approvedDiff,reason:decision.reason,preview})
        const answer = this.events.onToolApproval
          ? await this.events.onToolApproval({id,name,args,diff:approvedDiff,reason:decision.reason,preview}) : 'no'
        if (this.config.abortSignal?.aborted) return
        if (answer !== 'yes' && answer !== 'always') { deny(`Tool call '${name}' was denied by the user.`,approvedDiff); return }
        approvalGranted = true
        // An approval is bound to this specific action, not to a revoked or
        // newly unavailable capability. Check the live policy again.
        if (!registry.get(name)) { deny(`Tool '${name}' is no longer available in this session.`); return }
        decision = permissionDecision(name,args)
        if (decision.decision === 'deny') { deny(decision.reason); return }
      }
      const blocked = await this.runPreToolHooks(name,args)
      if (this.config.abortSignal?.aborted) return
      if (blocked) { deny(`Tool call '${name}' blocked by pre-tool hook: ${blocked}`); return }
      if (!registry.get(name)) { deny(`Tool '${name}' is no longer available in this session.`); return }
      decision = permissionDecision(name,args)
      if (decision.decision === 'deny') { deny(decision.reason); return }
      if (!approvalGranted && decision.decision !== 'allow') { deny('Permission changed before the action ran. Retry for review.'); return }
      // The file or revision presented for approval can change while awaiting
      // the user. Never apply a stale diff or stale structured preview.
      if (approvalGranted && diffPresented && approvedDiff !== renderDiffForApproval(name,args,this.config.cwd)) { deny('The file changed after approval. Review the updated change first.'); return }
      if (registered.preview) {
        try {
          const checked = registered.preview(args)
          if (!checked.ok) { deny(checked.message); return }
          if (approvalGranted && checked.message !== preview) { deny('The action changed after approval. Review the updated action first.'); return }
        } catch (e) { deny(`Tool preview could not be revalidated: ${e instanceof Error ? e.message : String(e)}`); return }
      }
      if (this.config.abortSignal?.aborted) return
      emitToolCall({id,name,args,status:'running'})
      let result: string
      let authoritativeResult: unknown
      try {
        const value = await registered.execute(args,{signal:this.config.abortSignal,approved:approvalGranted})
        result = typeof value === 'string' ? value : JSON.stringify(value)
        authoritativeResult = typeof value === 'object' ? value : undefined
      } catch (e) { result = `Error: ${e instanceof Error ? e.message : String(e)}` }
      const stripped = EDIT_TOOLS.has(name) ? stripDiffMarkers(result) : {summary:result,diff:null}
      const outcome = emitToolCall({id,name,args,status:'done',result:stripped.summary,diff:stripped.diff},authoritativeResult)
      if (outcome.status === 'succeeded') {
        if(EDIT_TOOLS.has(name)&&typeof args.path==='string')this.editedPaths.push(args.path)
        if(name==='copy_file'&&typeof args.destination==='string')this.editedPaths.push(args.destination)
      }
      append(toolMessage(id,stripped.summary + (stripped.diff ? `\n\nDiff:\n${stripped.diff}` : '')))
      await this.runPostToolHooks(name,args,stripped.summary,outcome.status==='succeeded')
    }

    let iterations = 0
    let finalText = ''
    let aborted = false

    try { while (iterations < MAX_ITERATIONS) {
      iterations++
      this.events.onIteration?.(iterations)

      if (this.config.abortSignal?.aborted) { aborted = true; break }

      // Proactively refresh OAuth tokens if they're about to expire — must run
      // before each iteration since long sessions can outlive token TTLs.
      await this.maybeRefreshOAuth()
      if (this.config.abortSignal?.aborted) { aborted = true; break }

      // Mid-run context guard. Tool results can balloon the history past the
      // window WITHIN one run — the renderer's auto-compact pre-flight only
      // runs before a user message, so long agent runs died with provider
      // context errors (fatal at the ~32k Codex ceiling). Estimate ~4 chars/
      // token and compact in place at 80% fill; the summary keeps the run
      // coherent and the loop continues on the compacted history.
      // Include system prompt and tool schemas, and reserve output space on
      // EVERY turn, including a first prompt or a single large tool result.
      const allTools = registry.schemas
      const inputTokens = () => estimateContextTokens(this.config.systemPrompt, allTools, messages)
      const inputBudget = Math.floor(this.contextWindow * 0.8)
      if (inputTokens() > inputBudget) {
        for (const keep of [8, 4, 1]) {
          this.config.messages = messages
          const compacted = await this.compact(keep)
          if (this.config.abortSignal?.aborted) { aborted = true; break }
          if (compacted !== messages) {
            messages.splice(0, messages.length, ...compacted)
            this.events.onContextSnapshot?.([...messages])
          }
          if (inputTokens() <= inputBudget) break
        }
        if (aborted) break
        if (inputTokens() > inputBudget) throw Error('This request is too large for the model context. Shorten the input or select a model with a larger loaded context; existing history is preserved.')
      }

      this.streamedText = ''
      let assistantText = ''
      let toolCalls: ChatCompletionMessageFunctionToolCall[] = []

      try {
      if (this.config.provider === 'anthropic') {
        const { text, calls } = await this.streamAnthropic(messages, allTools)
        assistantText = text
        toolCalls = calls
      } else if (this.shouldUseResponsesAPIForCurrent()) {
        const { text, calls } = await this.streamOpenAIResponses(messages, allTools)
        assistantText = text
        toolCalls = calls
      } else {
        const { text, calls } = await this.streamOpenAI(messages, allTools)
        assistantText = text
        toolCalls = calls
      }

      } catch (err) {
        if (this.streamedText) append({ role: 'assistant', content: this.streamedText + '\n\n_(Response interrupted; incomplete tool calls were not executed.)_' })
        throw err
      }
      // A cancelled stream may contain partial tool calls. Never invoke them.
      if (this.config.abortSignal?.aborted) {
        if (assistantText) append({ role: 'assistant', content: assistantText + '\n\n_(Interrupted.)_' })
        aborted = true; break
      }
      const rejectedCalls = new Set<string>()
      if (toolCalls.length > 0) {
        toolCalls = toolCalls.map(tc=>{
          // IDs need only correlate the assistant and tool records. Do not
          // trust an arbitrary invalid/replayed provider ID to identify a new
          // action. Use a unique rejection ID and never invoke its handler.
          if (typeof tc.id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(tc.id) && !seenCallIds.has(tc.id)) {
            seenCallIds.add(tc.id)
            return tc
          }
          let id: string
          do { id = `rejected_call_${++rejectedCallIndex}` } while (seenCallIds.has(id))
          seenCallIds.add(id)
          rejectedCalls.add(id)
          return {...tc,id}
        })
        append({
          role: 'assistant',
          content: assistantText || null,
          tool_calls: toolCalls,
        } as any)
      } else if (assistantText) {
        finalText = withVerifiedActionSummary(assistantText,ledger.snapshot())
        if (finalText !== assistantText) this.events.onText?.(finalText.slice(assistantText.length))
        append({ role: 'assistant', content: finalText })
        break
      } else {
        break
      }

      const advertised = new Set(allTools.map(t=>t.function.name))
      const parallel = toolCalls.every(tc => {
        const args = modelArgs(tc)
        return !!args && !rejectedCalls.has(tc.id) && advertised.has(tc.function.name) && registry.get(tc.function.name)?.parallelSafe === true && permissionDecision(tc.function.name,args).decision === 'allow'
      })
      if (parallel) await Promise.all(toolCalls.map(tc=>runCall(tc,false,advertised,rejectedCalls)))
      else for (const tc of toolCalls) {
        if (this.config.abortSignal?.aborted) { aborted = true; break }
        await runCall(tc,true,advertised,rejectedCalls)
      }
      if (this.config.abortSignal?.aborted) aborted = true
      if (aborted) break
    }

    } catch (err) {
      if (!this.config.abortSignal?.aborted) throw err
      aborted = true
    } finally {
      // The assistant's tool-call batch was journaled before dispatching.
      // Match all outstanding call IDs even when Stop or an error prevented
      // execution, so a later retry never replays orphaned tool calls.
      let batch: ChatCompletionMessageFunctionToolCall[] = []
      for (let i = transcript.length - 1; i >= 0; i--) {
        const m = transcript[i]
        if (m.role === 'tool') continue
        if (m.role === 'assistant' && 'tool_calls' in m) batch = (m.tool_calls ?? []) as ChatCompletionMessageFunctionToolCall[]
        if (batch.length) {
          const answered = new Set(transcript.slice(i + 1).filter(m => m.role === 'tool').map(m => (m as any).tool_call_id))
          for (const tc of batch) if (!answered.has(tc.id)) {
            const message = 'Interrupted before a result was recorded. Verify external side effects before retrying.'
            emitToolCall({id:tc.id,name:tc.function.name,args:modelArgs(tc)??{},status:'interrupted',result:message})
            append(toolMessage(tc.id,message))
          }
        }
        break
      }
    }

    // Loop exited without ever producing a final assistant text. Two cases:
    //   1. Hit MAX_ITERATIONS cap — model still wanted to call tools.
    //   2. Got an empty response (no text, no tool calls) — usually a model
    //      glitch or rate-limit. Either way, surface something the UI can
    //      render so the session doesn't appear to silently freeze.
    if (!aborted && !finalText) {
      finalText = iterations >= MAX_ITERATIONS
        ? `\n\n_(Stopped after ${MAX_ITERATIONS} tool-call rounds. Send another message to continue from here — the work so far is preserved in this session.)_`
        : `\n\n_(The model returned an empty response. This usually means a transient provider error — try sending your message again.)_`
      finalText = withVerifiedActionSummary(finalText,ledger.snapshot())
      append({ role: 'assistant', content: finalText })
      // Surface the message via the same text-stream channel so it shows up
      // in the chat panel exactly like a normal assistant reply would.
      this.events.onText?.(finalText)
    }

    // A stopped run keeps the last durable tool-result entry rather than
    // inventing a new assistant turn. Its authoritative outcomes are emitted
    // individually above and returned below for callers to surface.
    this.emitStats()

    return {
      text: finalText,
      messages: transcript,
      iterations,
      aborted,
      totalPromptTokens: this.promptTokens,
      totalCompletionTokens: this.completionTokens,
      tokensPerSecond: this.lastTokensPerSecond,
      contextWindow: this.contextWindow,
      contextWindowSource: this.contextWindowSource,
      throughputSource: this.throughputSource,
      promptTokens: this.lastReportedPromptTokens,
      isLocal: this.isLocal(),
      actionOutcomes: ledger.snapshot(),
    }
  }

  private execContext() {
    return {
      cwd: this.config.cwd,
      abortSignal: this.config.abortSignal,
      taskTracker: this.taskTracker,
      scope: this.config.scope ?? null,
      onTaskChange: (t: Task[]) => this.events.onTaskChange?.(t),
      onAskUser: this.events.onAskUser,
      onPlanExit: this.events.onPlanExit,
      openPreview: this.events.onOpenPreview,
      capturePreview: this.events.onCapturePreview,
      browserCommand: this.events.onBrowserCommand,
      pixelMatch: this.events.onPixelMatch,
      documentOp: this.events.onDocumentOp,
      notesOp: this.events.onNotesOp,
      emailOp: this.events.onEmailOp,
      calendarOp: this.events.onCalendarOp,
    }
  }

  private async runPreToolHooks(toolName: string, args: Record<string, unknown>): Promise<string | null> {
    if (!this.config.enableUserHooks || this.config.mode !== 'code' || this.config.scheduledReadOnly || this.config.readOnlyWorker || this.config.privateWorkspace) return null
    try {
      const results = await runHooksForEvent('pre-tool', {
        cwd: this.config.cwd,
        toolName,
        args,
        path: toolName==='copy_file'&&typeof args.destination==='string'?args.destination:typeof args.path === 'string' ? String(args.path) : undefined,
      })
      const blocked = results.find(r => r.blocked)
      return blocked ? (blocked.stderr || blocked.stdout || 'blocked').trim().slice(0, 500) : null
    } catch { return null }
  }

  private async runPostToolHooks(toolName: string, args: Record<string, unknown>, summary: string, succeeded:boolean): Promise<void> {
    if (!this.config.enableUserHooks || this.config.mode !== 'code' || this.config.scheduledReadOnly || this.config.readOnlyWorker || this.config.privateWorkspace) return
    const path = toolName==='copy_file'&&typeof args.destination==='string'?args.destination:typeof args.path === 'string' ? String(args.path) : undefined
    try {
      await runHooksForEvent('post-tool', {
        cwd: this.config.cwd, toolName, args, path, payload: { summary },
      })
      if (succeeded&&(EDIT_TOOLS.has(toolName)||toolName==='copy_file') && path) {
        await runHooksForEvent('on-edit', { cwd: this.config.cwd, toolName, args, path, payload: { summary } })
      }
    } catch { /* swallow */ }
  }

  /** Summarize old messages into a compact recap to keep context manageable. */
  async compact(keepRecent = 6): Promise<ChatCompletionMessageParam[]> {
    const msgs = this.config.messages
    if (msgs.length <= keepRecent) return msgs
    if (this.config.abortSignal?.aborted) return msgs
    const cut = cleanCompactCut(msgs, keepRecent)
    if (cut === 0) return msgs
    const toSummarize = msgs.slice(0, cut)
    const recent = msgs.slice(cut)

    // Budget the summarize INPUT to the model's REAL window. Without this a
    // long history made the summarize request itself bigger than the window
    // (fatal on the ~32k Codex backend — "Compact & retry" failed exactly
    // when it was needed). ~55% of the window for input at ~4 chars/token.
    try { await this.contextWindowReady } catch { /* static fallback is fine */ }
    const budgetChars = Math.max(500, Math.floor(this.contextWindow * 0.4 * 3))
    let convo = toSummarize
      .map(m => `[${m.role}] ${contextDigestText(m, 800)}`)
      .join('\n\n')
    if (convo.length > budgetChars) {
      convo = '(earliest turns omitted to fit the model context)\n\n' + convo.slice(convo.length - budgetChars)
    }
    const instruction = `You are summarizing a prior conversation. Produce a compact bullet list of: (1) what the user asked, (2) what you did, (3) open questions and next steps. Be specific with file paths and decisions. Do NOT narrate. Under 400 words.\n\n--- Conversation to summarize ---\n${convo}`

    let summary = ''
    try {
      if (this.shouldUseResponsesAPIForCurrent()) {
        // ChatGPT plan authorization uses Responses rather than chat/completions — the
        // summarize call must ride the same Responses API as the main loop.
        // Compaction was silently failing here before, leaving
        // "(summary unavailable)" as the entire compacted history.
        const r = await chatWithResponsesAPI({
          baseUrl: this.config.baseUrl ?? '',
          chatGPTPlan: this.config.chatGPTPlan,
          apiKey: this.config.apiKey,
          model: this.config.model,
          maxTokens: 1024,
          systemPrompt: 'You compress conversation history.',
          messages: [{ role: 'user', content: instruction }],
          tools: [],
          signal: this.config.abortSignal,
        })
        summary = (r.contentText || '').trim()
      } else if (this.config.provider === 'openai') {
        const client = this.config.privateWorkspace || this.config.mode === 'creator' || this.config.credentialProvider === 'basalt'
          ? creatorClient(this.config.credentialProvider ?? '', this.config.baseUrl ?? '', this.config.apiKey)
          : new OpenAI({ apiKey: this.config.apiKey || 'not-needed', baseURL: this.config.baseUrl })
        const res = await client.chat.completions.create({
          model: this.config.model,
          messages: [
            { role: 'system', content: 'You compress conversation history.' },
            { role: 'user', content: instruction },
          ],
          max_tokens: 1024,
        }, { signal: this.config.abortSignal })
        summary = (res.choices[0]?.message?.content ?? '').trim()
      } else {
        const ant = new Anthropic({ apiKey: this.config.apiKey, baseURL: this.config.baseUrl })
        const res = await ant.messages.create({
          model: this.config.model,
          max_tokens: 1024,
          system: 'You compress conversation history.',
          messages: [{ role: 'user', content: instruction }],
        }, { signal: this.config.abortSignal })
        const block = res.content?.[0]
        if (block && block.type === 'text') summary = block.text.trim()
      }
    } catch { /* fall through to the local digest */ }

    if (!summary) {
      // Model-free extractive digest — always better than losing the whole
      // history to a "(summary unavailable)" placeholder.
      const firstUser = toSummarize.find(m => m.role === 'user')
      const firstAsk = firstUser && typeof firstUser.content === 'string' ? firstUser.content.slice(0, 400) : '(unknown)'
      const tail = toSummarize.slice(-6)
        .map(m => `- [${m.role}] ${contextDigestText(m, 200)}`)
        .join('\n')
      summary = `(auto-digest — summarizer unavailable)\nOriginal request: ${firstAsk}\n\nMost recent turns before compaction:\n${tail}`
    }

    const compactMessage: ChatCompletionMessageParam = {
      role: 'user', content: `[Context-compaction summary]\n${summary}`,
    }
    const compacted = [compactMessage, ...recent]
    this.config.messages = compacted
    return compacted
  }

  /**
   * Should the current OpenAI request use the Responses API instead of
   * chat-completions?
   *
   * Two triggers:
   *   1. The selected credential is authorized for ChatGPT plan usage;
   *      this route uses the public Responses API.
   *   2. The model is one of the GPT-5 / o-series / codex / gpt-4.1 family
   *      that ships exclusively on Responses.
   */
  private shouldUseResponsesAPIForCurrent(): boolean {
    if (this.config.credentialProvider !== 'openai') return false
    if (this.config.chatGPTPlan && isOpenAIAPI(this.config.baseUrl)) return true
    return isOpenAIAPI(this.config.baseUrl) && shouldUseResponsesAPI(this.config.model)
  }

  /**
   * Stream from OpenAI's Responses API and adapt the result into the same
   * `{ text, calls }` shape the chat-completions path returns, so the
   * surrounding `run()` loop is provider-shape agnostic.
   */
  private async streamOpenAIResponses(
    messages: ChatCompletionMessageParam[],
    tools: ChatCompletionFunctionTool[],
  ): Promise<{ text: string; calls: ChatCompletionMessageFunctionToolCall[] }> {
    this.resetRequestTelemetry()
    const effort = this.config.reasoningEffort && this.config.reasoningEffort !== 'off'
      ? (this.config.reasoningEffort === 'max' ? 'high' : this.config.reasoningEffort)
      : undefined

    let firstTokenAt = 0
    let lastTokenAt = 0
    let streamCompletionTokens = 0

    const request = () => chatWithResponsesAPI({
      baseUrl: this.config.baseUrl ?? 'https://api.openai.com/v1',
      chatGPTPlan: this.config.chatGPTPlan,
      apiKey: this.config.apiKey,
      model: this.config.model,
      maxTokens: 8192,
      systemPrompt: this.config.systemPrompt,
      messages: this.modelMessages(messages),
      tools,
      reasoningEffort: effort as 'low' | 'medium' | 'high' | undefined,
      onToken: (token) => {
        const now = Date.now()
        if (!firstTokenAt) firstTokenAt = now
        lastTokenAt = now
        this.streamedText += token
        this.events.onText?.(token)
      },
      signal: this.config.abortSignal,
    })
    let result: Awaited<ReturnType<typeof chatWithResponsesAPI>>
    try { result=await request() }
    catch(error) {
      // Only an initial HTTP 401 establishes that the provider rejected the
      // prompt before starting a response. Never retry after streamed output.
      if (firstTokenAt === 0 && isVisionUnsupportedError(error) && this.modelMessages(messages).length > messages.length) {
        this.toolImagesUnavailable = true
        result=await request()
      } else {
        if(!(error instanceof ProviderAuthenticationError)||firstTokenAt!==0||!await this.refreshOAuthNow())throw error
        result=await request()
      }
    }

    streamCompletionTokens = result.completionTokens
    if (result.promptTokens > 0) this.lastReportedPromptTokens = result.promptTokens
    this.promptTokens += result.promptTokens
    this.completionTokens += result.completionTokens
    if (result.promptTokens || result.completionTokens) {
      this.events.onUsage?.({
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      })
    }

    this.recordTokensPerSecond(firstTokenAt, lastTokenAt, streamCompletionTokens)

    return {
      text: result.contentText,
      calls: toChatCompletionToolCalls(result.toolCalls),
    }
  }

  private async streamOpenAI(
    messages: ChatCompletionMessageParam[],
    tools: ChatCompletionFunctionTool[],
  ): Promise<{ text: string; calls: ChatCompletionMessageFunctionToolCall[] }> {
    this.resetRequestTelemetry()
    const reasoningEffort = this.config.reasoningEffort && this.config.reasoningEffort !== 'off'
      ? this.config.reasoningEffort === 'max' ? 'high' : this.config.reasoningEffort
      : undefined

    // Pass the AbortSignal through to the OpenAI client so the underlying
    // fetch is cancelled on /stop — without this we only check `aborted` at
    // chunk boundaries, leaving a slow request open even after the user
    // hit stop.
    const reqOpts: any = this.config.abortSignal ? { signal: this.config.abortSignal } : undefined

    // Build the client + params lazily so a 401 retry can rebuild both with
    // the freshly-refreshed access token. (`this.config.apiKey` is hot-swapped
    // by `refreshOAuthNow()` during the recovery path.)
    let includeToolImages = true
    const buildParams = (): { client: OpenAI; params: any } => {
      const client = this.config.privateWorkspace || this.config.mode === 'creator' || this.config.credentialProvider === 'basalt'
          ? creatorClient(this.config.credentialProvider ?? '', this.config.baseUrl ?? '', this.config.apiKey)
          : new OpenAI({ apiKey: this.config.apiKey || 'not-needed', baseURL: this.config.baseUrl })
      const params: any = {
        model: this.config.model,
        messages: sanitizeMessagesForChatCompletions([
          { role: 'system', content: this.config.systemPrompt },
          ...this.modelMessages(messages, includeToolImages),
        ]),
        tools: tools.length > 0 ? tools : undefined,
        stream: true,
        stream_options: { include_usage: true },
      }
      if (reasoningEffort) params.reasoning_effort = reasoningEffort
      return { client, params }
    }

    let { client, params } = buildParams()
    let stream: any
    let toolFallbackNotice = ''
    let didRefresh = false
    // Some local inference servers (older Ollama builds, strict llama.cpp
    // shims) reject unknown request fields with HTTP 400. Retry once without
    // the optional extensions so a local model still has a chance.
    //
    // Strict-server tool-call schema failures are NOT auto-retried with
    // a flattened-message replay anymore. We tried that briefly and the
    // resulting "[Called X with Y]" prose got mimicked by the model on
    // the next turn — it started emitting the same syntactic pattern in
    // its output instead of real tool calls, breaking the agent loop in
    // a more confusing way. Surface the error to the user instead; the
    // ErrorBanner offers a Compact-and-retry recovery that drops the
    // tool history cleanly without poisoning future turns.
    //
    // Separately, an OAuth access token may have rotated server-side between
    // our proactive `maybeRefreshOAuth()` and now — covered by a one-shot 401
    // recovery that force-refreshes the token and rebuilds the client.
    while (true) {
      try {
        stream = await client.chat.completions.create(params, reqOpts)
        break
      } catch (err: any) {
        if (!didRefresh && this.isAuthError(err)) {
          const refreshed = await this.refreshOAuthNow()
          if (refreshed) {
            didRefresh = true
            const rebuilt = buildParams()
            client = rebuilt.client
            params = rebuilt.params
            continue
          }
          throw err
        }
        if (isModelUnavailableError(err)) throw err // do not retry an explicitly denied model
        if (includeToolImages && isVisionUnsupportedError(err) && this.modelMessages(messages).length > messages.length) {
          // Only provider rejection before output. Keep the user's own
          // attachments intact; omit tool screenshots rather than retrying
          // as raw base64 or claiming the text-only model saw an image.
          includeToolImages = false
          this.toolImagesUnavailable = true
          const rebuilt = buildParams()
          client = rebuilt.client
          params = rebuilt.params
          continue
        }
        const status = err?.status ?? err?.response?.status
        const msg = String(err?.message ?? '')
        const looksLikeBadRequest =
          status === 400 ||
          /unknown|unsupported|unexpected|invalid|not supported/i.test(msg)
        if (!looksLikeBadRequest) throw err
        const fallback: any = { ...params }
        if (this.config.mode === 'chat' && /(?:does not support|doesn't support|unsupported|not support).{0,40}(?:tool|function call)/i.test(msg)) {
          delete fallback.tools
          toolFallbackNotice = '*(This model does not support tools; answering without web or file access.)*\n\n'
          this.streamedText += toolFallbackNotice
        this.events.onText?.(toolFallbackNotice)
        }
        delete fallback.stream_options
        delete fallback.reasoning_effort
        stream = await client.chat.completions.create(fallback, reqOpts)
        break
      }
    }

    let text = toolFallbackNotice
    const callBuffers = new Map<number, { id?: string; name?: string; args: string }>()
    /** Map tool-call id → synthetic index. Used when providers omit tc.index. */
    const idToIndex = new Map<string, number>()
    let nextAutoIndex = 0
    let lastCallIndex: number | undefined
    let firstTokenAt = 0
    let lastTokenAt = 0
    let streamCompletionTokens = 0
    let serverTokensPerSecond: number | undefined
    const noteOutput = () => {
      const now = performance.now()
      if (!firstTokenAt) firstTokenAt = now
      lastTokenAt = now
    }

    // Pick a stable storage index for a tool-call chunk even when providers
    // (notably Ollama and some llama.cpp shims) omit tc.index. Without this,
    // all deltas collapse onto index 0 and multiple tool calls in one turn
    // get their args concatenated together.
    const indexForChunk = (tc: any): number => {
      if (typeof tc.index === 'number') {
        nextAutoIndex = Math.max(nextAutoIndex, tc.index + 1)
        if (tc.id) idToIndex.set(tc.id, tc.index)
        return lastCallIndex = tc.index
      }
      if (tc.id) {
        const existing = idToIndex.get(tc.id)
        if (existing != null) return lastCallIndex = existing
        const assigned = nextAutoIndex++
        idToIndex.set(tc.id, assigned)
        return lastCallIndex = assigned
      }
      // Continuation chunks on some local servers carry neither ID nor index.
      if (!tc.function?.name && lastCallIndex !== undefined) return lastCallIndex
      return lastCallIndex = nextAutoIndex++
    }

    // Accumulate arguments, coercing object-form args to a JSON string. Some
    // local servers return the full argument object in one chunk rather than
    // streaming a JSON-delta string; in that case `buf.args += object` would
    // produce "[object Object]" and break parsing.
    const mergeArgs = (buf: { args: string }, raw: unknown) => {
      if (raw == null) return
      if (typeof raw === 'string') { buf.args += raw; return }
      try { buf.args = JSON.stringify(raw) } catch { buf.args = String(raw) }
    }

    let terminalReason: string | null = null
    for await (const chunk of stream) {
      if (chunk.choices?.[0]?.finish_reason) terminalReason = chunk.choices[0].finish_reason
      if (this.config.abortSignal?.aborted) break
      const delta = chunk.choices?.[0]?.delta as any
      if (delta?.content) {
        noteOutput()
        text += delta.content
        this.streamedText += delta.content
        this.events.onText?.(delta.content)
      }
      // OpenAI-style reasoning chunks (o1/o3/o4) and provider-specific variants
      const reasoning = delta?.reasoning ?? delta?.reasoning_content ?? delta?.thinking
      if (reasoning && typeof reasoning === 'string') {
        noteOutput()
        this.events.onThinking?.(reasoning)
      } else if (reasoning && typeof reasoning === 'object' && typeof reasoning.content === 'string') {
        if (reasoning.content) noteOutput()
        this.events.onThinking?.(reasoning.content)
      }
      if (delta?.tool_calls) {
        if (delta.tool_calls.some((tc: any) => tc.function?.name || tc.function?.arguments)) noteOutput()
        for (const tc of delta.tool_calls) {
          const idx = indexForChunk(tc)
          const buf = callBuffers.get(idx) ?? { args: '' }
          if (tc.id) buf.id = tc.id
          if (tc.function?.name) buf.name = tc.function.name
          mergeArgs(buf, tc.function?.arguments)
          callBuffers.set(idx, buf)
        }
      }
      // Non-streaming fallback: some local servers (older Ollama builds,
      // certain llama.cpp grammar shims) emit the full assistant turn under
      // `choices[0].message` instead of streaming deltas. Pick those up too.
      const fullMsg = chunk.choices?.[0]?.message as any
      if (fullMsg && !delta) terminalReason ||= 'stop'
      if (typeof fullMsg?.content === 'string' && text === toolFallbackNotice) {
        text += fullMsg.content
        this.streamedText += fullMsg.content
        this.events.onText?.(fullMsg.content)
      }
      if (fullMsg?.tool_calls && Array.isArray(fullMsg.tool_calls)) {
        for (const tc of fullMsg.tool_calls) {
          if (!tc?.function?.name) continue
          // Skip if we already have this id via the delta path.
          if (tc.id && [...callBuffers.values()].some(b => b.id === tc.id)) continue
          const idx = nextAutoIndex++
          const buf: { id?: string; name?: string; args: string } = { args: '' }
          if (tc.id) buf.id = tc.id
          buf.name = tc.function.name
          mergeArgs(buf, tc.function.arguments)
          callBuffers.set(idx, buf)
        }
      }
      const timings = (chunk as any).timings
      if (typeof timings?.predicted_per_second === 'number' && Number.isFinite(timings.predicted_per_second) && timings.predicted_per_second > 0) serverTokensPerSecond = timings.predicted_per_second
      if ((chunk as any).usage) {
        const u = (chunk as any).usage
        if (Number.isSafeInteger(u.prompt_tokens) && u.prompt_tokens > 0) this.lastReportedPromptTokens = u.prompt_tokens
        this.promptTokens += u.prompt_tokens ?? 0
        this.completionTokens += u.completion_tokens ?? 0
        streamCompletionTokens = u.completion_tokens ?? streamCompletionTokens
        this.events.onUsage?.({ promptTokens: u.prompt_tokens ?? 0, completionTokens: u.completion_tokens ?? 0 })
      }
    }

    this.recordTokensPerSecond(firstTokenAt, lastTokenAt, streamCompletionTokens, serverTokensPerSecond)

    const calls: ChatCompletionMessageFunctionToolCall[] = []
    for (const [idx, buf] of [...callBuffers.entries()].sort((a, b) => a[0] - b[0])) {
      if (!buf.name) continue
      calls.push({
        id: buf.id ?? `call_${idx}_${Date.now()}`,
        type: 'function',
        function: { name: buf.name, arguments: buf.args || '{}' },
      })
    }
    if (!this.config.abortSignal?.aborted && (!terminalReason || (calls.length && !['tool_calls', 'function_call', 'stop'].includes(terminalReason)))) {
      throw Error('Model stream ended without a complete response. Please retry; no incomplete tool calls were executed.')
    }
    return { text, calls: toolFallbackNotice ? [] : calls }
  }

  private async streamAnthropic(
    messages: ChatCompletionMessageParam[],
    tools: ChatCompletionFunctionTool[],
  ): Promise<{ text: string; calls: ChatCompletionMessageFunctionToolCall[] }> {
    if (this.config.apiKey?.startsWith('sk-ant-oat')) throw Error(CLAUDE_SUBSCRIPTION_NOTICE)
    const buildClient = (): Anthropic => new Anthropic({ apiKey: this.config.apiKey, baseURL: this.config.baseUrl })

    const anthropicMessages: Anthropic.Messages.MessageParam[] = []
    for (const m of this.modelMessages(messages)) {
      if (m.role === 'user') {
        // Detect the multi-part content array (text + image_url parts) we
        // emit when the user attached images. Convert image_url parts to
        // Anthropic's `{type:'image', source:{type:'base64',media_type,data}}`
        // — the SDK can take a base64-data-URL as `url`-source too, but
        // splitting it out is cleaner and avoids edge cases on older SDKs.
        if (Array.isArray(m.content)) {
          const blocks: Anthropic.Messages.ContentBlockParam[] = []
          for (const part of m.content as any[]) {
            if (part?.type === 'text' && typeof part.text === 'string') {
              if (part.text) blocks.push({ type: 'text', text: part.text })
            } else if (part?.type === 'image_url' && part.image_url?.url) {
              const url: string = part.image_url.url
              const m1 = url.match(/^data:([^;]+);base64,(.*)$/)
              if (m1) {
                blocks.push({
                  type: 'image',
                  source: { type: 'base64', media_type: m1[1] as any, data: m1[2] },
                })
              } else {
                // Non-data URL — Anthropic supports `url` source on newer SDKs.
                blocks.push({ type: 'image', source: { type: 'url' as any, url } as any })
              }
            }
          }
          if (blocks.length > 0) {
            const last = anthropicMessages[anthropicMessages.length - 1]
            if (last?.role === 'user' && Array.isArray(last.content)) (last.content as any[]).push(...blocks)
            else anthropicMessages.push({ role: 'user', content: blocks })
          }
        } else {
          const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
          const last = anthropicMessages[anthropicMessages.length - 1]
          if (last?.role === 'user' && Array.isArray(last.content)) (last.content as any[]).push({ type: 'text', text })
          else anthropicMessages.push({ role: 'user', content: text })
        }
      } else if (m.role === 'assistant') {
        const blocks: Anthropic.Messages.ContentBlockParam[] = []
        if (m.content && typeof m.content === 'string' && m.content.length > 0) {
          blocks.push({ type: 'text', text: m.content })
        }
        const tcs = (m as any).tool_calls as ChatCompletionMessageFunctionToolCall[] | undefined
        if (tcs) {
          for (const tc of tcs) {
            blocks.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.function.name,
              input: safeParseJSON(tc.function.arguments || '{}'),
            })
          }
        }
        if (blocks.length > 0) anthropicMessages.push({ role: 'assistant', content: blocks })
      } else if (m.role === 'tool') {
        const toolCallId = (m as any).tool_call_id
        const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
        const last = anthropicMessages[anthropicMessages.length - 1]
        const block: Anthropic.Messages.ContentBlockParam = {
          type: 'tool_result',
          tool_use_id: toolCallId,
          content,
        }
        if (last && last.role === 'user' && Array.isArray(last.content)) {
          (last.content as any[]).push(block)
        } else {
          anthropicMessages.push({ role: 'user', content: [block] })
        }
      }
    }

    const anthropicTools: Anthropic.Messages.Tool[] = tools.map(t => ({
      name: t.function.name,
      description: t.function.description ?? '',
      input_schema: (t.function.parameters as any) ?? { type: 'object', properties: {} },
    }))

    const effort = this.config.reasoningEffort ?? 'off'
    const budget = REASONING_BUDGET[effort] ?? 0

    // Always emit system as a structured array so we can attach `cache_control`.
    // Anthropic's prompt cache (TTL ~5min) drops cost on the system prompt by
    // ~90% across iterations of the same run and across runs that hit the
    // cache — meaningful in heavy multi-turn coding sessions where the system
    // prompt + project rules + skills + repo map can run 2-8K tokens.
    //
    const systemBlocks: any[] = [{ type: 'text', text: this.config.systemPrompt }]
    // Mark the last block ephemeral. Cache only kicks in for ≥1024-token
    // blocks; shorter prompts no-op but the request stays valid.
    systemBlocks[systemBlocks.length - 1] = {
      ...systemBlocks[systemBlocks.length - 1],
      cache_control: { type: 'ephemeral' },
    }

    // Cache the last user/tool-result turn too so the kv-cache hit on the
    // assistant decode side stretches across our internal tool-loop iterations.
    // We mutate a shallow copy so we don't pollute the persisted message history.
    const cachedMessages: Anthropic.Messages.MessageParam[] = anthropicMessages.length > 0
      ? [...anthropicMessages.slice(0, -1), markLastBlockCacheable(anthropicMessages[anthropicMessages.length - 1])]
      : anthropicMessages

    const params: any = {
      model: this.config.model,
      max_tokens: budget > 0 ? Math.max(8192, budget + 4096) : 8192,
      system: systemBlocks,
      messages: cachedMessages,
      tools: anthropicTools.length > 0 ? anthropicTools : undefined,
    }
    if (budget > 0) {
      params.thinking = { type: 'enabled', budget_tokens: budget }
    }

    // Hand the abort signal to the SDK so cancelling actually closes the
    // socket. The previous code only checked `aborted` between events, so a
    // network read waiting on `next-token` would block until the next chunk.
    const openStream = () => buildClient().messages.stream(
      params,
      this.config.abortSignal ? { signal: this.config.abortSignal } : undefined,
    )
    let stream = openStream()

    let text = ''
    let toolBuffers = new Map<number, { id: string; name: string; args: string }>()
    this.resetRequestTelemetry()
    let firstTokenAt = 0
    let lastTokenAt = 0
    let streamCompletionTokens = 0
    let didRefresh = false
    let messageCompleted = false

    while (true) {
      try {
        for await (const event of stream) {
          if (this.config.abortSignal?.aborted) break
          if (event.type === 'message_stop') messageCompleted = true
          if (event.type === 'content_block_start') {
            const block: any = (event as any).content_block
            if (block?.type === 'tool_use') {
              toolBuffers.set((event as any).index, { id: block.id, name: block.name, args: '' })
            }
          } else if (event.type === 'content_block_delta') {
            const delta: any = (event as any).delta
            if (delta?.type === 'text_delta' && delta.text) {
              const now = Date.now()
              if (!firstTokenAt) firstTokenAt = now
              lastTokenAt = now
              text += delta.text
              this.streamedText += delta.text
              this.events.onText?.(delta.text)
            } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              this.events.onThinking?.(delta.thinking)
            } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
              const buf = toolBuffers.get((event as any).index)
              if (buf) buf.args += delta.partial_json
            }
          } else if (event.type === 'message_delta') {
            const usage: any = (event as any).usage
            if (usage) {
              this.completionTokens += usage.output_tokens ?? 0
              streamCompletionTokens = usage.output_tokens ?? streamCompletionTokens
              this.events.onUsage?.({ promptTokens: 0, completionTokens: usage.output_tokens ?? 0 })
            }
          } else if (event.type === 'message_start') {
            const usage: any = (event as any).message?.usage
            if (usage) {
              this.promptTokens += usage.input_tokens ?? 0
              if (Number.isSafeInteger(usage.input_tokens) && usage.input_tokens > 0) this.lastReportedPromptTokens = usage.input_tokens
              this.events.onUsage?.({ promptTokens: usage.input_tokens ?? 0, completionTokens: 0 })
            }
          }
        }
        break
      } catch (err: any) {
        // One-shot 401 recovery: only safe before any output was emitted to
        // the renderer. After tokens streamed, a retry would duplicate them.
        const noOutputYet = text === '' && toolBuffers.size === 0
        if (!didRefresh && noOutputYet && this.isAuthError(err)) {
          const refreshed = await this.refreshOAuthNow()
          if (refreshed) {
            didRefresh = true
            stream = openStream()
            // Defensive reset (these should already be empty per the guard).
            text = ''
            toolBuffers = new Map()
            firstTokenAt = 0
            lastTokenAt = 0
            streamCompletionTokens = 0
            continue
          }
        }
        throw err
      }
    }

    this.recordTokensPerSecond(firstTokenAt, lastTokenAt, streamCompletionTokens)

    const calls: ChatCompletionMessageFunctionToolCall[] = []
    if (!messageCompleted && !this.config.abortSignal?.aborted) throw Error('Model stream ended without a complete response. Please retry.')
    for (const [, buf] of toolBuffers) {
      calls.push({
        id: buf.id,
        type: 'function',
        function: { name: buf.name, arguments: buf.args || '{}' },
      })
    }
    return { text, calls }
  }

  private resetRequestTelemetry(): void {
    this.lastTokensPerSecond = null
    this.throughputSource = undefined
    this.lastReportedPromptTokens = null
    this.emitStats()
  }

  /** Prefer runtime-reported generation speed. Otherwise display only an
   * explicitly labeled observation of streamed output and reported token
   * count. Never derive tokens from character count or measure cloud speed. */
  private recordTokensPerSecond(firstAt: number, lastAt: number, completionTokens: number, nativeTps?: number): void {
    if (this.isLocal() && !this.config.abortSignal?.aborted) {
      if (typeof nativeTps === 'number' && Number.isFinite(nativeTps) && nativeTps > 0) {
        this.lastTokensPerSecond = nativeTps
        this.throughputSource = 'server'
      } else if (Number.isSafeInteger(completionTokens) && completionTokens > 0 && firstAt > 0 && lastAt - firstAt >= 50) {
        const tps = completionTokens * 1000 / (lastAt - firstAt)
        if (Number.isFinite(tps) && tps > 0) {
          this.lastTokensPerSecond = tps
          this.throughputSource = 'observed-stream'
        }
      }
    }
    this.emitStats()
  }
}
