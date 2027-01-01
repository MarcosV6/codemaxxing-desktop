import {requestsConnectedAccount} from '../types/connectedIntent'
import { useAssistantActivityStore, type AssistantActivity } from './assistantActivityStore'
import type { RuntimeTelemetry } from '../types/runtimeTelemetry'
import { accentForeground, mixHex, readableForeground } from '../utils/themeContrast'
import type { LocalModelInfo } from '../types/localModels'
import { create } from 'zustand'
import { removeComposer } from './draftStore'
import type {
  ChatMessage,
  MessageSegment,
  Session,
  Theme,
  ToolCallRecord,
  PendingApproval,
  PendingMCPApproval,
  AuthCredentialDisplay,
  ImageAttachment,
  Task,
  SessionMode,
} from '../types'
import type {
  ApprovalMode,
  ReasoningEffort,
  SkillRecord,
  HookRecord,
  CheckpointRecord,
  BackgroundAgentRecord,
  ScheduledTaskRecord,
  PairedDeviceSummary,
} from '../types/electron'

export type AuthMethod = 'oauth' | 'api-key' | 'setup-token' | 'cached-token' | 'device-flow' | 'none'

// A single tab in Browser mode. Each maps to its own <webview>.
export interface BrowserTabState {
  id: string
  url: string
  title: string
  loading?: boolean
  /** Owning session — each browser session gets its own tab set. Tabs stay in
   *  ONE flat list so every webview remains mounted across session switches
   *  (unmounting reloads the page — quality-bar violation); the rail simply
   *  filters to the active session's tabs. */
  sessionId: string
}
function freshTab(sessionId: string): BrowserTabState {
  return { id: 'tab_' + Math.random().toString(36).slice(2, 9), url: '', title: 'New tab', sessionId }
}

/** Open the browser surface for the CURRENT session: reuse its own tabs if it
 *  has any (never another session's), otherwise seed a fresh one. Shared by
 *  openBrowserPanel / toggleBrowserView / setBrowserView. */
function openBrowserState(s: { activeSessionId: string | null; browserTabs: BrowserTabState[]; activeBrowserTabId: string | null }) {
  const off = { documentsOpen: false, emailOpen: false, calendarOpen: false, activeDrawer: null as null }
  const key = s.activeSessionId ?? 'transient'
  const mine = s.browserTabs.filter((t) => t.sessionId === key)
  if (mine.length) {
    const active = mine.some((t) => t.id === s.activeBrowserTabId) ? s.activeBrowserTabId : mine[0].id
    return { browserView: true, activeBrowserTabId: active, ...off }
  }
  const t = freshTab(key)
  return { browserView: true, browserTabs: [...s.browserTabs, t], activeBrowserTabId: t.id, ...off }
}

interface ProviderInfo {
  id: string
  name: string
  description: string
  methods: AuthMethod[]
  baseUrl: string
  consoleUrl?: string
  authed: boolean
  local?: boolean
  workspaceOnly?: boolean
}

interface DetectedAuth {
  provider: string
  method: string
  description: string
}

export type ModelInfo = LocalModelInfo

interface AppConfig {
  theme: string
  autoApprove: boolean
  approvalMode: ApprovalMode
  reasoningEffort: ReasoningEffort
  activeSkillIds: string[]
  lastCwd: string | null
  lastProvider: string | null
  lastModel: string | null
  // 24/7 / remote-access flags. Optional in the store's view because they
  // were added later and old configs persist without them — defaults
  // applied in mergeConfig().
  keepAliveInBackground?: boolean
  autoLaunch?: boolean
  // We don't store the device tokens in the renderer — only metadata.
  // PairedDeviceSummary mirrors what main.ts strips before sending in `remote:status`.
  remote?: { enabled: boolean; port: number; devices?: PairedDeviceSummary[] }
  // Auto-compact: when the last turn's prompt-token count crosses this
  // fraction of the model's context window, fork the session through
  // the existing /compact path BEFORE sending the next user message.
  // Defaults: enabled=true, threshold=0.85 (15% headroom for the next
  // turn's response). Tunable from Settings → Agent.
  autoCompactEnabled?: boolean
  autoCompactThreshold?: number
  // Spend dial — soft per-session USD budget (0/undefined = off). Drives the
  // status-bar spend meter; warns as the session cost approaches the cap.
  costBudget?: number
  // First-run onboarding completed? Gates the welcome overlay.
  onboarded?: boolean
}

interface SessionMeta {
  id: string
  title: string | null
  cwd: string
  provider: string
  model: string
  created_at: string
  updated_at: string
  message_count: number
  prompt_tokens: number
  completion_tokens: number
  estimated_cost: number
  mode?: 'code' | 'chat' | 'browser' | 'creator'
  assistant_name?: string | null
  assistant_id?: string | null
  privateWorkspace?: boolean
}

export interface PendingAsk {
  sessionId: string
  askId: string
  question: string
  options?: string[]
}

export interface PendingPlan {
  sessionId: string
  plan: string
}

export type DrawerKind = 'claude' | 'copilot' | 'assistants' | 'checkpoints' | 'bg-agents' | 'cron' | 'cookbook' | 'notes' | 'cockpit' | null

type RunPhase = 'starting' | 'running' | 'terminal'
type RunEpoch = { version: number; phase: RunPhase; error?: string }
type TerminalUsage = { promptTokens: number; completionTokens: number; cost: number }
type TerminalStats = RuntimeTelemetry
const runEpochs = new Map<string, RunEpoch>()
let selectionGeneration = 0
let selectionPending: { generation: number; target: string | null } | null = null
const runEpoch = (id: string) => runEpochs.get(id)?.version ?? 0
function recordAssistantActivity(id:string,activity:AssistantActivity) {useAssistantActivityStore.getState().record(id,activity)}
function markRun(id: string, phase: RunPhase, error?: string) {
  const next = { version: runEpoch(id) + 1, phase, ...(error ? { error } : {}) }
  runEpochs.set(id, next)
  return next.version
}
function beginSelection(target: string | null) {
  const generation = ++selectionGeneration
  selectionPending = { generation, target }
  return generation
}
function endSelection(generation: number) {
  if (selectionPending?.generation === generation) selectionPending = null
}
function lastUser(messages: ChatMessage[]) {
  return [...messages].reverse().find(m => m.type === 'user')
}
function buildRunError(error: string, prompt?: string | null, images?: ImageAttachment[]): ChatMessage {
  const kind = classifyAgentError(error)
  return {
    id: 'msg_' + hex(), type: 'error', content: error, timestamp: Date.now(), errorKind: kind,
    ...(kind === 'context_overflow' || kind === 'rate_limit' || kind === 'network' || kind === 'unsupported_history'
      ? { retryPrompt: prompt ?? undefined, retryImages: images ?? [] } : {}),
  }
}

interface AppState {
  // ── Lifecycle ──
  initialized: boolean
  initError: string | null
  loading: boolean

  // ── Config ──
  appConfig: AppConfig

  // ── Providers / models / credentials ──
  providers: ProviderInfo[]
  credentials: AuthCredentialDisplay[]
  availableModels: ModelInfo[]
  detectedAuth: DetectedAuth[]

  // ── Sessions ──
  sessionList: SessionMeta[]
  activeSessionId: string | null
  activeSession: Session | null
  sessionActionError: string | null
  dismissSessionActionError: () => void

  // ── Live run state ──
  isRunning: boolean
  modelSwitching: boolean
  currentAssistantText: string
  currentThinkingText: string
  currentToolCalls: ToolCallRecord[]
  /** Timeline of live segments in stream order. Prefer this for rendering. */
  currentSegments: MessageSegment[]
  currentIteration: number
  currentUsage: { promptTokens: number; completionTokens: number } | null
  /**
   * Most recent non-zero prompt_tokens from a single API call. Represents the
   * current fill of the context window (prior messages + system + tools) so
   * the status bar gauge can reflect it accurately. Persists across runs.
   */
  lastPromptTokens: number | null
  /** Streaming stats (tok/s, context window, locality). Persists across runs for display. */
  currentStats: RuntimeTelemetry | null
  currentTasks: Task[]
  /** Most recent user prompt text. Captured at sendMessage time so that
   *  if the run errors out (e.g. context window overflow) we can offer a
   *  one-click retry without making the user re-type — the error message
   *  attaches it as `retryPrompt`. */
  lastUserPrompt: string | null
  lastUserImages: ImageAttachment[]

  // ── Approvals / asks / plans ──
  pendingApproval: PendingApproval | null
  pendingMCPApproval: PendingMCPApproval | null
  /** Latest status per MCP server name ("connecting", "connected (N tools)", "error: …"). */
  mcpStatuses: Record<string, string>
  /** A newer release exists on GitHub (notify-only updater — see GH issue #2). */
  updateAvailable: { version: string; url: string } | null
  pendingAsk: PendingAsk | null
  pendingPlan: PendingPlan | null

  // ── Cross-session data ──
  skills: SkillRecord[]
  hooks: HookRecord[]
  checkpoints: CheckpointRecord[]
  bgAgentList: BackgroundAgentRecord[]
  /** Rolling live-output tail per running background agent (drawer display). */
  bgAgentLiveText: Record<string, string>
  cronTasks: ScheduledTaskRecord[]

  // ── Themes ──
  themes: Theme[]
  activeTheme: Theme | null

  // ── UI state ──
  settingsOpen: boolean
  compareOpen: boolean
  researchOpen: boolean
  compareDraft: string | null
  researchDraft: string | null
  documentsOpen: boolean
  emailOpen: boolean
  calendarOpen: boolean
  previewOpen: boolean
  previewUrl: string | null
  previewTab: 'web' | 'run' | null
  // Browser mode: full-takeover, browser-first layout (Arc-style vertical tabs
  // + assistant on the left, the active tab's page fills the window).
  browserView: boolean
  browserTabs: BrowserTabState[]
  activeBrowserTabId: string | null
  filesPanelOpen: boolean
  activeDrawer: DrawerKind
  scheduleDraft: string | null
  commandPaletteOpen: boolean

  // ── Actions ──
  init: () => Promise<void>
  refreshProvidersAndCredentials: () => Promise<void>
  updateBasaltAvailability: (available:boolean) => void
  loadThemes: () => Promise<void>
  applyTheme: (theme: Theme) => void
  setTheme: (themeKey: string) => Promise<void>
  setAutoApprove: (value: boolean) => Promise<void>
  setApprovalMode: (mode: ApprovalMode) => Promise<void>
  setReasoningEffort: (effort: ReasoningEffort) => Promise<void>
  setActiveSkillIds: (ids: string[]) => Promise<void>
  setLastCwd: (cwd: string) => Promise<void>
  /** Generic config writer used by Settings panels that touch fields without
   *  a dedicated setter (24/7 toggles, remote-access wrapper, etc.). Round-trips
   *  through `window.electron.config.save` AND updates the local store so the
   *  UI reflects the change without waiting for a refetch. */
  setAppConfig: (next: AppConfig) => Promise<void>

  loadModels: (providerId: string) => Promise<void>
  saveCredential: (cred: { provider: string; apiKey: string; baseUrl: string; label?: string }) => Promise<void>
  deleteCredential: (providerId: string) => Promise<void>

