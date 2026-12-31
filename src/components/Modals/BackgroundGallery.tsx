import { Check, Waves } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { resolveBackdrop, useAppearanceStore, type BackdropChoice } from '../../store/appearanceStore'
import { BackdropArtwork } from '../Shared/LauncherBackdrop'
import { BrandMark } from '../Shared/BrandMark'

const OPTIONS: {key:BackdropChoice; name:string; description:string}[] = [
  { key:'auto', name:'Match theme', description:'Adapts the backdrop to your palette.' },
  { key:'signal', name:'Signal', description:'Fine orbit lines and a technical core.' },
  { key:'aurora', name:'Aurora', description:'Layered light and flowing ribbons.' },
  { key:'grid', name:'Blueprint', description:'Precision grid with gentle illumination.' },
  { key:'terminal',name:'Terminal',description:'A restrained CRT-style texture.' },
  { key:'minimal', name:'Minimal', description:'Pure color with no decoration.' },
]

export function BackgroundGallery() {
  const theme = useAppStore(s=>s.activeTheme)
  const {backdrop,motion,setBackdrop,setMotion} = useAppearanceStore()
  return <section className="max-w-2xl">
    <div className="flex items-start justify-between gap-4 mb-5">
      <div><h3 className="studio-display text-[22px]">Set the atmosphere.</h3><p className="text-[12px] mt-1 leading-relaxed" style={{color:'var(--theme-muted)'}}>Backdrops only appear on Home and new browser tabs. Conversations and live pages stay uncluttered.</p></div>
      <span className="local-connection shrink-0"><Waves size={13}/>6 styles</span>
    </div>
    <div className="theme-gallery-grid studio-appearance-grid">
      {OPTIONS.map(option=><button key={option.key} aria-pressed={backdrop===option.key} aria-label={option.name}
        onClick={()=>setBackdrop(option.key)} className="theme-gallery-card focus-ring" style={{borderColor:backdrop===option.key?'var(--theme-primary)':'var(--theme-border)'}}>
        <div className="background-card-preview">
          <BackdropArtwork preview style={resolveBackdrop(option.key,theme?.key)}/>
          <span className="background-preview-mark"><BrandMark size={22}/></span>
        </div>
        <div className="theme-gallery-caption"><div><strong className="text-[13px] font-medium">{option.name}</strong><p className="text-[11px] leading-snug mt-1" style={{color:'var(--theme-muted)'}}>{option.description}</p></div>
        {backdrop===option.key&&<span className="theme-selected"><Check size={13}/><span className="sr-only">Selected</span></span>}</div>
      </button>)}
    </div>
    <label className="theme-legacy-disclosure cursor-pointer">
      <span className="flex-1 text-left"><strong>Ambient motion</strong><small>Off by default. Gentle moving artwork on Signal, Aurora, Blueprint, and Light/Paper theme backgrounds. Pauses when hidden and respects reduced-motion settings.</small></span>
      <input type="checkbox" checked={motion} aria-label="Slow ambient motion" onChange={event=>setMotion(event.target.checked)} className="w-4 h-4 shrink-0" style={{accentColor:'var(--theme-primary)'}}/>
    </label>
    <p className="text-[11px] leading-relaxed" style={{color:'var(--theme-muted)'}}>Vector artwork and static CSS by default. No video wallpapers, external assets, or animated backgrounds behind model responses.</p>
  </section>
}
