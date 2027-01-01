import { configDirectory, isolatedProfileRoot } from './profilePaths.js'
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, renameSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import { randomBytes, randomUUID, createHash } from 'crypto'
import { execSync } from 'child_process'
import { shell, safeStorage } from 'electron'
import { respondOAuthCallback } from './oauthCallbackPage.js'
import { CLAUDE_SUBSCRIPTION_NOTICE, isClaudeSubscriptionCredential, isLegacyQwenCredential, isLegacyOpenAICredential } from './oauthSession.js'
import { isKnownProviderBaseUrl, qwenKeyMatchesPlan } from './providerEndpoints.js'
import { COPILOT_WORKSPACE_NOTICE } from './copilotCode.js'
import { BASALT_ENDPOINT } from '../../src/types/basalt'

const CONFIG_DIR = configDirectory()
const AUTH_PATH = join(CONFIG_DIR, 'auth.json')

// ── Types ──
export interface AuthCredential {
  provider: string
  method: 'api-key' | 'oauth' | 'setup-token' | 'cached-token'
  apiKey: string
  baseUrl: string
  label?: string
  expiresAt?: string
  refreshToken?: string
  oauthExpires?: number
  oauthClientId?: string
  oauthSubject?: string
  oauthEmail?: string
  oauthIdToken?: string
  oauthScopes?: string[]
  createdAt: string
}

interface AuthFile {
  version: 1
  credentials: AuthCredential[]
  chatgptHostId?: string
  chatgptAccounts?: AuthCredential[]
}

export interface ProviderDef {
  id: string
  name: string
  methods: Array<'oauth' | 'api-key' | 'setup-token' | 'cached-token' | 'device-flow' | 'none'>
  baseUrl: string
  consoleUrl?: string
  description: string
  local?: boolean
  workspaceOnly?: boolean
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    methods: ['oauth', 'api-key'],
    baseUrl: 'https://openrouter.ai/api/v1',
    consoleUrl: 'https://openrouter.ai/keys',
    description: 'OpenRouter account or API key; model access depends on your workspace',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    methods: ['api-key'],
    baseUrl: 'https://api.anthropic.com',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Claude API key for app chats; Claude Pro/Max through the official Claude Code client',
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    methods: ['oauth', 'api-key'],
    baseUrl: 'https://api.openai.com/v1',
    consoleUrl: 'https://platform.openai.com/api-keys',
    description: 'ChatGPT subscription or separate OpenAI API key; models depend on your account',
  },
  {
    id: 'qwen',
    name: 'Qwen',
    methods: ['cached-token', 'api-key'],
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    consoleUrl: 'https://dashscope.console.aliyun.com/apiKey',
    description: 'Qwen API key or existing DashScope API key; Qwen account sign-in is separate',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    methods: ['api-key'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    consoleUrl: 'https://aistudio.google.com/apikey',
    description: 'Google AI Studio API key; discover current Gemini models',
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    methods: [],
    baseUrl: '',
    workspaceOnly: true,
    description: 'Use your GitHub subscription in the official Copilot CLI workspace',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    methods: ['none'],
    // 127.0.0.1, not localhost — Node prefers ::1 but Ollama binds IPv4-only.
    baseUrl: 'http://127.0.0.1:11434/v1',
    description: 'Local models via Ollama — auto-detected',
    local: true,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    methods: ['none'],
    // 127.0.0.1, not localhost — Node prefers ::1 but LM Studio binds IPv4-only.
    baseUrl: 'http://127.0.0.1:1234/v1',
    description: 'Local models via LM Studio — auto-detected',
    local: true,
  },
  {
    id: 'basalt',
    name: 'Basalt',
    methods: ['none'],
    baseUrl: BASALT_ENDPOINT,
    description: 'Local Basalt runtime — automatically discovers reported models',
    local: true,
  },
  {
    id: 'custom',
    name: 'Custom Provider',
    methods: ['api-key'],
    baseUrl: '',
    description: 'Any OpenAI-compatible API endpoint',
  },
]

// ── File store ──
function ensureDir() {
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
}

