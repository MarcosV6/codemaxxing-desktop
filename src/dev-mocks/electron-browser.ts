// Browser-only mock of window.electron for running the renderer in a plain
// browser (vite dev server without Electron). Installed from main.tsx only when
// window.electron is missing — has no effect in the real Electron app.

import type { SessionPermission } from '../types/browserControl'
import { PUBLIC_PLUGIN_CATALOG } from '../types/pluginCatalog'
import { BASALT_DEFAULTS, BASALT_ENDPOINT } from '../types/basalt'
import { BUILTIN_THEMES } from '../utils/builtinThemes'

const noop = () => () => {}
const ok = (extra: Record<string, unknown> = {}) => Promise.resolve({ ok: true, ...extra })


const MOCK_PROVIDERS = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'Access 200+ models with one API key — most popular aggregator',
    methods: ['oauth', 'api-key'],
    baseUrl: 'https://openrouter.ai/api/v1',
    consoleUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    description: 'Claude API key for app chats; Claude Pro/Max through the official Claude Code client',
    methods: ['api-key'],
    baseUrl: 'https://api.anthropic.com',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'ChatGPT plan or OpenAI API key (demonstration)',
    methods: ['oauth', 'api-key'],
    baseUrl: 'https://api.openai.com/v1',
    consoleUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'qwen',
    name: 'Qwen (DashScope)',
    description: 'Alibaba Qwen models — Qwen CLI compatible',
    methods: ['cached-token', 'api-key'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    consoleUrl: 'https://dashscope.console.aliyun.com/apiKey',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    description: 'Gemini 2.0 Flash, Pro',
    methods: ['api-key'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    consoleUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    description: 'Use your subscription in the official Copilot CLI workspace',
    methods: [],
    baseUrl: '',
    workspaceOnly: true,
  },
  {
    id: 'ollama',
    name: 'Ollama (local)',
    description: 'Run models locally — no API key needed',
    methods: ['none'],
    baseUrl: 'http://127.0.0.1:11434/v1',
    local: true,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (local)',
    description: 'Local OpenAI-compatible server',
    methods: ['none'],
    baseUrl: 'http://127.0.0.1:1234/v1',
    local: true,
  },
  {
    id: 'basalt', name: 'Basalt', description: 'Local Basalt runtime — automatic discovery', methods: ['none'], baseUrl: BASALT_ENDPOINT, local: true,
  },
  {
    id: 'custom',
    name: 'Custom / OpenAI-compatible',
    description: 'Any OpenAI-compatible endpoint',
    methods: ['api-key'],
    baseUrl: '',
  },
]

const MOCK_DETECTED: Array<{provider:string;method:string;description:string}> = []

// ── Mock agent event bus + streaming demo session ───────────────────────────
// Lets the browser preview exercise the REAL ChatArea/Virtuoso streaming path
// (scroll-follow, footer growth, tool-block expansion) without Electron.
type AgentListener = (payload: any) => void
const agentBus: Record<string, Set<AgentListener>> = {}
const onAgentEvent = (channel: string) => (cb: AgentListener) => {
  ;(agentBus[channel] ??= new Set()).add(cb)
  return () => { agentBus[channel]?.delete(cb) }
}
const emitAgent = (channel: string, payload: any) => {
  agentBus[channel]?.forEach((cb) => { try { cb(payload) } catch { /* listener error */ } })
}

const demoNow = Date.now()
const DEMO_META = {
  id: 'demo',
  title: 'Streaming demo',
  cwd: '/Users/you/project',
  provider: 'lmstudio',
  model: 'demo-model-7b',
  created_at: new Date(demoNow - 86_400_000).toISOString(),
  updated_at: new Date(demoNow).toISOString(),
  message_count: 8,
  prompt_tokens: 1200,
  completion_tokens: 800,
  estimated_cost: 0,
  mode: 'code' as const,
}
const mockSessions = new Map<string, any>([[DEMO_META.id, DEMO_META]])
const mockSessionPermissions=new Map<string,{cwd:string;mode:SessionPermission}>()
const mockAssistantProfiles = new Map<string, any>()
const mockScheduledTasks = new Map<string, any>()
const mockScheduledRuns = new Map<string, any[]>()
const mockCronListeners = new Set<(event:{taskId:string;backgroundAgentId:string})=>void>()
const emitMockCron=(id:string)=>mockCronListeners.forEach(cb=>cb({taskId:id,backgroundAgentId:''}))
const mockId = () => 'mock_' + Math.random().toString(36).slice(2, 10)

