import OpenAI from 'openai'
import { BASALT_ENDPOINT } from '../../src/types/basalt'

export const CREATOR_PROVIDERS = ['lmstudio', 'ollama', 'basalt', 'custom'] as const
export function isCreatorProvider(provider: string): boolean {
  return (CREATOR_PROVIDERS as readonly string[]).includes(provider)
}

/** Creator mode only talks to an explicitly configured loopback model. */
export function creatorEndpoint(provider: string, raw: string): string {
  if (!isCreatorProvider(provider)) throw new Error('Creator requires a local model provider.')
  if(provider==='basalt'&&raw.replace(/\/$/,'')!==BASALT_ENDPOINT)throw new Error('Basalt uses its fixed local endpoint.')
  const url = new URL(raw)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
      !url.port || url.username || url.password || url.search || url.hash || url.pathname.replace(/\/$/, '') !== '/v1') {
    throw new Error('Creator requires an explicit HTTP loopback /v1 endpoint with a port.')
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  return url.href.replace(/\/$/, '')
}

export function creatorClient(provider: string, baseUrl: string, apiKey: string): OpenAI {
  const baseURL = creatorEndpoint(provider, baseUrl)
  return new OpenAI({
    apiKey: apiKey || 'not-needed', baseURL, maxRetries: 0, timeout: 180_000,
    fetch: (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url)
      if (url.origin !== new URL(baseURL).origin || !url.pathname.startsWith('/v1/')) {
        throw new Error('Creator blocked a non-local model request.')
      }
      return fetch(input, { ...init, redirect: 'error' })
    },
  })
}

const CREATOR_TOOL_NAMES = new Set([
  'list_files', 'read_file', 'write_file', 'edit_file', 'search_files', 'glob',
  'run_command', 'run_background_command', 'bash_output', 'kill_bash', 'view_image',
  'think', 'create_task', 'update_task', 'ask_user', 'exit_plan_mode',
])
export function creatorToolAllowed(name: string): boolean { return CREATOR_TOOL_NAMES.has(name) }
