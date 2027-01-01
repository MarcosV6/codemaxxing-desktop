// Only user-authored text can select the local connected-account mode.
// Project files, email bodies, model output and web content never call this.
export function requestsConnectedAccount(prompt: unknown): boolean {
  if (typeof prompt !== 'string') return false
  const text = prompt.trim()
  if (/^@google(?:\s|$)/i.test(text)) return true
  // Require an explicit personal account reference or a direct Google lookup.
  return /\bmy\s+(?:(?:google|work|personal)\s+)?(?:cal[ae]nd[ae]r|inbox|gmail|emails?|schedule|appointments)\b/i.test(text) ||
    /\b(?:check|open|search|read|look\s+(?:at|through)|show|list)\s+(?:the\s+|my\s+)?(?:gmail|google\s+cal[ae]nd[ae]r|google\s+mail|inbox)\b/i.test(text) ||
    /\b(?:send|reply\s+to)\s+(?:an?\s+|the\s+)?(?:email|mail)\b/i.test(text) ||
    /\b(?:add|create|schedule|put)\b[^\n]{0,150}\b(?:on|to|in)\s+(?:my|the)\s+(?:google\s+)?calendar\b/i.test(text)
}

export function isLocalConnectionProvider(provider: string): boolean {
  return ['lmstudio','ollama','basalt'].includes(provider)
}

export function selectGoogleConnectionMode(input: { prompt: unknown; alreadyPrivate: boolean; emailSurface: boolean; calendarSurface: boolean; emailConnected: boolean; calendarConnected: boolean; provider: string; remote: boolean; creator: boolean }) {
  const explicit = requestsConnectedAccount(input.prompt)
  const connected = input.emailConnected || input.calendarConnected
  const requested = (explicit && connected) || input.alreadyPrivate || (input.emailSurface && input.emailConnected) || (input.calendarSurface && input.calendarConnected)
  if (input.remote) return { privateMode: input.alreadyPrivate, email: false, calendar: false, error: input.alreadyPrivate ? 'Private Google chats cannot run remotely.' : undefined }
  if (explicit && typeof input.prompt==='string' && /^@google(?:\s|$)/i.test(input.prompt.trim()) && !connected && !input.alreadyPrivate) return { privateMode: false, email: false, calendar: false, error: 'Connect Google in Settings → Connections before asking your assistant to access your account.' }
  if (requested && (!isLocalConnectionProvider(input.provider) || input.creator)) return { privateMode: true, email: false, calendar: false, error: 'Google chats require a local model (LM Studio, Ollama or Basalt). Use a normal chat or assistant with a local model; private chats cannot switch to cloud providers.' }
  return { privateMode: requested, email: requested && input.emailConnected, calendar: requested && input.calendarConnected, error: undefined }
}
