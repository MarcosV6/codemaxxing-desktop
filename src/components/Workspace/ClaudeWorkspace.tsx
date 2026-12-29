import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal as Xterm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Terminal, FolderOpen, ShieldCheck, RefreshCw, ExternalLink, Square, Play, Copy, ArrowRight, Command, AlertCircle, Download } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import './claude-workspace.css'

type Status={installed?:boolean;loggedIn?:boolean;subscription?:boolean;error?:string}
type Phase='idle'|'starting'|'running'|'stopping'|'stopped'
const officialInstall='https://code.claude.com/docs/en/setup'
const termTheme={background:'#10161c',foreground:'#e6ecee',cursor:'#7ee7c8',selectionBackground:'#324b54',black:'#162029',red:'#f2768d',green:'#8cd8a6',yellow:'#e9cb87',blue:'#83b6ed',magenta:'#c6a5eb',cyan:'#72dcd6',white:'#d4dce1',brightBlack:'#8999a4',brightRed:'#ffa5ad',brightGreen:'#b2f1bd',brightYellow:'#ffdf9a',brightBlue:'#a3ccff',brightMagenta:'#e1c6ff',brightCyan:'#a1f8ef',brightWhite:'#fff'}
const linkOpen=(_event:MouseEvent,url:string)=>{try{if(new URL(url).protocol==='https:')void window.electron.openExternal(url)}catch{/* malformed or non-HTTPS terminal link */}}

