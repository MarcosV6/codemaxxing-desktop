import type { RuntimeTelemetry, ContextWindowSource } from '../types/runtimeTelemetry'

export const formatRuntimeTokens = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1024 && n % 1024 === 0 ? `${n / 1024}K` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
const validTokens = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/** Expose actual runtime allocation separately from a guessed compaction
 * budget. Cloud providers should not show a static guess as a capacity. */
export function contextReading(stats: RuntimeTelemetry | null, local: boolean, catalogAllocation?: number) {
  let source: ContextWindowSource | undefined = stats?.contextWindowSource
  let tokens = stats?.contextWindow
  if (local && (!source || source === 'estimate') && validTokens(catalogAllocation)) {
    source = 'runtime'
    tokens = catalogAllocation
  }
  if (!validTokens(tokens) || (!local && source !== 'provider' && source !== 'runtime')) return null
  return { tokens, source: source ?? 'estimate', verified: source === 'provider' || source === 'runtime' }
}

export function speedReading(stats: RuntimeTelemetry | null): {label: string; detail: string} | null {
  if (!stats?.isLocal || typeof stats.tokensPerSecond !== 'number' || !Number.isFinite(stats.tokensPerSecond) || stats.tokensPerSecond <= 0 || !stats.throughputSource) return null
  const observed = stats.throughputSource === 'observed-stream'
  const value = stats.tokensPerSecond >= 100 ? Math.round(stats.tokensPerSecond) : stats.tokensPerSecond.toFixed(1)
  return { label: `${observed ? '~' : ''}${value} tok/s`, detail: observed ? 'Approximate streamed output rate from provider-reported token count and client arrival times; not GPU decode speed' : 'Runtime-reported generation speed; does not establish GPU residency' }
}