  runAuthFlow: (provider: string, method: AuthMethod, selection?:string) => Promise<{ ok: boolean; error?: string }>
  authFlowStatus: { provider: string; method: string; messages: string[] } | null
  clearAuthFlowStatus: () => void

  loadSessions: () => Promise<void>
  createSession: (opts: { cwd: string; provider: string; model: string; title?: string; mode?: SessionMode }) => Promise<string | null>
  switchSession: (sessionId: string) => Promise<boolean>
  deleteSession: (sessionId: string) => Promise<void>
  updateSessionCwd: (sessionId: string, cwd: string) => Promise<void>
  updateSessionModel: (sessionId: string, provider: string, model: string) => Promise<boolean>
  setActiveSessionMode: (mode: 'code' | 'chat') => Promise<void>
  renameSession: (sessionId: string, title: string) => Promise<void>
  setCostBudget: (usd: number) => Promise<void>
  goLocal: () => Promise<void>
  onboardingOpen: boolean
  completeOnboarding: () => Promise<void>
  openOnboarding: () => void

  sendMessage: (message: string, images?: ImageAttachment[], expectedSessionId?: string, skipAutoCompact?: boolean) => Promise<boolean>
  abortCurrent: () => Promise<void>
  recordAgentStarted: (sessionId: string) => void
  recordAgentDone: (data: {sessionId:string;text?:string;usage?:TerminalUsage;stats?:TerminalStats;aborted?:boolean}) => void
  recordAgentError: (sessionId:string,error:string) => void
  respondToApproval: (decision: 'yes' | 'no' | 'always') => Promise<void>
  respondToMCPApproval: (decision: boolean) => void
  respondToAsk: (reply: string) => Promise<void>
  dismissPlan: () => void

  // Cross-session data loaders / actions
  loadSkills: () => Promise<void>
  loadHooks: () => Promise<void>
  saveHooks: (hooks: HookRecord[]) => Promise<void>
  loadCheckpoints: (sessionId: string) => Promise<void>
  saveCheckpoint: (sessionId: string, label?: string) => Promise<number | null>
  restoreCheckpoint: (checkpointId: number) => Promise<boolean>
  deleteCheckpoint: (checkpointId: number) => Promise<boolean>
  loadBgAgents: () => Promise<void>
  createBgAgent: (opts: { name: string; cwd: string; provider: string; model: string; prompt: string }) => Promise<string | null>
  deleteBgAgent: (id: string) => Promise<boolean>
  loadCronTasks: () => Promise<void>
  createCronTask: (opts: { name: string; schedule: string; cwd: string; provider: string; model: string; prompt: string }) => Promise<string | null>
  updateCronTask: (id: string, patch: Partial<ScheduledTaskRecord>) => Promise<boolean>
  deleteCronTask: (id: string) => Promise<void>

  // Slash commands + session ops
  dispatchSlashCommand: (raw: string) => Promise<boolean>
  compactSession: (keepRecent?: number) => Promise<boolean>
  /** Compact the active session AND immediately re-send `prompt` against the
   *  newly-forked session. The combo error-recovery path used by the
   *  context_overflow error banner's "Compact & retry" button. */
  compactAndRetry: (prompt: string, keepRecent?: number, images?: ImageAttachment[]) => Promise<boolean>

  pickDirectory: () => Promise<string | null>
  openSettings: () => void
  closeSettings: () => void
  openCompare: (draft?: string) => void
  closeCompare: () => void
  openResearch: (draft?: string) => void
  closeResearch: () => void
  openDocuments: () => void
  closeDocuments: () => void
  openEmail: () => void
  closeEmail: () => void
  openCalendar: () => void
  closeCalendar: () => void
  togglePreview: () => void
  setPreviewOpen: (open: boolean) => void
  openPreview: (url: string) => void
  setPreviewTab: (tab: 'web' | 'run' | null) => void
  openBrowserPanel: () => void
  toggleBrowserView: () => void
  setBrowserView: (open: boolean) => void
  /** Leave the browser surface — clears the transient toggle and, if the
   *  active session is a browser-type session, moves to a non-browser one. */
  exitBrowser: () => Promise<void>
  addBrowserTab: (url?: string) => void
  closeBrowserTab: (id: string) => void
  setActiveBrowserTab: (id: string) => void
  updateBrowserTab: (id: string, patch: Partial<BrowserTabState>) => void
  toggleFilesPanel: () => void
  setFilesPanelOpen: (open: boolean) => void
  setDrawer: (drawer: DrawerKind) => void
  setCommandPaletteOpen: (open: boolean) => void
}

let cachedProviderDefs: Array<Omit<ProviderInfo, 'authed'>> | null = null

/**
 * Subscriptions installed by `init()`. Captured at module scope so a re-entry
 * (Vite HMR, a defensive double-init, the dev-mocks fallback path) tears down
 * the previous listeners before installing a fresh set. Without this, every
 * agent event ran its callback N times — the visible symptom is duplicate
 * tokens streaming into a bubble after a hot reload, plus a slow accumulation
 * of work on every IPC chunk.
 */
const ipcUnsubs: Array<() => void> = []
function clearIpcSubscriptions(): void {
  while (ipcUnsubs.length > 0) {
    const off = ipcUnsubs.pop()
    try { off?.() } catch { /* swallow — best-effort teardown */ }
  }
}

async function loadProviderDefs(): Promise<Array<Omit<ProviderInfo, 'authed'>>> {
  if (cachedProviderDefs) return cachedProviderDefs
  const res = await window.electron.auth.providers()
  if (res.ok && res.providers) {
    cachedProviderDefs = res.providers as Array<Omit<ProviderInfo, 'authed'>>
    return cachedProviderDefs
  }
  return []
}

function hex(px = 16): string {
  return Array.from({ length: px }, () => Math.floor(Math.random() * 16).toString(16)).join('')
}

function applyThemeToDom(theme: Theme) {
  const root = document.documentElement
  const c = theme.colors
  const set = (k: string, v: string | undefined) => {
    if (v) root.style.setProperty(k, v)
  }
  set('--theme-primary', c.primary)
  set('--theme-secondary', c.secondary)
  set('--theme-muted', c.muted)
  set('--theme-text', c.text)
  set('--theme-user-input', c.userInput)
  set('--theme-response', c.response)
  set('--theme-tool', c.tool)
  set('--theme-tool-result', c.toolResult)
  set('--theme-error', c.error)
  set('--theme-success', c.success)
  set('--theme-warning', c.warning)
  set('--theme-border', c.border)
  set('--theme-suggestion', c.suggestion)
  const bg = c.bg ?? '#0a0a0f'
  set('--theme-bg', bg)
  set('--theme-bg-subtle', c.bgSubtle ?? '#0d0d14')

  // Surface tints — derive direction from isLight so light themes don't
  // end up with dark cards floating on a white page. CSS-side defaults
  // in globals.css are dark-theme tuned and would persist otherwise.
  //
  //   Dark themes:  raised/bubble are SLIGHTLY LIGHTER than bg
  //   Light themes: raised/bubble are SLIGHTLY DARKER than bg
  //
  // We use `color-mix` so the tint comes from the actual bg, not a
  // hardcoded color — themes with a tinted bg (e.g. solarized, sepia)
  // keep their tone.
  const isLight = !!theme.isLight
  const tintToward = isLight ? 'black' : 'white'
  // Light surfaces only need a whisper of gray to read as layered. The old
  // 92%/88% mix made every panel look like the same heavy gray pill. Dark
  // themes keep the stronger lift because the extra separation is useful.
  const raisedBase = isLight ? 97 : 92
  const bubbleBase = isLight ? 94 : 88
  const raised=c.bgRaised??mixHex(bg,isLight?'#000000':'#ffffff',1-raisedBase/100)
  set('--theme-bg-raised', c.bgRaised ?? `color-mix(in srgb, ${bg} ${raisedBase}%, ${tintToward})`)
  const commonBackgrounds=[bg,raised,c.bgSubtle??bg]
  set('--theme-muted',readableForeground(c.muted,commonBackgrounds))
  set('--theme-success',readableForeground(c.success,commonBackgrounds))
  set('--theme-warning',readableForeground(c.warning,commonBackgrounds))
  set('--theme-error',readableForeground(c.error,commonBackgrounds))
  set('--theme-on-primary',accentForeground(c.primary,isLight?'#ffffff':'#10161a'))
  set('--theme-focus',readableForeground(c.primary,commonBackgrounds,3))
  set('--theme-on-success',accentForeground(c.success,'#10161a'))

  set('--theme-bubble', c.bubble ?? `color-mix(in srgb, ${bg} ${bubbleBase}%, ${tintToward})`)
  // Mark the root with the theme polarity so any CSS rules that need to
  // branch on light vs dark (scrollbars, syntax highlight overrides, etc.)
  // can use a simple `:root[data-theme-mode="light"] ...` selector.
  root.setAttribute('data-theme-mode', isLight ? 'light' : 'dark')
  const themeKey = (theme as { key?: string }).key ?? ''
  root.setAttribute('data-theme-key', themeKey)
  // TUI themes restyle the whole app terminal-style (mono font, square
  // corners, flat surfaces) via CSS keyed off this class — see globals.css.
  root.classList.toggle('tui-mode', !!theme.tui)
}

function convertPersistedMessages(rawMessages: any[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of rawMessages) {
    // Old SQLite timestamps are UTC despite the absent timezone suffix.
    const stamp = typeof m.created_at === 'string' ? m.created_at.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, '$1T$2Z') : ''
    const parsed = Date.parse(stamp)
    const timestamp = Number.isFinite(parsed) ? parsed : Date.now()
    const messageId = typeof m.message_id === 'number' ? 'db_msg_' + m.message_id : 'msg_' + hex()
    if (m.role === 'user') {
      // User messages are stored either as a plain string (text-only) or as
      // a multi-part array `[{type:'text'},{type:'image_url'}]` when the
      // user attached images. Split those parts back out so the renderer
      // shows real thumbnails instead of a JSON blob.
      let content: string
      let images: ImageAttachment[] | undefined
      if (typeof m.content === 'string') {
        content = m.content
      } else if (Array.isArray(m.content)) {
        const texts: string[] = []
        const imgs: ImageAttachment[] = []
        for (const part of m.content as any[]) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            texts.push(part.text)
          } else if (part?.type === 'image_url' && part.image_url?.url) {
            const url: string = part.image_url.url
            const m1 = url.match(/^data:([^;]+);base64,/)
            imgs.push({
              id: messageId + '_image_' + imgs.length,
              dataUrl: url,
              mediaType: m1?.[1] ?? 'image/png',
            })
          }
        }
        content = texts.join('\n')
        images = imgs.length > 0 ? imgs : undefined
      } else {
        content = ''
      }
      out.push({
        id: messageId,
        type: 'user',
        content,
        timestamp,
        ...(images ? { images } : {}),
      })
    } else if (m.role === 'assistant') {
      const content = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p:any)=>p?.type==='text' ? p.text : p?.type==='refusal' ? p.refusal : '').filter(Boolean).join('\n') : ''
      const toolCalls: ToolCallRecord[] = Array.isArray(m.tool_calls)
        ? m.tool_calls.map((tc: any) => ({
            id: tc.id,
            name: tc.function?.name ?? 'unknown',
            args: safeParseJSON(tc.function?.arguments ?? '{}'),
            status: 'done' as const,
          }))
        : []
      if (content || toolCalls.length > 0) {
        out.push({
          id: messageId,
          type: 'assistant',
          content,
          timestamp,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        })
      }
    } else if (m.role === 'tool') {
      const toolCallId = m.tool_call_id
      const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      for (let i = out.length - 1; i >= 0; i--) {
        const prev = out[i]
        if (prev.type === 'assistant' && prev.toolCalls) {
          const match = prev.toolCalls.find(tc => tc.id === toolCallId)
          if (match) {
            const diffMatch = content.match(/\n\nDiff:\n([\s\S]*)$/)
            match.result = diffMatch ? content.slice(0, diffMatch.index).trim() : content
            match.diff = diffMatch ? diffMatch[1].trim() : null
            break
          }
        }
      }
    }
  }
  return out
}

