import { useState } from 'react'
import { Check, ChevronDown, Palette } from 'lucide-react'
import type { Theme } from '../../types'
import { BrandMark } from '../Shared/BrandMark'
import { partitionThemes } from '../../utils/themeCatalog'

function ThemeCard({ theme, selected, onPick }: { theme: Theme; selected: boolean; onPick: (key: string) => void }) {
  const color = theme.colors
  const background = color.bg ?? '#161b20'
  const subtle = color.bgSubtle ?? background
  return (
    <button type="button" disabled={!theme.key} aria-pressed={selected} aria-label={theme.name}
      onClick={() => theme.key && onPick(theme.key)} className={`theme-gallery-card focus-ring ${selected ? 'is-active' : ''}`}
      style={{ borderColor: selected ? 'var(--theme-primary)' : 'var(--theme-border)' }}>
      <div className={`theme-gallery-preview ${theme.tui ? "theme-mini-tui" : ""}`} style={{ background, color: color.text, borderColor: color.border, ...(theme.key === "cyberpunk-neon" || theme.key === "synthwave" ? { backgroundImage: `linear-gradient(${color.primary}15 1px, transparent 1px),linear-gradient(90deg,${color.primary}15 1px,transparent 1px)`, backgroundSize: "16px 16px" } : {}) }}>
        <div className="theme-mini-rail" style={{ background: subtle, borderRight: '1px solid ' + color.border }}>
          <span className="theme-mini-logo" style={{ color: color.primary }}><BrandMark size={19}/></span>
          <i style={{ background: color.primary }}/><i style={{ background: color.muted }}/><i style={{ background: color.muted }}/>
        </div>
        <div className="theme-mini-body">
          <div className="theme-mini-top"><span style={{ color: color.muted }}>Workspace</span><span style={{ color: color.secondary }}>••</span></div>
          <div className="theme-mini-title" style={{ color: color.text }}>How can I help?</div>
          <div className="theme-mini-composer" style={{ background: `color-mix(in srgb, ${background} 89%, ${theme.isLight ? 'black' : 'white'})`, borderColor: color.border }}><span style={{ color: color.muted }}>Message</span><span className="theme-mini-send" style={{ background: color.primary, color: theme.isLight ? '#fff' : '#101518' }}>↑</span></div>
        </div>
      </div>
      <div className="theme-gallery-caption">
        <div className="min-w-0"><div className="flex items-center gap-1.5 font-medium text-[13px]">{theme.name}{theme.key === 'codemaxxing' && <span className="theme-signature-label">Signature</span>}</div><p className="text-[11px] mt-0.5 leading-snug" style={{color:'var(--theme-muted)'}}>{theme.description}</p></div>
        {selected && <span className="theme-selected"><Check size={13}/></span>}
      </div>
    </button>
  )
}
export function ThemeGallery({ themes, active, onPick }: { themes: Theme[]; active: Theme | null; onPick: (key: string) => void }) {
  const { featured, legacy } = partitionThemes(themes)
  const legacyActive = legacy.some(t => t.key === active?.key)
  const [showLegacy, setShowLegacy] = useState(legacyActive)
  return (
    <section className="theme-gallery max-w-2xl">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div><h2 className="studio-display text-[28px]">Make it yours.</h2><p className="text-[12px] mt-1" style={{color:'var(--theme-muted)'}}>Choose a look for the entire workspace.</p></div>
        <span className="local-connection shrink-0"><Palette size={12}/>{themes.length} themes</span>
      </div>
      <div className="flex items-center justify-between mb-2"><h3 className="text-[12px] font-semibold">Featured themes</h3><span className="text-[11px]" style={{color:'var(--theme-muted)'}}>{featured.length} curated choices</span></div>
      <div className="theme-gallery-grid">{featured.map(theme => <ThemeCard key={theme.key} theme={theme} selected={theme.key === active?.key} onPick={onPick}/>)}</div>
      {legacy.length > 0 && <>
        <button type="button" onClick={() => setShowLegacy(v=>!v)} aria-expanded={showLegacy} className="theme-legacy-disclosure focus-ring">
          <span className="flex-1 text-left"><strong>Legacy themes ({legacy.length})</strong><small>{legacyActive ? `Currently using ${active?.name}` : 'Original palettes, still available.'}</small></span>
          <ChevronDown size={17} className={showLegacy?'rotate-180':''}/>
        </button>
        {showLegacy && <div className="theme-gallery-grid">{legacy.map(theme => <ThemeCard key={theme.key ?? theme.name} theme={theme} selected={theme.key === active?.key} onPick={onPick}/>)}</div>}
      </>}
    </section>
  )
}