/** True when an OS-backed encrypted store is available. Linux basic_text is not secure. */
export function canEncrypt(): boolean {
  try { return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text') } catch { return false }
}

/** Encrypt a single secret string for at-rest connector storage. */
export function encryptSecret(plain: string): string { return encryptSecretStrict(plain) }

/** Fail closed for newly written connector credentials; never save plaintext. */
export function encryptSecretStrict(plain: string): string {
  if (!plain) return ''
  if (!canEncrypt()) throw new Error('Secure credential storage is unavailable. Enable your OS keychain or credential manager before connecting.')
  return 'enc:' + safeStorage.encryptString(plain).toString('base64')
}

/** Inverse of encryptSecret; transparently handles legacy unprefixed plaintext. */
export function decryptSecret(stored: string): string {
  if (!stored) return ''
  if (stored.startsWith('enc:')) {
    try { return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64')) } catch { return '' }
  }
  if (stored.startsWith('plain:')) return stored.slice(6)
  return stored
}

let sessionOnlyAuth: AuthFile | null = null
function read(): AuthFile {
  if (sessionOnlyAuth) return structuredClone(sessionOnlyAuth)
  ensureDir()
  if (!existsSync(AUTH_PATH)) return { version: 1, credentials: [] }
  try {
    const parsed = JSON.parse(readFileSync(AUTH_PATH, 'utf-8'))
    // v2: the whole credential blob is encrypted with safeStorage.
    if (parsed && typeof parsed.enc === 'string') {
      const json = safeStorage.decryptString(Buffer.from(parsed.enc, 'base64'))
      const data = JSON.parse(json)
      if (data && Array.isArray(data.credentials)) return { ...data, version: 1, credentials: data.credentials }
      return { version: 1, credentials: [] }
    }
    // v1: legacy plaintext — return it, and migrate to encrypted in place.
    if (parsed && Array.isArray(parsed.credentials)) {
      const creds = parsed.credentials as AuthCredential[]
      if (canEncrypt() || creds.some(c => c.apiKey || c.refreshToken || c.oauthIdToken)) {
        try {
          // Migrate in place; do not create an additional plaintext copy.
          write({ ...parsed, version: 1, credentials: creds })
        } catch { /* migration is best-effort */ }
      }
      return { ...parsed, version: 1, credentials: creds }
    }
  } catch { /* unreadable / decrypt failed → treat as empty */ }
  return { version: 1, credentials: [] }
}

function write(data: AuthFile) {
  ensureDir()
  const plaintext = JSON.stringify({ ...data, version: 1, credentials: data.credentials })
  let fileContent: string
  try {
    if (!canEncrypt()) throw new Error('Secure storage unavailable')
    fileContent = JSON.stringify({ version: 2, enc: safeStorage.encryptString(plaintext).toString('base64') }, null, 2)
    sessionOnlyAuth = null
  } catch {
    // Keep connections usable on systems without a keychain without writing
    // token material. Persist only non-secret local settings and host identity.
    sessionOnlyAuth = structuredClone(data)
    // A temporarily locked keychain is not a reason to destroy an existing
    // encrypted vault. Keep it intact; current connections remain volatile.
    try { if (existsSync(AUTH_PATH) && typeof JSON.parse(readFileSync(AUTH_PATH, 'utf8'))?.enc === 'string') return } catch { /* no usable encrypted vault */ }
    const publicData: AuthFile = { version: 1, chatgptHostId: data.chatgptHostId,
      credentials: data.credentials.filter(c => !c.apiKey && !c.refreshToken && !c.oauthIdToken && c.method === 'api-key') }
    fileContent = JSON.stringify(publicData, null, 2)
  }
  const tmp = AUTH_PATH + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, fileContent, { mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* best-effort */ }
  renameSync(tmp, AUTH_PATH)
  try { chmodSync(AUTH_PATH, 0o600) } catch { /* best-effort */ }
}

export function getCredentials(): AuthCredential[] {
  return read().credentials
}

export function getCredential(providerId: string): AuthCredential | undefined {
  return read().credentials.find(c => c.provider === providerId)
}

export function saveCredential(cred: AuthCredential): void {
  const data = read()
  const idx = data.credentials.findIndex(c => c.provider === cred.provider)
  if (idx >= 0) data.credentials[idx] = cred
  else data.credentials.push(cred)
  if (cred.provider === 'openai' && cred.oauthClientId) {
    data.chatgptAccounts = [...(data.chatgptAccounts ?? []).filter(c => c.oauthClientId !== cred.oauthClientId), cred]
  }
  write(data)
}

export function deleteCredential(providerId: string): boolean {
  const data = read()
  const idx = data.credentials.findIndex(c => c.provider === providerId)
  if (idx < 0) return false
  const previous = data.credentials[idx]
  data.credentials.splice(idx, 1)
  if (previous.oauthClientId) data.chatgptAccounts = (data.chatgptAccounts ?? []).map(c => c.oauthClientId === previous.oauthClientId ? { ...c, apiKey: '', refreshToken: undefined, oauthIdToken: undefined, oauthExpires: undefined, oauthScopes: undefined } : c)
  write(data)
  return true
}

export function getChatGPTHostId(): string {
  const data=read()
  if(!data.chatgptHostId){data.chatgptHostId='urn:uuid:'+randomUUID();write(data)}
  return data.chatgptHostId
}
export function getChatGPTAccount(clientId:string):AuthCredential|undefined {
  return read().chatgptAccounts?.find(c=>c.oauthClientId===clientId)
}
export function listChatGPTAccounts() {
  const data=read(), active=data.credentials.find(c=>c.provider==='openai')
  return (data.chatgptAccounts??[]).map(c=>({clientId:c.oauthClientId!,label:c.label??'ChatGPT account',active:c.oauthClientId===active?.oauthClientId}))
}
/** Never expose token material, including refresh/ID tokens, across renderer IPC. */
export function credentialDisplay(c:AuthCredential) {
  return {provider:c.provider,method:c.method,baseUrl:c.baseUrl,label:c.label,createdAt:c.createdAt,
    apiKey:c.apiKey?'••••••••':'',sessionOnly: !!sessionOnlyAuth && !!(c.apiKey || c.refreshToken || c.oauthIdToken),legacyOpenAI:isLegacyOpenAICredential(c),legacyClaude:isClaudeSubscriptionCredential(c),legacyQwen:isLegacyQwenCredential(c),legacyCopilot:c.provider==='copilot'}
}
export function scrubSecrets(msg: string): string {
  if (!msg) return msg
  const data=read();const creds = [...data.credentials,...(data.chatgptAccounts??[])]
  let out = msg
  for (const c of creds) {
    if (c.apiKey && c.apiKey.length > 8) out = out.split(c.apiKey).join('[REDACTED]')
    if (c.refreshToken && c.refreshToken.length > 8) out = out.split(c.refreshToken).join('[REDACTED]')
    if(c.oauthIdToken)out=out.split(c.oauthIdToken).join('[REDACTED]')
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g, 'Bearer [REDACTED]')
  out = out.replace(/sk-[A-Za-z0-9_-]{16,}/g, 'sk-[REDACTED]')
  out = out.replace(/ghp_[A-Za-z0-9]{20,}/g, 'ghp_[REDACTED]')
  out = out.replace(/gho_[A-Za-z0-9]{20,}/g, 'gho_[REDACTED]')
  return out
}

// ── Manual API key ──
export function saveApiKey(providerId: string, apiKey: string, baseUrl?: string, label?: string): AuthCredential {
  const def = PROVIDERS.find(p => p.id === providerId)
  if(providerId==='copilot')throw Error(COPILOT_WORKSPACE_NOTICE)
  if(providerId==='basalt')throw Error('Basalt is detected automatically on this PC; no API key or endpoint setup is required.')
  if (!def || (!def.methods.includes('api-key') && !def.local)) throw Error('This provider does not accept an API key.')
  const target = baseUrl || def.baseUrl
  if (!isKnownProviderBaseUrl(providerId,target)) throw Error('Use the official provider endpoint, or configure a Custom provider for a different server.')
  if (typeof apiKey !== 'string' || /\s/.test(apiKey) || (providerId !== 'custom' && !def.local && !apiKey)) throw Error('Enter a valid API key.')
  if(providerId==='qwen' && (!apiKey.startsWith('sk-') || !qwenKeyMatchesPlan(apiKey,target)))throw Error('Use a Qwen API key and matching pay-as-you-go or subscription endpoint from Model Studio.')
  if(providerId==='openai'&&(!apiKey.startsWith('sk-')|| (baseUrl && baseUrl.replace(/\/+$/,'')!=='https://api.openai.com/v1')))throw Error('Enter an OpenAI API key or use Continue with ChatGPT for a subscription.')
  if(apiKey.startsWith('sk-ant-oat'))throw Error(CLAUDE_SUBSCRIPTION_NOTICE)
  if(providerId==='anthropic'&&(!apiKey||/\s/.test(apiKey)||(baseUrl&&baseUrl.replace(/\/+$/,'')!=='https://api.anthropic.com')))throw Error('Enter an Anthropic API key for the official Anthropic API endpoint.')
  const cred: AuthCredential = {
    provider: providerId,
    method: 'api-key',
    apiKey,
    baseUrl: target,
    label: label ?? def?.name ?? providerId,
    createdAt: new Date().toISOString(),
  }
  saveCredential(cred)
  return cred
}

// ── OpenRouter OAuth PKCE ──
function generatePKCE(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

let openRouterLoginActive = false
export async function openRouterOAuth(onStatus?: (msg: string) => void): Promise<AuthCredential> {
  if (openRouterLoginActive) throw new Error('An OpenRouter sign-in is already in progress.')
  openRouterLoginActive = true
  try {
    const previous = getCredential('openrouter')
    const { verifier, challenge } = generatePKCE()
    const state = randomBytes(32).toString('base64url')
    return await new Promise<AuthCredential>((resolve, reject) => {
      let consumed = false
      let finished = false
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      const stop = () => {
        if (timeoutId) clearTimeout(timeoutId)
        server.close()
      }
      const fail = (message: string) => {
        if (finished) return
        finished = true
        stop()
        reject(new Error(message))
      }
      const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (req.method !== 'GET' || url.pathname !== '/callback') { res.writeHead(404); res.end(); return }
        if (consumed || finished) { res.writeHead(409); res.end(); return }
        const code = url.searchParams.get('code')
        const denied = url.searchParams.has('error') && !code
        // OpenRouter omits state on denied callbacks; a success must match it.
        if ((!denied || url.searchParams.has('state')) && url.searchParams.get('state') !== state) {
          respondOAuthCallback(res, 'openrouter', 'state-mismatch')
          return
        }
        consumed = true
        if (timeoutId) clearTimeout(timeoutId)
        if (!code || url.searchParams.has('error')) {
          respondOAuthCallback(res, 'openrouter', denied ? 'denied' : 'missing-code')
          fail('OpenRouter authorization was not completed.')
          return
        }
        onStatus?.('Exchanging authorization for an OpenRouter API key…')
        try {
          const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
            redirect:'error', signal:AbortSignal.timeout(15_000),
          })
          if (!response.ok) throw new Error('exchange rejected')
          const data = await response.json() as { key?: unknown }
          if (typeof data.key !== 'string' || !/^sk-or-[a-zA-Z0-9_-]{16,1024}$/.test(data.key)) throw new Error('invalid key')
          const current = getCredential('openrouter')
          if (current?.apiKey !== previous?.apiKey || current?.createdAt !== previous?.createdAt) throw new Error('account changed')
          const cred: AuthCredential = {
            provider:'openrouter',method:'oauth',apiKey:data.key,baseUrl:'https://openrouter.ai/api/v1',
            label:'OpenRouter (OAuth)',createdAt:new Date().toISOString(),
          }
          saveCredential(cred)
          respondOAuthCallback(res, 'openrouter', 'success')
          finished = true; stop(); resolve(cred)
        } catch {
          respondOAuthCallback(res, 'openrouter', 'exchange-failed')
          fail('OpenRouter sign-in could not be completed. Check your connection or try again.')
        }
      })
      server.on('error', () => fail('Could not start the OpenRouter sign-in listener.'))
      server.listen(0,'127.0.0.1',() => {
        const addr=server.address()
        if (!addr || typeof addr==='string') { fail('Could not start the OpenRouter sign-in listener.'); return }
        const params=new URLSearchParams({
          callback_url:'http://127.0.0.1:'+addr.port+'/callback',
          code_challenge:challenge,code_challenge_method:'S256',state,key_label:'CodeMaxxing Desktop',
        })
        onStatus?.('Opening the OpenRouter sign-in browser…')
        timeoutId=setTimeout(()=>fail('OpenRouter sign-in timed out. Try again.'),5*60_000)
        void shell.openExternal('https://openrouter.ai/auth?'+params.toString()).catch(()=>fail('Could not open the OpenRouter sign-in browser.'))
        onStatus?.('Waiting for authorization…')
      })
    })
  } finally { openRouterLoginActive = false }
}

