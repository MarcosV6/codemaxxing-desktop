import { useAppStore } from '../../store/appStore'
import { resolveBackdrop, useAppearanceStore, type BackdropStyle } from '../../store/appearanceStore'
import { BrandMark } from './BrandMark'

/** Artwork is native SVG/CSS, not a bitmap, video, or continuous canvas.
 * All decorative layers sit behind launch surfaces and are absent in chat. */
function SignalField({ emblem }: { emblem: boolean }) {
  return (
    <svg className="signal-field" viewBox="0 0 560 340" fill="none" aria-hidden="true" focusable="false">
      {/* Fine technical drawing: nested orbital curves and sparse connection points. */}
      <g className="signal-primary" stroke="currentColor" strokeWidth="1">
        <ellipse cx="280" cy="170" rx="237" ry="117" transform="rotate(-19 280 170)" opacity=".42"/>
        <ellipse cx="280" cy="170" rx="207" ry="96" transform="rotate(-19 280 170)" opacity=".7"/>
        <ellipse cx="280" cy="170" rx="177" ry="76" transform="rotate(-19 280 170)" opacity=".56"/>
        <ellipse cx="280" cy="170" rx="146" ry="56" transform="rotate(-19 280 170)" opacity=".5"/>
        <ellipse cx="280" cy="170" rx="117" ry="36" transform="rotate(-19 280 170)" opacity=".34"/>
        <path d="M40 170H520M280 25V315" strokeDasharray="3 12" opacity=".18"/>
      </g>
      <g className="signal-secondary" stroke="currentColor" strokeWidth="1">
        <ellipse cx="280" cy="170" rx="188" ry="66" transform="rotate(35 280 170)" strokeDasharray="16 7" opacity=".42"/>
        <ellipse cx="280" cy="170" rx="223" ry="83" transform="rotate(35 280 170)" opacity=".25"/>
        <path d="M65 228l38-12 19 8M401 72l42-13 37 8M406 246l32 20 37-7" opacity=".6"/>
        <g fill="currentColor" opacity=".8">
          <circle cx="102" cy="216" r="3"/><circle cx="443" cy="59" r="3"/><circle cx="438" cy="266" r="2.5"/>
        </g>
      </g>
      <g className="signal-primary" fill="currentColor">
        <circle cx="280" cy="170" r="62" opacity=".065"/>
        <circle cx="280" cy="170" r="45" fill="none" stroke="currentColor" opacity=".5" strokeDasharray="5 5"/>
        <circle cx="280" cy="170" r="33" fill="none" stroke="currentColor" opacity=".8"/>
        <circle cx="470" cy="130" r="3.5"/><circle cx="100" cy="194" r="2.5"/><circle cx="291" cy="84" r="2"/>
        {emblem && <g transform="translate(256 146)"><BrandMark size={48}/></g>}
      </g>
      <g className="signal-secondary" opacity=".3" stroke="currentColor">
        <path d="M21 88h15m-7.5-7.5v15M506 45h15m-7.5-7.5v15M33 284h15m-7.5-7.5v15"/>
      </g>
    </svg>
  )
}

function AuroraField() {
  return <svg className="aurora-field" viewBox="0 0 900 500" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true" focusable="false">
    <g className="signal-primary" stroke="currentColor" strokeWidth="1.4">
      {Array.from({length:8},(_,i) => <path key={i} opacity={0.12 + i*0.025} d={`M-70 ${240+i*17} C150 ${100+i*21}, 335 ${440-i*12}, 580 ${190+i*7} S830 ${30+i*22}, 1000 ${205+i*16}`}/>)}
    </g>
    <g className="signal-secondary" stroke="currentColor" strokeWidth="1.2">
      {Array.from({length:5},(_,i) => <path key={i} opacity=".19" d={`M-50 ${350+i*17} C225 ${440-i*8}, 290 ${140+i*15}, 485 ${290+i*14} S785 ${450-i*16}, 970 ${140+i*13}`}/>)}
    </g>
  </svg>
}

export function BackdropArtwork({ style, motion = false, surface = 'home', preview = false }: {
  style: BackdropStyle; motion?: boolean; surface?: 'home' | 'browser'; preview?: boolean
}) {
  return <div className={`launcher-backdrop ${preview ? 'launcher-backdrop-preview' : ''}`}
    data-launcher-style={style} data-launcher-surface={surface} data-launcher-motion={motion && !preview ? 'on' : 'off'} aria-hidden="true">
    {style !== 'minimal' && <div className="launcher-backdrop-light" />}
    {(style === 'signal' || style === 'aurora') && <div className="launcher-backdrop-art">
      {style === 'signal' ? <SignalField emblem={surface === 'home' && !preview}/> : <AuroraField/>}
    </div>}
  </div>
}

export function LauncherBackdrop({surface}: {surface: 'home' | 'browser'}) {
  const theme = useAppStore(s => s.activeTheme)
  const {backdrop, motion} = useAppearanceStore()
  return <BackdropArtwork style={resolveBackdrop(backdrop, theme?.key)} motion={motion} surface={surface}/>
}
