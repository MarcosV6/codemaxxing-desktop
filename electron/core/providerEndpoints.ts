import { BASALT_ENDPOINT } from '../../src/types/basalt'

/** Pin built-in credentials to vendor-owned inference endpoints. Different or
 * proxy endpoints belong to the explicit Custom provider, not a cloud card. */
const fixed = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  openrouter: 'https://openrouter.ai/api/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
} as const
const qwenStandardHosts = new Set(['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com', 'cn-hongkong.dashscope.aliyuncs.com'])
const qwenWorkspaceHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(cn-beijing|ap-southeast-1|ap-northeast-1|eu-central-1|us-east-1|cn-hongkong)\.maas\.aliyuncs\.com$/
export type CatalogProvider = keyof typeof fixed | 'qwen'
export function isCatalogProvider(provider: string): provider is CatalogProvider {
  return Object.prototype.hasOwnProperty.call(fixed, provider) || provider === 'qwen'
}
export function isKnownProviderBaseUrl(provider: string, baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl)
    if (url.username || url.password || url.search || url.hash) return false
    const path = url.pathname.replace(/\/+$/, '')
    if (provider === 'basalt') return url.origin + path === BASALT_ENDPOINT
    if (provider === 'custom') return url.protocol === 'https:' || url.protocol === 'http:'
    if (provider === 'lmstudio' || provider === 'ollama') {
      return /^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname) && /^https?:$/.test(url.protocol) && path === '/v1'
    }
    if (url.protocol !== 'https:' || url.port) return false
    if (Object.prototype.hasOwnProperty.call(fixed, provider)) return url.origin + path === fixed[provider as keyof typeof fixed]
    if (provider === 'qwen') {
      // Official Alibaba Cloud Model Studio regional APIs. See:
      // https://www.alibabacloud.com/help/en/model-studio/base-url
      if (url.hostname === 'coding-intl.dashscope.aliyuncs.com') return path === '/v1'
      if (url.hostname.startsWith('token-plan.')) return url.hostname === 'token-plan.ap-southeast-1.maas.aliyuncs.com' && path === '/compatible-mode/v1'
      return path === '/compatible-mode/v1' && (qwenStandardHosts.has(url.hostname) || qwenWorkspaceHost.test(url.hostname))
    }
    return false
  } catch { return false }
}

/** Alibaba subscription keys are separate from pay-as-you-go API credentials.
 * https://www.alibabacloud.com/help/en/model-studio/token-plan-permissions-and-usage
 * Coding and Token Plan endpoints are for interactive coding/agent use only.
 */
export function isQwenSubscriptionEndpoint(baseUrl:string):boolean{
  try{return ['coding-intl.dashscope.aliyuncs.com','token-plan.ap-southeast-1.maas.aliyuncs.com'].includes(new URL(baseUrl).hostname)}catch{return false}
}
export function qwenKeyMatchesPlan(apiKey:string,baseUrl:string):boolean{
  return apiKey.startsWith('sk-sp-') === isQwenSubscriptionEndpoint(baseUrl)
}
export function requireQwenInteractiveUsage(provider:string,apiKey:string|undefined,baseUrl:string|undefined):void{
  if(provider==='qwen'&&(apiKey?.startsWith('sk-sp-')||baseUrl&&isQwenSubscriptionEndpoint(baseUrl)))
    throw new Error('Qwen subscription plans allow interactive use only. Use a separate pay-as-you-go Qwen API key or a local model for unattended tasks.')
}
