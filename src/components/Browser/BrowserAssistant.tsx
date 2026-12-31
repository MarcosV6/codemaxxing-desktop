import { BrandMark } from '../Shared/BrandMark'
import { useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { ChatArea, type ComposerDraft } from '../Chat/ChatArea'
import { AssistantModelPicker } from '../Shared/AssistantModelPicker'
import { X, Plus, PanelRight, AppWindow, Globe, AlignLeft, List } from 'lucide-react'

/** A restrained companion to the web page: one header, one model control,
 * one context row, and the conversation. Keep draft and session state mounted
 * when moving between the floating and docked presentation. */
export function BrowserAssistant({ dock, onToggleDock, onClose, onNewSession, activeTab, compact }: {
  activeTab: { url: string; title?: string } | null
  compact?: boolean
  dock: 'float' | 'right'
  onToggleDock: () => void
  onClose: () => void
  onNewSession: () => void
}) {
  const activeSession = useAppStore(s => s.activeSession)
  const isRunning = useAppStore(s => s.isRunning)
  const [draft, setDraft] = useState<ComposerDraft>()
  const stagePrompt = (text: string) => {
    if (activeSession && !isRunning) setDraft({ sessionId: activeSession.id, text })
  }
  const button = 'assistant-icon-button focus-ring'

  return <div className="browser-assistant-shell flex flex-col h-full overflow-hidden">
    <header className="browser-assistant-header">
      <div className="browser-assistant-heading">
        <span className="browser-assistant-icon"><BrandMark size={19}/></span>
        <strong className="assistant-panel-title">Page assistant</strong>
        {!compact && <button onClick={onToggleDock} className={button} title={dock === 'right' ? 'Float over the page' : 'Dock to the right'} aria-label={dock === 'right' ? 'Float over the page' : 'Dock to the right'}>
          {dock === 'right' ? <AppWindow size={15}/> : <PanelRight size={15}/>}
        </button>}
        <button onClick={onClose} className={button} title="Close assistant" aria-label="Close assistant"><X size={16}/></button>
      </div>
      {activeSession && <AssistantModelPicker/>}
      <div className="browser-studio-permissions"><span>Use the permission control in the composer</span><span>Page content is shared with the selected model</span></div>
      <div className="browser-page-context" title={activeTab?.url || 'No page open'}>
        <Globe size={13}/><span className="browser-context-label">{activeTab?.url ? activeTab.title || activeTab.url : 'No page open · start with a search'}</span>
        {activeTab?.url && activeSession && <div className="browser-page-actions">
          <button disabled={isRunning} onClick={()=>stagePrompt('Summarize the currently active browser page.')} className={button} title="Summarize page" aria-label="Summarize page"><AlignLeft size={14}/></button>
          <button disabled={isRunning} onClick={()=>stagePrompt('Identify the key points on the currently active browser page.')} className={button} title="Key points" aria-label="Key points"><List size={14}/></button>
        </div>}
      </div>
    </header>
    <div className="flex-1 min-h-0 overflow-hidden">
      {activeSession ? <ChatArea draftRequest={draft} compactBrowser/> : <div className="h-full flex flex-col items-center justify-center gap-3 px-5 text-center">
        <BrandMark size={26}/>
        <p className="text-[12px] leading-relaxed max-w-[210px]" style={{color:'var(--theme-muted)'}}>Connect a model to start browsing together.</p>
        <button onClick={onNewSession} className="primary-action flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium"><Plus size={13}/> Start session</button>
      </div>}
    </div>
  </div>
}
