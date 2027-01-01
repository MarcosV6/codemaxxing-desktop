import { useEffect,useLayoutEffect,useRef,useState } from 'react'
import { createPortal } from 'react-dom'
import { ShieldCheck, ShieldAlert, ChevronDown, Lock, Check } from 'lucide-react'
import type { SessionPermission } from '../../types/browserControl'
import { useAppStore } from '../../store/appStore'

export function SessionPermissionButton() {
  const session=useAppStore(s=>s.activeSession)
  const id=session?.id,cwd=session?.cwd
  const [mode,setMode]=useState<SessionPermission|'unknown'>('unknown')
  const [open,setOpen]=useState(false)
  const [selected,setSelected]=useState<SessionPermission>('ask')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [position,setPosition]=useState({left:8,top:8,width:320,above:true,maxHeight:360})
  const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let current=true;setMode('unknown');setOpen(false);setError('');setBusy(false)
    if(id)void window.electron.agent.getSessionPermission(id).then(r=>{
      if(current&&r.ok&&r.mode)setMode(r.mode)
      else if(current)setError('Permission status could not be verified.')
    }).catch(()=>{if(current)setError('Permission status could not be verified.')})
    return()=>{current=false}
  },[id,cwd,session?.mode,session?.privateWorkspace])
  useLayoutEffect(()=>{
    if(!open)return
    const place=()=>{
      const r=trigger.current?.getBoundingClientRect();if(!r)return
      const width=Math.min(340,innerWidth-16),left=Math.max(8,Math.min(r.right-width,innerWidth-width-8)),above=r.top>innerHeight-r.bottom
      setPosition({left,width,top:above?innerHeight-r.top+8:r.bottom+8,above,maxHeight:Math.max(120,(above?r.top:innerHeight-r.bottom)-16)})
    }
    place();window.addEventListener('resize',place);document.addEventListener('scroll',place,true)
    const frame=requestAnimationFrame(()=>popup.current?.querySelector<HTMLElement>('button')?.focus())
    return()=>{window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);cancelAnimationFrame(frame)}
  },[open])
  useEffect(()=>{
    if(!open)return
    const down=(e:MouseEvent)=>{if(!trigger.current?.contains(e.target as Node)&&!popup.current?.contains(e.target as Node))setOpen(false)}
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){setOpen(false);trigger.current?.focus();e.stopPropagation()}
      if(e.key==='Tab'){
        const buttons=Array.from(popup.current?.querySelectorAll<HTMLElement>('button:not([disabled])')??[])
        if(!buttons.length)return
        const active=document.activeElement
        if(e.shiftKey?(active===buttons[0]||!buttons.includes(active as HTMLElement)):(active===buttons.at(-1)||!buttons.includes(active as HTMLElement))){e.preventDefault();(e.shiftKey?buttons.at(-1):buttons[0])?.focus()}
      }
    }
    document.addEventListener('mousedown',down);document.addEventListener('keydown',key,true)
    return()=>{document.removeEventListener('mousedown',down);document.removeEventListener('keydown',key,true)}
  },[open])
  if(!id)return null
  if(session?.privateWorkspace)return <span className="studio-permission-button" title="Private Google chats always ask before sending email or creating events"><ShieldCheck size={16}/><span>Review sends</span></span>
  if(session?.mode==='chat')return <span className="studio-permission-button" title="Conversation reads are allowed. Memory changes and schedule changes need explicit review."><ShieldCheck size={16}/><span>Review changes</span></span>
  const creator=session?.mode==='creator'
  const browser=session?.mode==='browser'
  const change=async(next:SessionPermission)=>{
    const stillSelected=()=>{const current=useAppStore.getState().activeSession;return current?.id===id&&current.cwd===cwd}
    setBusy(true);setError('')
    try{
      const r=await window.electron.agent.setSessionPermission(id,next)
      if(!stillSelected())return
      if(r.ok){setMode(r.mode??next);setOpen(false);trigger.current?.focus()}
      else {setError(r.error||'Could not change permission mode.');setOpen(true)}
    }catch{if(stillSelected()){setError('Could not change permission mode.');setOpen(true)}}
    finally{if(stillSelected())setBusy(false)}
  }
  const fullBrowser=mode==='browser-auto',trusted=mode==='trusted',enabled=trusted||fullBrowser,Icon=enabled?ShieldAlert:mode==='unknown'?Lock:ShieldCheck
  const label=fullBrowser?'Browser auto':trusted?(browser?'Routine only':creator?'Trusted Creator':'Trusted edits'):mode==='unknown'?'Check':'Ask first'
  const openMenu=()=>{setSelected(mode==='unknown'?'ask':mode);setOpen(v=>!v)}
  return <>
    <button ref={trigger} type="button" className={`studio-permission-button focus-ring ${enabled?'trusted':''}`}
      title={fullBrowser?'Browser auto approval enabled — click to revoke':trusted?'Auto approval for routine actions — click to revoke':'Permissions — ask before actions'}
      aria-label={fullBrowser?'Browser actions auto-approved; click to revoke':trusted?'Routine actions auto-approved; click to revoke':'Change chat permissions'} aria-expanded={open}
      disabled={busy} onClick={()=>{if(enabled)void change('ask');else openMenu()}}>
      <Icon size={16}/><span>{label}</span>{!enabled&&<ChevronDown size={12}/>}
    </button>
    {open&&createPortal(<section ref={popup} className="studio-permission-popover" role="dialog" aria-label="Chat permissions"
      style={{position:'fixed',zIndex:110,left:position.left,width:position.width,maxHeight:position.maxHeight,...(position.above?{bottom:position.top}:{top:position.top})}}>
      <header><ShieldCheck size={20}/><div><strong>Permissions for this chat</strong><p>Choose how much you want the agent to do.</p></div></header>
      {browser?<div role="radiogroup" aria-label="Browser approval mode">
        {([
          ['ask','Ask first','Review actions before they happen. Reading and inspection don’t ask.'],
          ['trusted','Routine browsing','Navigate, scroll, open or switch tabs and save pages. Interactions and form submissions still ask.'],
          ['browser-auto','Auto approve browser actions','Allow ordinary clicks, typing, search, selections, tab closing and navigation without repeated prompts. Sensitive controls remain manual or require review.'],
        ] as const).map(([value,title,description])=><button key={value} type="button" role="radio" aria-checked={selected===value} className={`studio-permission-option studio-permission-choice focus-ring ${selected===value?'is-selected':''}`} onClick={()=>setSelected(value)}>{value==='ask'?<ShieldCheck size={17}/>:<ShieldAlert size={17}/>}<div><strong>{title}</strong><p>{description}</p></div>{selected===value&&<Check size={16}/>}</button>)}
        {selected==='browser-auto'&&<p className="studio-permission-warning" role="note">Use on trusted sites. Sending messages, purchases, payment or credential fields, account changes, and other sensitive submissions require review or manual action. Removing shared saved sites still asks. No mode grants permission for an unrelated task.</p>}
      </div>:<>
        <div className={`studio-permission-option ${mode==='ask'?'is-selected':''}`}><ShieldCheck size={17}/><div><strong>Ask before actions</strong><p>Review sensitive changes before they happen.</p></div>{mode==='ask'&&<Check size={16}/>}</div>
        <div className={`studio-permission-option ${trusted?'is-selected':''}`}><ShieldAlert size={17}/><div><strong>{creator?'Auto approve routine Creator steps':'Auto approve routine edits and diagnostics'}</strong><p>{creator?'Run the bundled local prepare, transcribe, plan and render steps without repeated tool prompts. Existing plan or export changes, arbitrary shell commands and outro/resume still require review. Outside folders remain inaccessible; use Add reference files for editing instructions.':'Routine file edits inside this project and supported read-only location and Windows port diagnostics skip repeated approvals. Overwrites, other shell commands, external actions and unsafe paths still ask.'}</p></div>{trusted&&<Check size={16}/>}</div>
      </>}
      <p className="studio-permission-note">{browser?'This permission applies only to this browser conversation and resets when the app restarts. Click Browser auto or Routine only to turn it off.':'This trust is temporary and resets when the app restarts or the project folder changes.'}</p>
      {creator&&<p className="studio-permission-note">Source media is preserved. Review the plan before rendering. Publishing and cloud upload remain unavailable.</p>}
      {error&&<p role="alert" className="studio-permission-warning">{error}</p>}
      <footer><button className="toolbar-chip focus-ring" onClick={()=>{setOpen(false);trigger.current?.focus()}}>Cancel</button><button className="primary-action focus-ring" disabled={busy} onClick={()=>void change(browser?selected:trusted?'ask':'trusted')}>{browser?(selected==='browser-auto'?'Enable browser auto approval':selected==='trusted'?'Enable routine browsing':'Use Ask first'):trusted?'Revoke auto approval':creator?'Enable Creator auto approval':'Enable routine auto approval'}</button></footer>
    </section>,document.body)}
  </>
}
