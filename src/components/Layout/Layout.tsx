import { BrandMark } from '../Shared/BrandMark'
import { LauncherBackdrop } from '../Shared/LauncherBackdrop'
import React, { useState, useEffect, useRef } from 'react'
import { ChatArea } from '../Chat/ChatArea'
import { StatusBar } from '../Shared/StatusBar'
import { PreviewPanel } from '../Preview/PreviewPanel'
import { BrowserMode } from '../Browser/BrowserMode'
import { useAppStore, type ModelInfo } from '../../store/appStore'
import { displayPathTail, MOD, MOD_SHIFT, PAD_TRAFFIC_84, PAD_TRAFFIC_92 } from '../../utils/platform'
import type { SessionMode } from '../../types'
import { Plus, MessageSquare, MessageCircle, PanelLeftClose, PanelLeft, PanelRight, Settings, Trash2, Folder, BookmarkCheck, Bot, Clock, BookOpen, GitCompare, StickyNote, FileText, Mail, CalendarDays, ChevronDown, FolderTree, Loader2, Search, Compass, ShieldCheck, Cpu, Code2, LayoutGrid, ChevronRight, Monitor } from 'lucide-react'
import { ApprovalModal, MCPApprovalModal } from '../Modals/ApprovalModal'
import { SettingsModal } from '../Modals/SettingsModal'
import { NewSessionModal } from '../Modals/NewSessionModal'
import { LocalModelsModal } from '../Modals/LocalModelsModal'
import { DesktopControlModal } from '../Modals/DesktopControlModal'
import { DrawerModal } from '../Modals/DrawerModal'
import { CompareModal } from '../Modals/CompareModal'
import { ResearchModal } from '../Modals/ResearchModal'
import { DocumentsView } from '../Workspace/DocumentsView'
import { NotesView } from '../Workspace/NotesView'
import { EmailView } from '../Workspace/EmailView'
import { CalendarView } from '../Workspace/CalendarView'
import { CommandPalette } from '../Modals/CommandPalette'
import { OnboardingOverlay } from '../Modals/OnboardingOverlay'
import { FilesPanel } from '../Files/FilesPanel'
import { ResizeHandle } from '../Shared/Resizable'
import { useResizablePanel } from '../Shared/useResizablePanel'

