import { useState, useEffect } from 'react'
import { useAppStore } from '../../store/appStore'
import { ChatArea } from '../Chat/ChatArea'
import { ResizeHandle } from '../Shared/Resizable'
import { useResizablePanel } from '../Shared/useResizablePanel'
import { AssistantModelPicker } from '../Shared/AssistantModelPicker'
import { MessageSquare, Plus, X } from 'lucide-react'
import './workspace-studio.css'

/** The current conversation, explicitly shared with the active workspace. */
export function WorkspaceAssistant({ onNewSession, hint, focusMode = false }: { onNewSession: () => void; hint?: string; focusMode?: boolean }) {
  const activeSession = useAppStore((s) => s.activeSession)
  const dock = useResizablePanel({ storageKey: 'workspace-assistant', defaultWidth: 360, min: 300, max: 580, dock: 'right' })
  const preferenceKey = focusMode ? 'productivity-assistant-collapsed' : 'workspace-assistant-collapsed'
  const [collapsed, setCollapsed] = useState(() => {
    try { const saved=localStorage.getItem(preferenceKey); return saved===null?focusMode:saved==='1' } catch { return focusMode }
  })
  const [overlayOpen, setOverlayOpen] = useState(false)
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, collapsed ? '1' : '0') } catch { /* ignore */ }
  }, [collapsed,preferenceKey])
  const open = () => { setCollapsed(false);setOverlayOpen(true) }
  const close = () => { setCollapsed(true);setOverlayOpen(false) }
  return (
    <>
      <div className="studio-assistant-rail" data-collapsed={collapsed}>
        <button onClick={open} className="studio-action studio-assistant-launch" aria-label="Open workspace assistant" title="Open workspace assistant"><MessageSquare size={17}/><span>Assistant</span></button>
      </div>
      <aside className="studio-assistant relative flex flex-col h-full shrink-0" data-collapsed={collapsed} data-overlay={overlayOpen} style={{ width:dock.width }}>
        <ResizeHandle handleProps={dock.handleProps} label="assistant" />
        <div className="studio-assistant-header">
          <div className="studio-assistant-title"><MessageSquare size={16}/><h2>Assistant</h2><button className="studio-action" onClick={close} aria-label="Close workspace assistant" title="Close workspace assistant"><X size={16}/></button></div>
          <div className="studio-assistant-scope"><span>{hint || 'Current workspace'}</span><small>Uses current chat · not a separate conversation</small></div>
          <AssistantModelPicker variant="panel" label="Change workspace provider and model"/>
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          {activeSession ? <ChatArea /> : <div className="studio-empty h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
            <MessageSquare size={28}/><p>Start a conversation to work with this workspace.</p>
            <button onClick={onNewSession} className="studio-action studio-primary"><Plus size={15}/> New chat</button>
          </div>}
        </div>
      </aside>
    </>
  )
}