export function ClaudeWorkspace({active}:{active:boolean}){
  const [status,setStatus]=useState<Status>({})
  const [checking,setChecking]=useState(false)
  const [phase,setPhase]=useState<Phase>('idle')
  const [installing,setInstalling]=useState(false)
  const installingRef=useRef(false)
  const [cwd,setCwd]=useState('')
  const [platform,setPlatform]=useState('')
  const [notice,setNotice]=useState('')
  const [copied,setCopied]=useState(false)
  const [ready,setReady]=useState(false)
  const [hasOutput,setHasOutput]=useState(false)
  const outputSeen=useRef(false)
  const terminalElement=useRef<HTMLDivElement>(null)
  const terminal=useRef<Xterm|null>(null)
  const fit=useRef<FitAddon|null>(null)
  const sessionId=useRef<string|null>(null)
  const enabled=useRef(active)
  enabled.current=active
  const pickDirectory=useAppStore(s=>s.pickDirectory)
  const refresh=useCallback(async()=>{
    setChecking(true)
    try{setStatus(await window.electron.auth.claudeCodeStatus())}
    catch{setStatus({error:'Could not check Claude Code. Try again.'})}
    finally{setChecking(false)}
  },[])
  const settle=useCallback((message:string)=>{
    sessionId.current=null
    installingRef.current=false;setInstalling(false);setPhase('stopped');setNotice(message)
    terminal.current?.blur()
  },[])
  useEffect(()=>{if(active){void refresh();void window.electron.app.getPlatform().then(setPlatform).catch(()=>{})}},[active,refresh])
  useEffect(()=>{
    const el=terminalElement.current,api=window.electron.claudeTerminal
    if(!el||!api)return
    const x=new Xterm({theme:termTheme,convertEol:false,scrollback:3000,fontFamily:'"Cascadia Mono","JetBrains Mono",Consolas,monospace',fontSize:14,lineHeight:1.15,cursorBlink:true,cursorStyle:'bar',allowProposedApi:false,linkHandler:{activate:linkOpen}})
    const addon=new FitAddon()
    x.loadAddon(addon)
    x.loadAddon(new WebLinksAddon(linkOpen))
    x.open(el)
    terminal.current=x;fit.current=addon
    // OSC 52 can read or write the clipboard. Only explicit copy/paste from
    // the user is allowed in this hosted terminal.
    const osc=x.parser.registerOscHandler(52,()=>true)
    x.attachCustomKeyEventHandler(event=>{
      if(event.type!=='keydown')return true
      const mod=event.metaKey||event.ctrlKey&&event.shiftKey
      if(mod&&event.key.toLowerCase()==='c'){
        event.preventDefault();event.stopPropagation()
        const selection=x.getSelection();if(selection)void window.electron.clipboard.writeText(selection)
        return false
      }
      if(mod&&event.key.toLowerCase()==='v'){
        event.preventDefault();event.stopPropagation()
        if(sessionId.current)void window.electron.clipboard.readText().then(text=>{if(sessionId.current)x.paste(text)}).catch(()=>{})
        return false
      }
      return true
    })
    const input=x.onData(data=>{
      const id=sessionId.current
      if(!id||!enabled.current)return
      for(let i=0;i<data.length;i+=16_384)void api.write(id,data.slice(i,i+16_384)).catch(()=>{})
    })
    const resize=x.onResize(size=>{const id=sessionId.current;if(id)void api.resize(id,size).catch(()=>{})})
    const offData=api.onData(({id,data})=>{if(id===sessionId.current){if(!outputSeen.current){outputSeen.current=true;setHasOutput(true)}x.write(data)}})
    const offExit=api.onExit(({id,exitCode})=>{if(id!==sessionId.current)return;if(installingRef.current){settle(exitCode===0?'Installation finished. Checking Claude Code now.':'Installation did not complete. See the official setup instructions or retry.');void refresh()}else settle(exitCode===0?'Claude Code session ended. Start again or use /resume within Claude Code.':'Claude Code closed. Start again to reconnect.')})
    const offClosed=api.onClosed(()=>{if(sessionId.current)settle('Session stopped when the window closed.')})
    const ro=new ResizeObserver(()=>{if(enabled.current&&el.clientWidth>0&&el.clientHeight>0)try{addon.fit()}catch{}})
    ro.observe(el);setReady(true)
    return ()=>{
      const id=sessionId.current;sessionId.current=null
      if(id)void api.stop(id).catch(()=>{})
      ro.disconnect();offData();offExit();offClosed();input.dispose();resize.dispose();osc.dispose();x.dispose();terminal.current=null;fit.current=null
    }
  },[settle,refresh])
  useEffect(()=>{
    if(!active)return
    const frame=requestAnimationFrame(()=>{try{fit.current?.fit()}catch{};if(sessionId.current)terminal.current?.focus()})
    return()=>cancelAnimationFrame(frame)
  },[active,phase])
  const start=async(install=false)=>{
    if(!ready||(!install&&status.installed!==true)||(install&&platform!=='win32')||sessionId.current||phase==='starting'||phase==='stopping')return
    const x=terminal.current;if(!x)return
    installingRef.current=install;setInstalling(install);setNotice('');setPhase('starting')
    try{fit.current?.fit()}catch{}
    outputSeen.current=false;setHasOutput(false);x.reset()
    const id=crypto.randomUUID();sessionId.current=id
    try{
      const api=window.electron.claudeTerminal
      const result=await (install?api.install:api.start)({id,cwd,cols:Math.max(2,Math.min(400,x.cols)),rows:Math.max(2,Math.min(200,x.rows))})
      if(sessionId.current!==id)return
      if(!result.ok){settle(result.error??'Could not start Claude Code.');return}
      setPhase('running');x.focus()
    }catch{if(sessionId.current===id)settle('Could not open Claude Code. Check the installation.')}
  }
  const stop=async()=>{
    const id=sessionId.current
    if(!id)return
    setPhase('stopping')
    try{const result=await window.electron.claudeTerminal.stop(id);if(sessionId.current!==id)return;if(result.ok){settle('Session stopped. Claude Code manages its own saved conversations.');return}}catch{}
    if(sessionId.current===id){setPhase('running');setNotice('Could not confirm the session stopped. Retry Stop, or close CodeMaxxing.')}
  }
  const choose=async()=>{try{const folder=await pickDirectory();if(folder)setCwd(folder)}catch{setNotice('Could not open the folder picker.')}}
  const activeRun=phase==='running'||phase==='starting'||phase==='stopping'
  const readyLabel=checking?'Checking…':status.installed===false?'Not installed':status.loggedIn===true?(status.subscription?'Claude account signed in':'CLI signed in'):status.loggedIn===false?'Sign-in required':status.installed?'Client installed':'Not checked'
  const command=platform==='win32'?'winget install Anthropic.ClaudeCode':platform==='darwin'?'brew install --cask claude-code':''
  return <section className="claude-workspace" aria-label="Claude Code workspace">
    <header className="claude-head">
      <div className="claude-heading"><div className="claude-icon"><Terminal size={22}/></div><div><span className="claude-kicker">OFFICIAL CLIENT · YOUR ACCOUNT</span><h1>Claude Code</h1><p>Use your Claude Pro or Max subscription without leaving CodeMaxxing.</p></div></div>
      <div className="claude-state"><span className={'claude-badge '+(activeRun?'state-live':'')}><span/>{phase==='running'?(installing?'Installing Claude Code':'Session active'):phase==='starting'?'Starting…':phase==='stopping'?'Stopping…':readyLabel}</span><button type="button" className="toolbar-chip claude-icon-button" aria-label="Refresh Claude Code status" title="Refresh status" disabled={checking} onClick={()=>void refresh()}><RefreshCw size={15}/></button></div>
    </header>
    <div className="claude-toolbar">
      <button type="button" className="toolbar-chip claude-folder" onClick={()=>void choose()} disabled={activeRun} title={cwd||'A dedicated CodeMaxxing folder will be used'}><FolderOpen size={15}/><span>{cwd||'Default workspace'}</span><small>{cwd?'Change':'Choose folder'}</small></button>
      <div className="claude-actions">{activeRun?<button type="button" className="claude-stop focus-ring" disabled={phase==='stopping'} onClick={()=>void stop()}><Square size={15}/> Stop session</button>:hasOutput&&<>{status.installed===true&&<button type="button" className="primary-action claude-start focus-ring" disabled={!ready} onClick={()=>void start()}><Play size={15}/> Start new session</button>}<button type="button" className="toolbar-chip claude-start focus-ring" onClick={()=>{outputSeen.current=false;setHasOutput(false);terminal.current?.reset();setPhase('idle');setNotice('')}}>Back to setup</button></>}</div>
    </div>
    {notice&&(hasOutput||phase==='running')&&<p role="status" className="claude-session-notice"><AlertCircle size={14}/>{notice}</p>}
    <div className="claude-terminal-shell">
      <div className="claude-terminal-bar"><span><span className="claude-dot"/><Terminal size={13}/> {installing?'Official WinGet installer':'Native Claude Code terminal'}</span><span>Local session · official model access</span></div>
      <div className="claude-terminal-host" ref={terminalElement} aria-label="Interactive Claude terminal"/>
      {!activeRun&&!hasOutput&&<div className="claude-empty">
        <div className="claude-install-card">
          <div className="claude-empty-icon"><Terminal size={27}/></div>
          <h2>{status.installed===false?'Set up Claude Code':phase==='stopped'?'Ready for another session?':'Your Claude workspace'}</h2>
          <p>{status.installed===false?'Install Anthropic’s official client once. On Windows, you can use the installer right here and approve its prompts. Then sign in to your existing Claude account.':phase==='stopped'?'Your previous Claude conversations stay with the native client. You can resume them within Claude Code.':'Start the official client here. If you aren’t signed in, Claude will guide you through its own login.'}</p>
          {status.installed!==true&&<div className="claude-setup">{platform==='win32'&&<button className="primary-action claude-main-start focus-ring" disabled={!ready} onClick={()=>void start(true)}><Download size={15}/> Install Claude Code</button>}<button className="toolbar-chip focus-ring" onClick={()=>void window.electron.openExternal(officialInstall)}>Official installation <ExternalLink size={13}/></button>{command&&<button className="toolbar-chip focus-ring" onClick={()=>void window.electron.clipboard.writeText(command).then(ok=>setCopied(ok)).catch(()=>{})}><Copy size={13}/> {copied?'Copied':'Copy install command'}</button>}<button className="toolbar-chip focus-ring" onClick={()=>void refresh()} disabled={checking}><RefreshCw size={13}/> Check again</button>{command&&<code>{command}</code>}</div>}
          {status.installed===true&&<button type="button" className="primary-action claude-main-start focus-ring" onClick={()=>void start()} disabled={!ready}><Play size={15}/> Start Claude Code <ArrowRight size={15}/></button>}
          {(notice||status.error)&&<p className="claude-notice" role="status"><AlertCircle size={14}/>{notice||status.error}</p>}
        </div>
      </div>}
    </div>
    <footer className="claude-footer"><span><ShieldCheck size={15}/> Claude manages authentication, models and tool permissions. CodeMaxxing does not store this terminal transcript.</span><span><Command size={13}/> /model · /resume · /help</span></footer>
  </section>
}
