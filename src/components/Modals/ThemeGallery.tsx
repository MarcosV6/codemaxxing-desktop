import type { CSSProperties } from 'react'
import { Check, Palette } from 'lucide-react'
import type { Theme } from '../../types'
import { BrandMark } from '../Shared/BrandMark'
import { BackdropArtwork } from '../Shared/LauncherBackdrop'
import { resolveBackdrop } from '../../store/appearanceStore'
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
        <div className="theme-mini-body" style={{'--theme-primary':color.primary,'--theme-secondary':color.secondary} as CSSProperties}>
          <BackdropArtwork preview style={resolveBackdrop('auto',theme.key)}/>
          <div className="theme-mini-top"><span style={{ color: color.muted }}>Workspace</span><span style={{ color: color.secondary }}>••</span></div>
          <div className="theme-mini-title" style={{ color: color.text }}>How can I help?</div>
          <div className="theme-mini-composer" style={{ background: `color-mix(in srgb, ${background} 89%, ${theme.isLight ? 'black' : 'white'})`, borderColor: color.border }}><span style={{ color: color.muted }}>Message</span><span className="theme-mini-send" style={{ background: color.primary, color: theme.isLight ? '#fff' : '#101518' }}>↑</span></div>
        </div>
      </div>
      <div className="theme-gallery-caption">
        <div className="min-w-0"><div className="flex items-center gap-1.5 font-medium text-[13px]">{theme.name}{(theme.key === 'codemaxxing' || theme.key === 'rune' || theme.key === 'sapphire') && <span className="theme-signature-label">{theme.key === 'codemaxxing' ? 'Signature' : 'Original'}</span>}</div><p className="text-[11px] mt-0.5 leading-snug" style={{color:'var(--theme-muted)'}}>{theme.description}</p></div>
        {selected && <span className="theme-selected"><Check size={13}/><span className="sr-only">Selected</span></span>}
      </div>
    </button>
  )
}
export function ThemeGallery({ themes, active, onPick }: { themes: Theme[]; active: Theme | null; onPick: (key: string) => void }) {
  const { featured, legacy } = partitionThemes(themes)
  const legacyActive = legacy.some(t => t.key === active?.key)
  return (
    <section className="theme-gallery max-w-2xl">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div><h3 className="studio-display text-[22px]">The theme collection</h3><p className="text-[12px] mt-1" style={{color:'var(--theme-muted)'}}>Preview the curated palettes. Changes apply immediately.</p></div>
        <span className="local-connection shrink-0"><Palette size={12}/>{featured.length} themes</span>
      </div>
      <div className="flex items-center justify-between mb-2"><h3 className="text-[12px] font-semibold">The collection</h3><span className="text-[11px]" style={{color:'var(--theme-muted)'}}>{featured.length} curated choices</span></div>
      {legacyActive && <div className="theme-retired-notice" role="status">
        <Palette size={16} aria-hidden="true"/>
        <div><strong>{active?.name} is retired.</strong><p>Your saved look still works. Once you choose a new theme, the retired palette won't be available in the picker.</p></div>
      </div>}
      <div className="theme-gallery-grid studio-appearance-grid">{featured.map(theme => <ThemeCard key={theme.key} theme={theme} selected={theme.key === active?.key} onPick={onPick}/>)}</div>

    </section>
  )
}
