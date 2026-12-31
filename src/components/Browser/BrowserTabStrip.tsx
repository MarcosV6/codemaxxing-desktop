import React, { useEffect, useRef } from 'react'
import { Globe, Loader2, Plus, X } from 'lucide-react'
import type { BrowserTabState } from '../../store/appStore'
import { SiteIcon } from './SiteIcon'
import { BrandMark } from '../Shared/BrandMark'

type Props = {
  tabs: BrowserTabState[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onAdd: () => void
  onOpenWorkspaceNav?: () => void
  integrateCaption?: boolean
}

/** A compact, scrollable horizontal strip keeps every live tab reachable at any
 * window width without permanently occupying the page's left edge. */
export function BrowserTabStrip({ tabs, activeId, onSelect, onClose, onAdd, onOpenWorkspaceNav, integrateCaption = false }: Props) {
  const stripRef = useRef<HTMLDivElement>(null)
  const tabButtons = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const revealActive = () => {
      const active = activeId ? tabButtons.current.get(activeId) : undefined
      if (!active || !strip.clientWidth) return
      active.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    revealActive()
    // When the window is narrowed, keep the active tab on-screen as the strip shrinks.
    const resize = new ResizeObserver(revealActive)
    resize.observe(strip)
    return () => resize.disconnect()
  }, [activeId, tabs.length])

  const handleKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !tabs.length) return
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    const id = tabs[next].id
    onSelect(id)
    // A blank tab's start-page search auto-focuses on mount; keep directional
    // keyboard navigation in the tab strip when using its arrow keys instead.
    tabButtons.current.get(id)?.focus()
    requestAnimationFrame(() => tabButtons.current.get(id)?.focus())
  }

  return (
    <div className={`browser-tabs-chrome${integrateCaption ? ' browser-caption-integrated' : ''}`}>
      {onOpenWorkspaceNav && <button type="button" className="browser-workspace-menu focus-ring" onClick={onOpenWorkspaceNav} title="Open workspace navigation" aria-label="Open workspace navigation"><BrandMark size={19}/></button>}
      <div ref={stripRef} className="browser-horizontal-tabs" role="tablist" aria-label="Browser tabs">
        {tabs.map((tab, index) => {
          const active = tab.id === activeId
          const title = tab.title || tab.url || 'New tab'
          return <div key={tab.id} className={`browser-horizontal-tab ${active ? 'is-active' : ''}`} role="presentation">
            <button ref={element => { if (element) tabButtons.current.set(tab.id, element); else tabButtons.current.delete(tab.id) }} id={`browser-tab-${tab.id}`} type="button" role="tab" aria-selected={active} aria-controls="browser-page-content" tabIndex={active ? 0 : -1} title={title} className="browser-tab-select focus-ring" onClick={() => onSelect(tab.id)} onKeyDown={event => handleKey(event, index)}>
              {tab.loading ? <Loader2 size={14} className="browser-tab-loading animate-spin"/> : tab.url ? <SiteIcon url={tab.url} size={14}/> : <Globe size={14}/>}
              <span>{title}</span>
            </button>
            <button type="button" className="browser-horizontal-close focus-ring" onClick={() => onClose(tab.id)} aria-label={`Close ${title} tab`} title="Close tab"><X size={13}/></button>
          </div>
        })}
      </div>
      <button type="button" className="browser-control browser-studio-control browser-add-tab focus-ring" onClick={onAdd} aria-label="New tab" title="New tab"><Plus size={17}/></button>
    </div>
  )
}