const CODE_BLOCK = '```ts\nexport function greet(name: string) {\n  return `hello ${name}`\n}\n```'
const PARA = 'This is seeded history so the conversation is taller than the viewport — the scroller needs real overflow before follow/snap behavior can be exercised meaningfully. '
const DEMO_HISTORY: any[] = [
  { role: 'user', content: 'walk me through this repo' },
  { role: 'assistant', content: PARA.repeat(4) },
  { role: 'user', content: 'now show me a code sample' },
  { role: 'assistant', content: `Sure — here is one:\n\n${CODE_BLOCK}\n\n${PARA.repeat(2)}` },
  { role: 'user', content: 'longer please' },
  { role: 'assistant', content: `${PARA.repeat(3)}\n\n${CODE_BLOCK}\n\n${PARA.repeat(3)}` },
  { role: 'user', content: 'one more' },
  { role: 'assistant', content: PARA.repeat(5) },
]

// Scripted stream: thinking → text bursts (variable size) → tool call that
// expands from running→done with a tall result → more text → second tool →
// closing text → done. Mirrors the height-churn profile of a real agent run.
let demoTimer: ReturnType<typeof setInterval> | null = null
let demoSessionId:string|null=null
function startDemoStream(sessionId: string) {
  if (demoTimer) return
  demoSessionId=sessionId
  emitAgent('started',{sessionId})
  const assistant=!!mockSessions.get(sessionId)?.assistant_id
  const firstTool=assistant?'web_search':'read_file',secondTool=assistant?'web_fetch':'edit_file'
  let tick = 0
  let fullText = ''
  const text = (delta: string) => { fullText += delta; emitAgent('text', { sessionId, delta }) }
  const WORDS = 'streaming tokens into the live footer to exercise scroll-follow under realistic conditions — '
  demoTimer = setInterval(() => {
    tick++
    if (tick === 1) emitAgent('iteration', { sessionId, iteration: 1 })
    else if (tick <= 8) emitAgent('thinking', { sessionId, delta: 'considering the layout problem… '.repeat(tick % 3 ? 1 : 2) })
    else if (tick === 9) text(assistant?'Let me pull together a few ideas for tomorrow.\n\n':'Alright — let me look at the files.\n\n')
    else if (tick === 14) emitAgent('toolCall', { sessionId, call: { id: 't1', name: firstTool, args: assistant?{query:'Synthetic fixture'}:{ path: 'src/App.tsx' }, status: 'running' } })
    else if (tick === 20) emitAgent('toolCall', { sessionId, call: { id: 't1', name: firstTool, args: assistant?{query:'Synthetic fixture'}:{ path: 'src/App.tsx' }, status: 'done', result: assistant?'Synthetic search result':Array.from({ length: 12 }, (_, i) => `line ${i + 1} of the file content`).join('\n') } })
    else if (tick <= 34) text(tick % 5 === 0 ? `\n\nParagraph break at tick ${tick}.\n\n` : WORDS.slice(0, 20 + (tick * 7) % 40))
    else if (tick === 35) emitAgent('toolCall', { sessionId, call: { id: 't2', name: secondTool, args: assistant?{url:'https://example.invalid'}:{ path: 'src/components/Hero.tsx' }, status: 'running' } })
    else if (tick === 42) emitAgent('toolCall', { sessionId, call: { id: 't2', name: secondTool, args: assistant?{url:'https://example.invalid'}:{ path: 'src/components/Hero.tsx' }, status: 'done', result: assistant?'Synthetic page read':'Applied 3 edits', diff: assistant?undefined:Array.from({ length: 10 }, (_, i) => (i % 2 ? `+ new line ${i}` : `- old line ${i}`)).join('\n') } })
    else if (tick <= 66) text(tick % 6 === 0 ? `\n\nMore content (tick ${tick}).\n\n` : WORDS.slice(0, 16 + (tick * 11) % 48))
    else {
      stopDemoStream(sessionId, fullText)
    }
  }, 110)
}
function stopDemoStream(sessionId: string, fullText: string) {
  if (demoTimer) { clearInterval(demoTimer); demoTimer = null };demoSessionId=null
  emitAgent('done', { sessionId, text: fullText, usage: { promptTokens: 900, completionTokens: 320, cost: 0 }, stats: { tokensPerSecond: 48.6, contextWindow: 32000, isLocal: true } })
}

