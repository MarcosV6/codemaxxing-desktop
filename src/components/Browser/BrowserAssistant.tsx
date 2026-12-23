import { BrandMark } from '../Shared/BrandMark'
import { useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { ChatArea, type ComposerDraft } from '../Chat/ChatArea'
import { AssistantModelPicker } from '../Shared/AssistantModelPicker'
import { X, Plus, PanelRight, AppWindow, Globe } from 'lucide-react'

/**
 * The browser's agent assistant — header (title + model picker + dock toggle)
 * over the active session's ChatArea. Rendered inside either a floating panel
 * or a docked right column by BrowserMode; the dock mode is passed in.
 */
export function BrowserAssistant({ dock, onToggleDock, onClose, onNewSession, activeTab }: {
  activeTab: { url: string; title?: string } | null
  dock: 'float' | 'right'
  onToggleDock: () => void
  onClose: () => void
  onNewSession: () => void
}) {
  const activeSession = useAppStore((s) => s.activeSession)
  const isRunning = useAppStore((s) => s.isRunning)
  const [draft, setDraft] = useState<ComposerDraft>()
  const stagePrompt = (text: string) => {
    if (activeSession && !isRunning) setDraft({ sessionId: activeSession.id, text })
  }
  const iconBtn = 'browser-control w-7 h-7 rounded-lg flex items-center justify-center'

  return (
    <div className="browser-assistant-shell flex flex-col h-full overflow-hidden">
      <header className="browser-assistant-header">
        <div className="browser-assistant-heading">
          <span className="browser-assistant-icon"><BrandMark size={24}/></span>
          <div className="min-w-0 flex-1">
            <div className="assistant-panel-title">Browse with codemaxxing</div>
            <div className="assistant-panel-subtitle">Your browsing companion</div>
          </div>
          <button onClick={onToggleDock} className={iconBtn} style={{ color: 'var(--theme-muted)' }} title={dock === 'right' ? 'Float over the page' : 'Dock to the right'}>
            {dock === 'right' ? <AppWindow size={15} /> : <PanelRight size={15} />}
          </button>
          <button onClick={onClose} className={iconBtn} style={{ color: 'var(--theme-muted)' }} title="Close"><X size={15} /></button>
        </div>
        <div className="browser-assistant-model"><span>Model</span><AssistantModelPicker /></div>
        <div className="browser-page-context" title={activeTab?.url || 'No page open'}>
          <Globe size={15}/><div className="min-w-0"><span>Active tab</span><strong>{activeTab?.url ? activeTab.title || activeTab.url : 'New tab · no page open'}</strong></div>
        </div>
        {activeTab?.url && activeSession && <div className="browser-page-actions">
          <button disabled={isRunning} onClick={() => stagePrompt('Summarize the currently active browser page.')} className="focus-ring">Summarize page</button>
          <button disabled={isRunning} onClick={() => stagePrompt('Identify the key points on the currently active browser page.')} className="focus-ring">Key points</button>
        </div>}
      </header>

      <div className="flex-1 overflow-hidden">
        {activeSession ? (
          <ChatArea draftRequest={draft} />
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-3 px-5 text-center">
            <div className="hero-orbit w-11 h-11 mb-2">
              <div className="assistant-mark w-full h-full rounded-xl flex items-center justify-center" style={{ color: 'var(--theme-primary)' }}>
                <BrandMark size={30} />
              </div>
            </div>
            <p className="text-[12px] leading-relaxed max-w-[240px]" style={{ color: 'var(--theme-muted)' }}>
              Start a chat to have the agent browse, read, and click for you.
            </p>
            <button onClick={onNewSession} className="primary-action flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg text-[12px] font-medium">
              <Plus size={13} /> New session
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