// Older IPC entry points return guidance rather than collecting a setup token.
export async function anthropicSetupToken(): Promise<AuthCredential> {
  throw new Error(CLAUDE_SUBSCRIPTION_NOTICE)
}

// ── OpenAI / Codex CLI Cached Token ──
export function detectCodexToken(): string | null {
  if(isolatedProfileRoot())return null
  const locations = [
    join(homedir(), '.codex', 'auth.json'),
    join(homedir(), '.config', 'codex', 'auth.json'),
    join(homedir(), '.codex-cli', 'auth.json'),
  ]
  for (const loc of locations) {
    if (!existsSync(loc)) continue
    try {
      const data = JSON.parse(readFileSync(loc, 'utf-8'))
      if (data.api_key) return data.api_key
      if (data.access_token) return data.access_token
      if (data.token) return data.token
    } catch { /* continue */ }
  }
  if (process.platform === 'darwin') {
    const queries = [
      ['security', 'find-generic-password', '-s', 'codex', '-w'],
      ['security', 'find-generic-password', '-a', 'openai', '-s', 'codex', '-w'],
      ['security', 'find-generic-password', '-s', 'openai-codex', '-w'],
      ['security', 'find-generic-password', '-l', 'codex', '-w'],
    ]
    for (const args of queries) {
      try {
        const token = execSync(args.join(' '), { stdio: 'pipe', timeout: 1000 }).toString().trim()
        if (token) return token
      } catch { /* continue */ }
    }
  }
  const envKey = process.env.OPENAI_API_KEY
  if (envKey && envKey.startsWith('eyJ')) return envKey
  return null
}

