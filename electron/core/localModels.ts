import type { LocalModelInfo } from '../../src/types/localModels'

type RecordValue = Record<string, unknown>
const record = (v: unknown): RecordValue => v && typeof v === 'object' ? v as RecordValue : {}
const rows = (v: unknown): RecordValue[] => Array.isArray(v) ? v.map(record) : []
const str = (v: unknown): string | undefined => typeof v === 'string' && v.length > 0 ? v : undefined
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
const flag = (v: unknown): boolean | undefined => typeof v === 'boolean' ? v : undefined

/** LM Studio native v1 lists downloaded models and each loaded instance. Use
 * the actual instance ID for requests, not the human-readable display name. */
export function parseLMStudioV1(payload: unknown): LocalModelInfo[] | null {
  const data = record(payload)
  if (!Array.isArray(data.models)) return null
  return rows(data.models).flatMap<LocalModelInfo>(m => {
    const key = str(m.key)
    if (!key || m.type !== 'llm') return []
    const capabilities = record(m.capabilities)
    const base = {
      name: str(m.display_name) ?? key,
      quantization: str(record(m.quantization).name),
      sizeBytes: num(m.size_bytes),
      maxContextLength: num(m.max_context_length),
      supportsVision: flag(capabilities.vision),
      supportsTools: flag(capabilities.trained_for_tool_use),
    }
    const loaded = rows(m.loaded_instances).flatMap(instance => {
      const id = str(instance.id)
      return id ? [{ ...base, id, loaded: true, contextLength: num(record(instance.config).context_length) }] : []
    })
    return loaded.length ? loaded : [{ ...base, id: key, loaded: false }]
  })
}

/** Legacy LM Studio API. A model's maximum context is not its allocated context. */
export function parseLMStudioV0(payload: unknown): LocalModelInfo[] | null {
  const data = record(payload)
  if (!Array.isArray(data.data)) return null
  return rows(data.data).flatMap(m => {
    const id = str(m.id)
    if (!id || m.type === 'embeddings' || m.type === 'embedding' || m.type === 'decision') return []
    const capabilities = Array.isArray(m.capabilities) ? m.capabilities : undefined
    const state = str(m.state)
    return [{ id, name: id, loaded: state ? state === 'loaded' : undefined,
      contextLength: num(m.loaded_context_length), maxContextLength: num(m.max_context_length),
      quantization: str(m.quantization),
      supportsVision: m.type === 'vlm' ? true : capabilities?.includes('vision'),
      supportsTools: capabilities?.includes('tool_use') }]
  })
}

export function parseOpenAIModels(payload: unknown, runtimeContext = false): LocalModelInfo[] | null {
  const data = record(payload)
  if (!Array.isArray(data.data)) return null
  return rows(data.data).flatMap(m => {
    const id = str(m.id)
    if (!id) return []
    const allocated = runtimeContext ? num(record(m.meta).n_ctx) ?? num(m.context_length) : undefined
    return [{ id, name: id, ...(allocated && allocated > 0 ? { contextLength: allocated } : {}),
      maxContextLength: num(record(m.meta).n_ctx_train) ?? (runtimeContext ? num(m.max_context_length) : num(m.context_length)) }]
  })
}

/** Ollama's /api/ps reports runtime allocation; /api/tags or /v1/models
 * lists installed weights whether they are running or not. */
export function enrichOllamaModels(models: LocalModelInfo[], payload: unknown): LocalModelInfo[] {
  const data = record(payload)
  if (!Array.isArray(data.models)) return models
  const running = rows(data.models)
  return models.map(model => {
    const active = running.find(m => m.name === model.id || m.model === model.id)
    return active ? { ...model, loaded: true, contextLength: num(active.context_length),
      runtimeBytes: num(active.size), gpuBytes: num(active.size_vram), quantization: str(record(active.details).quantization_level) }
      : { ...model, loaded: false }
  })
}

export async function getJson(url: string, token?: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect:'error',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined })
    return response.ok ? await response.json() : null
  } catch { return null }
}