function safeParseJSON(s: string): Record<string, unknown> {
  try { return JSON.parse(s) } catch { return {} }
}

function toSessionFromMeta(meta: SessionMeta, messages: ChatMessage[] = []): Session {
  return {
    id: meta.id,
    title: meta.title || 'Untitled',
    messages,
    createdAt: Date.parse(meta.created_at),
    updatedAt: Date.parse(meta.updated_at),
    model: meta.model,
    provider: meta.provider,
    cwd: meta.cwd,
    tokenCount: meta.prompt_tokens + meta.completion_tokens,
    estimatedCost: meta.estimated_cost,
    assistantName: meta.assistant_name || undefined,
    assistantId: meta.assistant_id || undefined,
    privateWorkspace: meta.privateWorkspace===true,
    mode: meta.mode === 'chat' ? 'chat' : meta.mode === 'browser' ? 'browser' : meta.mode === 'creator' ? 'creator' : 'code',
  }
}

const DEFAULT_CONFIG: AppConfig = {
  theme: 'codemaxxing',
  autoApprove: false,
  approvalMode: 'suggest',
  reasoningEffort: 'off',
  activeSkillIds: [],
  lastCwd: null,
  lastProvider: null,
  lastModel: null,
}

function mergeConfig(raw: any): AppConfig {
  return {
    theme: raw?.theme ?? 'codemaxxing',
    autoApprove: raw?.autoApprove ?? false,
    approvalMode: (raw?.approvalMode as ApprovalMode) ?? (raw?.autoApprove ? 'full-auto' : 'suggest'),
    reasoningEffort: (raw?.reasoningEffort as ReasoningEffort) ?? 'off',
    activeSkillIds: Array.isArray(raw?.activeSkillIds) ? raw.activeSkillIds : [],
    lastCwd: raw?.lastCwd ?? null,
    lastProvider: raw?.lastProvider ?? null,
    lastModel: raw?.lastModel ?? null,
    keepAliveInBackground: !!raw?.keepAliveInBackground,
    autoLaunch: !!raw?.autoLaunch,
    ...(raw?.remote && typeof raw.remote === 'object'
      ? { remote: {
          enabled: !!raw.remote.enabled,
          port: typeof raw.remote.port === 'number' ? raw.remote.port : 7843,
          devices: Array.isArray(raw.remote.devices) ? raw.remote.devices : [],
        } }
      : {}),
    // Auto-compact: enabled by default. Old configs without these fields
    // get the default-on behavior so the user benefits without having to
    // toggle anything. Threshold clamped to a sane band [0.5, 0.95].
    autoCompactEnabled: raw?.autoCompactEnabled === false ? false : true,
    autoCompactThreshold: clampThreshold(
      typeof raw?.autoCompactThreshold === 'number' ? raw.autoCompactThreshold : 0.85,
    ),
    costBudget: typeof raw?.costBudget === 'number' && raw.costBudget >= 0 ? raw.costBudget : 0,
    onboarded: !!raw?.onboarded,
  }
}

/** Keep auto-compact threshold within a sensible band. Below 0.5 means
 *  we'd compact constantly (every 50% fill); above 0.95 means we'd cut
 *  it too close to the limit and the next turn could still 400. */
