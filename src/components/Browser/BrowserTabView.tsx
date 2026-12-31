import React, { useRef, useEffect } from 'react'
import type { BrowserTabState } from '../../store/appStore'

export interface BrowserWebview {
  src: string
  addEventListener: (type: string, listener: (event: any) => void) => void
  removeEventListener: (type: string, listener: (event: any) => void) => void
  loadURL: (url: string) => Promise<void>
  getTitle: () => string
  getURL: () => string
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>
  capturePage: () => Promise<{ toDataURL: () => string }>
  canGoBack?: () => boolean
  canGoForward?: () => boolean
  goBack: () => void
  goForward: () => void
  reload: () => void
  stop: () => void
}

/**
 * One browser tab = one <webview> (isolated `persist:cmx-browser` partition,
 * shared cookies across tabs). Stays mounted while the tab exists so its page
 * keeps its state when you switch away. BrowserMode controls visibility +
 * drives whichever is active; this component just renders the webview, loads
 * the tab's initial URL, and reports nav state back up.
 */
export function BrowserTabView({ tab, onUpdate, registerEl, onDomReady, onLoadError }: {
  tab: BrowserTabState
  onUpdate: (patch: Partial<BrowserTabState>) => void
  registerEl: (id: string, el: BrowserWebview | null) => void
  onDomReady: (id: string) => void
  onLoadError: (message: string) => void
}) {
  const webviewRef = useRef<BrowserWebview | null>(null)
  const loadedRef = useRef(false)
  const initialUrl = useRef(tab.url)

  useEffect(() => {
    const wv = webviewRef.current
    if (!wv) return
    registerEl(tab.id, wv)
    // The webview boots on about:blank and fires real navigation/title events
    // for it. Letting those through writes "about:blank" into the tab, which
    // dismisses the start page (it shows only while tab.url is empty) and
    // reads as a junk tab. Blank-page events are never user-meaningful — drop.
    const isBlank = (v?: string) => !v || v === 'about:blank'
    const onStart = () => { onLoadError(''); onUpdate({ loading: true }) }
    const onFail = (e: { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }) => { if (e.isMainFrame !== false && e.errorCode !== -3) { onLoadError(e.errorDescription || 'Check your connection and try again.'); onUpdate({ loading: false }) } }
    const onStop = () => {
      const t = wv.getTitle?.() || ''
      onUpdate({ loading: false, ...(isBlank(t) ? {} : { title: t }) })
    }
    const onNav = (e: { url?: string }) => { if (!isBlank(e?.url)) onUpdate({ url: e!.url! }) }
    const onTitle = (e: { title?: string }) => { if (!isBlank(e?.title)) onUpdate({ title: e!.title! }) }
    const onReady = () => {
      // about:blank fires dom-ready first; then load the tab's real URL once.
      if (!loadedRef.current && initialUrl.current) {
        loadedRef.current = true
        try { void wv.loadURL(initialUrl.current).catch(() => onLoadError('Check your connection and try again.')) } catch { wv.src = initialUrl.current }
      }
      onDomReady(tab.id)
    }
    wv.addEventListener('did-fail-load', onFail)
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStop)
    wv.addEventListener('did-navigate', onNav)
    wv.addEventListener('did-navigate-in-page', onNav)
    wv.addEventListener('page-title-updated', onTitle)
    wv.addEventListener('dom-ready', onReady)
    return () => {
      wv.removeEventListener('did-fail-load', onFail)
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-navigate', onNav)
      wv.removeEventListener('did-navigate-in-page', onNav)
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('dom-ready', onReady)
      registerEl(tab.id, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id])

  return React.createElement('webview', {
    ref: webviewRef,
    src: 'about:blank',
    partition: 'persist:cmx-browser',
    allowpopups: 'true',
    style: { width: '100%', height: '100%', border: 'none', display: 'flex' } as React.CSSProperties,
  })
}
