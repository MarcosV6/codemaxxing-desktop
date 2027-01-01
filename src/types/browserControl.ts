/** Shared contracts for the agent's visible, session-bound browser command bridge. */
export type SessionPermission = 'ask' | 'trusted' | 'browser-auto'
export type BrowserAction = 'navigate'|'read'|'screenshot'|'click'|'type'|'scroll'|'inspect'|'tabs'|'history'|'bookmarks'|'select'
export type BrowserCommand = {
  action: BrowserAction
  url?: string; selector?: string; text?: string; submit?: boolean; direction?: string
  operation?: string; targetId?: string; value?: string
}
export type BrowserRequest = BrowserCommand & { id: string; sessionId: string; tabId: string }
export type BrowserResult = { ok: boolean; error?: string; title?: string; url?: string; text?: string; base64?: string; activeTabId?: string }
export const BROWSER_TOOL_NAMES = ['browser_navigate','browser_read','browser_screenshot','browser_click','browser_type','browser_scroll','browser_inspect','browser_tabs','browser_history','browser_bookmarks','browser_select'] as const

export function browserHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null
  try {
    const u=new URL(raw)
    return ['http:','https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null
  } catch { return null }
}
export function isRoutineBrowserAction(name: string, args: Record<string,unknown>): boolean {
  if (name === 'browser_navigate') return !!browserHttpUrl(args.url)
  if (name === 'browser_scroll') return !args.direction || ['down','up','top','bottom'].includes(String(args.direction))
  if (name === 'browser_tabs') return ['open','switch'].includes(String(args.operation)) && (args.operation !== 'switch' || typeof args.targetId === 'string')
  if (name === 'browser_bookmarks') return args.operation === 'save'
  // Clicks, typing, selection, form submission, history (potential POST replay),
  // closing tabs and deleting bookmarks still require explicit review.
  return false
}

/** Explicit interactive-browser permission is separate from routine trust.
 * Only the enumerated, session-bound browser bridge actions qualify.
 * Shared saved-site removal and non-browser tools still need approval. */
export function isAutoBrowserAction(name: string, args: Record<string, unknown>): boolean {
  if (isRoutineBrowserAction(name,args)) return true
  if (name === 'browser_click') return (typeof args.selector === 'string' && !!args.selector.trim()) || (typeof args.text === 'string' && !!args.text.trim())
  if (name === 'browser_type') return typeof args.selector === 'string' && !!args.selector.trim() && typeof args.text === 'string' && (args.submit === undefined || typeof args.submit === 'boolean')
  if (name === 'browser_select') return typeof args.selector === 'string' && !!args.selector.trim() && typeof args.value === 'string'
  if (name === 'browser_history') return ['back','forward','reload'].includes(String(args.operation))
  if (name === 'browser_tabs') return args.operation === 'close' && typeof args.targetId === 'string' && !!args.targetId
  return false
}