function clampThreshold(v: number): number {
  if (!Number.isFinite(v)) return 0.85
  return Math.max(0.5, Math.min(0.95, v))
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  initError: null,
  loading: false,
  appConfig: DEFAULT_CONFIG,
  onboardingOpen: false,
  providers: [],
  detectedAuth: [],
  authFlowStatus: null,
  credentials: [],
  availableModels: [],
  sessionList: [],
  activeSessionId: null,
  activeSession: null,
  sessionActionError:null,
  dismissSessionActionError:()=>set({sessionActionError:null}),
  isRunning: false,
  modelSwitching: false,
  currentAssistantText: '',
  currentThinkingText: '',
  currentToolCalls: [],
  currentSegments: [],
  currentIteration: 0,
  currentUsage: null,
  lastPromptTokens: null,
  currentStats: null,
  lastUserPrompt: null,
  lastUserImages: [],
  currentTasks: [],
  pendingApproval: null,
  pendingMCPApproval: null,
  mcpStatuses: {},
  updateAvailable: null,
  pendingAsk: null,
  pendingPlan: null,
  skills: [],
  hooks: [],
  checkpoints: [],
  bgAgentList: [],
  bgAgentLiveText: {},
  cronTasks: [],
  themes: [],
  activeTheme: null,
  settingsOpen: false,
  compareOpen: false,
  researchOpen: false,
  compareDraft: null,
  researchDraft: null,
  documentsOpen: false,
  emailOpen: false,
  calendarOpen: false,
  previewOpen: false,
  previewUrl: null,
  previewTab: null,
  browserView: false,
  browserTabs: [],
  activeBrowserTabId: null,
  filesPanelOpen: false,
  activeDrawer: null,
  scheduleDraft: null,
  commandPaletteOpen: false,

  init: async () => {
    if (get().initialized || get().loading) return
    set({ loading: true, initError: null })
    if (typeof document !== 'undefined') delete document.documentElement.dataset.cmxReady
    try {
      if (!(window as any).electron) {
        const { installBrowserMock } = await import('../dev-mocks/electron-browser')
        installBrowserMock()
      }
      // Defensive: tear down any subscriptions left over from a prior init
      // (Vite HMR boundary, an aborted init that didn't reach the `initialized`
      // flag, etc). Without this, a second init would double-fire every event.
      clearIpcSubscriptions()
      // Tiny helper that captures the unsubscribe so we can call it on
      // re-init / shutdown. Each on*() returns its own teardown closure.
      const sub = (off: () => void): void => { ipcUnsubs.push(off) }

      const themesResult = await window.electron.themes.list()
      const themes: Theme[] = themesResult.ok ? (themesResult.themes || []) : []

      const configResult = await window.electron.config.get()
      const appConfig = mergeConfig(configResult.ok ? configResult.config : null)

      if (!appConfig.lastCwd) {
        appConfig.lastCwd = await window.electron.project.defaultCwd()
      }

      const activeTheme = themes.find(t => (t as any).key === appConfig.theme) || themes[0] || null
      if (activeTheme) applyThemeToDom(activeTheme)

      set({ themes, activeTheme, appConfig, onboardingOpen: !appConfig.onboarded })

      sub(window.electron.agent.onStarted(({ sessionId,privateWorkspace }) => {
        if(privateWorkspace) set(s=>({activeSession:s.activeSession?.id===sessionId?{...s.activeSession,privateWorkspace:true}:s.activeSession}))
        get().recordAgentStarted(sessionId)
      }))
      sub(window.electron.agent.onText(({ sessionId, delta }) => {
        if(runEpochs.get(sessionId)?.phase!=='terminal')recordAssistantActivity(sessionId,{phase:'responding'})
        if (sessionId !== get().activeSessionId) return
        set((s) => {
          const segs = s.currentSegments
          const last = segs[segs.length - 1]
          let nextSegs: MessageSegment[]
          if (last && last.kind === 'text') {
            nextSegs = [...segs.slice(0, -1), { ...last, content: last.content + delta }]
          } else {
            nextSegs = [...segs, { kind: 'text', id: 'seg_' + hex(8), content: delta }]
          }
          return {
            currentAssistantText: s.currentAssistantText + delta,
            currentSegments: nextSegs,
          }
        })
      }))

      sub(window.electron.agent.onThinking(({ sessionId, delta }) => {
        if(runEpochs.get(sessionId)?.phase!=='terminal')recordAssistantActivity(sessionId,{phase:'thinking'})
        if (sessionId !== get().activeSessionId) return
        set((s) => {
          const segs = s.currentSegments
          const last = segs[segs.length - 1]
          let nextSegs: MessageSegment[]
          if (last && last.kind === 'thinking') {
            nextSegs = [...segs.slice(0, -1), { ...last, content: last.content + delta }]
          } else {
            nextSegs = [...segs, { kind: 'thinking', id: 'seg_' + hex(8), content: delta }]
          }
          return {
            currentThinkingText: s.currentThinkingText + delta,
            currentSegments: nextSegs,
          }
        })
      }))

      sub(window.electron.agent.onToolCall(({ sessionId, call }) => {
        if(runEpochs.get(sessionId)?.phase!=='terminal')recordAssistantActivity(sessionId,call.status==='pending'?{phase:'approval'}:call.status==='running'?{phase:'working',tool:call.name}:{phase:'working'})
        if (sessionId !== get().activeSessionId) return
        set((s) => {
          // Flat tool list — keep for backcompat/onDone flattening.
          const existing = s.currentToolCalls.findIndex(tc => tc.id === call.id)
          const nextCalls = existing >= 0
            ? s.currentToolCalls.map((tc, i) => i === existing ? { ...tc, ...call } : tc)
            : [...s.currentToolCalls, call as ToolCallRecord]

          // Segment timeline — update in place if we've seen this call id
          // before, otherwise append a new tool segment at the current tail.
          const segIdx = s.currentSegments.findIndex(seg => seg.kind === 'tool' && seg.call.id === call.id)
          const nextSegs: MessageSegment[] = segIdx >= 0
            ? s.currentSegments.map((seg, i) =>
                i === segIdx && seg.kind === 'tool'
                  ? { ...seg, call: { ...seg.call, ...call } as ToolCallRecord }
                  : seg,
              )
            : [...s.currentSegments, { kind: 'tool', id: call.id, call: call as ToolCallRecord }]

          return { currentToolCalls: nextCalls, currentSegments: nextSegs }
        })
      }))

      sub(window.electron.agent.onIteration(({ sessionId, iteration }) => {
        if (sessionId !== get().activeSessionId) return
        set({ currentIteration: iteration })
      }))

      sub(window.electron.agent.onUsage(({ sessionId, usage }) => {
        if (sessionId !== get().activeSessionId) return
        set((s) => ({
          currentUsage: {
            promptTokens: (s.currentUsage?.promptTokens ?? 0) + usage.promptTokens,
            completionTokens: (s.currentUsage?.completionTokens ?? 0) + usage.completionTokens,
          },
          // Track last non-zero prompt count as the current context fill.
          lastPromptTokens: usage.promptTokens > 0 ? usage.promptTokens : s.lastPromptTokens,
        }))
      }))

      sub(window.electron.agent.onStats(({ sessionId, stats }) => {
        if (sessionId !== get().activeSessionId) return
        set({ currentStats: stats })
      }))

      sub(window.electron.agent.onTasks(({ sessionId, tasks }) => {
        if (sessionId !== get().activeSessionId) return
        set({ currentTasks: tasks as Task[] })
      }))

      sub(window.electron.agent.onApprovalRequest(({ sessionId, call }) => {
        recordAssistantActivity(sessionId,{phase:'approval'})
        // A newly issued prompt is newer than an in-flight status response.
        markRun(sessionId,'running')
        // Only show approval modal for the visible session — a run on a
        // background session must not pop a modal over the user's current
        // chat. Main process keeps the request pending; switching back to
        // that session won't auto-show it (the modal was missed), but a
        // future event will, and the user can /stop the background run.
        if (sessionId !== get().activeSessionId) return
        set({ pendingApproval: { sessionId, call } })
      }))

      sub(window.electron.agent.onAskUser(({ sessionId, askId, question, options }) => {
        recordAssistantActivity(sessionId,{phase:'question'})
        markRun(sessionId,'running')
        if (sessionId !== get().activeSessionId) return
        set({ pendingAsk: { sessionId, askId, question, options } })
      }))

      sub(window.electron.agent.onPlanExit(({ sessionId, plan }) => {
        if (sessionId !== get().activeSessionId) return
        set({ pendingPlan: { sessionId, plan } })
      }))

      sub(window.electron.agent.onDone(data => get().recordAgentDone(data)))
      sub(window.electron.agent.onError(({ sessionId, error }) => get().recordAgentError(sessionId,error)))

      sub(window.electron.mcp.onApprovalRequest((data) => {
        set({ pendingMCPApproval: data })
      }))

      sub(window.electron.browser.onOpen(({ sessionId }) => {
        // The agent asked for the browser surface. Two rules: (1) a
        // BACKGROUND session's run never hijacks the screen; (2) only
        // auto-open when the surface has never been mounted (no tabs yet) —
        // otherwise it's already drivable while hidden, so don't yank the
        // user out of what they're doing.
        const s = get()
        if (!sessionId || sessionId !== s.activeSessionId) return
        if (!s.browserTabs.some((t) => t.sessionId === sessionId)) s.openBrowserPanel()
      }))

      sub(window.electron.updates.onAvailable((data) => {
        set({ updateAvailable: data })
      }))

      sub(window.electron.mcp.onStatus(({ name, status }) => {
        // Keep the latest status per server for the StatusBar indicator —
        // otherwise "did my MCP server connect?" is answerable only via
        // devtools console.
        set((s) => ({ mcpStatuses: { ...s.mcpStatuses, [name]: status } }))
      }))

      sub(window.electron.auth.onStatus(({ provider, method, message }) => {
        const curr = get().authFlowStatus
        if (!curr || curr.provider !== provider || curr.method !== method) {
          set({ authFlowStatus: { provider, method, messages: [message] } })
        } else {
          set({ authFlowStatus: { ...curr, messages: [...curr.messages, message] } })
        }
      }))

      // Live updates for background agents and cron
      sub(window.electron.bgAgents.onUpdate(({ id }) => {
        // Status changed (running/done/error) — refresh the list and drop the
        // live tail; the persisted result replaces it.
        set((s) => {
          if (!(id in s.bgAgentLiveText)) return {}
          const next = { ...s.bgAgentLiveText }
          delete next[id]
          return { bgAgentLiveText: next }
        })
        void get().loadBgAgents()
      }))
      sub(window.electron.bgAgents.onText(({ id, delta }) => {
        // Rolling tail of live output per agent so the drawer shows progress
        // while a run is going (capped so long runs can't bloat the store).
        set((s) => ({
          bgAgentLiveText: { ...s.bgAgentLiveText, [id]: ((s.bgAgentLiveText[id] ?? '') + delta).slice(-2000) },
        }))
      }))
      sub(window.electron.cron.onFired(() => { void get().loadCronTasks() }))

      await get().refreshProvidersAndCredentials()
      await get().loadSessions()
      await get().loadSkills()

      set({ initialized: true, loading: false, initError: null })
      if (typeof document !== 'undefined') document.documentElement.dataset.cmxReady = 'true'
    } catch (err) {
      console.error('Init failed:', err)
      set({ initialized: false, loading: false, initError: err instanceof Error ? err.message : String(err) })
    }
  },

  refreshProvidersAndCredentials: async () => {
    const [defs, authResult, detectResult, ollamaRunning, basalt] = await Promise.all([
      loadProviderDefs(),
      window.electron.auth.list(),
      window.electron.auth.detect(),
      window.electron.ollama.isRunning(),
      window.electron.llm.listModels('basalt').catch(()=>({ok:false})),
    ])
    const credentials: AuthCredentialDisplay[] = authResult.ok && authResult.credentials ? authResult.credentials : []
    const detectedAuth: DetectedAuth[] = detectResult.ok && detectResult.detected ? detectResult.detected : []

    const providers: ProviderInfo[] = defs.map(p => ({
      ...p,
      authed: p.id === 'ollama' ? ollamaRunning
        : p.id === 'basalt' ? basalt.ok
        : p.id === 'lmstudio' ? true
        : credentials.some(c => c.provider === p.id && !c.legacyOpenAI && !c.legacyClaude && !c.legacyQwen && !c.legacyCopilot && !p.workspaceOnly),
    }))
    set({ providers, credentials, detectedAuth })
  },

  updateBasaltAvailability: available => set(s=>s.providers.some(p=>p.id==='basalt'&&p.authed!==available)?{providers:s.providers.map(p=>p.id==='basalt'?{...p,authed:available}:p)}:s),

  loadThemes: async () => {
    const result = await window.electron.themes.list()
    if (result.ok && result.themes) set({ themes: result.themes })
  },

  applyTheme: (theme: Theme) => {
    applyThemeToDom(theme)
    set({ activeTheme: theme })
  },

  setTheme: async (themeKey: string) => {
    const { themes, appConfig } = get()
    const theme = themes.find(t => (t as any).key === themeKey)
    if (!theme) return
    applyThemeToDom(theme)
    const newConfig = { ...appConfig, theme: themeKey }
    await window.electron.config.save(newConfig)
    set({ activeTheme: theme, appConfig: newConfig })
  },

  setAutoApprove: async (value: boolean) => {
    const { appConfig } = get()
    const newConfig: AppConfig = {
      ...appConfig,
      autoApprove: value,
      approvalMode: value ? 'full-auto' : appConfig.approvalMode,
    }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  setApprovalMode: async (mode: ApprovalMode) => {
    const { appConfig } = get()
    const newConfig: AppConfig = {
      ...appConfig,
      approvalMode: mode,
      autoApprove: mode === 'full-auto',
    }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  setReasoningEffort: async (effort: ReasoningEffort) => {
    const { appConfig } = get()
    const newConfig: AppConfig = { ...appConfig, reasoningEffort: effort }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  setCostBudget: async (usd: number) => {
    const { appConfig } = get()
    const v = Number.isFinite(usd) && usd >= 0 ? usd : 0
    const newConfig: AppConfig = { ...appConfig, costBudget: v }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  completeOnboarding: async () => {
    const { appConfig } = get()
    const newConfig: AppConfig = { ...appConfig, onboarded: true }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig, onboardingOpen: false })
  },
  openOnboarding: () => set({ onboardingOpen: true }),

  // One-click fully-local: switch the active session to a detected local model
  // (Ollama, then LM Studio). $0, offline. No-op with a hint if none is up.
  goLocal: async () => {
    const { providers, activeSession } = get()
    if (!activeSession) return
    for (const id of ['basalt','ollama', 'lmstudio']) {
      const p = providers.find((pp) => pp.id === id && pp.authed)
      if (!p && id!=='basalt') continue
      try {
        const res = await window.electron.llm.listModels(id)
        const model = res.ok && res.models && (res.models.find(m=>m.loaded)?.id ?? res.models[0]?.id)
        if (model && await get().updateSessionModel(activeSession.id, id, model)) return
      } catch { /* try the next local provider */ }
    }
    set((s) => (s.activeSession ? {
      activeSession: {
        ...s.activeSession,
        messages: [...s.activeSession.messages, {
          id: `sys-${Date.now().toString(36)}`,
          type: 'assistant' as const,
          content: '*No local model detected. Start **Basalt**, **Ollama** or **LM Studio** (with a model loaded), then try “Go fully local” again.*',
          timestamp: Date.now(),
        }],
      },
    } : {}))
  },

  setActiveSkillIds: async (ids: string[]) => {
    const { appConfig } = get()
    const newConfig: AppConfig = { ...appConfig, activeSkillIds: ids }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  setLastCwd: async (cwd: string) => {
    const { appConfig } = get()
    const newConfig = { ...appConfig, lastCwd: cwd }
    await window.electron.config.save(newConfig)
    set({ appConfig: newConfig })
  },

  setAppConfig: async (next: AppConfig) => {
    // Persist + locally apply in lock-step. Main re-applies side-effects
    // (powerSaveBlocker, login items, tray menu) inside its config:save handler.
    await window.electron.config.save(next as any)
    set({ appConfig: next })
  },

  loadModels: async (providerId: string) => {
    set({ loading: true })
    try {
      const result = await window.electron.llm.listModels(providerId)
      if (result.ok && result.models) {
        set({ availableModels: result.models })
      } else {
        set({ availableModels: [] })
      }
    } catch {
      set({ availableModels: [] })
    } finally {
      set({ loading: false })
    }
  },

  saveCredential: async (cred) => {
    const defs = await loadProviderDefs()
    const def = defs.find(p => p.id === cred.provider)
    const result = await window.electron.auth.save({
      provider: cred.provider,
      method: 'api-key',
      apiKey: cred.apiKey,
      baseUrl: cred.baseUrl || def?.baseUrl || '',
      label: cred.label,
      createdAt: new Date().toISOString(),
    })
    if (!result.ok) throw new Error(result.error ?? 'Could not save provider')
    await get().refreshProvidersAndCredentials()
  },

  deleteCredential: async (providerId: string) => {
    const result=await window.electron.auth.delete(providerId)
    await get().refreshProvidersAndCredentials()
    if(!result.ok||result.warning)throw Error(result.warning??result.error??'Could not remove the provider.')
  },

  clearAuthFlowStatus: () => set({ authFlowStatus: null }),

  runAuthFlow: async (provider, method, selection) => {
    set({ authFlowStatus: { provider, method, messages: [] } })
    let result: { ok: boolean; error?: string }
    try {
      switch (true) {
        case provider === 'openrouter' && method === 'oauth':
          result = await window.electron.auth.openrouterOAuth(); break
        case provider === 'anthropic' && method === 'oauth':
          result = await window.electron.auth.anthropicOAuth(); break
        case provider === 'openai' && method === 'oauth':
          result = await window.electron.auth.openaiOAuth(selection); break
        case provider === 'anthropic' && method === 'setup-token':
          result = await window.electron.auth.anthropicSetupToken(); break
        case provider === 'copilot' && method === 'device-flow':
          result = await window.electron.auth.copilotDeviceFlow(); break
        case provider === 'openai' && method === 'cached-token':
          result = await window.electron.auth.importCodex(); break
        case provider === 'qwen' && method === 'cached-token':
          result = await window.electron.auth.importQwen(); break
        default:
          result = { ok: false, error: `Unsupported flow: ${provider}/${method}` }
      }
    } catch (err: any) {
      result = { ok: false, error: err?.message ?? String(err) }
    }
    await get().refreshProvidersAndCredentials()
    // Clear the live status banner once the flow has actually finished —
    // otherwise the SettingsModal banner would stay stuck on "Finishing…"
    // because the status state remains populated even after the IPC resolves.
    set({ authFlowStatus: null })
    return result
  },

  loadSessions: async () => {
    const result = await window.electron.session.list()
    if (result.ok && result.sessions) {
      set({ sessionList: result.sessions as SessionMeta[] })
    }
  },

  recordAgentStarted: (sessionId) => {
    markRun(sessionId,'running');recordAssistantActivity(sessionId,{phase:'working'})
    if (get().activeSessionId === sessionId) set({ isRunning:true })
  },

  recordAgentDone: ({sessionId,text,usage,stats,aborted}) => {
    markRun(sessionId,'terminal');recordAssistantActivity(sessionId,{phase:aborted?'stopped':'completed'})
    if (get().activeSessionId === sessionId) {
      set(s => {
        const session=s.activeSession
        // An aborted/preflight terminal may omit usage and any readable
        // assistant content. Do not add NaN costs or a blank chat bubble.
        const body = text || s.currentAssistantText
        const hasContent = !!body || !!s.currentSegments.length || !!s.currentToolCalls.length
        const prompt = usage?.promptTokens ?? 0
        const completion = usage?.completionTokens ?? 0
        const cost = usage?.cost ?? 0
        const telemetry = stats ?? s.currentStats
        const bubble: ChatMessage = {
          id:'msg_' + hex(),type:'assistant',content:body,timestamp:Date.now(),
          toolCalls:s.currentToolCalls.length ? s.currentToolCalls : undefined,
          segments:s.currentSegments.length ? s.currentSegments : undefined,
          meta: { model:session?.model, tokensPerSecond:telemetry?.isLocal && telemetry.throughputSource ? telemetry.tokensPerSecond : null, throughputSource:telemetry?.isLocal ? telemetry.throughputSource : undefined, completionTokens:completion },
        }
        return {
          ...(session ? { activeSession: { ...session,
            messages:hasContent ? [...session.messages,bubble] : session.messages,
            tokenCount:session.tokenCount+prompt+completion,estimatedCost:session.estimatedCost+cost,updatedAt:Date.now(),
          } } : {}),
          isRunning:false,currentAssistantText:'',currentThinkingText:'',currentToolCalls:[],currentSegments:[],
          currentUsage:null,currentStats:stats??s.currentStats,currentIteration:0,
          pendingApproval:null,pendingAsk:null,pendingPlan:null,
        }
      })
    }
    void get().loadSessions().catch(()=>{})
  },

  recordAgentError: (sessionId,error) => {
    const terminal = markRun(sessionId,'terminal',error)
    recordAssistantActivity(sessionId,{phase:'error'})
    if (get().activeSessionId !== sessionId) { void get().loadSessions().catch(()=>{}); return }
    const generation = selectionGeneration
    const s=get()
    const recent = lastUser(s.activeSession?.messages ?? [])
    const bubble = buildRunError(error,s.lastUserPrompt ?? recent?.content,s.lastUserImages.length ? s.lastUserImages : recent?.images)
    set({ ...(s.activeSession ? {activeSession:{...s.activeSession,messages:[...s.activeSession.messages,bubble]}} : {}),
      isRunning:false,currentAssistantText:'',currentThinkingText:'',currentToolCalls:[],currentSegments:[],
      currentUsage:null,currentIteration:0,pendingApproval:null,pendingAsk:null,pendingPlan:null,
    })
    // Native agent turns are journaled before effects. On a terminal error,
    // reload committed tool/partial assistant turns only if the same view/run
    // still owns the response. Preserve the one error/retry affordance.
    void (async()=>{
      try {
        const r=await window.electron.session.get(sessionId)
        if (!r.ok || !r.session || generation!==selectionGeneration || selectionPending || get().activeSessionId!==sessionId || runEpoch(sessionId)!==terminal) return
        // Mock/legacy implementations without stable persisted IDs may not
        // contain the optimistic user message; never erase it in that case.
        if (!r.messages?.some((m:any)=>typeof m.message_id==='number')) return
        const persisted=convertPersistedMessages(r.messages)
        const source=lastUser(persisted)
        const err=buildRunError(error,bubble.retryPrompt ?? source?.content,bubble.retryImages?.length ? bubble.retryImages : source?.images)
        set({activeSession:toSessionFromMeta(r.session as SessionMeta,[...persisted,err])})
      } catch { /* immediate error remains visible */ }
      finally { void get().loadSessions().catch(()=>{}) }
    })()
  },

  createSession: async (opts) => {
    const generation=beginSelection(null)
    set({loading:true})
    try {
      if (!opts.title && opts.mode === 'browser') opts = { ...opts, title: 'Browser' }
      if (!opts.title && opts.mode === 'creator') opts = { ...opts, title: 'Local Creator' }
      const result = await window.electron.session.create(opts)
      if (!result.ok || !result.session) return null
      const newSession = toSessionFromMeta(result.session as SessionMeta, [])
      if (generation!==selectionGeneration) { void get().loadSessions().catch(()=>{}); return null }
      const newConfig = { ...get().appConfig, lastProvider: opts.provider, lastModel: opts.model, lastCwd: opts.mode==='chat'||opts.mode==='browser'?get().appConfig.lastCwd:opts.cwd }
      await window.electron.config.save(newConfig)
      if (generation!==selectionGeneration) { void get().loadSessions().catch(()=>{}); return null }
      set({
        activeSession:newSession,activeSessionId:newSession.id,appConfig:newConfig,browserView:newSession.mode==='browser',activeBrowserTabId:null,
        isRunning:false,currentAssistantText:'',currentThinkingText:'',currentToolCalls:[],currentSegments:[],currentUsage:null,lastPromptTokens:null,currentStats:null,currentIteration:0,
        pendingApproval:null,pendingAsk:null,pendingPlan:null,currentTasks:[],lastUserPrompt:null,lastUserImages:[],
      })
      await get().loadSessions()
      return generation===selectionGeneration && get().activeSessionId===newSession.id ? newSession.id : null
    } finally {
      endSelection(generation)
      if (generation===selectionGeneration) set({loading:false})
    }
  },

  switchSession: async (sessionId: string) => {
    const generation=beginSelection(sessionId)
    const ownsSelection=()=>generation===selectionGeneration
    set({loading:true})
    try {
      let epoch=runEpoch(sessionId)
      let result=await window.electron.session.get(sessionId)
      if (!ownsSelection()) return false
      // A background run can persist or finish while history is being read.
      // Refresh that result before binding the view (bounded; terminal/prompt
      // event reconciliation below is still authoritative).
      for (let retry=0; epoch!==runEpoch(sessionId) && retry<2; retry++) {
        epoch=runEpoch(sessionId)
        result=await window.electron.session.get(sessionId)
        if (!ownsSelection()) return false
      }
      if (!result.ok || !result.session) return false
      const meta=result.session as SessionMeta
      const messages=convertPersistedMessages(result.messages || [])
      const recent=lastUser(messages)
      const state=runEpochs.get(sessionId)
      if (state?.phase==='terminal' && state.error) messages.push(buildRunError(state.error,recent?.content,recent?.images))
      const old=get()
      const targetTabs=old.browserTabs.filter(t=>t.sessionId===sessionId)
      const keepLive=old.activeSessionId===sessionId && old.isRunning && state?.phase!=='terminal'
      set({
        activeSession:toSessionFromMeta(meta,messages),activeSessionId:sessionId,browserView:meta.mode==='browser',
        activeBrowserTabId:targetTabs.some(t=>t.id===old.activeBrowserTabId)?old.activeBrowserTabId:(targetTabs[0]?.id??null),
        isRunning:state?.phase==='running'||state?.phase==='starting',
        ...(keepLive ? {} : {
          currentAssistantText:'',currentThinkingText:'',currentToolCalls:[],currentSegments:[],currentUsage:null,currentStats:null,currentIteration:0,
          pendingApproval:null,pendingMCPApproval:null,pendingAsk:null,pendingPlan:null,lastPromptTokens:0,currentTasks:[],
        }),
        lastUserPrompt:recent?.content??null,lastUserImages:recent?.images??[],
      })
      // A stale status reply must not resurrect a finished run or a prompt
      // already answered/cleared on a different selection.
      const queryEpoch=runEpoch(sessionId)
      try {
        const r=await window.electron.agent.isRunning(sessionId)
        if (!ownsSelection() || get().activeSessionId!==sessionId) return false
        if (queryEpoch===runEpoch(sessionId) && runEpochs.get(sessionId)?.phase!=='terminal') {
          if(r.running){const observed=useAssistantActivityStore.getState().bySession[sessionId];if(r.pendingApproval||r.pendingAsk||!observed)recordAssistantActivity(sessionId,{phase:r.pendingApproval?'approval':r.pendingAsk?'question':'working'})}
          set({
            isRunning:!!r.running,
            pendingApproval:r.running&&r.pendingApproval?{sessionId,call:r.pendingApproval.call as PendingApproval['call']}:null,
            pendingAsk:r.running&&r.pendingAsk?{sessionId,askId:r.pendingAsk.askId,question:r.pendingAsk.question,options:r.pendingAsk.options}:null,
          })
        }
      } catch {
        // If status failed, retain the best event-derived state. A terminal
        // or newly started event is newer than this query.
      }
      // If termination arrived during the run probe, the earlier history
      // read may predate committed partial/final turns. Re-read once before
      // unlocking the composer; guard against newer navigation/run events.
      const terminal = runEpochs.get(sessionId)
      if (ownsSelection() && terminal?.phase==='terminal' && terminal.version!==epoch) {
        try {
          const refreshed=await window.electron.session.get(sessionId)
          if (!ownsSelection() || get().activeSessionId!==sessionId) return false
          if (runEpoch(sessionId)===terminal.version && refreshed.ok && refreshed.session && refreshed.messages?.some((m:any)=>typeof m.message_id==='number')) {
            const committed=convertPersistedMessages(refreshed.messages)
            const user=lastUser(committed)
            if (terminal.error) committed.push(buildRunError(terminal.error,user?.content,user?.images))
            set({activeSession:toSessionFromMeta(refreshed.session as SessionMeta,committed)})
          }
        } catch { /* keep the visible terminal bubble/error */ }
      }
      return ownsSelection() && get().activeSessionId===sessionId
    } catch { return false }
    finally {
      endSelection(generation)
      if (ownsSelection()) set({loading:false})
    }
  },

  deleteSession: async (sessionId: string) => {
    let result:{ok:boolean;error?:string}
    try { result=await window.electron.session.delete(sessionId) }
    catch(err){ result={ok:false,error:String(err)} }
    if (!result.ok) { set({sessionActionError: 'Could not delete the conversation. Stop any active run, then try again.'+(result.error?' '+result.error:'')});return }
    set({sessionActionError:null})
    void removeComposer(sessionId)
    runEpochs.delete(sessionId)
    if (selectionPending?.target===sessionId) {
      endSelection(selectionPending.generation);selectionGeneration++;set({loading:false})
    }
    set((s) => {
      // Close the deleted session's browser tabs (unmounts its webviews).
      const tabs = s.browserTabs.filter((t) => t.sessionId !== sessionId)
      const activeTabGone = s.activeBrowserTabId !== null && !tabs.some((t) => t.id === s.activeBrowserTabId)
      return {
        sessionList: s.sessionList.filter(x => x.id !== sessionId),
        activeSessionId: s.activeSessionId === sessionId ? null : s.activeSessionId,
        activeSession: s.activeSessionId === sessionId ? null : s.activeSession,
        browserTabs: tabs,
        ...(activeTabGone ? { activeBrowserTabId: null } : {}),
        // Deleting the active session drops any run it had with it.
        ...(s.activeSessionId === sessionId ? { isRunning: false } : {}),
      }
    })
  },

  updateSessionCwd: async (sessionId: string, cwd: string) => {
    let result:{ok:boolean;error?:string}
    try { result=await window.electron.session.setCwd(sessionId,cwd) }
    catch(err){ result={ok:false,error:String(err)} }
    if (!result.ok) { set({sessionActionError:'Could not change the project. Stop the active run and choose a valid project folder.'+(result.error?' '+result.error:'')});return }
    set({sessionActionError:null})
    set((s) => ({
      activeSession: s.activeSession && s.activeSession.id === sessionId ? { ...s.activeSession, cwd } : s.activeSession,
    }))
    await get().loadSessions()
  },

  updateSessionModel: async (sessionId: string, provider: string, model: string) => {
    if (get().modelSwitching || (get().activeSessionId === sessionId && get().isRunning)) return false
    set({ modelSwitching: true })
    try {
      const result = await window.electron.session.updateModel(sessionId, provider, model)
      if (!result.ok) return false
      set((s) => s.activeSession?.id === sessionId ? {
        activeSession: { ...s.activeSession, provider, model },
        currentStats: null, lastPromptTokens: null,
      } : {})
      if (get().activeSessionId === sessionId) {
        const newConfig={...get().appConfig,lastProvider:provider,lastModel:model}
        try { const saved=await window.electron.config.save(newConfig);if(saved.ok)set({appConfig:newConfig}) } catch { /* session selection is already saved */ }
      }
      try { await get().loadSessions() } catch { /* refresh next time */ }
      return true
    } finally { set({modelSwitching:false}) }
  },

  setActiveSessionMode: async (mode: 'code' | 'chat') => {
    const id = get().activeSession?.id
    if (!id || get().activeSession?.mode === 'creator') return
    if (get().isRunning) { set({sessionActionError:'Could not change session mode. Stop the active run or choose a project folder before enabling Agent.'});return }
    if (mode === 'code' && get().activeSession?.mode !== 'code') {
      const cwd = await get().pickDirectory()
      if (!cwd || get().activeSessionId !== id) return
      let chosen:{ok:boolean;error?:string}
      try { chosen=await window.electron.session.setCwd(id,cwd) } catch(err) { chosen={ok:false,error:String(err)} }
      if (!chosen.ok) { set({sessionActionError:'Could not select project.'+(chosen.error?' '+chosen.error:'')});return }
      set(s => ({ activeSession: s.activeSession?.id === id ? { ...s.activeSession, cwd } : s.activeSession }))
    }
    if (get().activeSessionId !== id) return
    let result:{ok:boolean;error?:string}
    try { result=await window.electron.session.updateMode(id,mode) }
    catch(err){ result={ok:false,error:String(err)} }
    if(!result.ok){set({sessionActionError:'Could not change session mode. Stop the active run or choose a project folder before enabling Agent.'+(result.error?' '+result.error:'')});return}
    set({sessionActionError:null})
    set((s) => ({
      activeSession: s.activeSession && s.activeSession.id === id ? { ...s.activeSession, mode } : s.activeSession,
    }))
    await get().loadSessions()
  },

  renameSession: async (sessionId: string, title: string) => {
    const trimmed = title.trim()
    if (!trimmed) return
    await window.electron.session.updateTitle(sessionId, trimmed)
    set((s) => ({
      activeSession: s.activeSession && s.activeSession.id === sessionId ? { ...s.activeSession, title: trimmed } : s.activeSession,
    }))
    await get().loadSessions()
  },

  sendMessage: async (message: string, images?: ImageAttachment[], expectedSessionId?: string, skipAutoCompact = false) => {
    const initial = get()
    const origin = expectedSessionId ?? initial.activeSessionId
    const originSelection=selectionGeneration
    const ownsOrigin=()=>originSelection===selectionGeneration&&!selectionPending&&get().activeSessionId===origin
    if (selectionPending || !origin || initial.activeSessionId !== origin || !initial.activeSession || initial.isRunning || initial.modelSwitching) return false
    const addError = (sessionId: string, error: string, optimisticId?: string, preserveRun=false) => {
      set((s) => {
        if (s.activeSessionId !== sessionId || !s.activeSession) return {}
        const messages = s.activeSession.messages.filter(m => m.id !== optimisticId)
        return { activeSession: { ...s.activeSession, messages: [...messages, {
          id: 'msg_' + hex(), type: 'error', content: error, timestamp: Date.now(), errorKind: classifyAgentError(error),
        }] }, ...(preserveRun?{}:{isRunning:false,currentAssistantText:'',currentThinkingText:'',currentSegments:[],currentToolCalls:[]}) }
      })
    }
    // Local commands are still bound to the originating session. Do not fall
    // through to sending when an async command changed which session is open.
    try {
      if (message.startsWith('/') && await get().dispatchSlashCommand(message)) return true
    } catch (err) { addError(origin, String(err)); return false }
    if (!ownsOrigin()) return false

    const cfg = initial.appConfig
    const ctx = initial.currentStats?.contextWindow ?? 0
    const used = initial.lastPromptTokens ?? 0
    const threshold = cfg.autoCompactThreshold ?? 0.85
    let sendId = origin
    if (!skipAutoCompact && !initial.activeSession.privateWorkspace && !requestsConnectedAccount(message) && !initial.emailOpen && !initial.calendarOpen && cfg.autoCompactEnabled !== false && ctx > 0 && used > 0 && used / ctx >= threshold) {
      set({ isRunning: true })
      try {
        const r = await window.electron.sessionOps.compact(origin, 6)
        if (!ownsOrigin()) return false
        if (!r.ok || !r.newSessionId) {
          addError(origin, 'Could not compact this conversation. Your unsent message is saved; retry after compacting manually.')
          return false
        }
        await get().loadSessions()
        if (!ownsOrigin()) return false
        // A compact operation may now retain the same session ID. Refresh
        // committed messages before sending, and never recur through compaction.
        sendId = r.newSessionId
        if (!await get().switchSession(sendId) || selectionPending || get().activeSessionId !== sendId) return false
        set((s) => s.activeSession ? { activeSession: { ...s.activeSession, messages: [...s.activeSession.messages, {
          id: 'msg_' + hex(), type: 'assistant', content: '*Older context was compacted; continuing this conversation.*', timestamp: Date.now(),
        }] }, isRunning: false } : {})
      } catch (err) {
        addError(origin, 'Could not compact the conversation: ' + String(err))
        return false
      }
    }

    const selected = get()
    const activeSession = selected.activeSession
    if (selectionPending || !activeSession || selected.activeSessionId !== sendId || selected.isRunning || selected.modelSwitching) return false
    const hasImages = !!images?.length
    const userMsg: ChatMessage = {
      id: 'msg_' + hex(), type: 'user', content: message, timestamp: Date.now(), ...(hasImages ? { images } : {}),
    }
    // Capture the active surface and browser tab BEFORE asynchronous sends.
    const activeSurfaces: string[] = []
    if (selected.browserView || activeSession.mode === 'browser') activeSurfaces.push('browser')
    if (selected.documentsOpen) activeSurfaces.push('documents')
    if (selected.emailOpen) activeSurfaces.push('email')
    if (selected.calendarOpen) activeSurfaces.push('calendar')
    if (selected.activeDrawer === 'notes') activeSurfaces.push('notes')
    const payload = { sessionId: sendId, message, activeSurfaces, browserTabId: selected.activeBrowserTabId ?? undefined,
      ...(hasImages ? { images: images!.map(img => ({ id: img.id, dataUrl: img.dataUrl, mediaType: img.mediaType, name: img.name })) } : {}),
    }

    const sendEpoch=markRun(sendId,'starting');recordAssistantActivity(sendId,{phase:'starting'})
    set((s) => ({ activeSession: s.activeSession?.id === sendId ? { ...s.activeSession, messages: [...s.activeSession.messages, userMsg] } : s.activeSession,
      isRunning: true, currentAssistantText: '', currentThinkingText: '', currentToolCalls: [], currentSegments: [],
      currentUsage: null, currentStats: null, lastPromptTokens: null, currentIteration: 0, lastUserPrompt: message, lastUserImages: images ?? [],
    }))
    try {
      const result = await window.electron.agent.send(payload) as { ok: boolean; started?: boolean; error?: string }
      if (result.started === false || (!result.ok && !result.started)) {
        const newer=runEpoch(sendId)!==sendEpoch
        if (!newer) {markRun(sendId,'terminal');recordAssistantActivity(sendId,{phase:'error'})}
        addError(sendId, result.error || 'The provider did not accept this message. Your draft was kept.', userMsg.id,newer)
        return false
      }
      // A started run error is already presented by the terminal event.
      // The prompt was persisted, so do not resurrect it as a fresh draft.
      if ((activeSession.title === 'Untitled' || !activeSession.title) && !activeSession.messages.length) {
        const newTitle = message.trim() ? message.split('\n')[0].slice(0, 60) : hasImages ? `Image (${images!.length})` : 'Untitled'
        try {
          await window.electron.session.updateTitle(sendId, newTitle)
          set((s) => ({
            activeSession: s.activeSession?.id === sendId ? { ...s.activeSession, title: newTitle } : s.activeSession,
            sessionList: s.sessionList.map(m => m.id === sendId ? { ...m, title: newTitle } : m),
          }))
        } catch { /* persisted conversation is still usable */ }
      }
      return true
    } catch (error) {
      // IPC rejection may be ambiguous: never automatically resubmit. Recover
      // the outbox and display a warning so the user can inspect history.
      const state=runEpochs.get(sendId)
      const newer=runEpoch(sendId)!==sendEpoch
      if (!newer) {markRun(sendId,'terminal');recordAssistantActivity(sendId,{phase:'error'})}
      // If main already acknowledged persistence through Started, avoid
      // restoring an already persisted prompt on an IPC transport failure.
      if (newer && state?.phase==='running') return true
      addError(sendId, 'Could not confirm delivery. Your draft was kept; check history before retrying. ' + String(error), userMsg.id,newer)
      return false
    }
  },

  abortCurrent: async () => {
    const { activeSessionId } = get()
    if (!activeSessionId) return
    // Don't optimistically flip isRunning here. The agent loop has to finish
    // its current iteration before it sees the abort signal, after which it
    // emits agent:done with `aborted: true`. If we cleared the flag now, the
    // user could fire off a new sendMessage during the gap and main.ts would
    // reject it with "A run is already in progress" — confusing UX. Letting
    // onDone be the single source of truth keeps the UI honest.
    const result=await window.electron.agent.abort(activeSessionId)
    if(result?.ok&&runEpochs.get(activeSessionId)?.phase!=='terminal')recordAssistantActivity(activeSessionId,{phase:'stopping'})
  },

  respondToApproval: async (decision) => {
    const { pendingApproval } = get()
    if (!pendingApproval) return
    const result=await window.electron.agent.approvalResponse(pendingApproval.sessionId, pendingApproval.call.id, decision)
    const current=get().pendingApproval
    if (result.ok && current?.sessionId===pendingApproval.sessionId && current.call.id===pendingApproval.call.id) {
      markRun(current.sessionId,'running');recordAssistantActivity(current.sessionId,{phase:'working'});set({pendingApproval:null})
    }
  },

  respondToMCPApproval: (decision: boolean) => {
    const { pendingMCPApproval } = get()
    if (!pendingMCPApproval) return
    window.electron.mcp.approvalResponse(pendingMCPApproval.token, decision)
    set({ pendingMCPApproval: null })
  },

  respondToAsk: async (reply: string) => {
    const { pendingAsk } = get()
    if (!pendingAsk) return
    const result=await window.electron.agent.askUserResponse(pendingAsk.sessionId, pendingAsk.askId, reply)
    const current=get().pendingAsk
    if (result.ok && current?.sessionId===pendingAsk.sessionId && current.askId===pendingAsk.askId) {
      markRun(current.sessionId,'running');recordAssistantActivity(current.sessionId,{phase:'working'});set({pendingAsk:null})
    }
  },

  dismissPlan: () => set({ pendingPlan: null }),

  // Cross-session data actions
  loadSkills: async () => {
    const res = await window.electron.skills.list()
    if (res.ok && res.skills) set({ skills: res.skills })
  },

  loadHooks: async () => {
    const res = await window.electron.hooks.list()
    if (res.ok && res.hooks) set({ hooks: res.hooks })
  },

  saveHooks: async (hooks: HookRecord[]) => {
    await window.electron.hooks.saveGlobal(hooks)
    set({ hooks })
  },

  loadCheckpoints: async (sessionId: string) => {
    const res = await window.electron.checkpoints.list(sessionId)
    if (res.ok && res.checkpoints && get().activeSessionId===sessionId) set({ checkpoints: res.checkpoints })
  },

  saveCheckpoint: async (sessionId: string, label?: string) => {
    const res = await window.electron.checkpoints.save(sessionId, label)
    if (res.ok) {
      await get().loadCheckpoints(sessionId)
      return res.id ?? null
    }
    return null
  },

  restoreCheckpoint: async (checkpointId: number) => {
    const generation=selectionGeneration
    const res = await window.electron.checkpoints.restore(checkpointId)
    if (!res.ok || !res.session_id || generation!==selectionGeneration || selectionPending) return false
    // Main rewrote the session's history to the checkpoint (auto-saving a
    // 'pre-restore' checkpoint first); switchSession reloads it from the DB.
    if (await get().switchSession(res.session_id)) {await get().loadCheckpoints(res.session_id);return true}
    return false
  },

  deleteCheckpoint: async (checkpointId: number) => {
    const result=await window.electron.checkpoints.delete(checkpointId)
    if(!result.ok)return false
    set((s) => ({ checkpoints: s.checkpoints.filter(c => c.id !== checkpointId) }))
    return true
  },

  loadBgAgents: async () => {
    const res = await window.electron.bgAgents.list()
    if (res.ok && res.agents) set({ bgAgentList: res.agents })
  },

  createBgAgent: async (opts) => {
    const res = await window.electron.bgAgents.create(opts)
    if (!res.ok) return null
    await get().loadBgAgents()
    return res.id ?? null
  },

  deleteBgAgent: async (id: string) => {
    const r=await window.electron.bgAgents.delete(id)
    if(r.ok)set((s) => ({ bgAgentList: s.bgAgentList.filter(a => a.id !== id) }))
    return r.ok
  },

  loadCronTasks: async () => {
    const res = await window.electron.cron.list()
    if (res.ok && res.tasks) set({ cronTasks: res.tasks })
  },

  createCronTask: async (opts) => {
    const res = await window.electron.cron.create(opts)
    if (!res.ok) return null
    await get().loadCronTasks()
    return res.id ?? null
  },

  updateCronTask: async (id: string, patch: Partial<ScheduledTaskRecord>) => {
    const result=await window.electron.cron.update(id, patch)
    if(!result.ok)return false
    await get().loadCronTasks()
    return true
  },

  deleteCronTask: async (id: string) => {
    await window.electron.cron.delete(id)
    set((s) => ({ cronTasks: s.cronTasks.filter(t => t.id !== id) }))
  },

  dispatchSlashCommand: async (raw: string): Promise<boolean> => {
    const { activeSession, activeSessionId } = get()
    if (!activeSession || !activeSessionId) return false
    const trimmed = raw.trim()
    if (!trimmed.startsWith('/')) return false
    const spaceIdx = trimmed.indexOf(' ')
    const cmd = (spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx)).toLowerCase()
    const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim()

    const pushSystemMessage = (content: string, type: 'assistant' | 'error' = 'assistant') => {
      const msg: ChatMessage = { id: 'msg_' + hex(), type, content, timestamp: Date.now() }
      set((s) => ({
        activeSession: s.activeSession
          ? { ...s.activeSession, messages: [...s.activeSession.messages, msg] }
          : null,
      }))
    }

    const pushUserEcho = (content: string) => {
      const msg: ChatMessage = { id: 'msg_' + hex(), type: 'user', content, timestamp: Date.now() }
      set((s) => ({
        activeSession: s.activeSession
          ? { ...s.activeSession, messages: [...s.activeSession.messages, msg] }
          : null,
      }))
    }

    switch (cmd) {
      case 'diff': {
        pushUserEcho(trimmed)
        const r = await window.electron.git.diff(activeSession.cwd, rest === 'staged')
        pushSystemMessage(r.ok ? `\`\`\`diff\n${r.diff || '(no diff)'}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'status': {
        pushUserEcho(trimmed)
        const r = await window.electron.git.status(activeSession.cwd)
        pushSystemMessage(r.ok ? `\`\`\`\n${r.status || '(clean)'}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'log': {
        pushUserEcho(trimmed)
        const limit = parseInt(rest, 10)
        const r = await window.electron.git.log(activeSession.cwd, Number.isFinite(limit) ? limit : 20)
        pushSystemMessage(r.ok ? `\`\`\`\n${r.log || '(no commits)'}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'commit': {
        pushUserEcho(trimmed)
        if (!rest) { pushSystemMessage('Usage: `/commit <message>`', 'error'); return true }
        const r = await window.electron.git.commit(activeSession.cwd, rest, true)
        pushSystemMessage(r.ok ? `\`\`\`\n${r.result}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'push': {
        pushUserEcho(trimmed)
        const r = await window.electron.git.push(activeSession.cwd)
        pushSystemMessage(r.ok ? `\`\`\`\n${r.result}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'undo': {
        pushUserEcho(trimmed)
        const r = await window.electron.git.undo(activeSession.cwd)
        pushSystemMessage(r.ok ? `\`\`\`\n${r.result}\n\`\`\`` : `Error: ${r.error}`, r.ok ? 'assistant' : 'error')
        return true
      }
      case 'cost': {
        pushUserEcho(trimmed)
        const s = activeSession
        const costStr = s.estimatedCost > 0 ? `$${s.estimatedCost.toFixed(4)}` : '$0.0000'
        pushSystemMessage(`**Session cost** — ${s.tokenCount.toLocaleString()} tokens · ${costStr}`)
        return true
      }
      case 'compact': {
        pushUserEcho(trimmed)
        const keep = parseInt(rest, 10)
        await get().compactSession(Number.isFinite(keep) ? keep : undefined)
        return true
      }
      case 'checkpoint': {
        pushUserEcho(trimmed)
        const id = await get().saveCheckpoint(activeSessionId, rest || undefined)
        pushSystemMessage(id !== null ? `✅ Checkpoint saved (#${id})${rest ? ` — ${rest}` : ''}` : 'Failed to save checkpoint', id !== null ? 'assistant' : 'error')
        return true
      }
      case 'checkpoints': {
        get().setDrawer('checkpoints')
        void get().loadCheckpoints(activeSessionId)
        return true
      }
      case 'skills': {
        pushUserEcho(trimmed)
        const active = get().appConfig.activeSkillIds
        const list = get().skills
        if (active.length === 0) {
          pushSystemMessage(`${list.length} skills available. Enable them in Settings → Skills.`)
        } else {
          const names = active.map(id => list.find(s => s.id === id)?.name ?? id).join(', ')
          pushSystemMessage(`**Active skills:** ${names}`)
        }
        return true
      }
      case 'think': {
        pushUserEcho(trimmed)
        const eff = (rest || 'medium') as ReasoningEffort
        const allowed: ReasoningEffort[] = ['off', 'low', 'medium', 'high', 'max']
        if (!allowed.includes(eff)) { pushSystemMessage(`Usage: /think <off|low|medium|high|max>`, 'error'); return true }
        await get().setReasoningEffort(eff)
        pushSystemMessage(`Reasoning effort set to **${eff}**.`)
        return true
      }
      case 'memory': {
        pushUserEcho(trimmed)
        const share=/^share\s+(\d+)$/.exec(rest)
        if(share){
          const r=await window.electron.memory.shareGlobal(activeSessionId,Number(share[1]))
          pushSystemMessage(r.ok?'Copied the selected global memory into this assistant or project. It may now be sent to this chat’s selected model.':r.error||'Memory could not be shared',r.ok?'assistant':'error')
          return true
        }
        // Global memories are visible here only to the user, and are never
        // added to model context without the explicit share command.
        const global=/^global(?:\s+(.*))?$/.exec(rest)
        const r=global?await window.electron.memory.recall(global[1]||'',undefined,null,50):await window.electron.memory.session(activeSessionId,rest)
        const mems=r.ok?(r.memories||[]):[]
        const heading=global?'Global memories (not automatically shared). Use /memory share ID to copy one into this chat’s scope.':'Memories in this assistant / project / chat only. Use /memory global to inspect unshared global memories.'
        pushSystemMessage(heading+'\n\n'+(mems.length?mems.map(m=>`- #${m.id} **[${m.type}]** ${m.key}: ${m.content}`).join('\n'):'No matching memories.'))
        return true
      }
      case 'bg': case 'background': {
        get().setDrawer('bg-agents')
        void get().loadBgAgents()
        return true
      }
      case 'cron': case 'schedule': {
        set({ scheduleDraft: rest || null })
        get().setDrawer('cron')
        void get().loadCronTasks()
        return true
      }
      case 'cookbook': case 'models': {
        window.dispatchEvent(new CustomEvent('cmx:local-model-studio',{detail:'discover'}))
        return true
      }
      case 'notes': case 'tasks': case 'todo': {
        get().setDrawer('notes')
        return true
      }
      case 'context': case 'cockpit': {
        get().setDrawer('cockpit')
        return true
      }
      case 'local': case 'offline': {
        get().goLocal()
        return true
      }
      case 'browser': {
        get().setBrowserView(true)
        return true
      }
      case 'compare': case 'vs': case 'council': {
        get().openCompare()
        return true
      }
      case 'research': case 'deep': {
        get().openResearch()
        return true
      }
      case 'docs': case 'documents': {
        get().openDocuments()
        return true
      }
      case 'email': case 'mail': {
        get().openEmail()
        return true
      }
      case 'calendar': case 'cal': {
        get().openCalendar()
        return true
      }
      case 'settings': case 'config': {
        get().openSettings()
        return true
      }
      case 'init': {
        // Scaffold a CODEMAXXING.md by handing the agent a precise, self-
        // contained instruction. We don't echo `/init` itself — we send the
        // expanded prompt as if the user typed it, so the agent's reply
        // reads naturally in the transcript.
        const initPrompt =
          'Please create a CODEMAXXING.md file at the repo root for this project. ' +
          'First read package.json, README (if any), and the top-level directory layout to derive accurate content — do not invent. ' +
          'The file should be a concise project brief (under ~200 lines) covering: one-paragraph overview, stack (languages/frameworks/key libs/package manager), directory layout (only the parts that matter), commands (exact invocations for install/dev/build/test/lint/typecheck), architectural notes & conventions, gotchas, and any project-specific rules. ' +
          'Use markdown with ## section headings. ' +
          'If CODEMAXXING.md already exists, propose targeted edits via edit_file rather than overwriting. ' +
          'Do NOT create a CLAUDE.md or AGENTS.md — this app is CODEMAXXING.'
        await get().sendMessage(initPrompt)
        return true
      }
      case 'help': {
        pushUserEcho(trimmed)
        pushSystemMessage(
          [
            '**Slash commands**',
            '- `/init` — scaffold a CODEMAXXING.md project-rules file',
            '- `/diff [staged]` · `/status` · `/log [n]` — inspect git',
            '- `/commit <msg>` · `/push` · `/undo` — git actions (auto-stages for commit)',
            '- `/cost` — current session cost',
            '- `/compact [keep]` — summarize old history into a fresh session',
            '- `/checkpoint [label]` — save chat snapshot · `/checkpoints` — conversation details',
            '- `/skills` — show active · `/think <level>` — reasoning effort',
            '- `/memory [query]` — stats or search',
            '- `/bg` · `/cron` — scheduled workspace · `/cookbook` — Local Models discovery · `/settings` — settings',
            '- `/compare` — run one prompt across multiple models side-by-side',
            '- `/council` — best-of-N: several models answer, one synthesizes the best',
            '- `/research` — deep web research → a cited report',
            '- `/notes` — quick notes & tasks drawer',
            '- `/context` — conversation context and snapshots',
            '- `/local` — switch this session to a local model ($0, offline)',
            '- `/browser` — open the built-in browser (the agent can drive it)',
            '- `/docs` — AI-assisted documents editor',
            '- `/email` · `/calendar` — inbox & schedule (configure in-panel)',
          ].join('\n'),
        )
        return true
      }
      default:
        return false
    }
  },

  compactSession: async (keepRecent = 6) => {
    const {activeSessionId}=get()
    const generation=selectionGeneration
    const current=()=>generation===selectionGeneration&&!selectionPending&&get().activeSessionId===activeSessionId
    if (!activeSessionId||!current()) return false
    const r=await window.electron.sessionOps.compact(activeSessionId,keepRecent)
    if (!current()) return false
    if(!r.ok||!r.newSessionId){set({sessionActionError:r.error||'Could not compact the conversation.'});return false}
    await get().loadSessions()
    if (!current()) return false
    return await get().switchSession(r.newSessionId)
  },

  compactAndRetry: async (prompt: string, keepRecent = 6, images?: ImageAttachment[]) => {
    const {activeSessionId}=get()
    const generation=selectionGeneration
    const current=()=>generation===selectionGeneration&&!selectionPending&&get().activeSessionId===activeSessionId
    if (!activeSessionId||!current()) return false
    try {
      const r=await window.electron.sessionOps.compact(activeSessionId,keepRecent)
      if (!r.ok||!r.newSessionId||!current()) return false
      await get().loadSessions()
      if (!current()) return false
      if (!await get().switchSession(r.newSessionId) || selectionPending || get().activeSessionId!==r.newSessionId) return false
      return await get().sendMessage(prompt,images,r.newSessionId,true)
    } catch { return false }
  },

  pickDirectory: async () => {
    const result = await window.electron.project.pickDirectory()
    if (!result.ok || !result.path) return null
    await get().setLastCwd(result.path)
    return result.path
  },

  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  openCompare: (draft) => set({ compareOpen: true, compareDraft: draft?.trim() ? draft : null }),
  closeCompare: () => set({ compareOpen: false, compareDraft: null }),
  openResearch: (draft) => set({ researchOpen: true, researchDraft: draft?.trim() ? draft : null }),
  closeResearch: () => set({ researchOpen: false, researchDraft: null }),
  // Full-page surfaces (browser / documents / email / calendar / notes) are
  // mutually exclusive — opening one closes the others so ⌘K can switch
  // between them without leaving a stale surface "underneath".
  openDocuments: () => set({ documentsOpen: true, emailOpen: false, calendarOpen: false, browserView: false, activeDrawer: null }),
  closeDocuments: () => set({ documentsOpen: false }),
  openEmail: () => set({ emailOpen: true, documentsOpen: false, calendarOpen: false, browserView: false, activeDrawer: null }),
  closeEmail: () => set({ emailOpen: false }),
  openCalendar: () => set({ calendarOpen: true, documentsOpen: false, emailOpen: false, browserView: false, activeDrawer: null }),
  closeCalendar: () => set({ calendarOpen: false }),
  togglePreview: () => set((s) => ({ previewOpen: !s.previewOpen })),
  setPreviewOpen: (open: boolean) => set({ previewOpen: open }),
  openPreview: (url: string) => set({ previewOpen: true, previewUrl: url }),
  setPreviewTab: (tab) => set({ previewTab: tab }),
  openBrowserPanel: () => set((s) => openBrowserState(s)),
  toggleBrowserView: () => set((s) => (s.browserView ? { browserView: false } : openBrowserState(s))),
  setBrowserView: (open: boolean) => set((s) => (open ? openBrowserState(s) : { browserView: false })),
  exitBrowser: async () => {
    set({ browserView: false })
    const s = get()
    // A browser-type session keeps the takeover up (its mode drives the view),
    // so leaving means switching to another session. Prefer the most recent
    // non-browser one; otherwise drop to the empty state.
    if (s.activeSession?.mode === 'browser') {
      const next = s.sessionList.find((m) => m.id !== s.activeSessionId && m.mode !== 'browser')
      if (next) await get().switchSession(next.id)
      else { selectionGeneration++;selectionPending=null;set({activeSessionId:null,activeSession:null,isRunning:false,loading:false,pendingApproval:null,pendingAsk:null,pendingPlan:null}) }
    }
  },
  addBrowserTab: (url) => set((s) => {
    const key = s.activeSessionId ?? 'transient'
    const t: BrowserTabState = { id: 'tab_' + Math.random().toString(36).slice(2, 9), url: url ?? '', title: url ? '' : 'New tab', loading: !!url, sessionId: key }
    return { browserTabs: [...s.browserTabs, t], activeBrowserTabId: t.id }
  }),
  closeBrowserTab: (id) => set((s) => {
    const closing = s.browserTabs.find((t) => t.id === id)
    const tabs = s.browserTabs.filter((t) => t.id !== id)
    let active = s.activeBrowserTabId
    if (active === id && closing) {
      // Pick the neighbor within the SAME session's tab list.
      const siblings = s.browserTabs.filter((t) => t.sessionId === closing.sessionId)
      const idx = siblings.findIndex((t) => t.id === id)
      const remaining = siblings.filter((t) => t.id !== id)
      active = remaining.length ? remaining[Math.max(0, idx - 1)].id : null
    }
    return { browserTabs: tabs, activeBrowserTabId: active }
  }),
  setActiveBrowserTab: (id) => set({ activeBrowserTabId: id }),
  updateBrowserTab: (id, patch) => set((s) => ({ browserTabs: s.browserTabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
  toggleFilesPanel: () => set((s) => ({ filesPanelOpen: !s.filesPanelOpen })),
  setFilesPanelOpen: (open: boolean) => set({ filesPanelOpen: open }),
  setDrawer: (drawer) => set(drawer === 'notes' || drawer === 'assistants' || drawer === 'cron' || drawer === 'bg-agents' || drawer === 'claude' || drawer === 'copilot'
    ? { activeDrawer: drawer, documentsOpen: false, emailOpen: false, calendarOpen: false, browserView: false }
    : { activeDrawer: drawer }),
  setCommandPaletteOpen: (open: boolean) => set({ commandPaletteOpen: open }),
}))

/**
 * Heuristic-classify an agent error string into recovery categories. The
 * provider error messages aren't standardized — Anthropic, OpenAI Responses
 * API, OpenRouter, LM Studio, Ollama all phrase the same conditions
 * differently — so we match against substrings for each known shape.
 *
 * Categories drive the in-chat error renderer's recovery actions:
 *   context_overflow → offer "Compact & retry" (forks session with summary)
 *   rate_limit       → offer "Retry in 30s" (auto-retry after backoff)
 *   network          → offer "Retry"
 *   auth             → no retry; point user at Settings → Providers
 *   generic          → no retry; just show the message
 */
export function classifyAgentError(error: string): NonNullable<ChatMessage['errorKind']> {
  const lower = error.toLowerCase()
  if (lower.startsWith("this model isn't available with your ")) return 'model_unavailable'
  if (
    lower.includes('context_length_exceeded') ||
    /(?:context (?:window|length|limit)|model context).{0,80}(?:exceed|too (?:large|long)|overflow|not fit|insufficient)|(?:exceed|too (?:large|long)|overflow|not fit|insufficient).{0,80}(?:context (?:window|length|limit)|model context)/i.test(error) ||
    lower.includes('input is too long') ||
    lower.includes('too many tokens') ||
    lower.includes('prompt is too long') ||
    /tokens?.*\b(exceed|over|too)/i.test(error)
  ) return 'context_overflow'
  if (
    lower.includes('rate limit') ||
    lower.includes('rate-limit') ||
    lower.includes('429') ||
    lower.includes('too many requests') ||
    lower.includes('quota')
  ) return 'rate_limit'
  if (
    lower.includes('unauthor') ||
    lower.includes('authentication rejected') ||
    lower.includes('no credentials configured') ||
    lower.includes('invalid api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('expired token') ||
    lower.includes('access token') ||
    lower.includes('401')
  ) return 'auth'
  if (
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('failed to fetch') ||
    lower.includes('network')
  ) return 'network'
  // Strict-server schema errors. Some self-hosted OpenAI-compat servers
  // (older llama.cpp, llamafile, vLLM forks) reject input messages that
  // include `tool_calls`, `role: 'tool'`, or multi-part content with
  // 5xx + a generic-sounding "Expected 'content' to be a string or an
  // array" message — even when content was fine and tool_calls is the
  // real problem. The recovery is the same as context_overflow:
  // compact-and-retry, which forks the session with a clean prose
  // summary and drops the structured tool-call history.
  if (
    /content.*string.*array|expected.*content/i.test(error) ||
    /(invalid|unexpected).*(tool_calls|role)/i.test(error) ||
    /tool_calls.*not.*supported/i.test(error)
  ) return 'unsupported_history'
  return 'generic'
}
