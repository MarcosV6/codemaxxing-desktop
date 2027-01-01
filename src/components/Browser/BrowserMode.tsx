import { browserHttpUrl, type BrowserRequest, type BrowserResult } from '../../types/browserControl'
import { BrandMark } from '../Shared/BrandMark'
import React, { useRef, useEffect, useState, useCallback } from 'react'
import { useAppStore } from '../../store/appStore'
import { BrowserTabView, type BrowserWebview } from './BrowserTabView'
import { BrowserSpaces } from './BrowserSpaces'
import { BrowserTabStrip } from './BrowserTabStrip'
import { BrowserAssistant } from './BrowserAssistant'
import { NewTabPage } from './NewTabPage'
import { useBrowserSpaces } from './useBrowserSpaces'
import { ResizeHandle } from '../Shared/Resizable'
import { useResizablePanel } from '../Shared/useResizablePanel'
import './browser-studio.css'
import {
  ArrowLeft, Plus, ChevronLeft, ChevronRight, RotateCw, X, Search, Globe,
  ShieldCheck, Sparkles, Cpu, BookMarked,
} from 'lucide-react'

type BrowserBridge = {
  onCommand: (cb: (cmd: BrowserRequest) => void) => () => void
  sendResult: (id: string, r: BrowserResult) => void
  ready: () => void
  closed: () => void
}

function normalizeUrl(raw: string): string {
  const u = raw.trim()
  if (!u) return ''
  if (!/^https?:\/\//i.test(u)) {
    return /^[\w-]+(\.[\w-]+)+(\/|$|:)/.test(u) ? 'https://' + u : 'https://duckduckgo.com/?q=' + encodeURIComponent(u)
  }
  return u
}

/**
 * Browser mode — familiar horizontal tabs and an address bar, with saved sites
 * and the assistant available on demand. The page takes the available width.
 * The agent drives whichever tab is active via the browser_* tools.
 */
