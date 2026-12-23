import { createHash } from 'node:crypto'
import { chatGPTAccountId } from './oauthSession.js'
import type { AuthCredential } from './auth.js'
import type { LocalModelInfo } from '../../src/types/localModels'

type CloudProvider = 'openai' | 'anthropic'
type CatalogResult = { ok: true; models: LocalModelInfo[] } | { ok: false; error: string; reason?: 'auth' }
type Row = Record<string, unknown>
const row = (v: unknown): Row => v !== null && typeof v === 'object' ? v as Row : {}
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(v)

export function isChatGPTCredential(cred: AuthCredential): boolean {
  return cred.method === 'oauth' || (cred.method === 'cached-token' && typeof cred.apiKey === 'string' && !cred.apiKey.startsWith('sk-'))
}
export function isClaudeOAuthCredential(cred: AuthCredential): boolean {
  return cred.method === 'oauth' || (typeof cred.apiKey === 'string' && cred.apiKey.startsWith('sk-ant-oat'))
}
export function providerDisplayName(provider: CloudProvider, credential?: AuthCredential): string {
  return provider === 'openai' ? (credential && isChatGPTCredential(credential) ? 'ChatGPT' : 'OpenAI') : 'Claude'
}

/** Official Codex client catalog shape. Only explicit selectable entries, never public marketplace aliases or hidden model IDs. */
export function parseCodexModels(value: unknown): LocalModelInfo[] | null {
  const { models } = row(value)
  if (!Array.isArray(models)) return null
  return models
    .map(row)
    .filter(m => m.visibility === 'list' && validId(m.slug))
    .map(m => ({ id: m.slug as string, name: m.slug as string }))
}
export function parseAnthropicModels(value: unknown): LocalModelInfo[] | null {
  const { data } = row(value)
  if (!Array.isArray(data)) return null
  return data.flatMap(entry => {
    const m = row(entry)
    return m.type === 'model' && validId(m.id) ? [{ id: m.id, name: m.id }] : []
  })
}
function parseOpenAITextModels(value: unknown): LocalModelInfo[] | null {
  const { data } = row(value)
  if (!Array.isArray(data)) return null
  return data.flatMap(entry => {
    const m = row(entry)
    return validId(m.id) && !/embed|whisper|tts|dall-e|moderation|audio|realtime|transcribe|image|search-preview/i.test(m.id) ? [{ id: m.id, name: m.id }] : []
  })
}

const TTL_MS = 10 * 60_000
type Evidence = { succeeded: Map<string, number>; rejected: Map<string, number> }

/** Evidence is kept in memory and bound to the exact provider credential. Never store tokens or reuse another account's results. */
export class ModelAccessCatalog {
  private readonly evidence = new Map<string, Evidence>()
  private key(credential: AuthCredential): string {
    return createHash('sha256').update(JSON.stringify([credential.provider, credential.method, credential.baseUrl, credential.apiKey])).digest('hex')
  }
  private get(credential: AuthCredential): Evidence {
    const key = this.key(credential)
    let item = this.evidence.get(key)
    if (!item) { item = { succeeded: new Map(), rejected: new Map() }; this.evidence.set(key, item) }
    // Bound memory, including credentials that were rotated or removed.
    while (this.evidence.size > 16) this.evidence.delete(this.evidence.keys().next().value!)
    const now = Date.now()
    for (const evidence of [item.succeeded, item.rejected]) {
      for (const [model, at] of evidence) if (now - at >= TTL_MS) evidence.delete(model)
      while (evidence.size > 100) evidence.delete(evidence.keys().next().value!)
    }
    return item
  }
  recordSuccess(credential: AuthCredential, model: string): void {
    if (!validId(model)) return
    const item = this.get(credential)
    item.rejected.delete(model)
    item.succeeded.set(model, Date.now())
  }
  recordRejection(credential: AuthCredential, model: string): void {
    if (!validId(model)) return
    const item = this.get(credential)
    item.succeeded.delete(model)
    item.rejected.set(model, Date.now())
  }
  filter(credential: AuthCredential, models: LocalModelInfo[]): LocalModelInfo[] {
    const { rejected } = this.get(credential)
    return [...new Map(models.filter(m => !rejected.has(m.id)).map(m => [m.id, m])).values()]
  }
  recentSuccesses(credential: AuthCredential): LocalModelInfo[] {
    return [...this.get(credential).succeeded.keys()].map(id => ({ id, name: `${id} (recently worked)` }))
  }
}

export const modelAccessCatalog = new ModelAccessCatalog()

