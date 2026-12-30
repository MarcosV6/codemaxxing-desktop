import { discoverBasaltModels } from './basaltCatalog.js'
import { BASALT_ENDPOINT } from '../../src/types/basalt'
import { parseLMStudioV1, parseLMStudioV0, getJson } from './localModels.js'
import { isLocalEndpoint, type ContextWindowSource } from '../../src/types/runtimeTelemetry'
type ContextReading = { tokens: number; source: ContextWindowSource }
const runtime = (tokens: number): ContextReading => ({ tokens, source: 'runtime' })
const estimated = (tokens: number): ContextReading => ({ tokens, source: 'estimate' })
const validTokens = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
/**
 * Model context-window detection — ported from the CLI TUI
 * (~/Projects/codemaxxing/src/utils/model-context.ts).
 *
 * Two layers:
 *   1. Static lookup table for known cloud models (Claude, GPT, Gemini, etc.)
 *   2. Runtime detection for local servers (Ollama via /api/show, LM Studio
 *      via /api/v0/models, OpenRouter via /api/v1/models) so the *actually
 *      loaded* context window — including user overrides — wins over the
 *      static guess.
 *
 * Returned values are in tokens. Returns a sane default when nothing can be
 * determined; callers should not crash.
 *
 * Keep in sync with the CLI copy — this repo does not import from the CLI.
 */

const FALLBACK_WINDOW = 32_000

/** Static lookup. Substring-matched case-insensitively. */
const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  // Anthropic Claude
  'claude-opus-4-7':     200_000,
  'claude-opus-4-6':     200_000,
  'claude-sonnet-4-6':   200_000,
  'claude-haiku-4-5':    200_000,
  'claude-opus-4':       200_000,
  'claude-sonnet-4':     200_000,
  'claude-3-7-sonnet':   200_000,
  'claude-3-5-sonnet':   200_000,
  'claude-3-5-haiku':    200_000,
  'claude-3-opus':       200_000,
  'claude-3-sonnet':     200_000,
  'claude-3-haiku':      200_000,
  // OpenAI
  'gpt-5.5-pro':         400_000,
  'gpt-5.5':             400_000,
  'gpt-5.4-pro':         400_000,
  'gpt-5.4':             400_000,
  'gpt-5.3-codex':       400_000,
  'gpt-5-mini':          400_000,
  'gpt-5':               400_000,
  'gpt-4.1-nano':      1_000_000,
  'gpt-4.1-mini':      1_000_000,
  'gpt-4.1':           1_000_000,
  'gpt-4o-mini':         128_000,
  'gpt-4o':              128_000,
  'gpt-4-turbo':         128_000,
  'gpt-4':                 8_192,
  'gpt-3.5-turbo':        16_385,
  'o1-pro':              200_000,
  'o1-mini':             128_000,
  'o1':                  200_000,
  'o3-mini':             200_000,
  'o3':                  200_000,
  'o4-mini':             200_000,
  // Google
  'gemini-2.5-pro':    2_000_000,
  'gemini-2.5-flash':  1_000_000,
  'gemini-2.0-flash':  1_000_000,
  'gemini-1.5-pro':    2_000_000,
  'gemini-1.5-flash':  1_000_000,
  'gemini-pro':           32_000,
  // DeepSeek
  'deepseek-v3':          64_000,
  'deepseek-r1':          64_000,
  'deepseek-chat':        64_000,
  'deepseek-coder':       64_000,
  // Qwen
  'qwen3.5':             128_000,
  'qwen-2.5':            128_000,
  'qwen2.5':             128_000,
  'qwen-coder':          128_000,
  // Llama
  'llama-3.3':           128_000,
  'llama-3.2':           128_000,
  'llama-3.1':           128_000,
  'llama-3':               8_192,
  // Mistral
  'mistral-large':       128_000,
  'mistral-small':        32_000,
  'mistral-nemo':        128_000,
  'mixtral-8x22b':        64_000,
  'mixtral-8x7b':         32_000,
  // Grok
  'grok-2':              131_072,
  'grok-beta':           131_072,
}

export function getStaticContextWindow(model: string): number | null {
  if (!model) return null
  if (MODEL_CONTEXT_WINDOWS[model] !== undefined) return MODEL_CONTEXT_WINDOWS[model]
  const lower = model.toLowerCase()
  for (const [key, ctx] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (lower.includes(key)) return ctx
  }
  for (const [key, ctx] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (key.includes(lower)) return ctx
  }
  return null
}

function stripV1Suffix(baseUrl: string): string {
  return baseUrl.replace(/\/v1\/?$/, '')
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 2000): Promise<Response | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, redirect: 'error', signal: controller.signal })
    return res.ok ? res : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Ollama: POST /api/show — response has `model_info` with `<arch>.context_length`. */
