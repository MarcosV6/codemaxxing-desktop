import React, { useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'

interface ThinkingBlockProps {
  text: string
  live?: boolean
}

export function ThinkingBlock({ text, live = false }: ThinkingBlockProps) {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <div
      className="studio-execution-card studio-thinking-card"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--theme-secondary) 6%, transparent)',
        border: '1px solid color-mix(in srgb, var(--theme-secondary) 20%, transparent)',
      }}
    >
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open} className="studio-execution-heading focus-ring"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Brain size={16} style={{ color: 'var(--theme-secondary)' }} />
        <span className="studio-execution-label" style={{ color: 'var(--theme-secondary)' }}>
          {live?"Reasoning in progress":"Reasoning"}
        </span>
        {live && (
          <span className="flex gap-1 ml-1">
            <span className="w-1 h-1 rounded-full animate-pulse" style={{ backgroundColor: 'var(--theme-secondary)' }} />
            <span className="w-1 h-1 rounded-full animate-pulse" style={{ backgroundColor: 'var(--theme-secondary)', animationDelay: '150ms' }} />
            <span className="w-1 h-1 rounded-full animate-pulse" style={{ backgroundColor: 'var(--theme-secondary)', animationDelay: '300ms' }} />
          </span>
        )}
      </button>
      {open && (
        <div
          className="studio-execution-body studio-thinking-text whitespace-pre-wrap"
          style={{ color: 'var(--theme-muted)' }}
        >
          {text}
        </div>
      )}
    </div>
  )
}