export function importCodexToken(onStatus?: (msg: string) => void): AuthCredential | null {
  const token = detectCodexToken()
  if (!token || !token.startsWith('sk-')) return null
  onStatus?.('Found existing OpenAI API key — importing...')
  const cred: AuthCredential = {
    provider: 'openai',
    method: 'api-key',
    apiKey: token,
    baseUrl: 'https://api.openai.com/v1',
    label: 'OpenAI (from Codex CLI)',
    createdAt: new Date().toISOString(),
  }
  saveCredential(cred)
  return cred
}

// ── Qwen API key discovery ──
// Never harvest Qwen Code OAuth access tokens. They are not DashScope API
// keys and the former free OAuth allowance has been discontinued.
const isDashScopeKey = (key:unknown):key is string => typeof key === 'string' && !key.startsWith('sk-sp-') && /^sk-[a-zA-Z0-9_-]{12,}$/.test(key)
export function detectQwenToken(): string | null {
  if(isolatedProfileRoot())return null
  if (isDashScopeKey(process.env.DASHSCOPE_API_KEY)) return process.env.DASHSCOPE_API_KEY
  for (const filename of ['api_key','credentials']) {
    const path=join(homedir(),'.dashscope',filename)
    if (!existsSync(path)) continue
    try {
      const contents=readFileSync(path,'utf-8').trim()
      const key=filename==='api_key'?contents:contents.match(/^api_key\s*=\s*(.+)$/m)?.[1]?.trim()
      if (isDashScopeKey(key)) return key
    } catch { /* no usable configured API key */ }
  }
  return null
}

export function importQwenToken(onStatus?: (msg: string) => void): AuthCredential | null {
  const token = detectQwenToken()
  if (!token) return null
  onStatus?.('Found an existing DashScope API key — importing…')
  return saveApiKey('qwen',token,undefined,'Qwen (DashScope API key)')
}

// Legacy IPC returns migration guidance. The installed official client owns OAuth.
export async function copilotDeviceFlow(): Promise<AuthCredential> {
  throw new Error(COPILOT_WORKSPACE_NOTICE)
}

// ── Auto-detect available flows ──
export interface DetectedAuth {
  provider: string
  method: string
  description: string
}

export function detectAvailableAuth(): DetectedAuth[] {
  const available: DetectedAuth[] = []
  if (detectCodexToken()?.startsWith('sk-')) {
    available.push({
      provider: 'openai',
      method: 'cached-token',
      description: 'OpenAI API key found in Codex CLI — API billing, not ChatGPT subscription',
    })
  }
  if (detectQwenToken()) {
    available.push({
      provider: 'qwen',
      method: 'cached-token',
      description: 'Existing DashScope API key found — API billing, not Qwen sign-in',
    })
  }
  return available
}