/** Use only the known provider's first-party endpoint for authenticated discovery.
 * ChatGPT subscription catalog contract: openai/codex codex-rs/codex-api/src/endpoint/models.rs.
 * It is a product endpoint, not a public OpenAI API guarantee: use our real client
 * version and fail closed if its contract changes or access is denied. Never
 * spoof a version or query a catalog using another service/account. */
export async function listCloudModels(provider: CloudProvider, credential: AuthCredential | undefined, clientVersion: string, access = modelAccessCatalog): Promise<CatalogResult> {
  const name = providerDisplayName(provider, credential)
  if (!credential || credential.provider !== provider) {
    return { ok: false, error: `Connect your ${name} account in Settings → Providers to list its models.` }
  }
  if (typeof credential.apiKey!=='string'||!credential.apiKey||/\s/.test(credential.apiKey))return {ok:false,reason:'auth',error:`${name} has an invalid saved credential. Reconnect in Settings → Providers.`}
  const subscription = provider === 'openai' && isChatGPTCredential(credential)
  const claudeOAuth = provider === 'anthropic' && isClaudeOAuthCredential(credential)
  const endpoint = provider === 'anthropic'
    ? 'https://api.anthropic.com/v1/models'
    : subscription ? 'https://chatgpt.com/backend-api/codex/models' : 'https://api.openai.com/v1/models'
  const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': `CodeMaxxing/${clientVersion}` }
  if (provider === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    if (claudeOAuth) headers.Authorization = `Bearer ${credential.apiKey}`
    else headers['x-api-key'] = credential.apiKey
  } else headers.Authorization = `Bearer ${credential.apiKey}`

  const url = new URL(endpoint)
  if (subscription) {
    url.searchParams.set('client_version', clientVersion)
    const id=chatGPTAccountId(credential.apiKey)
    if(id)headers['ChatGPT-Account-ID']=id
  }
  if (provider === 'anthropic') url.searchParams.set('limit', '1000')
  try {
    const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(5000) })
    if(response.status===401)return {ok:false,reason:'auth',error:`${name} rejected authentication for its model catalog (401). Reconnect in Settings → Providers. Model availability has not been established.`}
    if (!response.ok) throw new Error('catalog unavailable')
    const body: unknown = await response.json()
    const list = subscription ? parseCodexModels(body) : provider === 'anthropic' ? parseAnthropicModels(body) : parseOpenAITextModels(body)
    if (!list) throw new Error('catalog shape unavailable')
    // Server-approved list only, less recently denied models. No fallback or
    // merging previously successful IDs into an authoritative live listing.
    return { ok: true, models: access.filter(credential, list) }
  } catch {
    // Only surface working observations made using this exact credential. An
    // unavailable live catalog is not proof the account lacks access.
    const observed = access.recentSuccesses(credential)
    if (observed.length) return { ok: true, models: observed }
    return { ok: false, error: `${name} did not provide an account model list. Enter an exact model ID you know is supported by this account, or reconnect in Settings → Providers.` }
  }
}

export class ModelUnavailableError extends Error {
  constructor() { super('The provider rejected this model.'); this.name = 'ModelUnavailableError' }
}

/** Recognize explicit model access/availability rejections, not quotas,
 * transient errors, auth failure, context overflow or tool incompatibility. */
export function isModelUnavailableError(error: unknown): boolean {
  if (error instanceof ModelUnavailableError) return true
  const outer = row(error)
  const inner = row(outer.error)
  const nested = row(inner.error)
  const detail = row(outer.detail)
  const status = outer.status
  if (status !== undefined && status !== 400 && status !== 403 && status !== 404) return false
  const codes = [outer.code, outer.subreason, outer.type, inner.code, inner.subreason, inner.type, nested.code, nested.subreason, nested.type, detail.code, detail.subreason, detail.type]
    .filter((v): v is string => typeof v === 'string')
  if (codes.some(c => /^(model_not_found|model_not_in_accessible_catalog|model_not_available|model_not_supported|model_access_denied)$/.test(c))) return true
  const message = [outer.message, outer.detail, inner.message, nested.message, detail.message].filter((v): v is string => typeof v === 'string').join(' ')
  return /\bmodel\s*(?:[:=]|\s).*(?:not found|does not exist|not available|not supported|not accessible|not authorized|do not have access)|\b(?:no access to|not authorized to use|permission to access)\s+(?:the\s+)?model\b/i.test(message)
    || ((status === 404 || codes.includes('not_found_error')) && /\bmodel\s*:\s*\S+/i.test(message))
}

/** Safe, bounded copy. Never echo a provider's JSON or an access token. */
export function modelUnavailableMessage(provider: CloudProvider, credential?: AuthCredential): string {
  return `This model isn't available with your ${providerDisplayName(provider, credential)} connection. Choose another model from the provider/model picker and try again. Your prompt was not retried or sent to a different model.`
}
