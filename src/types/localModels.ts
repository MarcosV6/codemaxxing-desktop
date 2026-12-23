/** Metadata reported by a local inference server (never inferred from a name). */
export interface LocalModelInfo {
  id: string
  name: string
  loaded?: boolean
  contextLength?: number
  maxContextLength?: number
  quantization?: string
  sizeBytes?: number
  supportsVision?: boolean
  supportsTools?: boolean
  gpuBytes?: number
  runtimeBytes?: number
}