async function readOllamaContextWindow(baseUrl: string, model: string, token?: string): Promise<ContextReading | null> {
  const root = stripV1Suffix(baseUrl)
  const running = await getJson(`${root}/api/ps`, token) as { models?: Array<{ name?: string; model?: string; context_length?: number }> } | null
  const match = running?.models?.find(m => m.name === model || m.model === model)
  if (validTokens(match?.context_length)) return runtime(match.context_length)
  // A downloaded model's trained maximum is not its allocated context.
  // If Ollama recognizes it but it isn't running, keep a conservative 4K
  // until the runtime reports an allocation.
  const res = await fetchWithTimeout(`${root}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ name: model }),
  })
  if (!res) return null
  try {
    const data = (await res.json()) as { model_info?: Record<string, unknown> }
    const info = data.model_info ?? {}
    for (const [key, value] of Object.entries(info)) {
      if (key.endsWith('.context_length') && typeof value === 'number' && value > 0) return estimated(Math.min(value, 4096))
    }
    if (typeof (info as Record<string, unknown>).context_length === 'number') {
      return validTokens(info.context_length) ? estimated(Math.min(info.context_length, 4096)) : null
    }
    return null
  } catch {
    return null
  }
}

export async function detectOllamaContextWindow(baseUrl: string, model: string, token?: string): Promise<number | null> {
  return (await readOllamaContextWindow(baseUrl, model, token))?.tokens ?? null
}

/** LM Studio: GET /api/v0/models exposes `loaded_context_length` / `max_context_length`. */
async function readLMStudioContextWindow(baseUrl: string, model: string, token?: string): Promise<ContextReading | null> {
  const root = stripV1Suffix(baseUrl)
  const native = parseLMStudioV1(await getJson(`${root}/api/v1/models`, token))
  const current = native?.find(m => m.id === model)
  if (validTokens(current?.contextLength) && current?.loaded !== false) return runtime(current.contextLength)
  if (current) return estimated(Math.min(current.maxContextLength || 8192, 8192))
  const legacy = parseLMStudioV0(await getJson(`${root}/api/v0/models`, token))
  const previous = legacy?.find(m => m.id === model)
  if (validTokens(previous?.contextLength) && previous?.loaded !== false) return runtime(previous.contextLength)
  if (previous) return estimated(Math.min(previous.maxContextLength || 8192, 8192))
  return null
}

export async function detectLMStudioContextWindow(baseUrl: string, model: string, token?: string): Promise<number | null> {
  return (await readLMStudioContextWindow(baseUrl, model, token))?.tokens ?? null
}

/** OpenRouter: GET /v1/models returns each model with `context_length`. */
export async function detectOpenRouterContextWindow(baseUrl: string, model: string, token?: string): Promise<number | null> {
  const res = await fetchWithTimeout(`${baseUrl.replace(/\/$/, '')}/models`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined })
  if (!res) return null
  try {
    const data = (await res.json()) as { data?: Array<Record<string, unknown>> }
    const entries = data.data ?? []
    const match = entries.find(m => m.id === model)
    if (!match) return null
    const v = match.context_length
    if (typeof v === 'number' && v > 0) return v
    return null
  } catch {
    return null
  }
}

/**
 * llama.cpp / llama-server: two paths.
 *
 *   1. /props — the canonical introspection endpoint. Returns
 *      `default_generation_settings.n_ctx` which is the loaded context
 *      length (i.e. respects --ctx-size at server start time).
 *   2. /v1/models — newer llama.cpp builds include `meta.n_ctx_train`
 *      (training-time context, not the loaded one) or an explicit loaded
 *      context_length (as with Basalt). Only the trained maximum gets
 *      the conservative fallback; a live server limit takes precedence.
 *
 * Strips trailing /v1 from baseUrl since /props lives at the server root.
 */
async function readLlamaCppContextWindow(baseUrl: string, _model: string, token?: string): Promise<ContextReading | null> {
  const root = stripV1Suffix(baseUrl)
  // First-choice: /props. Fastest, single fetch, gives the loaded n_ctx.
  const props = await fetchWithTimeout(`${root}/props`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined })
  if (props) {
    try {
      const data: any = await props.json()
      const n = data?.default_generation_settings?.n_ctx ?? data?.n_ctx
      // Global /props may describe another model on a multiplexed server.
      const reportedModel = data?.default_generation_settings?.model ?? data?.model
      if (validTokens(n) && (!reportedModel || reportedModel === _model)) return runtime(n)
    } catch { /* fall through to /v1/models */ }
  }
  // Fallback: prefer an explicit allocated context, not a trained maximum.
  const models = await fetchWithTimeout(`${root}/v1/models`, { headers: token ? { Authorization: `Bearer ${token}` } : undefined })
  if (models) {
    try {
      const data: any = await models.json()
      const entries: any[] = Array.isArray(data?.data) ? data.data : []
      for (const e of entries) {
        if (e?.id !== _model) continue
        const allocated = e?.meta?.n_ctx ?? e?.context_length
        if (validTokens(allocated)) return runtime(allocated)
        const trained = e?.meta?.n_ctx_train
        if (validTokens(trained)) return estimated(Math.min(trained, 8192))
      }
    } catch { /* nothing usable */ }
  }
  return null
}

export async function detectLlamaCppContextWindow(baseUrl: string, model: string, token?: string): Promise<number | null> {
  return (await readLlamaCppContextWindow(baseUrl, model, token))?.tokens ?? null
}

/** Prefer any explicitly reported allocation over every conservative estimate.
 * An unloaded LM Studio model or Ollama training maximum must not mask a real
 * allocation returned by a compatible server. */
async function probeSelfHostedContextWindow(baseUrl: string, model: string, token?: string): Promise<ContextReading | null> {
  const results = await Promise.allSettled([
    readLMStudioContextWindow(baseUrl, model, token),
    readOllamaContextWindow(baseUrl, model, token),
    readLlamaCppContextWindow(baseUrl, model, token),
  ])
  const readings = results.flatMap(r => r.status === 'fulfilled' && r.value ? [r.value] : [])
  return readings.find(r => r.source === 'runtime') ?? readings[0] ?? null
}

/**
 * Hostnames we recognize as cloud APIs and won't waste a probe round-trip
 * on. Anything not on this list is treated as potentially self-hosted —
 * including Tailscale (.ts.net), Bonjour (.local), private RFC1918 ranges,
 * and arbitrary public-IP hostnames the user might point a Custom Provider
 * at. Better to spend ~2s probing on first session start than to silently
 * report 32k for a self-hosted gpu rig with a 128k window.
 */
const CLOUD_URL_PATTERNS = [
  'api.anthropic.com',
  'api.openai.com',
  'openrouter.ai',
  'api.githubcopilot.com',
  'dashscope.aliyuncs.com',
  'dashscope-intl.aliyuncs.com',
  'dashscope-us.aliyuncs.com',
  'maas.aliyuncs.com',
  'chatgpt.com',
  'generativelanguage.googleapis.com',
  'azure.com',
  'aws.amazon.com',
  'amazonaws.com',
]

function isCloudUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return CLOUD_URL_PATTERNS.some(p => host === p || host.endsWith('.' + p))
  } catch { return false }
}

/** Primary entry. Tries provider-specific detection, then static table, then fallback. */
export async function detectModelContext(opts: {
  model: string
  baseUrl: string
  providerType: 'openai' | 'anthropic'
  apiKey?: string
}): Promise<ContextReading> {
  const { model, baseUrl, providerType } = opts
  const token = opts.apiKey === 'not-needed' ? undefined : opts.apiKey

  if (providerType === 'anthropic') {
    return estimated(getStaticContextWindow(model) ?? 200_000)
  }

  const url = baseUrl.toLowerCase()
  if(!token&&url.replace(/\/$/,'')===BASALT_ENDPOINT){
    const report=await discoverBasaltModels()
    if(report.ok){const n=report.models.find(m=>m.id===model)?.contextLength;if(validTokens(n))return runtime(n)}
  }

  // Cloud providers we know — go straight to static lookup since these
  // don't expose a useful context-window field on /models.
  if (isCloudUrl(url)) {
    if (url.includes('openrouter.ai')) {
      const detected = await detectOpenRouterContextWindow(baseUrl, model, token)
      if (validTokens(detected)) return { tokens: detected, source: 'provider' }
    }
    return estimated(getStaticContextWindow(model) ?? FALLBACK_WINDOW)
  }

  // Self-hosted (LAN, Tailscale, .local, public IP custom server, etc.):
  // race all known introspection endpoints in parallel — whichever shape
  // the server speaks wins. Custom Provider over Tailscale to llama.cpp
  // hits this path and gets the real loaded n_ctx instead of the 32k
  // FALLBACK_WINDOW.
  const detected = await probeSelfHostedContextWindow(baseUrl, model, token)
  if (detected) return detected

  return estimated(getStaticContextWindow(model) ?? FALLBACK_WINDOW)
}

/** Numeric budget retained for existing callers; UI needs the provenance above. */
export async function detectModelContextWindow(opts: Parameters<typeof detectModelContext>[0]): Promise<number> {
  return (await detectModelContext(opts)).tokens
}

/**
 * True if the provider is a local inference server (Ollama, LM Studio,
 * llama.cpp, etc). Detected by loopback / private-range base URL.
 */
export function isLocalProvider(providerType: 'openai' | 'anthropic', baseUrl: string | undefined): boolean {
  if (providerType === 'anthropic') return false
  if (!baseUrl) return false
  return isLocalEndpoint(baseUrl)
}

/** 1234 → "1.2k", 128000 → "128k". */
export function formatContextSize(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`
  return String(tokens)
}
