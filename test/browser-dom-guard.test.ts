import { describe, expect, it } from 'vitest'
import { browserNavigationRequiresManual, guardedBrowserResult, guardedBrowserScript } from '../src/components/Browser/browserDomGuard'

describe('browser DOM guard boundary', () => {
  it('requires manual action for explicit mutation URLs including disguised selectors/links', () => {
    for (const url of [
      'https://example.test/account/delete', 'https://example.test/%64elete/4',
      'https://example.test/index?action=sendMessage', 'https://example.test/index?delete=1',
      'https://example.test/index#/account/remove', 'https://example.test/index#action=logout',
      'https://example.test/index#/ui?intent=approve', 'javascript:void(0)',
      'https://user:pass@example.test/', 'https://example.test/%zz',
    ]) expect(browserNavigationRequiresManual(url), url).toBe(true)
    expect(browserNavigationRequiresManual('../revoke', 'https://example.test/settings/page')).toBe(true)
  })
  it('allows ordinary browsing and queries mentioning consequential words as research', () => {
    for (const url of [
      'https://example.test/', 'https://example.test/search?q=how+to+delete+an+account',
      'https://example.test/article?title=send%20message', 'https://example.test/docs#help',
    ]) expect(browserNavigationRequiresManual(url), url).toBe(false)
    expect(browserNavigationRequiresManual('/search?q=purchase', 'https://example.test/')).toBe(false)
  })
  it('accepts only explicit structured operation success and preserves manual block messages', () => {
    for (const v of [true, false, undefined, null, 1, 'ok', {}, { ok: 'true' }, []]) expect(guardedBrowserResult(v).ok).toBe(false)
    expect(guardedBrowserResult({ ok: true })).toEqual({ ok: true })
    expect(guardedBrowserResult({ ok: false, error: 'Manual action required' })).toEqual({ ok: false, error: 'Manual action required' })
  })
  it('serializes model-controlled selector/text as data rather than executable code', () => {
    const request = { action: 'type' as const, selector: '#query\'); throw Error("injected") //', text: '"; alert(1); //\n', submit: false }
    const script = guardedBrowserScript(request)
    expect(script).toContain(JSON.stringify(request))
    // Parsing validates escaped argument construction without executing the
    // browser-dependent function or requiring a DOM in the Node test runner.
    expect(() => new Function(script)).not.toThrow()
  })
})
