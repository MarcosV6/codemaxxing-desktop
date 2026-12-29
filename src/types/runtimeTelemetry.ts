/** Runtime measurements are distinct from internal conservative context budgets. */
export type ContextWindowSource = 'runtime' | 'provider' | 'estimate' | 'app-limit'
export type ThroughputSource = 'server' | 'observed-stream'
export interface RuntimeTelemetry {
  tokensPerSecond: number | null
  contextWindow: number
  isLocal: boolean
  /** Optional only for older/mock IPC payloads: missing provenance is unverified. */
  contextWindowSource?: ContextWindowSource
  throughputSource?: ThroughputSource
  /** Last inference request's reported input count (not total session history). */
  promptTokens?: number | null
}

/** A local address does not guarantee offline routing or GPU residency. */
export function isLocalEndpoint(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false
  // A custom public hostname is not proof of local hardware. Treat only
  // loopback, private-network, mDNS or Tailscale addresses as local-ish.
  // Even these can proxy requests elsewhere; do not infer GPU residency.
  try {
    const host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host === '::1' || /(?:^|\.)localhost$/.test(host) || /\.(?:local|ts\.net)$/.test(host)) return true
    if (/(?:^fc|^fd|^fe[89ab])[0-9a-f]*:/i.test(host)) return true
    const octets = host.split('.').map(Number)
    if (octets.length === 4 && octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
      const [a, b] = octets
      return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)
    }
    return false
  } catch { return false }
}