function formatRelative(input: string | number | undefined): string {
  if (!input) return ''
  const ts = typeof input === 'number' ? input : Date.parse(input)
  if (!Number.isFinite(ts)) return ''
  const diff = Date.now() - ts
  const m = Math.floor(diff / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  const w = Math.floor(d / 7)
  if (w < 5) return `${w}w`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function Layout() {
  const sessionList = useAppStore((s) => s.sessionList)
  const activeSession = useAppStore((s) => s.activeSession)
  const activeSessionId = useAppStore((s) => s.activeSessionId)
  const isRunning = useAppStore(s => s.isRunning)
  const switchSession = useAppStore((s) => s.switchSession)
  const deleteSession = useAppStore((s) => s.deleteSession)
  const openSettings = useAppStore((s) => s.openSettings)
  const openCompare = useAppStore((s) => s.openCompare)
  const openResearch = useAppStore((s) => s.openResearch)
  const openDocuments = useAppStore((s) => s.openDocuments)
  const documentsOpen = useAppStore((s) => s.documentsOpen)
  const openEmail = useAppStore((s) => s.openEmail)
  const emailOpen = useAppStore((s) => s.emailOpen)
  const openCalendar = useAppStore((s) => s.openCalendar)
  const calendarOpen = useAppStore((s) => s.calendarOpen)
  const updateSessionCwd = useAppStore((s) => s.updateSessionCwd)
  const updateSessionModel = useAppStore((s) => s.updateSessionModel)
  const renameSession = useAppStore((s) => s.renameSession)
  const pickDirectory = useAppStore((s) => s.pickDirectory)
  const previewOpen = useAppStore((s) => s.previewOpen)
  const togglePreview = useAppStore((s) => s.togglePreview)
  const browserView = useAppStore((s) => s.browserView)
  const filesPanelOpen = useAppStore((s) => s.filesPanelOpen)
  const toggleFilesPanel = useAppStore((s) => s.toggleFilesPanel)
  const setDrawer = useAppStore((s) => s.setDrawer)
  const activeDrawer = useAppStore((s) => s.activeDrawer)
  const providers = useAppStore((s) => s.providers)
  const loadModels = useAppStore((s) => s.loadModels)

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sessionSearch, setSessionSearch] = useState('')
  const [showWorkspaces, setShowWorkspaces] = useState(false)
  const [localStudioOpen, setLocalStudioOpen] = useState(false)
  const [sessionPreset, setSessionPreset] = useState<{ provider: string; model: string } | null>(null)
  const closeLocalStudio = React.useCallback(() => setLocalStudioOpen(false), [])
  const visibleSessions = sessionList.filter(s => `${s.title || ''} ${s.model} ${s.cwd}`.toLowerCase().includes(sessionSearch.trim().toLowerCase()))
  // Layout is per-device UI state — persisted via localStorage, not config IPC.
  const sidebarResize = useResizablePanel({ storageKey: 'sidebar', defaultWidth: 248, min: 190, max: 420, dock: 'left' })
  const [desktopOpen, setDesktopOpen] = useState(false)
  const [desktopPrompt, setDesktopPrompt] = useState('')
  const openDesktop = (prompt = '') => { setDesktopPrompt(prompt); setDesktopOpen(true) }
  const [newSessionOpen, setNewSessionOpen] = useState(false)
  const [newSessionMode, setNewSessionMode] = useState<SessionMode | undefined>(undefined)
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsRef = useRef<HTMLDivElement>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const modelPickerRef = useRef<HTMLDivElement>(null)
  // Per-provider model lists for the picker. Keyed by provider id. We fetch
  // these in parallel when the picker opens so the user can switch BOTH
  // provider and model in one click — without this, the dropdown only
  // showed the current session provider's models, which forced you to
  // delete-and-recreate a session just to swap from LM Studio to Anthropic.
  const [allModels, setAllModels] = useState<Record<string, ModelInfo[]>>({})
  const [providerErrors, setProviderErrors] = useState<Record<string, string>>({})
  // Providers whose model fetch is still in flight. Used for per-section
  // loading spinners — local providers (LM Studio, Ollama) can be slow if
  // the server is starting up, and we don't want one slow provider to
  // delay rendering the rest of the list.
  const [loadingProviders, setLoadingProviders] = useState<Set<string>>(new Set())
  const [modelFilter, setModelFilter] = useState('')
  const [modelPickerSaveError, setModelPickerSaveError] = useState<string | null>(null)

  // Close tools popover on outside click / escape
  useEffect(() => {
    if (!toolsOpen) return
    const onDown = (e: MouseEvent) => { if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) setToolsOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setToolsOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [toolsOpen])

  // Close model picker on outside click / escape
  useEffect(() => {
    if (!modelPickerOpen) return
    const onDown = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setModelPickerOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setModelPickerOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [modelPickerOpen])

  // Fetch models for every authed provider when the picker opens. We use
  // direct IPC (not the store's loadModels) because loadModels overwrites
  // the global `availableModels` — calling it for 6 providers in parallel
  // would race and last-writer-wins. A local map per provider sidesteps that.
  useEffect(() => {
    if (!modelPickerOpen) return
    const authed = providers.filter((p) => p.authed || p.id === 'ollama' || p.id === 'lmstudio')
    if (authed.length === 0) return
    setModelFilter('')
    setModelPickerSaveError(null)
    setAllModels({})
    setProviderErrors({})
    setLoadingProviders(new Set(authed.map((p) => p.id)))
    let cancelled = false
    authed.forEach((p) => {
      void window.electron.llm.listModels(p.id)
        .then((res) => {
          if (cancelled) return
          const models = res.ok && res.models ? res.models : []
          if (!res.ok) setProviderErrors(prev => ({ ...prev, [p.id]: res.error || 'Server unavailable' }))
          setAllModels((prev) => ({ ...prev, [p.id]: models }))
        })
        .catch(() => {
          if (cancelled) return
          setProviderErrors(prev => ({ ...prev, [p.id]: 'Connection failed' }))
          setAllModels((prev) => ({ ...prev, [p.id]: [] }))
        })
        .finally(() => {
          if (cancelled) return
          setLoadingProviders((prev) => {
            const next = new Set(prev)
            next.delete(p.id)
            return next
          })
        })
    })
    return () => { cancelled = true }
  }, [modelPickerOpen, providers])

  // Keep the store's availableModels in sync with the active session's
  // provider too, since other surfaces (NewSessionModal in re-edit, etc.)
  // still read from it. Cheap — fires once per session-provider change.
  useEffect(() => {
    if (modelPickerOpen && activeSession?.provider) {
      void loadModels(activeSession.provider)
    }
  }, [modelPickerOpen, activeSession?.provider, loadModels])

  const commitRename = async () => {
    if (!renamingId) return
    const id = renamingId
    const draft = renameDraft
    setRenamingId(null)
    setRenameDraft('')
    await renameSession(id, draft)
  }
  const cancelRename = () => {
    setRenamingId(null)
    setRenameDraft('')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        togglePreview()
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        toggleFilesPanel()
      }
      // ⌘N — advertised next to the sidebar's New session button.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setSessionPreset(null)
        setNewSessionMode('chat')
        setNewSessionOpen(true)
        setSidebarOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePreview, toggleFilesPanel])

  const handleNewSession = (mode: SessionMode = 'chat') => {
    setSessionPreset(null)
    setNewSessionMode(mode)
    setNewSessionOpen(true)
    setSidebarOpen(true)
  }

  // Sidebar Browser entry — ONE path into the browser: switch to the most
  // recent browser session, or open New Session preset to Browser if none.
  const openBrowserWorkspace = () => {
    const recent = sessionList.find((s) => (s as { mode?: string }).mode === 'browser')
    if (recent) { void switchSession(recent.id); return }
    handleNewSession('browser')
  }

  // Two-step delete: first click arms (icon turns red), second click within
  // 3s deletes. A stray click can't nuke a session's history.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  useEffect(() => {
    if (!confirmDeleteId) return
    const t = setTimeout(() => setConfirmDeleteId(null), 3000)
    return () => clearTimeout(t)
  }, [confirmDeleteId])
  const handleDeleteSession = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation()
    if (confirmDeleteId === sessionId) {
      setConfirmDeleteId(null)
      void deleteSession(sessionId)
    } else {
      setConfirmDeleteId(sessionId)
    }
  }

  const handleChangeCwd = async () => {
    if (!activeSession) return
    const path = await pickDirectory()
    if (path) await updateSessionCwd(activeSession.id, path)
  }

  // Chat-mode sessions are conversation-only — they never touch the
  // filesystem, so the cwd picker, Files panel, and panel toggle are
  // suppressed in their UI to avoid implying capabilities that don't exist.
  const isChatSession = activeSession?.mode === 'chat'
  // A browser-type session renders the Arc-style browser surface in place of
  // the chat. The legacy global `browserView` toggle still works for opening a
  // transient browser without creating a session.
  const showBrowser = browserView || activeSession?.mode === 'browser'
  // Keep the browser surface mounted once it's been opened, and just hide it
  // with CSS when you're elsewhere — unmounting it would destroy every
  // <webview> and reload all tabs on return. Real browsers don't lose state.
  const [browserEverOpened, setBrowserEverOpened] = useState(false)
  useEffect(() => { if (showBrowser) setBrowserEverOpened(true) }, [showBrowser])

  return (
    <div
      className="app-shell h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text)' }}
    >
      {/* Browser surface: mounted once opened, hidden (not unmounted) when away,
          so its <webview> tabs keep their state instead of reloading. */}
      {browserEverOpened && (
        <div className="flex-1 flex overflow-hidden" style={{ display: showBrowser ? undefined : 'none' }}>
          <BrowserMode onNewSession={() => handleNewSession('browser')} onOpenLocalStudio={() => setLocalStudioOpen(true)} />
        </div>
      )}
      {showBrowser ? null : documentsOpen ? (
        <DocumentsView onNewSession={() => handleNewSession()} />
      ) : activeDrawer === 'notes' ? (
        <NotesView onNewSession={() => handleNewSession()} />
      ) : emailOpen ? (
        <EmailView onNewSession={() => handleNewSession()} />
      ) : calendarOpen ? (
        <CalendarView onNewSession={() => handleNewSession()} />
      ) : (
        <>
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        {sidebarOpen && (
          <aside
            className="sidebar-shell studio-sidebar relative flex flex-col shrink-0"
            style={{
              width: sidebarResize.width,
            }}
          >
            <ResizeHandle handleProps={sidebarResize.handleProps} label="sidebar" />
            {/* Top: app identity — Mac reserves traffic-light space; Windows/
                Linux have a native title bar, so no dead padding there. */}
            <div
              className={`h-12 flex items-center justify-between ${PAD_TRAFFIC_92} pr-3`}
              style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
            >
              <div className="brand-lockup"><span className="brand-symbol"><BrandMark size={21} /></span><span className="brand-wordmark">Codemaxxing</span></div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5 transition-all"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Hide sidebar"
              >
                <PanelLeftClose size={14} />
              </button>
            </div>

            {/* New chat */}
            <div className="sidebar-primary px-3 pt-4">
              <button
                onClick={() => handleNewSession()}
                className="primary-action w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium focus-ring"
              >
                <Plus size={14} />
                <span>New chat</span>
                <span className="ml-auto text-[10.5px] opacity-40 font-mono">{MOD}N</span>
              </button>
            </div>

            <div className="px-3 pt-3 space-y-1">
              {[
                { icon: Code2, label: 'Coding agent', onClick: () => handleNewSession('code') },
                { icon: Compass, label: 'Browser', onClick: openBrowserWorkspace },
                { icon: Monitor, label: 'Desktop control', onClick: () => openDesktop() },
                { icon: Cpu, label: 'Local model studio', onClick: () => setLocalStudioOpen(true) },
              ].map(({icon: Icon, label, onClick}) => <button key={label} onClick={onClick} className="workspace-nav-row w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13px] focus-ring"><Icon size={16} style={{ color: 'var(--theme-muted)' }} />{label}</button>)}
            </div>
            <div className="px-4 pt-6 pb-3">
              <div className="flex items-center justify-between mb-2 px-1"><span className="nav-section-label">History</span><span className="text-[10px]" style={{ color: 'var(--theme-muted)' }}>{sessionList.length}</span></div>
              <label className="session-search"><Search size={14} /><input value={sessionSearch} onChange={event => setSessionSearch(event.target.value)} placeholder="Search chats" aria-label="Search conversations" /></label>
            </div>

            {/* Session list */}
            <div className="flex-1 overflow-y-auto px-3">
              {visibleSessions.length === 0 ? (
                <div className="px-3 py-8 text-center">
                  <MessageSquare size={18} className="opacity-30 mx-auto mb-2" />
                  <p className="text-[12px] opacity-50">{sessionSearch ? 'No matching conversations' : 'No conversations yet'}</p>
                </div>
              ) : (
                visibleSessions.map((s) => {
                  const active = s.id === activeSessionId
                  const isRenaming = renamingId === s.id
                  return (
                    <div
                      key={s.id}
                      onClick={() => { if (!isRenaming) void switchSession(s.id) }}
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        setRenamingId(s.id)
                        setRenameDraft(s.title || '')
                      }}
                      className={`session-row group relative flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer ${active ? 'is-active' : ''}`}
                      title={isRenaming ? undefined : 'Double-click to rename'}
                    >
                      {active && (
                        <span
                          className="absolute left-0 top-2 bottom-2 w-[2px] rounded-r-full"
                          style={{
                            backgroundColor: 'var(--theme-primary)',
                            opacity: 0.8,
                          }}
                        />
                      )}
                      {(!s.mode || s.mode === 'code') && !isRenaming && <Code2 size={13} className="shrink-0 opacity-50" />}
                      {(s as { mode?: SessionMode }).mode === 'chat' && !isRenaming && (
                        <MessageCircle
                          size={11}
                          className="shrink-0 opacity-50"
                          style={{ color: 'var(--theme-secondary)' }}
                        />
                      )}
                      {(s as { mode?: SessionMode }).mode === 'browser' && !isRenaming && (
                        <Compass
                          size={11}
                          className="shrink-0 opacity-50"
                          style={{ color: 'var(--theme-secondary)' }}
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        {isRenaming ? (
                          <input
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onBlur={() => void commitRename()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') { e.preventDefault(); void commitRename() }
                              else if (e.key === 'Escape') { e.preventDefault(); cancelRename() }
                            }}
                            className="w-full bg-transparent outline-none text-[13px] leading-tight rounded px-1 -mx-1"
                            style={{
                              color: 'var(--theme-text)',
                              boxShadow: '0 0 0 1px color-mix(in srgb, var(--theme-primary) 45%, transparent)',
                            }}
                          />
                        ) : (
                          <p
                            className="text-[13px] truncate leading-tight"
                            style={{ color: active ? 'var(--theme-text)' : 'var(--theme-text)', fontWeight: active ? 500 : 400 }}
                          >
                            {s.title || 'Untitled'}
                          </p>
                        )}
                      </div>
                      {!isRenaming && (
                        <>
                          <span
                            className="text-[10.5px] font-mono shrink-0 opacity-40 group-hover:opacity-0 transition-opacity"
                            style={{ color: 'var(--theme-muted)' }}
                          >
                            {formatRelative((s as { updated_at?: string; updatedAt?: number }).updated_at ?? (s as { updated_at?: string; updatedAt?: number }).updatedAt)}
                          </span>
                          <button
                            onClick={(e) => handleDeleteSession(e, s.id)}
                            className={`absolute right-2 w-5 h-5 rounded flex items-center justify-center transition-all ${
                              confirmDeleteId === s.id
                                ? 'opacity-100'
                                : 'opacity-0 group-hover:opacity-60 hover:!opacity-100'
                            }`}
                            style={{
                              color: confirmDeleteId === s.id ? '#f7768e' : 'var(--theme-muted)',
                              backgroundColor: confirmDeleteId === s.id ? 'color-mix(in srgb, #f7768e 15%, transparent)' : 'transparent',
                            }}
                            title={confirmDeleteId === s.id ? 'Click again to delete' : 'Delete'}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            <div className="px-2 pb-1 pt-1 shrink-0">
              <button onClick={() => setShowWorkspaces(v => !v)} aria-expanded={showWorkspaces} className="workspace-nav-row w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[12px] focus-ring"><LayoutGrid size={15} style={{ color: 'var(--theme-muted)' }} /><span className="flex-1 text-left">More workspaces</span><ChevronRight size={13} className={showWorkspaces ? 'rotate-90' : ''} /></button>
              {showWorkspaces && [
                { icon: FileText, label: 'Documents', onClick: openDocuments },
                { icon: StickyNote, label: 'Notes & Tasks', onClick: () => setDrawer('notes') },
                { icon: Mail, label: 'Email', onClick: openEmail },
                { icon: CalendarDays, label: 'Calendar', onClick: openCalendar },
              ].map(({ icon: Icon, label, onClick }) => <button key={label} onClick={onClick} className="workspace-nav-row w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[12px] focus-ring"><Icon size={14} style={{color:'var(--theme-muted)'}} />{label}</button>)}
            </div>

            {/* Footer: Tools popover (utilities, labeled) + Settings */}
            <div
              className="p-2 flex items-center gap-1 shrink-0"
              style={{ borderTop: '1px solid var(--theme-hairline)' }}
            >
              <div className="relative flex-1" ref={toolsRef}>
                <button
                  onClick={() => setToolsOpen((v) => !v)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12.5px] transition-colors hover:bg-white/5 focus-ring"
                  style={{ color: toolsOpen ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                >
                  <BookOpen size={14} />
                  <span>Tools</span>
                  <ChevronDown size={11} className={`ml-auto transition-transform ${toolsOpen ? 'rotate-180' : ''}`} />
                </button>
                {toolsOpen && (
                  <div
                    className="absolute left-0 bottom-full mb-1.5 w-[210px] rounded-xl shadow-xl z-30 overflow-hidden py-1"
                    style={{ backgroundColor: 'var(--theme-bg-raised, var(--theme-bg-subtle))', border: '1px solid var(--theme-hairline-strong)' }}
                  >
                    {[
                      { icon: BookOpen, label: 'Cookbook', hint: 'local models', onClick: () => setDrawer('cookbook') },
                      { icon: GitCompare, label: 'Compare models', hint: 'side by side', onClick: openCompare },
                      { icon: Search, label: 'Deep Research', hint: 'multi-step', onClick: openResearch },
                      { icon: BookmarkCheck, label: 'Checkpoints', hint: 'snapshots', onClick: () => setDrawer('checkpoints') },
                      { icon: Bot, label: 'Background agents', hint: 'headless runs', onClick: () => setDrawer('bg-agents') },
                      { icon: Clock, label: 'Scheduled tasks', hint: 'cron', onClick: () => setDrawer('cron') },
                    ].map(({ icon: Icon, label, hint, onClick }) => (
                      <button
                        key={label}
                        onClick={() => { setToolsOpen(false); onClick() }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/5 transition-colors text-left"
                        style={{ color: 'var(--theme-text)' }}
                      >
                        <Icon size={14} style={{ color: 'var(--theme-muted)' }} />
                        <span className="flex-1">{label}</span>
                        <span className="text-[10px] opacity-40">{hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                onClick={openSettings}
                title="Settings"
                aria-label="Settings"
                className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors opacity-70 hover:opacity-100 hover:bg-white/5 focus-ring shrink-0"
                style={{ color: 'var(--theme-muted)' }}
              >
                <Settings size={15} />
              </button>
            </div>
          </aside>
        )}

        {/* Chat pane */}
        <div className="flex-1 flex flex-col overflow-hidden relative min-w-[360px]">
          {/* Top bar */}
          <header
            className={`workspace-header h-12 flex items-center justify-between pr-3 shrink-0 ${sidebarOpen ? 'pl-4' : PAD_TRAFFIC_84}`}
            style={{
              WebkitAppRegion: 'drag',
            } as React.CSSProperties}
          >
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="mr-2 w-7 h-7 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5 transition-all shrink-0 focus-ring"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Show sidebar"
              >
                <PanelLeft size={14} />
              </button>
            )}
            <div className="flex items-center gap-2 text-[12.5px] flex-1 min-w-0" style={{ color: 'var(--theme-text)' }}>
              {activeSession ? (
                <span className="truncate max-w-[360px] font-medium tracking-tight">{activeSession.title || 'Untitled'}</span>
              ) : (
                <span className="opacity-75">Workspace</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--theme-muted)' }}>
              {activeSession && (
                <>
                  <div className="hidden sm:block relative" ref={modelPickerRef}>
                    <button
                      disabled={isRunning}
                      onClick={() => setModelPickerOpen((v) => !v)}
                      className="toolbar-chip inline-flex items-center gap-2 px-3 py-2 rounded-lg text-[12px] opacity-90 hover:opacity-100 focus-ring"
                      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                      title={`${activeSession.provider} · ${activeSession.model}`}
                    >
                      <Cpu size={14} style={{ color: 'var(--theme-primary)' }} /><span className="truncate max-w-[220px]">{activeSession.model.split(/[\\/]/).pop()?.replace(/\.gguf$/i, '')}</span>
                      <ChevronDown size={11} className={`transition-transform ${modelPickerOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {modelPickerOpen && (
                      <div
                        className="absolute right-0 top-full mt-1 rounded-xl shadow-xl z-20 overflow-hidden min-w-[320px]"
                        style={{
                          backgroundColor: 'var(--theme-bg-raised, var(--theme-bg-subtle))',
                          border: '1px solid var(--theme-hairline-strong)',
                          WebkitAppRegion: 'no-drag',
                        } as React.CSSProperties}
                      >
                        {/* Search bar — useful once you have a few providers
                            with dozens of models each. Focuses on open. */}
                        <div className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid var(--theme-hairline)' }}>
                          <Search size={11} style={{ color: 'var(--theme-muted)' }} />
                          <input
                            autoFocus
                            value={modelFilter}
                            onChange={(e) => setModelFilter(e.target.value)}
                            placeholder="Filter models…"
                            className="flex-1 bg-transparent outline-none text-[12px] font-mono"
                            style={{ color: 'var(--theme-text)' }}
                          />
                          {modelFilter && (
                            <button onClick={() => setModelFilter('')} className="text-[10.5px] opacity-60 hover:opacity-100">
                              clear
                            </button>
                          )}
                        </div>

                        {modelPickerSaveError && <p role="alert" className="px-3 py-2 text-[11px]" style={{color:'var(--theme-error)'}}>{modelPickerSaveError}</p>}
                        {/* Body: every authed provider gets its own section.
                            Active provider's section is rendered first so the
                            current model is at the top of the list. */}
                        <div className="max-h-[420px] overflow-y-auto pb-1">
                          {/* Escape hatch for models newer than any list —
                              the typed id is always usable on the current
                              session's provider. */}
                          {modelFilter.trim() && (
                            <button
                              onClick={async () => {
                                try {
                                  if (await updateSessionModel(activeSession.id, activeSession.provider, modelFilter.trim())) {
                                    setModelPickerOpen(false)
                                    setModelFilter('')
                                  } else setModelPickerSaveError('Could not change the model. Try again after the current run.')
                                } catch { setModelPickerSaveError('Could not save your selection.') }
                              }}
                              className="w-full text-left px-3 py-2 text-[12px] font-mono hover:bg-white/5 truncate"
                              style={{ color: 'var(--theme-primary)' }}
                              title={`Try this exact model ID on ${activeSession.provider}; access is not verified by the catalog`}
                            >
                              Try exact ID “{modelFilter.trim()}” on {activeSession.provider}
                            </button>
                          )}
                          {(() => {
                            const authed = providers.filter((p) => p.authed || p.id === 'ollama' || p.id === 'lmstudio')
                            if (authed.length === 0) {
                              return (
                                <div className="px-3 py-4 text-[12px] opacity-60 text-center" style={{ color: 'var(--theme-muted)' }}>
                                  No providers configured.<br />
                                  <span className="text-[11px]">Open Settings → Providers to add one.</span>
                                </div>
                              )
                            }
                            // Sort: active provider first, then alphabetical
                            const sorted = [...authed].sort((a, b) => {
                              if (a.id === activeSession.provider) return -1
                              if (b.id === activeSession.provider) return 1
                              return a.name.localeCompare(b.name)
                            })
                            const filter = modelFilter.trim().toLowerCase()
                            // Track whether ANY model matched the filter so we
                            // can show "no results" once for the whole picker
                            // instead of an empty section per provider.
                            let totalMatches = 0
                            const sections = sorted.map((p) => {
                              const list = allModels[p.id] ?? []
                              const filtered = filter
                                ? list.filter((m) => m.name.toLowerCase().includes(filter) || m.id.toLowerCase().includes(filter))
                                : list
                              totalMatches += filtered.length
                              const isLoading = loadingProviders.has(p.id)
                              const isActiveProvider = p.id === activeSession.provider
                              return { provider: p, models: filtered, isLoading, isActiveProvider }
                            })

                            if (filter && totalMatches === 0) {
                              return (
                                <div className="px-3 py-6 text-[12px] opacity-60 text-center" style={{ color: 'var(--theme-muted)' }}>
                                  No models match "{modelFilter}"
                                </div>
                              )
                            }

                            return sections.map(({ provider, models, isLoading, isActiveProvider }) => {
                              // Hide non-active provider sections when they're
                              // empty + finished loading + filter is empty —
                              // a provider with zero models is just noise.
                              if (!isActiveProvider && !isLoading && models.length === 0 && !filter && !providerErrors[provider.id]) return null
                              return (
                                <div key={provider.id} className="pt-1.5">
                                  <div
                                    className="flex items-center justify-between px-3 py-1 text-[10.5px] uppercase tracking-wider"
                                    style={{ color: 'var(--theme-muted)', opacity: 0.6 }}
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span>{provider.name}</span>
                                      {isActiveProvider && (
                                        <span
                                          className="text-[9px] font-mono px-1 py-[1px] rounded"
                                          style={{
                                            color: 'var(--theme-primary)',
                                            backgroundColor: 'color-mix(in srgb, var(--theme-primary) 14%, transparent)',
                                          }}
                                        >
                                          current
                                        </span>
                                      )}
                                    </div>
                                    {isLoading && <Loader2 size={10} className="animate-spin opacity-70" />}
                                  </div>
                                  {models.length === 0 && !isLoading ? (
                                    <div className="px-3 py-1.5 text-[11px] opacity-50 italic" style={{ color: 'var(--theme-muted)' }}>
                                      {providerErrors[provider.id] || (filter ? 'No matches' : 'No models reported')}
                                    </div>
                                  ) : (
                                    models.map((m) => {
                                      const selected = isActiveProvider && m.id === activeSession.model
                                      return (
                                        <button
                                          key={`${provider.id}::${m.id}`}
                                          onClick={async () => {
                                            if (selected) { setModelPickerOpen(false); return }
                                            try {
                                              if (await updateSessionModel(activeSession.id, provider.id, m.id)) setModelPickerOpen(false)
                                              else setModelPickerSaveError('Could not change the model. Try again after the current run.')
                                            } catch { setModelPickerSaveError('Could not save your selection.') }
                                          }}
                                          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12.5px] transition-colors hover:bg-white/[0.05]"
                                          style={selected ? { backgroundColor: 'color-mix(in srgb, var(--theme-primary) 12%, transparent)' } : undefined}
                                        >
                                          <span className="font-mono flex-1 truncate" style={{ color: selected ? 'var(--theme-primary)' : 'var(--theme-text)' }}>
                                            {m.name}
                                          </span>
                                          {m.loaded && <span className="local-model-tag loaded">Loaded</span>}
                                          {selected && (
                                            <span className="text-[10.5px] font-mono opacity-70" style={{ color: 'var(--theme-primary)' }}>
                                              active
                                            </span>
                                          )}
                                        </button>
                                      )
                                    })
                                  )}
                                </div>
                              )
                            })
                          })()}
                        </div>
                        <div
                          className="px-3 py-1.5 text-[10.5px] opacity-50 flex items-center justify-between"
                          style={{ borderTop: '1px solid var(--theme-hairline)', color: 'var(--theme-muted)' }}
                        >
                          <span>{(providers.find(p => p.id === activeSession.provider)?.name ?? activeSession.provider)} · {activeSession.model}</span>
                          <span>⎋ close</span>
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="opacity-25">·</span>
                  {isChatSession ? (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-mono text-[11.5px]"
                      style={{
                        color: 'var(--theme-secondary)',
                        backgroundColor: 'color-mix(in srgb, var(--theme-secondary) 10%, transparent)',
                        WebkitAppRegion: 'no-drag',
                      } as React.CSSProperties}
                      title="Chat-only session — no filesystem, shell, or git access"
                    >
                      <MessageCircle size={11} />
                      <span>chat</span>
                    </span>
                  ) : (
                    <button
                      onClick={handleChangeCwd}
                      className="toolbar-chip group/cwd flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg focus-ring"
                      style={{
                        WebkitAppRegion: 'no-drag',
                      } as React.CSSProperties}
                      title={activeSession.cwd ? `${activeSession.cwd} — click to change` : 'Pick a project directory'}
                    >
                      <Folder size={11} className="opacity-70 group-hover/cwd:opacity-100 transition-opacity" />
                      <span
                        className="truncate max-w-[200px] font-mono text-[11.5px]"
                        style={{ color: activeSession.cwd ? undefined : 'var(--theme-primary)' }}
                      >
                        {activeSession.cwd ? displayPathTail(activeSession.cwd) : 'pick a folder →'}
                      </span>
                      <span
                        className="text-[10px] font-mono opacity-0 group-hover/cwd:opacity-60 transition-opacity ml-0.5"
                        style={{ color: 'var(--theme-muted)' }}
                      >
                        change
                      </span>
                    </button>
                  )}
                </>
              )}
              {!isChatSession && (
                <button
                  onClick={toggleFilesPanel}
                  className={`toolbar-chip flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg focus-ring ${filesPanelOpen ? 'is-active' : ''}`}
                  style={{
                    WebkitAppRegion: 'no-drag',
                    color: filesPanelOpen ? 'var(--theme-primary)' : 'var(--theme-muted)',
                  } as React.CSSProperties}
                  title={`Toggle files (${MOD_SHIFT}E)`}
                >
                  <FolderTree size={12} />
                  <span className="text-[11.5px]">Files</span>
                </button>
              )}
              <button
                onClick={togglePreview}
                className={`toolbar-chip flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg focus-ring ${previewOpen ? 'is-active' : ''}`}
                style={{
                  WebkitAppRegion: 'no-drag',
                  color: previewOpen ? 'var(--theme-primary)' : 'var(--theme-muted)',
                } as React.CSSProperties}
                title={`Toggle preview (${MOD}P)`}
              >
                <PanelRight size={12} />
                <span className="text-[11.5px]">Preview</span>
              </button>
            </div>
          </header>

          {/* Body */}
          <div className="flex-1 overflow-hidden">
            {activeSession ? (
              <ChatArea onOpenDesktop={openDesktop} />
            ) : (
              <EmptyState onNewSession={handleNewSession} onLocal={() => setLocalStudioOpen(true)} onBrowser={openBrowserWorkspace} onDesktop={() => openDesktop()} />
            )}
          </div>
        </div>

        {/* Files panel (right, to the left of preview if both open) */}
        {filesPanelOpen && !isChatSession && <FilesPanel />}
        {/* Preview panel (right) */}
        {previewOpen && <PreviewPanel />}
      </div>

      <StatusBar />
        </>
      )}
      <DesktopControlModal initialPrompt={desktopPrompt} open={desktopOpen} onClose={() => setDesktopOpen(false)} />
      <ApprovalModal />
      <MCPApprovalModal />
      <SettingsModal />
      <DrawerModal />
      <CompareModal />
      <ResearchModal />
      <CommandPalette />
      <LocalModelsModal open={localStudioOpen} onClose={closeLocalStudio} onChoose={(provider, model) => { closeLocalStudio(); if (activeSession?.mode === 'browser') { void updateSessionModel(activeSession.id, provider, model); return }; setSessionPreset({ provider, model }); setNewSessionMode('chat'); setNewSessionOpen(true) }} />
      <NewSessionModal open={newSessionOpen} onClose={() => setNewSessionOpen(false)} initialMode={newSessionMode} initialProvider={sessionPreset?.provider} initialModel={sessionPreset?.model} />
      <OnboardingOverlay />
    </div>
  )
}

function EmptyState({ onNewSession, onLocal, onBrowser, onDesktop }: { onNewSession: (mode?: SessionMode) => void; onLocal: () => void; onBrowser: () => void; onDesktop: () => void }) {
  return <div className="home-viewport h-full overflow-auto flex items-center justify-center px-8 py-10">
    <LauncherBackdrop surface="home"/>
    <div className="w-full max-w-[790px] welcome-home">
      <div className="home-eyebrow"><span className="brand-symbol"><BrandMark size={21} /></span><span>YOUR AI WORKSPACE</span></div>
      <h1 className="studio-display home-title">Make room for<br />your next idea.</h1>
      <p className="home-intro">Think, build and explore. One workspace, with your choice of local or cloud AI.</p>
      <div className="home-launch-grid">
        <button onClick={() => onNewSession('chat')} className="home-launch-card focus-ring text-left">
          <MessageCircle size={21} /><div><strong>Chat</strong><small>Ask anything, write or brainstorm.</small></div><ChevronRight size={17} className="launch-arrow" />
        </button>
        <button onClick={onBrowser} className="home-browser-card focus-ring text-left">
          <div className="home-browser-art" aria-hidden="true"><div className="mini-browser"><div className="mini-browser-rail"><i/><i/><i/></div><div className="mini-browser-page"><i/><i/><i/><div className="mini-browser-assistant"><BrandMark size={19}/><i/><i/></div></div></div></div>
          <div className="home-browser-caption"><div><Compass size={21}/><strong>Browser</strong><small>Explore the web with an assistant alongside you.</small></div><ChevronRight size={17} className="launch-arrow"/></div>
        </button>
        <button onClick={() => onNewSession('code')} className="home-launch-card focus-ring text-left">
          <Code2 size={21}/><div><strong>Coding agent</strong><small>Build, debug and work with your files.</small></div><ChevronRight size={17} className="launch-arrow"/>
        </button>
      </div>
      <div className="home-tools-grid">
        <button onClick={onDesktop} className="home-model-link home-desktop-link focus-ring text-left"><span className="home-model-icon"><Monitor size={19}/></span><span><strong>Desktop control</strong><small>See your screen and assist with desktop tasks.</small></span><ChevronRight size={17} className="launch-arrow"/></button>
        <button onClick={onLocal} className="home-model-link focus-ring text-left"><span className="home-model-icon"><Cpu size={19}/></span><span><strong>Local model studio</strong><small>Connect and inspect your local models.</small></span><ChevronRight size={17} className="launch-arrow"/></button>
      </div>
      <div className="home-privacy"><ShieldCheck size={15}/> Chats are stored on this device. Requests go to your selected provider.</div>
    </div>
  </div>
}
