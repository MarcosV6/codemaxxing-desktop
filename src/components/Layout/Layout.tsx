import { BrandMark } from '../Shared/BrandMark'
import { getCaptionStyle, captionReserve } from '../../utils/windowChrome'
import { LauncherBackdrop } from '../Shared/LauncherBackdrop'
import React, { useState, useEffect, useRef } from 'react'
import { ChatArea } from '../Chat/ChatArea'
import { PreviewPanel } from '../Preview/PreviewPanel'
import { BrowserMode } from '../Browser/BrowserMode'
import { useAppStore } from '../../store/appStore'
import { displayPathTail, MOD, MOD_SHIFT, PAD_TRAFFIC_84, PAD_TRAFFIC_92 } from '../../utils/platform'
import type { SessionMode } from '../../types'
import { Plus, MessageSquare, MessageCircle, PanelLeftClose, PanelLeft, PanelRight, Settings, Trash2, Folder, BookmarkCheck, Bot, Clock, BookOpen, GitCompare, StickyNote, FileText, Mail, CalendarDays, ChevronDown, FolderTree, Search, Compass, ShieldCheck, Cpu, Code2, LayoutGrid, ChevronRight, Monitor, Film, Command, Gauge, ArrowLeft, PanelRightClose, Terminal } from 'lucide-react'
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
import { changeComposer, composerKey, readDraft } from '../../store/draftStore'
import { AssistantsPane, ScheduledPane } from '../Workspace/PersonalAssistants'
import { CreatorStudio } from '../Workspace/CreatorStudio'
import { ClaudeWorkspace } from '../Workspace/ClaudeWorkspace'
import './studio-shell.css'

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
  const sessionActionError=useAppStore(s=>s.sessionActionError)
  const dismissSessionActionError=useAppStore(s=>s.dismissSessionActionError)
  const activeTheme = useAppStore((s) => s.activeTheme)
  const activeSessionId = useAppStore((s) => s.activeSessionId)
  const switchSession = useAppStore((s) => s.switchSession)
  const createSession = useAppStore((s) => s.createSession)
  const loading = useAppStore((s) => s.loading)
  const setCommandPaletteOpen = useAppStore(s=>s.setCommandPaletteOpen)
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
  const setFilesPanelOpen = useAppStore(s=>s.setFilesPanelOpen)
  const setPreviewOpen = useAppStore(s=>s.setPreviewOpen)
  const setDrawer = useAppStore((s) => s.setDrawer)
  const activeDrawer = useAppStore((s) => s.activeDrawer)

  const [overlayDocks, setOverlayDocks] = useState(() => window.innerWidth < 1140)
  const [activeDock, setActiveDock] = useState<'files'|'preview'>('preview')
  useEffect(() => {
    const media = window.matchMedia('(max-width:1139px)')
    const update = () => setOverlayDocks(media.matches)
    media.addEventListener('change',update);return()=>media.removeEventListener('change',update)
  },[])
  useEffect(() => { if (previewOpen && !filesPanelOpen) setActiveDock('preview'); if (filesPanelOpen && !previewOpen) setActiveDock('files') }, [filesPanelOpen,previewOpen])
  const openPreviewDock = () => { if (previewOpen && activeDock !== 'preview') setActiveDock('preview'); else { setActiveDock('preview'); togglePreview() } }
  const openFilesDock = () => { if (filesPanelOpen && activeDock !== 'files') setActiveDock('files'); else { setActiveDock('files'); toggleFilesPanel() } }
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 1060)
  const [compactLayout, setCompactLayout] = useState(() => window.innerWidth < 1060)
  const [searchOpen, setSearchOpen] = useState(false)
  const [homeVisible,setHomeVisible]=useState(false)
  const [expandedWorkspaceNav,setExpandedWorkspaceNav]=useState(false)
  const [launching,setLaunching]=useState(false)
  const launchEpoch=useRef(0)
  const [homePrompt,setHomePrompt]=useState('')
  const homePromptRef=useRef<HTMLInputElement>(null)
  useEffect(()=>{if(homeVisible)homePromptRef.current?.focus()},[homeVisible])
  const pendingHomeDraft=useRef<string|null>(null)
  const stageHomePrompt=(id:string)=>{const prompt=pendingHomeDraft.current;pendingHomeDraft.current=null;if(!prompt)return;setHomePrompt('');void readDraft(composerKey(id)).then(()=>{changeComposer(id,draft=>({...draft,text:draft.text?draft.text+'\n'+prompt:prompt}))})}
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1059px)')
    const update = () => {
      setCompactLayout(media.matches)
      setSidebarOpen(!media.matches)
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => { if (searchOpen) searchRef.current?.focus() }, [searchOpen])
  const closeCompactSidebar = () => { if (compactLayout) setSidebarOpen(false);setExpandedWorkspaceNav(false) }
  const clearWorkspaceRoutes=()=>{launchEpoch.current++;pendingHomeDraft.current=null;setLaunching(false);setHomeVisible(false);useAppStore.setState({documentsOpen:false,emailOpen:false,calendarOpen:false,activeDrawer:null,browserView:false})}
  const selectConversation=(id:string)=>{clearWorkspaceRoutes();closeCompactSidebar();void switchSession(id)}
  // New Chat is the same launcher shown on app startup, not a persisted
  // Untitled conversation. Keep existing chats/drafts untouched until the
  // user explicitly opens a conversation from the launcher.
  const openChatHome=()=>{if(launching||loading)return;clearWorkspaceRoutes();setHomeVisible(true);closeCompactSidebar();homePromptRef.current?.focus()}
  const [sessionSearch, setSessionSearch] = useState('')
  const [showWorkspaces, setShowWorkspaces] = useState(false)
  const [localStudioOpen, setLocalStudioOpen] = useState(false)
  const [sessionPreset, setSessionPreset] = useState<{ provider: string; model: string } | null>(null)
  const closeLocalStudio = React.useCallback(() => setLocalStudioOpen(false), [])
  useEffect(()=>{const open=()=>setLocalStudioOpen(true);window.addEventListener('cmx:local-model-studio',open);return()=>window.removeEventListener('cmx:local-model-studio',open)},[])
  const [searchResults,setSearchResults] = useState<typeof sessionList | null>(null)
  const [searchError,setSearchError] = useState(false)
  useEffect(() => {
    const query=sessionSearch.trim();setSearchResults(null);setSearchError(false)
    if (!query) return
    const api = window.electron.session as typeof window.electron.session & { search?: (q:string)=>Promise<{ok:boolean;sessions?:typeof sessionList}> }
    if (!api.search) return
    let cancelled=false
    const timer=setTimeout(()=>{ void api.search!(query).then(r=>{if(!cancelled){setSearchResults(r.ok?r.sessions??[]:null);setSearchError(!r.ok)}}).catch(()=>{if(!cancelled)setSearchError(true)}) },180)
    return()=>{cancelled=true;clearTimeout(timer)}
  },[sessionSearch,sessionList])
  const visibleSessions = searchResults ?? sessionList.filter(s => `${s.title || ''} ${s.model} ${s.cwd}`.toLowerCase().includes(sessionSearch.trim().toLowerCase()))
  // Layout is per-device UI state — persisted via localStorage, not config IPC.
  const sidebarResize = useResizablePanel({ storageKey: 'sidebar', defaultWidth: 248, min: 190, max: 300, dock: 'left' })
  const [desktopOpen, setDesktopOpen] = useState(false)
  const [desktopPrompt, setDesktopPrompt] = useState('')
  const openDesktop = (prompt = '') => { setDesktopPrompt(prompt); setDesktopOpen(true) }
  const [newSessionOpen, setNewSessionOpen] = useState(false)
  const [newSessionMode, setNewSessionMode] = useState<SessionMode | undefined>(undefined)
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsRef = useRef<HTMLDivElement>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  // Close tools popover on outside click / escape
  useEffect(() => {
    if (!toolsOpen) return
    const onDown = (e: MouseEvent) => { if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) setToolsOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setToolsOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [toolsOpen])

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

  // Direct chat launch retains the last confirmed model without silently
  // switching providers. An unavailable model recovers via explicit setup.
  const handleNewSession = async (mode: SessionMode = 'chat', stayWorkspace = false, starterText?:string) => {
    if (launching || loading) return
    if (!stayWorkspace) clearWorkspaceRoutes()
    pendingHomeDraft.current=starterText?.trim()||null
    const epoch=++launchEpoch.current
    // Leave the launcher on screen while validating its remembered model.
    // A new active session will hide it; cancelling setup keeps its draft.
    setHomeVisible(starterText!==undefined)
    closeCompactSidebar()
    setSessionPreset(null)
    setNewSessionMode(mode)
    if (mode !== 'chat') {setNewSessionOpen(true);return}
    const {appConfig,providers}=useAppStore.getState()
    const provider=appConfig.lastProvider,model=appConfig.lastModel
    const available=providers.find(p=>p.id===provider)
    if (!provider || !model || !available || (!available.local&&!available.authed)) {
      setNewSessionOpen(true);return
    }
    setLaunching(true)
    try {
      const r=await window.electron.llm.listModels(provider)
      if (epoch!==launchEpoch.current) return
      if (r.ok && r.models?.some(m=>m.id===model)) {
        const id=await createSession({cwd:'~',provider,model,mode:'chat'})
        if (id) {if(epoch===launchEpoch.current)stageHomePrompt(id);return}
        if (epoch!==launchEpoch.current) return
      }
      if (epoch===launchEpoch.current) {setSessionPreset({provider,model});setNewSessionOpen(true)}
    } catch {
      if (epoch===launchEpoch.current) {setSessionPreset({provider,model});setNewSessionOpen(true)}
    } finally {
      if (epoch===launchEpoch.current) setLaunching(false)
    }
  }
  const keyboardNewChat=useRef(openChatHome)
  keyboardNewChat.current=openChatHome
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if(document.querySelector('[aria-modal="true"]')||e.target instanceof HTMLElement&&e.target.closest('.claude-terminal-host'))return
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {e.preventDefault();togglePreview()}
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {e.preventDefault();toggleFilesPanel()}
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {e.preventDefault();keyboardNewChat.current()}
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePreview, toggleFilesPanel])

  // Sidebar Browser entry — ONE path into the browser: switch to the most
  // recent browser session, or open New Session preset to Browser if none.
  const openBrowserWorkspace = () => {
    const recent = sessionList.find((s) => (s as { mode?: string }).mode === 'browser')
    clearWorkspaceRoutes()
    if (recent) { closeCompactSidebar(); void switchSession(recent.id); return }
    void handleNewSession('browser')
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
  const claudePage=activeDrawer==='claude'
  const copilotPage=activeDrawer==='copilot'
  const personalPage = activeDrawer === 'assistants' || activeDrawer === 'cron' || claudePage || copilotPage
  const utilityPage = documentsOpen || activeDrawer === 'notes' || emailOpen || calendarOpen
  const showBrowser = !homeVisible && !personalPage && !utilityPage && (browserView || activeSession?.mode === 'browser')
  const slimWorkspace = showBrowser || utilityPage
  const showFullSidebar = sidebarOpen && (!slimWorkspace || expandedWorkspaceNav)
  const showRail = slimWorkspace && !showBrowser && !showFullSidebar
  // In the browser, global navigation is an on-demand overlay, not a second rail.
  const sidebarIsOverlay = compactLayout || showBrowser
  const openBrowserNavigation = () => {setSidebarOpen(true);setExpandedWorkspaceNav(true)}
  const closeSidebarOverlay = () => {setSidebarOpen(false);setExpandedWorkspaceNav(false)}
  const goHome=()=>{clearWorkspaceRoutes();setHomeVisible(true);closeCompactSidebar()}
  const openPersonal=(page:'assistants'|'cron'|'claude'|'copilot')=>{clearWorkspaceRoutes();closeCompactSidebar();setDrawer(page)}
  const openUtility=(open:()=>void)=>{clearWorkspaceRoutes();closeCompactSidebar();open()}
  useEffect(()=>{
    if(!showBrowser||!showFullSidebar)return
    const dismiss=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[role="dialog"]')){setSidebarOpen(false);setExpandedWorkspaceNav(false)}}
    window.addEventListener('keydown',dismiss)
    return()=>window.removeEventListener('keydown',dismiss)
  },[showBrowser,showFullSidebar,setSidebarOpen])
  const displayTools=activeSession&&!homeVisible&&!personalPage&&!utilityPage&&!showBrowser
  const showInspector=!!displayTools&&(previewOpen||(filesPanelOpen&&!isChatSession))
  useEffect(()=>{if(!showInspector||!overlayDocks)return;const dismiss=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[role="dialog"]')){setFilesPanelOpen(false);setPreviewOpen(false)}};window.addEventListener('keydown',dismiss);return()=>window.removeEventListener('keydown',dismiss)},[showInspector,overlayDocks,setFilesPanelOpen,setPreviewOpen])
  useEffect(()=>{setHomeVisible(false)},[activeSessionId])
  useEffect(()=>{if(browserView||documentsOpen||emailOpen||calendarOpen||activeDrawer)setHomeVisible(false)},[browserView,documentsOpen,emailOpen,calendarOpen,activeDrawer])
  // Keep the browser surface mounted once it's been opened, and just hide it
  // with CSS when you're elsewhere — unmounting it would destroy every
  // <webview> and reload all tabs on return. Real browsers don't lose state.
  const [browserEverOpened, setBrowserEverOpened] = useState(false)
  useEffect(() => { if (showBrowser) setBrowserEverOpened(true) }, [showBrowser])
  const [claudeEverOpened,setClaudeEverOpened]=useState(false)
  useEffect(()=>{if(claudePage){setClaudeEverOpened(true);setShowWorkspaces(true)}},[claudePage])
  const [copilotEverOpened,setCopilotEverOpened]=useState(false)
  useEffect(()=>{if(copilotPage){setCopilotEverOpened(true);setShowWorkspaces(true)}},[copilotPage])
  const overlay = (navigator as Navigator & { windowControlsOverlay?: EventTarget & {
    visible: boolean; getTitlebarAreaRect: () => DOMRect
  } }).windowControlsOverlay
  const windowsOverlay = /Win/i.test(navigator.platform) && !!overlay
  const [captionVisible, setCaptionVisible] = useState(() => !!overlay?.visible)
  const [captionPadding, setCaptionPadding] = useState(150)
  // In Home and chat the controls sit directly in the existing header. With
  // panels/workspaces on the right, use a shorter themed drag lane instead
  // of allowing native controls to cover another panel's toolbar.
  const compactCaption = showBrowser || utilityPage || personalPage || showInspector
  const caption = getCaptionStyle(activeTheme?.key, activeTheme?.colors.bg, activeTheme?.colors.text, compactCaption)
  useEffect(() => {
    if (!windowsOverlay || !overlay) return
    const refresh = () => {
      setCaptionVisible(overlay.visible)
      setCaptionPadding(captionReserve(window.innerWidth, overlay.getTitlebarAreaRect()))
    }
    refresh()
    overlay.addEventListener('geometrychange', refresh)
    window.addEventListener('resize', refresh)
    return () => { overlay.removeEventListener('geometrychange', refresh); window.removeEventListener('resize', refresh) }
  }, [windowsOverlay, overlay])
  useEffect(() => {
    if (windowsOverlay) void window.electron?.window?.captionStyle?.(caption).catch(() => {})
    // Compare individual scalar values; avoid repeated IPC on agent updates.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowsOverlay, caption.color, caption.symbolColor, caption.height])


  return (
    <div
      className={`app-shell h-screen w-screen flex flex-col overflow-hidden ${windowsOverlay && captionVisible ? 'windows-caption' : ''}`}
      style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text)',
        '--cmx-caption-bg': caption.color, '--cmx-caption-reserve': `${captionPadding}px` } as React.CSSProperties}
    >
      {windowsOverlay && captionVisible && compactCaption && (
        <div className="windows-drag-lane shrink-0" aria-hidden="true"
          style={{ height: caption.height, WebkitAppRegion: 'drag' } as React.CSSProperties} />
      )}
      {sessionActionError && <div role="alert" className="fixed bottom-10 left-1/2 -translate-x-1/2 z-[65] flex items-center gap-3 rounded-lg px-4 py-3 shadow-xl text-[12px] max-w-[80vw]" style={{background:'var(--theme-bg-raised)',border:'1px solid var(--theme-warning)',color:'var(--theme-text)'}}>
        <span>{sessionActionError}</span><button className="toolbar-chip px-2 py-1 shrink-0" onClick={dismissSessionActionError}>Dismiss</button>
      </div>}
      <div className="workspace-body flex-1 flex overflow-hidden min-h-0 relative">
        {showFullSidebar && sidebarIsOverlay && <button className="sidebar-scrim" aria-label="Close sidebar" onClick={closeSidebarOverlay} />}
        {/* Sidebar */}
        {showFullSidebar && (
          <aside
            className={`sidebar-shell studio-sidebar relative flex flex-col shrink-0 ${sidebarIsOverlay ? "sidebar-overlay" : ""}`}
            style={{
              width: sidebarResize.width,
              maxWidth: sidebarIsOverlay ? "min(320px, 85vw)" : "30vw",
            }}
          >
            <ResizeHandle handleProps={sidebarResize.handleProps} label="sidebar" />
            {/* Top: app identity — Mac reserves traffic-light space; Windows/
                Linux have a native title bar, so no dead padding there. */}
            <div
              className={`h-12 flex items-center justify-between ${PAD_TRAFFIC_92} pr-3`}
              style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
            >
              <button className="brand-lockup studio-brand-home focus-ring" onClick={goHome} title="Home" aria-label="Home"><span className="brand-symbol"><BrandMark size={21} /></span><span className="brand-wordmark">CodeMaxxing</span></button>
              <button
                onClick={() => {setSidebarOpen(false);setExpandedWorkspaceNav(false)}}
                className="w-7 h-7 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5 transition-all"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Hide sidebar" aria-label="Hide sidebar"
              >
                <PanelLeftClose size={14} />
              </button>
            </div>

            {/* New chat */}
            <div className="sidebar-content min-h-0 flex flex-col flex-1 overflow-y-auto">
              <div className="sidebar-primary px-3 pt-3 shrink-0">
                <button disabled={launching||loading} onClick={openChatHome} className="primary-action w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium focus-ring">
                  <Plus size={16} /><span>{launching?'Opening chat…':'New chat'}</span><span className="ml-auto text-[10px] opacity-50 font-mono">{MOD}N</span>
                </button>
              </div>

              <nav aria-label="Workspace navigation" className="px-3 pt-3 space-y-0.5 shrink-0">
                {[
                  { icon: Code2, label: 'Coding agent', active: !!displayTools&&activeSession?.mode === 'code', onClick: () => void handleNewSession('code') },
                  { icon: Compass, label: 'Browser', active: showBrowser, onClick: openBrowserWorkspace },
                  { icon: Bot, label: 'Assistants', active: activeDrawer === 'assistants', onClick: () => openPersonal('assistants') },
                  { icon: Clock, label: 'Scheduled', active: activeDrawer === 'cron', onClick: () => openPersonal('cron') },
                ].map(({icon: Icon, label, active, onClick}) => <button key={label} title={label} aria-current={active ? 'page' : undefined} onClick={onClick} className={`workspace-nav-row cmx-nav-row w-full flex items-center gap-2.5 px-3 rounded-lg text-[13px] focus-ring ${active ? 'is-active' : ''}`}><Icon size={16} className="shrink-0" /><span className="truncate">{label}</span></button>)}
                <button onClick={() => setShowWorkspaces(v => !v)} aria-expanded={showWorkspaces} className="workspace-nav-row cmx-nav-row w-full flex items-center gap-2.5 px-3 rounded-lg text-[13px] focus-ring"><LayoutGrid size={15} className="shrink-0" /><span className="flex-1 text-left truncate">Workspaces</span><ChevronRight size={13} className={showWorkspaces ? 'rotate-90' : ''} /></button>
                {showWorkspaces && <div className="workspace-nav-submenu">
                  {[
                    { icon: Monitor, label: 'Desktop control', onClick: () => openDesktop(), active:false },
                    { icon: Film, label: 'Local Creator', onClick: () => void handleNewSession('creator'), active:!!displayTools&&activeSession?.mode==='creator' },
                    { icon: Terminal, label: 'Claude Code', onClick: () => openPersonal('claude'), active:claudePage },
                    { icon: Terminal, label: 'GitHub Copilot', onClick: () => openPersonal('copilot'), active:copilotPage },
                    { icon: Cpu, label: 'Local models', onClick: () => setLocalStudioOpen(true), active:localStudioOpen },
                    { icon: FileText, label: 'Documents', onClick: () => openUtility(openDocuments), active:documentsOpen },
                    { icon: StickyNote, label: 'Notes & Tasks', onClick: () => openUtility(()=>setDrawer('notes')), active:activeDrawer==='notes' },
                    { icon: Mail, label: 'Email', onClick: () => openUtility(openEmail), active:emailOpen },
                    { icon: CalendarDays, label: 'Calendar', onClick: () => openUtility(openCalendar), active:calendarOpen },
                  ].map(({icon: Icon, label, onClick,active}) => <button key={label} aria-current={active?'page':undefined} onClick={() => { closeCompactSidebar(); onClick() }} className={`workspace-nav-row cmx-nav-row w-full flex items-center gap-2.5 px-3 rounded-lg text-[12px] focus-ring ${active?'is-active':''}`}><Icon size={14} className="shrink-0" /><span className="truncate">{label}</span></button>)}
                </div>}
              </nav>
              <div className="px-3 pt-4 pb-2 shrink-0">
                <div className="flex items-center justify-between px-2">
                  <span className="history-label">Recent chats</span>
                  <button title="Search chats" aria-label="Search chats" aria-expanded={searchOpen} onClick={() => { setSearchOpen(v => !v); setSessionSearch('') }} className="sidebar-search-button focus-ring"><Search size={14}/></button>
                </div>
                {searchOpen && <label className="session-search mt-2"><Search size={14}/><input ref={searchRef} value={sessionSearch} onChange={event => setSessionSearch(event.target.value)} placeholder="Search chats" aria-label="Search conversations" /></label>}
              </div>
              {searchError && <p role="status" className="px-4 text-[11px] opacity-70">Message search unavailable; showing matching titles.</p>}
              {/* History shares one scrolling region with nav; short windows never clip tools. */}
              <div className="px-3 pb-3">
              {visibleSessions.length === 0 ? (
                <div className="px-3 py-8 text-center">
                  <MessageSquare size={18} className="opacity-30 mx-auto mb-2" />
                  <p className="text-[12px] opacity-50">{sessionSearch ? 'No matching conversations' : 'No conversations yet'}</p>
                </div>
              ) : (
                visibleSessions.map((s,i) => {
                  const active = s.id === activeSessionId && !utilityPage && !personalPage && !homeVisible
                  const isRenaming = renamingId === s.id
                  const date=(v?:string)=>v?new Date(v).toDateString():''
                  const group=date(s.updated_at)===new Date().toDateString()?'Today':'Earlier'
                  const previous=visibleSessions[i-1]
                  const previousGroup=previous?(date(previous.updated_at)===new Date().toDateString()?'Today':'Earlier'):null
                  return (<React.Fragment key={s.id}>
                    {!sessionSearch&&group!==previousGroup&&<div className="studio-history-group">{group}</div>}
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      aria-current={active ? 'page' : undefined}
                      aria-label={s.title || 'Untitled'}
                      onKeyDown={(e) => { if (e.target === e.currentTarget && !isRenaming && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectConversation(s.id) } }}
                      onClick={() => { if (!isRenaming) { selectConversation(s.id) } }}
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        setRenamingId(s.id)
                        setRenameDraft(s.title || '')
                      }}
                      className={`session-row focus-ring group relative flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer ${active ? 'is-active' : ''}`}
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
                      {s.mode === 'creator' && !isRenaming && <Film size={13} className="shrink-0 opacity-60" />}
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
                            aria-label={confirmDeleteId === s.id ? 'Confirm delete conversation' : 'Delete conversation'} title={confirmDeleteId === s.id ? 'Click again to delete' : 'Delete'}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div></React.Fragment>
                  )
                })
              )}
            </div>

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
                      { icon: Gauge, label: 'Context', hint: 'token budget', onClick: () => setDrawer('cockpit') },
                      { icon: BookmarkCheck, label: 'Checkpoints', hint: 'snapshots', onClick: () => setDrawer('checkpoints') },
                      { icon: Bot, label: 'Background agents', hint: 'headless runs', onClick: () => setDrawer('bg-agents') },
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

        {showRail && <nav className="studio-compact-rail" aria-label="Workspace navigation">
          <button className="studio-rail-brand focus-ring" onClick={goHome} aria-label="Home" title="Home"><BrandMark size={22}/></button>
          <button className="studio-rail-toggle focus-ring" onClick={()=>{setSidebarOpen(true);setExpandedWorkspaceNav(true)}} title="Expand workspace navigation" aria-label="Expand workspace navigation"><PanelLeft size={18}/></button>
          <button className="studio-rail-new focus-ring" disabled={launching||loading} onClick={openChatHome} title="New chat" aria-label="New chat"><Plus size={20}/></button>
          {[
            {icon:Code2,label:'Coding agent',active:false,action:()=>void handleNewSession('code')},
            {icon:Compass,label:'Browser',active:showBrowser,action:openBrowserWorkspace},
            {icon:Bot,label:'Assistants',active:false,action:()=>openPersonal('assistants')},
            {icon:Clock,label:'Scheduled',active:false,action:()=>openPersonal('cron')},
            {icon:Terminal,label:'Claude Code',active:claudePage,action:()=>openPersonal('claude')},
            {icon:Terminal,label:'GitHub Copilot',active:copilotPage,action:()=>openPersonal('copilot')},
            {icon:FileText,label:'Documents',active:documentsOpen,action:()=>openUtility(openDocuments)},
            {icon:StickyNote,label:'Notes & Tasks',active:activeDrawer==='notes',action:()=>openUtility(()=>setDrawer('notes'))},
            {icon:Mail,label:'Email',active:emailOpen,action:()=>openUtility(openEmail)},
            {icon:CalendarDays,label:'Calendar',active:calendarOpen,action:()=>openUtility(openCalendar)},
          ].map(({icon:Icon,label,active,action})=><button key={label} type="button" className={'studio-rail-button focus-ring '+(active?'is-active':'')} aria-label={label} title={label} aria-current={active?'page':undefined} onClick={action}><Icon size={18}/></button>)}
          <span className="studio-rail-spacer"/>
          <button className="studio-rail-button focus-ring" title="Command palette" aria-label="Command palette" onClick={()=>setCommandPaletteOpen(true)}><Command size={17}/></button>
          <button className="studio-rail-button focus-ring" title="Settings" aria-label="Settings" onClick={openSettings}><Settings size={18}/></button>
        </nav>}
        {(browserEverOpened||showBrowser) && <div className="studio-special-workspace" style={{display:showBrowser?'flex':'none'}}><BrowserMode onNewSession={()=>void handleNewSession('browser')} onOpenLocalStudio={()=>setLocalStudioOpen(true)} onOpenWorkspaceNav={openBrowserNavigation} /></div>}
        {!showBrowser && utilityPage && <div className="studio-special-workspace">
          {documentsOpen?<DocumentsView onNewSession={()=>void handleNewSession('chat',true)}/>:activeDrawer==='notes'?<NotesView onNewSession={()=>void handleNewSession('chat',true)}/>:emailOpen?<EmailView onNewSession={()=>void handleNewSession('chat',true)}/>:<CalendarView onNewSession={()=>void handleNewSession('chat',true)}/>}
        </div>}
        {(claudeEverOpened||claudePage)&&<main className="studio-personal-page claude-workspace-page" style={{display:claudePage?'flex':'none'}}>
          <header className="studio-page-top">{!showFullSidebar&&<button className="studio-icon-button focus-ring" onClick={()=>setSidebarOpen(true)} aria-label="Show sidebar" title="Show sidebar"><PanelLeft size={17}/></button>}<span className="studio-page-breadcrumb">Workspace <ChevronRight size={14}/> Claude Code</span><button className="studio-text-button focus-ring" onClick={()=>setDrawer(null)}><ArrowLeft size={15}/> Back to chat</button></header>
          <ClaudeWorkspace active={claudePage}/>
        </main>}
        {(copilotEverOpened||copilotPage)&&<main className="studio-personal-page claude-workspace-page" style={{display:copilotPage?'flex':'none'}}>
          <header className="studio-page-top">{!showFullSidebar&&<button className="studio-icon-button focus-ring" onClick={()=>setSidebarOpen(true)} aria-label="Show sidebar" title="Show sidebar"><PanelLeft size={17}/></button>}<span className="studio-page-breadcrumb">Workspace <ChevronRight size={14}/> GitHub Copilot</span><button className="studio-text-button focus-ring" onClick={()=>setDrawer(null)}><ArrowLeft size={15}/> Back to chat</button></header>
          <ClaudeWorkspace active={copilotPage} client="copilot"/>
        </main>}
        {!showBrowser && personalPage && !claudePage && !copilotPage && <main className="studio-personal-page">
          <header className="studio-page-top">{!showFullSidebar&&<button className="studio-icon-button focus-ring" onClick={()=>setSidebarOpen(true)} aria-label="Show sidebar" title="Show sidebar"><PanelLeft size={17}/></button>}<span className="studio-page-breadcrumb">Workspace <ChevronRight size={14}/> {activeDrawer==='assistants'?'Assistants':'Scheduled'}</span><button className="studio-text-button focus-ring" onClick={()=>setDrawer(null)}><ArrowLeft size={15}/> Back to chat</button></header>
          <div className="studio-personal-body">{activeDrawer==='assistants'?<AssistantsPane/>:<ScheduledPane/>}</div>
        </main>}
        {!showBrowser && !utilityPage && !personalPage && <>
        {/* Chat pane */}
        <div className="chat-pane flex-1 flex flex-col overflow-hidden relative min-w-0">
          {/* Top bar */}
          <header
            className={`workspace-header h-12 flex items-center justify-between pr-3 shrink-0 ${showFullSidebar ? 'pl-4' : PAD_TRAFFIC_84} ${windowsOverlay && captionVisible && !compactCaption ? 'windows-caption-integrated' : ''}`}
            style={{
              WebkitAppRegion: 'drag',
            } as React.CSSProperties}
          >
            {!showFullSidebar && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="mr-2 w-7 h-7 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5 transition-all shrink-0 focus-ring"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Show sidebar" aria-label="Show sidebar"
              >
                <PanelLeft size={14} />
              </button>
            )}
            <div className="flex items-center gap-2 text-[12.5px] flex-1 min-w-0" style={{ color: 'var(--theme-text)' }}>
              {activeSession && !homeVisible ? (
                <span className="truncate max-w-[360px] font-medium tracking-tight">{activeSession.title || 'Untitled'}</span>
              ) : (
                <span className="studio-page-breadcrumb">Home</span>
              )}
            </div>
            <div className="workspace-toolbar flex items-center gap-1.5 text-[12px] min-w-0 shrink-0" style={{ color: 'var(--theme-muted)' }}>
              {displayTools && (
                <>
                  {isChatSession ? (
                    <span
                      className="header-chat-mode inline-flex items-center gap-1 px-2 py-1 rounded-md font-mono text-[11.5px]"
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
              {displayTools && !isChatSession && (
                <button
                  onClick={openFilesDock}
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
              {displayTools && <button
                onClick={openPreviewDock}
                className={`toolbar-chip flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg focus-ring ${previewOpen ? 'is-active' : ''}`}
                style={{
                  WebkitAppRegion: 'no-drag',
                  color: previewOpen ? 'var(--theme-primary)' : 'var(--theme-muted)',
                } as React.CSSProperties}
                title={`Toggle preview (${MOD}P)`}
              >
                <PanelRight size={12} />
                <span className="text-[11.5px]">Preview</span>
              </button>}
              <button className="studio-icon-button focus-ring" title="Command palette" aria-label="Command palette" style={{WebkitAppRegion:'no-drag'} as React.CSSProperties} onClick={()=>setCommandPaletteOpen(true)}><Search size={16}/></button>
            </div>
          </header>

          {/* Body */}
          <div className="flex-1 overflow-hidden min-h-0">
            {activeSession && !homeVisible ? (
              activeSession.mode==='creator'?<CreatorStudio/>:<ChatArea onOpenDesktop={openDesktop} />
            ) : (
              <EmptyState prompt={homePrompt} setPrompt={setHomePrompt} promptRef={homePromptRef} onStartChat={()=>void handleNewSession('chat',false,homePrompt)} launching={launching||loading} onNewSession={(mode)=>void handleNewSession(mode)} onLocal={() => setLocalStudioOpen(true)} onBrowser={openBrowserWorkspace} onDesktop={() => openDesktop()} />
            )}
          </div>
        </div>

        {showInspector && overlayDocks && <button className="dock-scrim" aria-label="Close workspace inspector" onClick={()=>{setFilesPanelOpen(false);setPreviewOpen(false)}}/>}
        {showInspector && <aside className={'studio-inspector '+(overlayDocks?'studio-inspector-overlay':'')} aria-label="Workspace inspector">
          <header className="studio-inspector-header"><div className="studio-inspector-title"><PanelRight size={15}/><span>Inspector</span></div><div className="studio-inspector-tabs">
            {!isChatSession&&<button type="button" aria-pressed={activeDock==='files'&&filesPanelOpen} onClick={()=>{setFilesPanelOpen(true);setActiveDock('files')}}><FolderTree size={14}/> Files</button>}
            <button type="button" aria-pressed={activeDock==='preview'&&previewOpen} onClick={()=>{setPreviewOpen(true);setActiveDock('preview')}}><PanelRight size={14}/> Preview</button>
          </div><button className="studio-icon-button studio-inspector-close focus-ring" title="Close inspector" aria-label="Close inspector" onClick={()=>{setFilesPanelOpen(false);setPreviewOpen(false)}}><PanelRightClose size={16}/><span>Close</span></button></header>
          {filesPanelOpen&&!isChatSession&&<div className="studio-inspector-panel" style={{display:activeDock==='files'||!previewOpen?'flex':'none'}}><FilesPanel/></div>}
          {previewOpen&&<div className="studio-inspector-panel" style={{display:activeDock==='preview'||!filesPanelOpen||isChatSession?'flex':'none'}}><PreviewPanel/></div>}
        </aside>}
        </>}
      </div>
      <DesktopControlModal initialPrompt={desktopPrompt} open={desktopOpen} onClose={() => setDesktopOpen(false)} />
      <ApprovalModal />
      <MCPApprovalModal />
      <SettingsModal />
      {!personalPage&&<DrawerModal />}
      <CompareModal />
      <ResearchModal />
      <CommandPalette />
      <LocalModelsModal open={localStudioOpen} home={homeVisible||!activeSession} onClose={closeLocalStudio} onChoose={async(provider,model,newChat)=>{if(activeSession&&!homeVisible&&!newChat){const ok=await updateSessionModel(activeSession.id,provider,model);if(ok)closeLocalStudio();return ok}const fromHome=homeVisible||!activeSession;closeLocalStudio();clearWorkspaceRoutes();if(fromHome){setHomeVisible(true);pendingHomeDraft.current=homePrompt.trim()||null}setSessionPreset({provider,model});setNewSessionMode('chat');setNewSessionOpen(true);return true}} />
      <NewSessionModal open={newSessionOpen} onCreated={stageHomePrompt} onClose={() => {setNewSessionOpen(false);if(pendingHomeDraft.current){pendingHomeDraft.current=null;setHomeVisible(true)}}} initialMode={newSessionMode} initialProvider={sessionPreset?.provider} initialModel={sessionPreset?.model} />
      <OnboardingOverlay />
    </div>
  )
}

function EmptyState({ onNewSession, onLocal, onBrowser, onDesktop, prompt,setPrompt,promptRef,onStartChat,launching }: { onNewSession: (mode?: SessionMode) => void; onLocal: () => void; onBrowser: () => void; onDesktop: () => void;prompt:string;setPrompt:(value:string)=>void;promptRef:React.RefObject<HTMLInputElement|null>;onStartChat:()=>void;launching:boolean }) {
  return <div className="home-viewport h-full overflow-auto flex items-center justify-center px-8 py-10">
    <LauncherBackdrop surface="home"/>
    <div className="w-full max-w-[790px] welcome-home">
      <div className="home-eyebrow"><span className="brand-symbol"><BrandMark size={21} /></span><span>YOUR AI WORKSPACE</span></div>
      <h1 className="studio-display home-title">Make room for<br />your next idea.</h1>
      <p className="home-intro">Think, build and explore. One workspace, with your choice of local or cloud AI.</p>
      <div className="home-launch-grid">
        <form className="home-launch-card studio-home-prompt" onSubmit={e=>{e.preventDefault();if(!launching&&prompt.trim())onStartChat()}}>
          <MessageCircle size={21}/><div><label htmlFor="home-prompt">Start a chat</label><input id="home-prompt" ref={promptRef} disabled={launching} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="What’s on your mind?"/></div><button type="submit" aria-label="Open chat with draft" title={prompt.trim()?'Open chat with draft':'Enter a prompt to open a chat'} disabled={launching||!prompt.trim()} className="studio-home-submit focus-ring"><ChevronRight size={20}/></button>
        </form>
        <button onClick={onBrowser} className="home-browser-card focus-ring text-left">
          <div className="home-browser-art" aria-hidden="true"><div className="mini-browser"><div className="mini-browser-tabs"><i/><i/><i/></div><div className="mini-browser-page"><i/><i/><i/><div className="mini-browser-assistant"><BrandMark size={19}/><i/><i/></div></div></div></div>
          <div className="home-browser-caption"><div><Compass size={21}/><strong>Browser</strong><small>Explore the web with an assistant alongside you.</small></div><ChevronRight size={17} className="launch-arrow"/></div>
        </button>
        <button onClick={() => onNewSession('code')} className="home-launch-card focus-ring text-left">
          <Code2 size={21}/><div><strong>Coding agent</strong><small>Build, debug and work with your files.</small></div><ChevronRight size={17} className="launch-arrow"/>
        </button>
      </div>
      <div className="home-tools-grid">
        <button onClick={() => onNewSession('creator')} className="home-model-link focus-ring text-left"><span className="home-model-icon"><Film size={19}/></span><span><strong>Local Creator</strong><small>Turn recordings into videos and shorts on this PC.</small></span><ChevronRight size={17} className="launch-arrow"/></button>
        <button onClick={onDesktop} className="home-model-link home-desktop-link focus-ring text-left"><span className="home-model-icon"><Monitor size={19}/></span><span><strong>Desktop control</strong><small>See your screen and assist with desktop tasks.</small></span><ChevronRight size={17} className="launch-arrow"/></button>
        <button onClick={onLocal} className="home-model-link focus-ring text-left"><span className="home-model-icon"><Cpu size={19}/></span><span><strong>Local model studio</strong><small>Connect and inspect your local models.</small></span><ChevronRight size={17} className="launch-arrow"/></button>
      </div>
      <div className="home-privacy"><ShieldCheck size={15}/> Chats are stored on this device. Requests go to your selected provider.</div>
    </div>
  </div>
}
