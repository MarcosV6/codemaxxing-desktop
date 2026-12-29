/** Preview is intended for local development servers, never arbitrary files or
 * remote sites. Canonical URL parsing catches credentials and numeric host
 * aliases while normalizing localhost to a literal loopback address. */
export function safePreviewUrl(input: string): string {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.username || url.password) {
    throw new Error('Preview requires an HTTP(S) loopback development URL.')
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  return url.href
}

export function isPreviewRequestAllowed(input: string, origin: string, mainFrame: boolean): boolean {
  try {
    const url = new URL(input)
    if (['data:', 'blob:'].includes(url.protocol)) return !mainFrame && (url.protocol === 'data:' || url.origin === origin)
    return new URL(safePreviewUrl(input)).origin === origin
  } catch { return false }
}