export function BrowserMode({ onNewSession, onOpenLocalStudio, onOpenWorkspaceNav, integrateCaption = false }: { onNewSession: () => void; onOpenLocalStudio: () => void; onOpenWorkspaceNav?: () => void; integrateCaption?: boolean }) {
  const tabs = useAppStore((s) => s.browserTabs)
  const activeId = useAppStore((s) => s.activeBrowserTabId)
  const activeSessionId = useAppStore((s) => s.activeSessionId)
  // Per-session ownership: the tab strip lists only THIS session's tabs, but every
  // session's webviews stay mounted below (unmounting reloads pages).
  const sessionKey = activeSessionId ?? 'transient'
  const sessionTabs = tabs.filter((t) => t.sessionId === sessionKey)
  const addBrowserTab = useAppStore((s) => s.addBrowserTab)
  const closeBrowserTab = useAppStore((s) => s.closeBrowserTab)
  const setActiveBrowserTab = useAppStore((s) => s.setActiveBrowserTab)
  const updateBrowserTab = useAppStore((s) => s.updateBrowserTab)
  const exitBrowser = useAppStore((s) => s.exitBrowser)

  const right = useResizablePanel({ storageKey: 'browser-assistant-right', defaultWidth: 340, min: 280, max: 640, dock: 'right' })
  const browserSpaces = useBrowserSpaces()
  // Assistant placement: docked beside the page (default) or floating over it.
  // The docked column is resizable. Persisted so it sticks across sessions.
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [workspaceWidth, setWorkspaceWidth] = useState(1100)
  useEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWorkspaceWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const [savedOpen, setSavedOpen] = useState(false)
  const savedPanelRef = useRef<HTMLElement>(null)
  const savedTriggerRef = useRef<HTMLButtonElement>(null)
  const savedCloseRef = useRef<HTMLButtonElement>(null)
  const [assistantDock, setAssistantDock] = useState<'float' | 'right'>('right')
  const [assistantFocus, setAssistantFocus] = useState(false)
  const compact = workspaceWidth < 740
  const assistantWidth = Math.min(right.width, Math.max(300, workspaceWidth - 390))
  const toggleAssistantDock = useCallback(() => setAssistantDock(d => d === 'right' ? 'float' : 'right'), [])
  const els = useRef(new Map<string, BrowserWebview>())
  const domReady = useRef(new Set<string>())
  const activeIdRef = useRef(activeId)
  useEffect(() => { activeIdRef.current = activeId }, [activeId])

  const [urlDraft, setUrlDraft] = useState('')
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [assistantVisible, setAssistantVisible] = useState(false)
  const [pageErrors, setPageErrors] = useState<Record<string, string>>({})
  const displayAssistant = assistantOpen && assistantVisible && (!compact || assistantFocus)
  const openAssistant = () => { setSavedOpen(false); setAssistantOpen(true); setAssistantVisible(true); setAssistantFocus(true) }
  const selectPage = () => { setAssistantVisible(false); setAssistantFocus(false) }
  const closeSaved = useCallback((restoreFocus = false) => {
    setSavedOpen(false)
    if (restoreFocus) savedTriggerRef.current?.focus()
  }, [])
  useEffect(() => {
    if (!savedOpen) return
    savedCloseRef.current?.focus()
    const onDown = (event: MouseEvent) => {
      if (!savedPanelRef.current?.contains(event.target as Node) && !savedTriggerRef.current?.contains(event.target as Node)) closeSaved()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closeSaved(true) }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [savedOpen, closeSaved])
  // Switching conversations or leaving Browser must not restore a stale popup.
  useEffect(() => { closeSaved() }, [sessionKey, closeSaved])
  useEffect(() => { if (workspaceWidth === 0) closeSaved() }, [workspaceWidth, closeSaved])

  // Entering the browser via a browser-type session bypasses the openBrowserPanel
  // path that seeds a tab, so make sure there's always at least one tab open.
  useEffect(() => {
    // Fresh read (not the render-scope list): StrictMode double-fires effects
    // and the stale closure would seed TWO tabs.
    const fresh = useAppStore.getState()
    const key = fresh.activeSessionId ?? 'transient'
    if (!fresh.browserTabs.some((t) => t.sessionId === key)) addBrowserTab()
  }, [sessionTabs.length, sessionKey, addBrowserTab])
  const activeTab = sessionTabs.find((t) => t.id === activeId) || null
  useEffect(() => { setUrlDraft(activeTab?.url || '') }, [activeTab?.url, activeId])
  // The active tab as a saveable site (null on a blank tab) — used by the
  // saved-sites popup's "pin current" / "add current to folder" actions.
  const current = activeTab?.url ? { title: activeTab.title || activeTab.url, url: activeTab.url } : null

  const getActiveEl = () => (activeIdRef.current ? els.current.get(activeIdRef.current) : undefined)

  const registerEl = useCallback((id: string, el: BrowserWebview | null) => {
    if (el) els.current.set(id, el)
    else { els.current.delete(id); domReady.current.delete(id) }
  }, [])

  const signalReady = () => { try { (window as unknown as { electron?: { browser?: BrowserBridge } }).electron?.browser?.ready() } catch { /* noop */ } }
  const onDomReady = useCallback((id: string) => {
    domReady.current.add(id)
    if (id === activeIdRef.current) signalReady()
  }, [])
  // when the active tab changes, let main know it can drive the (ready) webview
  useEffect(() => { if (activeId && domReady.current.has(activeId)) signalReady() }, [activeId])

  const navigateActive = (raw: string) => {
    const u = normalizeUrl(raw)
    if (!u) return
    const tabId = activeIdRef.current
    const el = getActiveEl()
    if (tabId) setPageErrors(old => ({ ...old, [tabId]: '' }))
    if (el) {
      try { void el.loadURL(u).catch(error => { if (tabId) setPageErrors(old => ({ ...old, [tabId]: String(error?.message || 'Page could not load.') })) }) }
      catch { el.src = u }
    }
    if (tabId) updateBrowserTab(tabId, { url: u, title: u })
    setUrlDraft(u)
  }

  // ── Agent control ── one handler drives whichever tab is active.
  useEffect(() => {
    const api = (window as unknown as { electron?: { browser?: BrowserBridge } }).electron?.browser
    if (!api) return
    const visibleCheck = `el=>!!el && el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden' && !el.disabled && el.getAttribute('aria-disabled')!=='true'`
    const clickJs = (selector?: string, text?: string) => `(()=>{const visible=${visibleCheck};let els;
      if(${JSON.stringify(!!selector)})els=[...document.querySelectorAll(${JSON.stringify(selector||'')})].filter(visible);
      else {const needle=${JSON.stringify((text||'').trim().toLowerCase())};els=[...document.querySelectorAll('a,button,[role="button"],input[type="submit"],input[type="button"],summary')].filter(e=>visible(e)&&((e.innerText||e.getAttribute('aria-label')||e.value||'')+'').trim().toLowerCase()===needle);}
      if(els.length!==1)return false;const el=els[0];const anchor=el.closest('a[href]');if(anchor){try{const u=new URL(anchor.getAttribute('href'),location.href);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return false}catch{return false}}el.scrollIntoView({block:'center'});el.click();return true})()`
    const typeJs = (selector: string, text: string, submit: boolean) => `(()=>{
      const visible=${visibleCheck},els=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(visible);
      if(els.length!==1)return false;const el=els[0];
      if(!(el instanceof HTMLTextAreaElement)&&!(el instanceof HTMLInputElement))return false;
      if(el.readOnly||['password','file','hidden','checkbox','radio','submit','button','reset'].includes(el.type)||(el.autocomplete||'').toLowerCase().match(/password|one-time-code|cc-/))return false;
      el.focus();
      const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      const desc=Object.getOwnPropertyDescriptor(proto,'value');if(!desc?.set)return false;
      desc.set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
      ${submit ? `if(el.form){el.form.requestSubmit()}else{const k={key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true};el.dispatchEvent(new KeyboardEvent('keydown',k));el.dispatchEvent(new KeyboardEvent('keyup',k));}` : ''}
      return true;
    })()`
    const inspectJs = `(()=>{const visible=${visibleCheck};const path=e=>{if(e.id&&document.querySelectorAll('#'+CSS.escape(e.id)).length===1)return '#'+CSS.escape(e.id);const p=[];while(e&&e.nodeType===1&&p.length<15){let n=1,t=e;while((t=t.previousElementSibling))if(t.localName===e.localName)n++;p.unshift(e.localName+':nth-of-type('+n+')');e=e.parentElement}return p.join(' > ')};
      return [...document.querySelectorAll('a[href],button,input,textarea,select,[role="button"],summary')].filter(e=>visible(e)&&!['password','hidden','file'].includes(e.type)).slice(0,80).map(e=>({selector:path(e),tag:e.localName,type:e.type||undefined,label:(e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.innerText||e.getAttribute('placeholder')||e.getAttribute('title')||'').trim().slice(0,140),href:e.localName==='a'?e.getAttribute('href')?.slice(0,512):undefined,options:e.localName==='select'?[...e.options].slice(0,25).map(o=>({value:o.value.slice(0,200),label:o.text.slice(0,100)})):undefined}))})()`
    const selectJs=(selector:string,value:string)=>`(()=>{const visible=${visibleCheck};const els=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(visible);if(els.length!==1||!(els[0] instanceof HTMLSelectElement))return false;const el=els[0];if(![...el.options].some(o=>!o.disabled&&o.value===${JSON.stringify(value)}))return false;el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`
    const scrollJs = (direction: string, selector?: string) => {
      if (selector) return `(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(el){el.scrollIntoView({block:'center'});return true}return false})()`
      const m: Record<string, string> = {
        down: 'window.scrollBy(0,Math.round(innerHeight*0.9))',
        up: 'window.scrollBy(0,-Math.round(innerHeight*0.9))',
        top: 'window.scrollTo(0,0)',
        bottom: 'window.scrollTo(0,document.body.scrollHeight)',
      }
      return `(()=>{${m[direction] || m.down};return true})()`
    }
    // Wait for a navigation that an action (e.g. type+submit) may trigger —
    // resolves on the next did-stop-loading or after a short timeout.
    const waitForSettle = (wv: BrowserWebview, ms: number) => new Promise<void>((resolve) => {
      const done = () => { wv.removeEventListener('did-stop-loading', done); clearTimeout(t); resolve() }
      const t = setTimeout(() => { wv.removeEventListener('did-stop-loading', done); resolve() }, ms)
      wv.addEventListener('did-stop-loading', done)
    })
    const loadAndWait = (wv: BrowserWebview, target: string) => new Promise<void>((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer)
        wv.removeEventListener('did-stop-loading', done)
        wv.removeEventListener('did-fail-load', fail)
      }
      const done = () => { clean(); resolve() }
      const fail = (event: { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }) => {
        if (event.isMainFrame === false || event.errorCode === -3) return
        clean(); reject(new Error(event.errorDescription || 'Page could not load.'))
      }
      const timer = setTimeout(() => { clean(); reject(new Error('Page load timed out.')) }, 20_000)
      wv.addEventListener('did-stop-loading', done)
      wv.addEventListener('did-fail-load', fail)
      try { void wv.loadURL(target).catch(error => { clean(); reject(error) }) } catch { wv.src = target }
    })
    const unsub = api.onCommand(async (cmd) => {
      const state = useAppStore.getState()
      const tab = state.browserTabs.find(t => t.id === cmd.tabId && t.sessionId === cmd.sessionId)
      const bound=()=>{const s=useAppStore.getState();return s.activeSessionId===cmd.sessionId&&s.activeBrowserTabId===cmd.tabId&&s.browserTabs.some(t=>t.id===cmd.tabId&&t.sessionId===cmd.sessionId)}
      const reply = (r: BrowserResult) => { try { api.sendResult(cmd.id, r) } catch { /* noop */ } }
      if (!tab || !bound()) { reply({ ok: false, error: 'The selected browser tab or session changed or closed; start a new task.' }); return }
      try {
        if(cmd.action==='tabs'){
          const mine=state.browserTabs.filter(t=>t.sessionId===cmd.sessionId)
          if(cmd.operation==='list'){reply({ok:true,text:JSON.stringify(mine.map(t=>({id:t.id,title:t.title,url:t.url,active:t.id===cmd.tabId}))).slice(0,16000)});return}
          if(cmd.operation==='open'){
            if(mine.length>=30){reply({ok:false,error:'Tab limit reached.'});return}
            addBrowserTab()
          }else if(cmd.operation==='switch'||cmd.operation==='close'){
            const target=mine.find(t=>t.id===cmd.targetId)
            if(!target){reply({ok:false,error:'Tab ID is not in this conversation.'});return}
            if(cmd.operation==='switch')setActiveBrowserTab(target.id)
            else if(mine.length>1)closeBrowserTab(target.id)
            else{reply({ok:false,error:'Cannot close the last tab during an agent run.'});return}
          }else{reply({ok:false,error:'Invalid tab operation.'});return}
          const next=useAppStore.getState()
          reply({ok:true,text:'Browser '+cmd.operation+' completed. Active tab: '+next.activeBrowserTabId,activeTabId:next.activeBrowserTabId||undefined});return
        }
        if(cmd.action==='bookmarks'){
          reply(browserSpaces.agentBookmarks(cmd.operation,cmd.targetId,tab));return
        }
        // An explicitly opened blank tab may not have reached dom-ready yet.
        // Never retarget to another session/tab while waiting.
        for(let i=0;i<30&&bound()&&(!els.current.get(cmd.tabId)||!domReady.current.has(cmd.tabId));i++)await new Promise(r=>setTimeout(r,100))
        const wv=bound()?els.current.get(cmd.tabId):undefined
        if(!wv||!domReady.current.has(cmd.tabId)){reply({ok:false,error:'Browser tab is not ready or selection changed.'});return}
        if(cmd.action==='inspect'){
          const controls=await wv.executeJavaScript(inspectJs)
          reply({ok:true,text:JSON.stringify(controls??[]).slice(0,16000),url:wv.getURL?.(),title:wv.getTitle?.()});return
        }
        if(cmd.action==='history'){
          if(cmd.operation==='back'&&!wv.canGoBack?.()){reply({ok:false,error:'No previous page.'});return}
          if(cmd.operation==='forward'&&!wv.canGoForward?.()){reply({ok:false,error:'No forward page.'});return}
          if(!['back','forward','reload'].includes(cmd.operation||'')){reply({ok:false,error:'Invalid history operation.'});return}
          const settled=waitForSettle(wv,5000)
          if(cmd.operation==='back')wv.goBack();else if(cmd.operation==='forward')wv.goForward();else wv.reload()
          await settled
          reply({ok:true,url:wv.getURL?.(),title:wv.getTitle?.()});return
        }
        if(cmd.action==='select'){
          const selected=await wv.executeJavaScript(selectJs(cmd.selector||'',cmd.value||''))
          reply({ok:!!selected,error:selected?undefined:'No unique visible select with that enabled option.'});return
        }
        if (cmd.action === 'navigate') {
          if (!cmd.url || !browserHttpUrl(cmd.url)) { reply({ ok: false, error: 'Only ordinary HTTP(S) URLs are supported.' }); return }
          await loadAndWait(wv, cmd.url)
          if (useAppStore.getState().browserTabs.some(t => t.id === cmd.tabId && t.sessionId === cmd.sessionId)) updateBrowserTab(cmd.tabId, { url: wv.getURL?.() || cmd.url })
          reply({ ok: true, url: wv.getURL?.() || cmd.url, title: wv.getTitle?.() || '' })
        } else if (cmd.action === 'read') {
          const text = await wv.executeJavaScript('document.body ? document.body.innerText : ""', true)
          reply({ ok: true, url: wv.getURL?.() || '', title: wv.getTitle?.() || '', text: String(text || '').slice(0, 12_000) })
        } else if (cmd.action === 'screenshot') {
          const img = await wv.capturePage()
          reply({ ok: true, base64: img.toDataURL().replace(/^data:image\/\w+;base64,/, '') })
        } else if (cmd.action === 'click') {
          const clicked = await wv.executeJavaScript(clickJs(cmd.selector, cmd.text), true)
          reply({ ok: !!clicked, error: clicked ? undefined : 'no unique visible matching element' })
        } else if (cmd.action === 'type') {
          if (!cmd.selector) { reply({ ok: false, error: 'no selector' }); return }
          const typed = await wv.executeJavaScript(typeJs(cmd.selector, cmd.text || '', !!cmd.submit), true)
          if (!typed) { reply({ ok: false, error: 'No unique writable ordinary text field; credentials must be entered by the user.' }); return }
          if (cmd.submit) {
            await waitForSettle(wv, 8_000)
            if (useAppStore.getState().browserTabs.some(t => t.id === cmd.tabId && t.sessionId === cmd.sessionId)) updateBrowserTab(cmd.tabId, { url: wv.getURL?.() || '' })
          }
          reply({ ok: true, url: wv.getURL?.() || '', title: wv.getTitle?.() || '' })
        } else if (cmd.action === 'scroll') {
          const scrolled = await wv.executeJavaScript(scrollJs(cmd.direction || 'down', cmd.selector), true)
          reply({ ok: !!scrolled, error: scrolled ? undefined : 'no matching element' })
        } else {
          reply({ ok: false, error: 'unknown action' })
        }
      } catch (e) {
        reply({ ok: false, error: (e as Error)?.message || String(e) })
      }
    })
    return () => { unsub?.(); try { api.closed() } catch { /* noop */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const iconBtn = 'browser-control browser-studio-control focus-ring'

  return (
    <div ref={workspaceRef} className="browser-workspace browser-studio relative flex-1 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--theme-bg-subtle)' }}>
      <BrowserTabStrip integrateCaption={integrateCaption} onOpenWorkspaceNav={onOpenWorkspaceNav} tabs={sessionTabs} activeId={activeId} onSelect={id => { closeSaved(); setActiveBrowserTab(id); if (compact) selectPage() }} onClose={closeBrowserTab} onAdd={() => { closeSaved(); addBrowserTab(); if (compact) selectPage() }} />
      <header className="browser-studio-toolbar" aria-label="Browser navigation">
        <button onClick={() => getActiveEl()?.goBack?.()} className={iconBtn} title="Back" aria-label="Back"><ChevronLeft size={17}/></button>
        <button onClick={() => getActiveEl()?.goForward?.()} className={iconBtn} title="Forward" aria-label="Forward"><ChevronRight size={17}/></button>
        <button onClick={() => { const el = getActiveEl(); if (activeTab?.loading) el?.stop?.(); else el?.reload?.() }} className={iconBtn} title={activeTab?.loading ? 'Stop' : 'Reload'} aria-label={activeTab?.loading ? 'Stop' : 'Reload'}>{activeTab?.loading ? <X size={16}/> : <RotateCw size={16}/>}</button>
        <form className="browser-address-shell browser-studio-address" onSubmit={event => { event.preventDefault(); navigateActive(urlDraft); setAssistantFocus(false) }}>
          {activeTab?.url ? (/^https:\/\//i.test(activeTab.url) ? <ShieldCheck size={15} aria-label="HTTPS connection"/> : <Globe size={15} aria-label="Non-HTTPS connection"/>) : <Search size={15}/>}
          <input value={urlDraft} onChange={e=>setUrlDraft(e.target.value)} onFocus={e=>e.currentTarget.select()} placeholder="Search or enter a URL" aria-label="Browser address" className="flex-1 min-w-0 bg-transparent outline-none"/>
          <button type="submit" className="browser-address-enter" aria-label="Go to address">↵</button>
        </form>
        <button ref={savedTriggerRef} type="button" onClick={() => setSavedOpen(value => !value)} className={`browser-studio-mode browser-saved-trigger focus-ring ${savedOpen ? 'is-active' : ''}`} aria-expanded={savedOpen} aria-controls="browser-saved-panel" title="Saved sites and collections" aria-label="Saved sites and collections"><BookMarked size={16}/><span>Saved</span></button>
        <button onClick={onOpenLocalStudio} className={iconBtn} title="Local model studio" aria-label="Local model studio"><Cpu size={17}/></button>
        <button onClick={displayAssistant ? selectPage : openAssistant} className={`toolbar-chip browser-studio-mode focus-ring ${displayAssistant ? 'is-active' : ''}`} aria-pressed={displayAssistant} aria-label={displayAssistant ? 'Hide browser assistant' : 'Show browser assistant'} title={displayAssistant ? 'Hide browser assistant' : 'Show browser assistant'}><Sparkles size={15}/><span>{displayAssistant ? 'Page focus' : 'Assistant'}</span></button>
        <button onClick={() => { void exitBrowser() }} className={iconBtn} title="Back to sessions" aria-label="Back to sessions"><ArrowLeft size={16}/></button>
      </header>
      <div className="browser-studio-body">
      {/* Saved sites are intentionally an on-demand overlay, never a second
          permanent sidebar. The active webview remains mounted underneath. */}
      {savedOpen && <>
        <button className="browser-saved-dismiss" aria-label="Dismiss saved sites" tabIndex={-1} onClick={() => closeSaved(true)} />
        <aside ref={savedPanelRef} id="browser-saved-panel" className="browser-saved-panel" role="dialog" aria-labelledby="browser-saved-heading">
          <div className="browser-saved-heading">
            <div className="browser-saved-heading-icon"><BookMarked size={19}/></div>
            <div className="browser-saved-heading-text"><strong id="browser-saved-heading">Saved sites</strong><small>Shortcuts and collections</small></div>
            <button ref={savedCloseRef} className={iconBtn} onClick={() => closeSaved(true)} aria-label="Close saved sites" title="Close saved sites"><X size={16}/></button>
          </div>
          <div className="browser-saved-content">
            <BrowserSpaces
              spaces={browserSpaces.spaces}
              current={current}
              onOpen={(url) => { closeSaved(); navigateActive(url); if (compact) selectPage() }}
              pinSite={browserSpaces.pinSite}
              unpin={browserSpaces.unpin}
              addFolder={browserSpaces.addFolder}
              removeFolder={browserSpaces.removeFolder}
              toggleFolder={browserSpaces.toggleFolder}
              addSiteToFolder={browserSpaces.addSiteToFolder}
              removeSiteFromFolder={browserSpaces.removeSiteFromFolder}
            />
          </div>
        </aside>
      </>}

      {/* ── Main: the active tab's page ── */}
      <div className={`browser-page-frame browser-studio-page flex-1 relative overflow-hidden ${compact && displayAssistant ? "browser-page-obscured" : ""}`} id="browser-page-content" role="tabpanel" aria-labelledby={activeId ? `browser-tab-${activeId}` : undefined} style={{ backgroundColor: 'var(--theme-bg)' }}>
        {activeTab?.loading && (
          <div className="browser-progress absolute inset-x-0 top-0 h-[2px] z-50" aria-label="Page loading" />
        )}
        {/* ALL sessions' webviews stay mounted (state survives session
            switches); only the active session's active tab is visible. */}
        {tabs.map((t) => (
          <div key={t.id} style={{ position: 'absolute', inset: 0, display: t.id === activeTab?.id ? 'block' : 'none' }}>
            <BrowserTabView tab={t} onUpdate={(p) => updateBrowserTab(t.id, p)} registerEl={registerEl} onDomReady={onDomReady} onLoadError={(error) => setPageErrors(old => { if (old[t.id] === error) return old; return { ...old, [t.id]: error } })} />
          </div>
        ))}
        {sessionTabs.length === 0 && (
          <div className="browser-newtab absolute inset-0 flex flex-col items-center justify-center gap-5">
            <div className="hero-orbit w-14 h-14">
              <div className="assistant-mark w-full h-full rounded-2xl flex items-center justify-center" style={{ color: 'var(--theme-primary)' }}>
                <BrandMark size={36} />
              </div>
            </div>
            <div className="text-center">
              <div className="text-[22px] font-semibold tracking-tight" style={{ color: 'var(--theme-text)' }}>Your web workspace is ready</div>
              <div className="text-[12px] mt-1" style={{ color: 'var(--theme-muted)' }}>Open a tab and let the agent navigate with you.</div>
            </div>
            <button onClick={() => addBrowserTab()} className="primary-action flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-[12px] font-medium">
              <Plus size={13} /> New tab
            </button>
          </div>
        )}

        {activeTab?.url && pageErrors[activeTab.id] && <div className="browser-studio-error" role="status">
          <Globe size={31}/><h2>Couldn’t load this page</h2><p>{pageErrors[activeTab.id]}</p>
          <button className="primary-action" onClick={() => navigateActive(activeTab.url)}><RotateCw size={14}/> Try again</button>
        </div>}
        {/* Start page over the (blank) active tab's webview. */}
        {activeTab && !activeTab.url && (
          <NewTabPage spaces={browserSpaces.spaces} onOpen={(u) => navigateActive(u)} onAddShortcut={browserSpaces.pinSite} onAskAssistant={openAssistant} assistantOpen={displayAssistant} />
        )}

      </div>

      {/* Same mounted conversation when switching between floating and docked.
          The page stays live; neither model state nor typed drafts are reset. */}
      {assistantOpen && <aside
          className={`browser-assistant-panel browser-studio-assistant flex flex-col overflow-hidden ${displayAssistant ? '' : 'browser-assistant-hidden'} ${assistantDock === 'float' && !compact ? 'browser-studio-floating' : ''}`}
          style={{ width: compact ? 'calc(100% - 16px)' : assistantWidth }}
        >
          {!compact && assistantDock === 'right' && <ResizeHandle handleProps={right.handleProps} label="assistant panel" />}
          <BrowserAssistant dock={assistantDock} onToggleDock={toggleAssistantDock} onClose={selectPage} onNewSession={onNewSession} activeTab={activeTab} compact={compact}/>
        </aside>}
      </div>
    </div>
  )
}