export function installBrowserMock(): void {
  if (typeof window === 'undefined') return
  if ((window as any).electron) return

  ;(window as any).electron = {
    basalt:{setup:async()=>({supported:false,executable:null,models:[],settings:BASALT_DEFAULTS}),status:async()=>null,
      pick:async()=>({ok:false}),save:async()=>({ok:false}),start:async()=>({ok:false}),stop:async()=>({ok:false}),unload:async()=>({ok:false})},
    openFile: () => ok(),
    openDirectory: () => Promise.resolve(null),
    openExternal: async (url: string) => {
      window.open(url, '_blank')
    },
    showItemInFolder: () => ok(),
    clipboard: {
      writeText: (text: string) => navigator.clipboard.writeText(text).then(() => true).catch(() => false),
      readText: () => navigator.clipboard.readText().catch(() => ''),
    },
    window: { minimize: () => ok(), maximize: () => ok(), close: () => ok() },
    app: {
      getVersion: () => Promise.resolve('0.0.0-browser'),
      getPlatform: () => Promise.resolve('browser'),
      getPath: () => Promise.resolve('/'),
      getHomeDir: () => Promise.resolve('/Users/you'),
    },

    claudeTerminal: {
      start: ()=>Promise.resolve({ok:false,error:'Claude Code requires the installed desktop app.'}),
      install: ()=>Promise.resolve({ok:false,error:'Claude Code installation requires the installed desktop app.'}),
      write: ()=>Promise.resolve({ok:false}), resize: ()=>Promise.resolve({ok:false}), stop: ()=>Promise.resolve({ok:false}),
      onData: noop, onExit: noop, onClosed: noop,
    },
    copilotTerminal: {
      start: ()=>Promise.resolve({ok:false,error:'GitHub Copilot requires the installed desktop app.'}),
      install: ()=>Promise.resolve({ok:false,error:'GitHub Copilot installation requires the installed desktop app.'}),
      write: ()=>Promise.resolve({ok:false}), resize: ()=>Promise.resolve({ok:false}), stop: ()=>Promise.resolve({ok:false}),
      onData: noop, onExit: noop, onClosed: noop,
    },
    session: {
      create: (opts: { cwd: string; provider: string; model: string; title?: string; mode?: 'code' | 'chat' | 'browser' | 'creator' }) => {
        const id = 'mock_' + Math.random().toString(36).slice(2, 8)
        const meta = { ...DEMO_META, id, title: opts.title ?? null, cwd: opts.cwd, provider: opts.provider, model: opts.model, mode: opts.mode ?? 'code', message_count: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
        mockSessions.set(id, meta)
        return ok({ session: meta })
      },
      list: () => ok({ sessions: [...mockSessions.values()] }),
      search: (query: string) => ok({sessions:[...mockSessions.values()].filter(s=>[s.title,s.model,s.cwd,s.id===DEMO_META.id?JSON.stringify(DEMO_HISTORY):''].join(' ').toLowerCase().includes(query.toLowerCase()))}),
      get: (id: string) => ok({ session: mockSessions.get(id) ?? null, messages: id === DEMO_META.id ? DEMO_HISTORY : [] }),
      delete: (id: string) => { mockSessions.delete(id); mockSessionPermissions.delete(id); return ok() },
      updateTitle: (id: string, title: string) => { const m = mockSessions.get(id); if (m) m.title = title; return ok() },
      updateModel: (id: string, provider: string, model: string) => { const m = mockSessions.get(id); if (m) { m.provider = provider; m.model = model } return ok() },
      updateMode: (id: string, mode: 'code' | 'chat') => { const m = mockSessions.get(id); if (m) m.mode = mode; mockSessionPermissions.delete(id); return ok() },
      setCwd: (id:string,cwd:string) => {const m=mockSessions.get(id);if(m)m.cwd=cwd;mockSessionPermissions.delete(id);return ok()},
    },
    cookbook: {
      profile: () => ok({ profile: { platform: 'browser', arch: 'x64', totalRamGb: 16, vramBudgetGb: 8, unifiedMemory: false }, recommendations: [] }),
      ollama: () => ok({ installed: false, running: false, models: [] }),
      pull: () => ok({ code: 0 }),
      cancelPull: () => ok(),
      onPullProgress: () => () => {},
    },
    compare: {
      run: (opts: { entries?: Array<{ provider: string; model: string }> }) =>
        ok({ results: (opts?.entries ?? []).map((e) => ({ provider: e.provider, model: e.model, ok: true, text: `(mock) ${e.model} would answer here.`, latencyMs: 820, promptTokens: 24, completionTokens: 48 })) }),
    },
    council: {
      run: async (opts: { entries?: Array<{ provider: string; model: string }> }) => {
        await new Promise((r) => setTimeout(r, 700))
        const candidates = (opts?.entries ?? []).map((e, i) => ({ provider: e.provider, model: e.model, ok: true, text: `(${e.model}) Candidate ${i + 1}: a concise take on the question, with one detail the others miss.`, latencyMs: 800 + i * 220, promptTokens: 24, completionTokens: 110 + i * 30 }))
        const chair = opts?.entries?.[0] ?? { provider: 'mock', model: 'mock' }
        return ok({
          candidates,
          verdict: {
            provider: chair.provider,
            model: chair.model,
            text: '## Verdict\nThe synthesized best answer, combining every candidate\'s strengths into one clear, complete response.\n\n## Notes\n' + candidates.map((c) => `- **${c.model}**: solid reasoning, minor gaps.`).join('\n'),
          },
        })
      },
      onProgress: (cb: (p: { stage: string }) => void) => {
        setTimeout(() => cb({ stage: 'Consulting models…' }), 60)
        setTimeout(() => cb({ stage: 'Chair is weighing the answers…' }), 420)
        return () => {}
      },
    },
    research: {
      run: (opts: { query?: string }) =>
        ok({ report: `# Research: ${opts?.query ?? ''}\n\nA synthesized, cited report would appear here in the desktop app.\n\n## Sources\n1. https://example.com` }),
      onProgress: () => () => {},
    },
    notes: {
      get: () => ok({
        notes: [{ id: 'n1', text: 'A sample note so the workspace shows content.', createdAt: Date.now() }],
        tasks: [{ id: 't1', text: 'try the assistant', done: false, createdAt: Date.now() }, { id: 't2', text: 'ship it', done: true, createdAt: Date.now() }],
      }),
      addNote: () => ok({ note: null }),
      deleteNote: () => ok(),
      addTask: () => ok({ task: null }),
      toggleTask: () => ok(),
      deleteTask: () => ok(),
      onChanged: () => () => { /* noop in browser */ },
    },
    plugins: {list: () => ok({plugins:PUBLIC_PLUGIN_CATALOG.map(x=>({...x,enabled:false}))}),set: (id:string,enabled:boolean) => ok({plugins:PUBLIC_PLUGIN_CATALOG.map(x=>({...x,enabled:x.id===id&&enabled}))})},
    google: {
      status: () => ok({ connected: false, email: null, hasClient: false, emailConnected: false, calendarConnected: false, secureStorage: true }),
      importClient: () => ok({canceled:true}),
      forgetClient: () => ok(),
      connect: () => ok({ email: 'mock@gmail.com' }),
      disconnect: () => ok(),
      onChanged: () => () => {},
    },
    documents: {
      list: () => ok({ documents: [
        { id: 'doc1', title: 'Welcome', content: '# Welcome\n\nThis is a demo document so the editor shows content in the browser preview.', updatedAt: Date.now() },
        { id: 'doc2', title: 'Ideas', content: '- first idea\n- second idea', updatedAt: Date.now() - 8.64e7 },
      ] }),
      save: (doc: { id?: string; title: string; content: string }) => ok({ doc: { id: doc.id || 'mock', title: doc.title, content: doc.content, updatedAt: Date.now() } }),
      delete: () => ok(),
      assist: (opts: { content?: string }) => ok({ content: opts?.content ?? '' }),
      export: () => ok({ path: '/mock/Documents/export.md' }),
      setActive: () => { /* noop in browser */ },
      onChanged: () => () => { /* noop in browser */ },
    },
    email: {
      getAccount: () => ok({ account: { email: 'you@example.com', imapHost: 'imap.example.com', imapPort: 993, smtpHost: 'smtp.example.com', smtpPort: 465, passwordSet: true, authType:'google' as const } }),
      saveAccount: () => ok(),
      list: () => ok({ messages: [
        { uid: 2, from: 'alex@team.com', fromName: 'Alex', subject: 'Re: the build', date: Date.now() - 3.6e6, seen: false, snippet:'Looks great. Can we confirm the build today?' },
        { uid: 1, from: 'newsletter@dev.to', fromName: 'DEV', subject: 'Weekly digest', date: Date.now() - 8.6e7, seen: true, snippet:'A few ideas and reads for the week.' },
      ] }),
      get: (uid: number | string) => ok({ message: { uid, from: 'alex@team.com', to: 'you@example.com', subject: 'Re: the build', date: Date.now() - 3.6e6, text: 'Looks great — can you ship the arm64 build today?' } }),
      send: () => ok(),
      setActive: () => { /* noop in browser */ },
    },
    calendar: {
      getAccount: () => ok({ account: { url: 'https://caldav.example.com', username: 'you@example.com', passwordSet: true, authType:'google' as const } }),
      saveAccount: () => ok(),
      add: () => ok(),
      events: () => ok({ events: [
        { summary: 'Standup', start: Date.now() + 3.6e6, end: Date.now() + 5.4e6, location: '', calendar: 'Work' },
        { summary: 'Design review', start: Date.now() + 9e7, end: Date.now() + 9.4e7, location: 'Zoom', calendar: 'Work' },
      ] }),
      setEvents: () => { /* noop in browser */ },
      onChanged: () => () => { /* noop in browser */ },
    },
    preview: {
      check: async (url: string) => ({ ok: true, url }),
      // Browser-only: register the callback and expose window.__firePreviewOpen(url)
      // so the agent→renderer open path can be exercised in the dev preview.
      onOpen: (cb: (url: string) => void) => {
        const w = window as unknown as { __previewOpenCbs?: Array<(u: string) => void>; __firePreviewOpen?: (u: string) => void }
        const arr = (w.__previewOpenCbs ??= [])
        arr.push(cb)
        w.__firePreviewOpen = (u: string) => arr.forEach((f) => f(u))
        return () => { const i = arr.indexOf(cb); if (i >= 0) arr.splice(i, 1) }
      },
    },

    // No <webview> in a plain browser — these are inert mocks so the UI boots.
    browser: {
      onCommand: () => () => {},
      onOpen: (cb: (data: { sessionId: string | null }) => void) => {
        const w = window as unknown as { __fireBrowserOpen?: (sessionId?: string) => void }
        w.__fireBrowserOpen = (sessionId?: string) => cb({ sessionId: sessionId ?? null })
        return () => {}
      },
      sendResult: () => {},
      ready: () => {},
      closed: () => {},
    },

    agent: {
      getSessionPermission: (id:string) => {const grant=mockSessionPermissions.get(id);return ok({mode:grant&&grant.cwd===mockSessions.get(id)?.cwd?grant.mode:'ask'})},
      setSessionPermission: (id: string, mode: SessionPermission) => {const s=mockSessions.get(id);if(!s||mode==='browser-auto'&&s.mode!=='browser'||mode==='trusted'&&!['creator','code','browser'].includes(s.mode))return Promise.resolve({ok:false,error:'Select an eligible session.'});if(mode!=='ask')mockSessionPermissions.set(id,{cwd:s.cwd,mode});else mockSessionPermissions.delete(id);return ok({mode})},
      send: (opts: { sessionId?: string }) => {
        if (opts?.sessionId) startDemoStream(opts.sessionId)
        return ok()
      },
      abort: (sessionId?: string) => { stopDemoStream(sessionId ?? DEMO_META.id, '(aborted)'); return ok() },
      isRunning: (sessionId:string) => ok({ running: demoSessionId===sessionId }),
      approvalResponse: () => ok(),
      askUserResponse: () => ok(),
      onStarted: onAgentEvent('started'),
      onText: onAgentEvent('text'),
      onThinking: onAgentEvent('thinking'),
      onIteration: onAgentEvent('iteration'),
      onToolCall: onAgentEvent('toolCall'),
      onTasks: noop,
      onApprovalRequest: noop,
      onAskUser: noop,
      onPlanExit: noop,
      onUsage: onAgentEvent('usage'),
      onStats: onAgentEvent('stats'),
      onDone: onAgentEvent('done'),
      onError: onAgentEvent('error'),
    },

    updates: { onAvailable: noop },
    // Never simulate real desktop access in a browser preview.
    deskdive: {
      configuration: () => Promise.resolve({ ok: true, path: null }),
      forget: () => ok(),
      pick: () => Promise.resolve({ ok: false, error: 'DeskDive requires the installed desktop app.' }),
      models: () => Promise.resolve({ ok: false, error: 'Desktop control is unavailable in a browser preview.' }),
      run: () => Promise.resolve({ ok: false, error: 'Desktop control requires Electron.' }),
      approve: () => Promise.resolve({ ok: false }), stop: () => ok(), onEvent: noop,
    },
    mcp: { approvalResponse: () => {}, onStatus: noop, onApprovalRequest: noop },

    auth: {
      list: () => ok({ credentials: [] }),
      save: () => ok(),
      delete: () => ok(),
      providers: () => ok({ providers: MOCK_PROVIDERS }),
      detect: () => ok({ detected: MOCK_DETECTED }),
      apiKey: () => ok({ credential: null }),
      openrouterOAuth: () => ok({ credential: null }),
      anthropicOAuth: () => Promise.resolve({ok:false,error:'Use the official Claude Code client.'}),
      copilotCodeStatus: () => Promise.resolve({ok:false,error:'GitHub Copilot requires the installed desktop app.'}),
      claudeCodeStatus: () => Promise.resolve({ok:false,error:'Claude Code requires the installed desktop app.'}),
      openClaudeCode: () => Promise.resolve({ok:false,error:'Claude Code requires the installed desktop app.'}),
      openaiOAuth: () => ok({ credential: null }),
      chatgptAccounts: () => ok({ accounts: [] }),
      anthropicSetupToken: () => ok({ credential: null }),
      copilotDeviceFlow: () => ok({ credential: null }),
      importCodex: () => ok({ credential: null }),
      importQwen: () => ok({ credential: null }),
      onStatus: noop,
    },

    // Real local-provider probes — even in browser dev mode, hit LM Studio /
    // Ollama directly so the New Session model dropdown actually populates.
    // Both servers ship with permissive CORS so cross-origin fetch works from
    // localhost:5173. Anything else (including all hosted providers) returns
    // empty since we have no API key path in the browser shim.
    llm: {
      listModels: async (providerId: string) => {
        try {
          if (providerId === 'basalt') return {ok:false,error:'Basalt runtime discovery requires the desktop app.'}
          if (providerId === 'lmstudio') {
            try {
              const r = await fetch('http://127.0.0.1:1234/v1/models', { signal: AbortSignal.timeout(3000) })
              if (r.ok) { const j = await r.json(); return { ok: true, models: (j.data || []).map((m: any) => ({ id: m.id, name: m.id })) } }
            } catch { /* browser CORS blocks localhost in the preview — fall back to samples */ }
            return { ok: true, models: [{ id: 'qwen2.5-coder-32b-instruct', name: 'qwen2.5-coder-32b-instruct' }, { id: 'llama-3.2-3b-instruct', name: 'llama-3.2-3b-instruct' }] }
          }
          if (providerId === 'ollama') {
            try {
              const r = await fetch('http://127.0.0.1:11434/v1/models', { signal: AbortSignal.timeout(3000) })
              if (r.ok) { const j = await r.json(); return { ok: true, models: (j.data || []).map((m: any) => ({ id: m.id, name: m.id })) } }
            } catch { /* preview CORS — fall back to samples */ }
            return { ok: true, models: [{ id: 'llama3.2:latest', name: 'llama3.2:latest' }] }
          }
        } catch (e: any) {
          return { ok: false, error: String(e?.message ?? e) }
        }
        return { ok: true, models: [] }
      },
      testConnection: () => ok(),
    },
    ollama: {
      isRunning: async () => {
        try {
          const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) })
          return r.ok
        } catch { return false }
      },
      listModels: async () => {
        try {
          const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(3000) })
          if (!r.ok) return { ok: false, error: `Ollama returned ${r.status}` }
          const j = await r.json()
          return { ok: true, models: (j.models || []).map((m: any) => ({ name: m.name, size: m.size })) }
        } catch (e: any) {
          return { ok: false, error: String(e?.message ?? e) }
        }
      },
    },

    config: {
      get: () =>
        ok({
          config: {
            theme: 'codemaxxing',
            autoApprove: false,
            approvalMode: 'suggest' as const,
            reasoningEffort: 'off' as const,
            activeSkillIds: [],
            lastCwd: null,
            lastProvider: null,
            lastModel: null,
            // Seed a small budget so the status-bar spend dial is exercised in
            // the browser preview (real config persists via config.save).
            costBudget: 1,
          },
        }),
      save: () => ok(),
    },

    themes: { list: () => ok({ themes: BUILTIN_THEMES }) },

    // Browser-mode stub. Real remote-access lives entirely in main.ts so
    // there's no point implementing it here — we just satisfy the shape so
    // SettingsModal renders without crashing and shows "Remote: off".
    remote: {
      status: () => Promise.resolve({ ok: true, enabled: false, running: false, port: 7843, devices: [], addresses: ['http://127.0.0.1:7843'] }),
      setEnabled: () => Promise.resolve({ ok: false, error: 'Remote access requires the desktop app' }),
      setPort: () => Promise.resolve({ ok: false, error: 'Remote access requires the desktop app' }),
      beginPairing: () => Promise.resolve({ ok: false, error: 'Remote access requires the desktop app' }),
      cancelPairing: () => Promise.resolve({ ok: true }),
      revokeDevice: () => Promise.resolve({ ok: false, error: 'Remote access requires the desktop app' }),
      onDevicesChanged: () => () => { /* no-op in browser */ },
    },

    project: {
      pickDirectory: () => ok({ path: undefined, name: undefined }),
      defaultCwd: () => Promise.resolve('/Users/you'),
    },

    files: {
      search: () => ok({ files: [] }),
      tree: () => ok({ entries: [] }),
      read: () => ok({ binary: false, content: '', ext: '', size: 0, truncated: false, mtime: 0 }),
      write: () => ok({ mtime: Date.now(), size: 0 }),
      getPathForFile: () => '',
    },

    run: { start: () => ok(), stop: () => ok(), onStarted: noop, onOutput: noop, onExit: noop },

    memory: {
      session: () => ok({memories:[]}),
      shareGlobal: () => ok({id:1}),
      list: () => ok({ memories: [] }),
      recall: () => ok({ memories: [] }),
      remember: () => ok({ id: 0 }),
      forget: () => ok(),
      stats: () => ok({ stats: { total: 0, byType: {} } }),
    },

    hooks: {
      list: () => ok({ hooks: [] }),
      saveGlobal: () => ok(),
    },

    git: {
      summary: () => ok({ summary: { isRepo: false } }),
      status: () => ok({ status: '(clean)' }),
      diff: () => ok({ diff: '(no diff)' }),
      log: () => ok({ log: '(no history)' }),
      commit: () => ok({ result: 'Mock: no changes' }),
      push: () => ok({ result: 'Mock: no push in browser' }),
      undo: () => ok({ result: 'Mock: no undo in browser' }),
    },

    skills: {
      list: () => ok({ skills: [] }),
      search: () => ok({ skills: [] }),
    },

    checkpoints: {
      save: () => ok({ id: 0 }),
      list: () => ok({ checkpoints: [] }),
      restore: () => ok({ session_id: 'mock', messages: [] }),
      delete: () => ok(),
    },

    bgAgents: {
      list: () => ok({ agents: [] }),
      get: () => ok({ agent: null }),
      create: () => ok({ id: 'mock' }),
      delete: () => ok(),
      onText: noop, onToolCall: noop, onUpdate: noop,
    },

    assistants: {
      list: () => ok({profiles: [...mockAssistantProfiles.values()]}),
      save: (input: any) => {
        const p={...input,id:input.id||mockId()};mockAssistantProfiles.set(p.id,p)
        return ok({profile:p})
      },
      delete: (id:string) => {mockAssistantProfiles.delete(id);return ok()},
      open: (id:string,fresh=false) => {
        const p=mockAssistantProfiles.get(id);if(!p)return Promise.resolve({ok:false,error:'Assistant not found.'})
        const prior=!fresh&&[...mockSessions.values()].reverse().find(s=>s.assistant_id===id)
        if(prior)return ok({session:prior})
        const meta={...DEMO_META,id:mockId(),title:p.name,mode:'chat',assistant_id:id,assistant_name:p.name,provider:p.provider,model:p.model,message_count:0,created_at:new Date().toISOString(),updated_at:new Date().toISOString()}
        mockSessions.set(meta.id,meta);return ok({session:meta})
      },
    },
    cron: {
      cancelQueued: () => ok(),
      stop: (id:string,runId:string) => {
        const t=mockScheduledTasks.get(id)
        const run=mockScheduledRuns.get(id)?.find(r=>r.id===runId)
        if(!t||!run||t.active_run_id!==runId||run.status!=='running')return Promise.resolve({ok:false,error:'This run has already changed.'})
        run.status='cancelled';run.finished_at=new Date().toISOString();run.error='Stopped by user.';run.result=null
        t.last_status='cancelled';t.active_run_id=null;emitMockCron(id)
        return ok()
      },
      history: (id:string) => ok({runs: mockScheduledRuns.get(id)||[]}),
      run: (id:string) => {
        const t=mockScheduledTasks.get(id);if(!t)return Promise.resolve({ok:false,error:'Task not found.'})
        const started_at=new Date().toISOString()
        const run={id:mockId(),task_id:id,trigger_key:'manual',status:'running',started_at,finished_at:null as string|null,result:null as string|null,error:null as string|null}
        mockScheduledRuns.set(id,[run,...(mockScheduledRuns.get(id)||[])])
        t.last_run=started_at;t.last_status='running';t.active_run_id=run.id;emitMockCron(id)
        setTimeout(()=>{if(run.status!=='running')return;run.status='ok';run.finished_at=new Date().toISOString();run.result='(Demo) Scheduled report preview. No real model was run.';t.last_status='ok';t.active_run_id=null;emitMockCron(id)},1800)
        return ok()
      },
      list: () => ok({tasks:[...mockScheduledTasks.values()]}),
      create: (opts:any) => {
        const id=mockId(),now=new Date().toISOString()
        mockScheduledTasks.set(id,{...opts,id,enabled:1,last_run:null,last_status:null,created_at:now,updated_at:now})
        return ok({id})
      },
      update: (id:string,patch:any) => {const t=mockScheduledTasks.get(id);if(t)Object.assign(t,patch);return ok()},
      delete: (id:string) => {mockScheduledTasks.delete(id);mockScheduledRuns.delete(id);return ok()},
      onFired: (cb:(event:{taskId:string;backgroundAgentId:string})=>void) => {mockCronListeners.add(cb);return()=>{mockCronListeners.delete(cb)}},
    },

    subagent: {
      run: () => ok({ result: { role: 'custom', text: '(mock)', iterations: 0, promptTokens: 0, completionTokens: 0, aborted: false } }),
      onText: noop, onToolCall: noop,
    },

    sessionOps: {
      compact: () => ok({ newSessionId: 'mock', messageCount: 0 }),
    },

    on: () => () => {},
  }

  console.info('[dev] Installed browser mock for window.electron')
}
