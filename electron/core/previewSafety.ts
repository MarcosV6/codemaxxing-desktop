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

/** Bounded, credential-free local readiness probe. Only same-origin redirects. */
export async function checkPreviewUrl(input: string, request = fetch, signal?: AbortSignal): Promise<{ ok: boolean; url?: string; error?: string }> {
  let target: string
  try { target = safePreviewUrl(input) } catch { return { ok: false, error: 'Preview requires an HTTP(S) loopback development URL.' } }
  // Chromium CSP does not support literal IPv6 host sources. Avoid an
  // apparently successful probe followed by a blocked white inspector.
  if (new URL(target).hostname === '[::1]') return { ok: false, error: 'The desktop preview requires an IPv4 loopback URL (127.0.0.1). Use a local server bound to 127.0.0.1.' }
  const origin = new URL(target).origin
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timeout = setTimeout(cancel, 4500)
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const response = await request(target, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: controller.signal })
      try { await response.body?.cancel() } catch { /* already closed */ }
      if (response.ok) return { ok: true, url: target }
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location) {
        const next = safePreviewUrl(new URL(location, target).href)
        if (new URL(next).origin !== origin) return { ok: false, error: 'Preview redirected outside the local server.' }
        target = next
        continue
      }
      return { ok: false, error: `Local server returned HTTP ${response.status}. Check the route and server logs.` }
    }
    return { ok: false, error: 'Local server redirected too many times.' }
  } catch {
    return { ok: false, error: signal?.aborted ? 'Preview check cancelled.' : 'Could not reach the local URL. Check that the development server is running and the port is correct.' }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}
