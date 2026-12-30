import { useEffect, useRef, useState } from 'react'
import { Monitor, X, ExternalLink, FolderOpen, RefreshCw, ShieldCheck, Eye, MousePointer, Square, Check, AlertTriangle, Settings2, Cpu, Play, Clock3 } from 'lucide-react'
import type { DesktopEvent, DesktopProvider } from '../../types/electron'
import './desktopControlStudio.css'

/** A separate, opt-in desktop task with no access to ordinary chat history.
 * Real OS access is provided by the user-selected DeskDive executable. */
function readPreference(key: string): string {
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}
function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* optional UI preference */ }
}
function preferredProvider(): DesktopProvider {
  const value = readPreference('cmx-desktop-provider')
  return value === 'ollama' || value === 'custom' || value === 'basalt' ? value : 'lmstudio'
}
export function DesktopControlModal({ open, onClose, initialPrompt = '' }: { open: boolean; onClose: () => void; initialPrompt?: string }) {
  const [path, setPath] = useState('')
  const [provider, setProvider] = useState<DesktopProvider>(preferredProvider)
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [endpoint, setEndpoint] = useState('')
  const [prompt, setPrompt] = useState('')
  const [configure, setConfigure] = useState(false)
  const [allowScreen, setAllowScreen] = useState(false)
  const [allowActions, setAllowActions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadingModels, setLoadingModels] = useState(false)
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('Ready to set up')
  const [activity,setActivity]=useState<string[]>([])
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')
  const [image, setImage] = useState('')
  const [approval, setApproval] = useState<{ id: string; action: unknown } | null>(null)
  const runRef = useRef(false)
  const modelGeneration=useRef(0)
  const api = window.electron?.deskdive

  useEffect(() => {
    if (!open || !api) return
    setPrompt(initialPrompt)
    setConfigure(false);setPath('');setStatus('Verifying setup…')
    setActivity([]);setImage('');setAnswer('');setError('')
    setAllowScreen(false); setAllowActions(false)
    let cancelled = false
    // Verifies the remembered binary identity without starting it.
    void api.configuration().then(result => {
      if (cancelled) return
      if (result.ok && result.path) { setPath(result.path); setStatus('DeskDive ready — not running') }
      else { setPath(''); setStatus('Setup needed'); if (result.error) setError(result.error) }
    }).catch(() => { if (!cancelled) { setPath(''); setStatus('Setup needed') } })
    return () => { cancelled = true }
  }, [open, api, initialPrompt])

  useEffect(() => {
    if (!open || !api) return
    return api.onEvent((event: DesktopEvent) => {
      if (!runRef.current) return
      if (event.kind === 'status') {setStatus(event.text);setActivity(v=>[...v,event.text].slice(-10))}
      else if (event.kind === 'observation') { setImage(event.image); setStatus('Screen observed');setActivity(v=>[...v,'Screen observation received'].slice(-10)) }
      else if (event.kind === 'approval') { setApproval(event); setStatus('Action needs your approval');setActivity(v=>[...v,'One action awaiting approval'].slice(-10)) }
      else if (event.kind === 'text') setAnswer(event.text)
    })
  }, [open, api])

  useEffect(() => {
    if (!open || !api) return
    let cancelled = false
    const generation=++modelGeneration.current
    setLoadingModels(true); setModel(''); setModels([]); setEndpoint(''); setError('')
    void api.models(provider).then(result => {
      if (cancelled||generation!==modelGeneration.current) return
      if (result.ok) { const ids=result.models??[],saved=readPreference('cmx-desktop-model-'+provider);setModels(ids);setEndpoint(result.endpoint??'');setModel(ids.includes(saved)?saved:ids[0]||'') }
      else setError(result.error ?? 'Model server not reachable. Start your local server.')
    }).catch(() => { if (!cancelled&&generation===modelGeneration.current) setError('Could not reach the local model server.') })
      .finally(() => { if (!cancelled&&generation===modelGeneration.current) setLoadingModels(false) })
    // Invalidate all refresh requests for the departing provider, including a manual refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { cancelled = true; ++modelGeneration.current }
  }, [open, provider, api])

  useEffect(() => () => { if (runRef.current) void window.electron?.deskdive?.stop() }, [])

  const refresh = async () => {
    if (!api || running || loadingModels) return
    const generation=++modelGeneration.current
    setLoadingModels(true); setError('');setAllowScreen(false);setAllowActions(false)
    try {
      const result = await api.models(provider)
      if(generation!==modelGeneration.current)return
      if (!result.ok) { setEndpoint(''); setModels([]); setError(result.error || 'Local model server unavailable.'); return }
      setModels(result.models ?? []); setEndpoint(result.endpoint ?? '')
      if (!result.models?.includes(model)) {setModel(result.models?.[0] ?? '');setAllowScreen(false);setAllowActions(false)}
    } catch { if(generation===modelGeneration.current){setEndpoint('');setError('Local model server unavailable.')} }
    finally { if(generation===modelGeneration.current)setLoadingModels(false) }
  }
  const forget = async () => {
    if (!api || running) return
    const result = await api.forget()
    if (result.ok) { setPath(''); setStatus('Setup needed'); setConfigure(true) }
    else setError(result.error ?? 'Could not clear setup.')
  }
  const pick = async () => {
    if (!api) return
    setBusy(true); setError('')
    try {
      const result = await api.pick()
      if (result.ok && result.path) { setPath(result.path); setStatus('DeskDive selected — not running') }
      else if (!result.cancelled) setError(result.error || 'Select the DeskDive executable.')
    } catch { setError('Could not select the executable.') }
    finally { setBusy(false) }
  }
  const close = () => {
    if (running) { void api?.stop(); setApproval(null); setStatus('Stopping…'); return }
    setImage(''); setAnswer(''); setError(''); setAllowScreen(false); setAllowActions(false); setPrompt(''); onClose()
  }
  const submit = async () => {
    if (!api || runRef.current || !allowScreen || !path || !models.includes(model) || !prompt.trim() || !endpoint) return
    savePreference('cmx-desktop-provider', provider); savePreference('cmx-desktop-model-' + provider, model.trim())
    runRef.current = true; setConfigure(false); setRunning(true); setApproval(null); setAnswer(''); setImage(''); setError(''); setStatus('Starting local task…');setActivity(['Task started · local endpoint'])
    try {
      const result = await api.run({ provider, model, prompt, allowScreen, allowActions })
      if (result.ok) { setAnswer(result.text || 'Task complete.'); setStatus('Finished · DeskDive stopped') }
      else if (result.stopped) { setAnswer(result.text || 'Task stopped.'); setStatus('Stopped') }
      else { setError(result.error || 'Desktop task failed.'); setStatus('Task ended') }
    } catch { setError('Desktop task failed to connect.'); setStatus('Task ended') }
    finally { runRef.current = false; setRunning(false); setAllowScreen(false); setAllowActions(false); setApproval(null) }
  }
  const respond = async (allow: boolean) => {
    if (!approval || !api) return
    const id = approval.id; setApproval(null); setStatus(allow ? 'Approved once' : 'Denied');setActivity(v=>[...v,allow?'Approved one action':'Denied action'].slice(-10))
    try { if (!(await api.approve(id, allow)).ok) setError('That approval has expired. No action was authorized.') }
    catch { setError('Approval failed. Stop the task if needed.') }
  }

  if (!open) return null
  const showSetup=configure||!path
  const modelReady=!!endpoint&&models.includes(model)
  const ready=!!path&&modelReady
  const stop=()=>{setApproval(null);setStatus('Stopping…');void api?.stop()}
  return <div className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3">
    <section role="dialog" aria-modal="true" aria-label="Desktop control" className="desktop-studio modal-shell">
      <header className="desktop-studio-header">
        <span className="desktop-studio-mark"><Monitor size={23}/></span>
        <div className="desktop-studio-title"><div className="desktop-kicker">LOCAL COMPUTER ASSISTANT</div><h2>Desktop control</h2><p>DeskDive observes with your permission. You decide what it can do.</p></div>
        {running?<button className="desktop-stop" onClick={stop}><Square size={14}/> Stop task</button>:path&&<button onClick={()=>setConfigure(v=>!v)} className="desktop-small-button" aria-expanded={showSetup}><Settings2 size={15}/>{showSetup?'Done':'Setup'}</button>}
        <button onClick={close} className="desktop-icon-button" aria-label={running?'Stop task before closing':'Close desktop control'} title={running?'Stop task before closing':'Close desktop control'}><X size={19}/></button>
      </header>
      <div className="desktop-readiness">
        <div className={path?'is-ready':''}><FolderOpen size={16}/><span><strong>DeskDive</strong><small>{path?'Executable verified':'One-time setup needed'}</small></span>{path&&<Check size={14}/>}</div>
        <div className={modelReady?'is-ready':''}><Cpu size={17}/><span><strong>Local vision model</strong><small>{modelReady?model:loadingModels?'Checking server…':'Connect a model'}</small></span>{modelReady&&<Check size={14}/>}</div>
        <div className={allowScreen?'is-ready':''}><ShieldCheck size={17}/><span><strong>Task access</strong><small>{allowScreen?'Screen consent granted':'Screen consent required'}</small></span>{allowScreen&&<Check size={14}/>}</div>
      </div>
      <div className="desktop-studio-grid">
        <div className="desktop-task-pane">
          <div className="desktop-section-heading"><span className="desktop-kicker">01 / CONFIGURATION</span><span className="desktop-chip">{ready?'Ready for task':'Setup needed'}</span></div>
          {showSetup&&<div className="desktop-setup">
            <div className="desktop-inline-title"><strong>DeskDive executable</strong><button className="desktop-link" onClick={()=>void window.electron.openExternal('https://github.com/lymvista/DeskDive/releases')}>Official release <ExternalLink size={12}/></button></div>
            <p>Install or extract DeskDive, then choose its executable. It runs only when you start a task.</p>
            <button disabled={!api||running||busy} onClick={()=>void pick()} className="desktop-file-button"><FolderOpen size={16}/><span title={path}>{path||'Choose executable'}</span></button>
            {path&&<button disabled={running} onClick={()=>void forget()} className="desktop-link">Forget executable</button>}
          </div>}
          <label className="desktop-field">Provider<div className="desktop-model-row">
            <select disabled={running||loadingModels} value={provider} onChange={e=>{const next=e.target.value as DesktopProvider;setEndpoint('');setModel('');setModels([]);setAllowScreen(false);setAllowActions(false);setProvider(next);savePreference('cmx-desktop-provider',next)}} aria-label="Desktop model provider">
              <option value="lmstudio">LM Studio</option><option value="ollama">Ollama</option><option value="basalt">Basalt</option><option value="custom">Custom loopback server</option>
            </select><button disabled={running||loadingModels||!api} onClick={()=>void refresh()} className="desktop-icon-button" aria-label="Refresh desktop models"><RefreshCw className={loadingModels?'animate-spin':''} size={16}/></button>
          </div></label>
          <label className="desktop-field">Model<select aria-label="Desktop model ID" disabled={running||loadingModels||!models.length} value={model} onChange={e=>{setModel(e.target.value);setAllowScreen(false);setAllowActions(false);savePreference('cmx-desktop-model-'+provider,e.target.value)}}>
            {!models.length&&<option value="">No detected models</option>}{models.map(m=><option key={m} value={m}>{m}</option>)}
          </select></label>
          <p className="desktop-helper">{endpoint||'Connect a loopback server in Settings → Providers.'} · Needs image input and tool calling.</p>
          <hr/>
          <div className="desktop-section-heading"><span className="desktop-kicker">02 / TASK</span></div>
          <label className="desktop-field">What should the assistant do?<textarea aria-label="Desktop task" disabled={running} rows={4} maxLength={8000} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Look at the open window and help me understand what to do next…"/></label>
          <hr/>
          <div className="desktop-section-heading"><span className="desktop-kicker">03 / TASK ACCESS</span><span className="desktop-chip">Resets after task</span></div>
          <label className="desktop-permission"><input type="checkbox" disabled={running} checked={allowScreen} onChange={e=>{setAllowScreen(e.target.checked);if(!e.target.checked)setAllowActions(false)}}/><span><strong>Allow screen observation</strong><small>Screenshots go to the selected loopback endpoint. Confirm it does not forward to cloud services.</small></span></label>
          <label className="desktop-permission"><input type="checkbox" disabled={running||!allowScreen} checked={allowActions} onChange={e=>setAllowActions(e.target.checked)}/><span><strong>Allow proposed desktop actions</strong><small>Each click, scroll or typed input requires approval. DeskDive's native confirmations still apply.</small></span></label>
          <p className="desktop-helper">Read-only is the default. No desktop task history or screenshots are saved by CodeMaxxing.</p>
        </div>
        <div className="desktop-observation-pane">
          <div className="desktop-observation-head"><div><span className="desktop-kicker">OBSERVATION</span><h3>Screen preview</h3></div><span className={'desktop-status '+(running?'active':'')} role="status"><i/>{status}</span></div>
          <div className="desktop-observation-screen">
            {image?<img src={image} alt="Latest DeskDive desktop observation"/>:<div className="desktop-screen-empty"><span><Eye size={30} strokeWidth={1.5}/></span><strong>No screen captured</strong><p>Grant screen access and start a task to display the latest local observation.</p></div>}
          </div>
          {approval&&<div className="desktop-action-approval"><h3><MousePointer size={17}/> Review one proposed action</h3><pre>{JSON.stringify(approval.action,null,2)}</pre><p>Review the observed screen and action. If DeskDive shows a native Confirm card, review it separately.</p><div><button className="desktop-small-button" onClick={()=>void respond(false)}>Deny and stop</button><button className="primary-action desktop-small-button" onClick={()=>void respond(true)}>Approve once</button></div></div>}
          <div className="desktop-activity"><div className="desktop-observation-head"><div><span className="desktop-kicker">ACTIVITY & RESULT</span><h3>Current task</h3></div><Clock3 size={16}/></div>
            {activity.length?<ol>{activity.map((event,i)=><li key={i}><i/>{event}</li>)}</ol>:<p className="desktop-helper">Task activity will appear here when you start.</p>}
            {answer&&<div className="desktop-result" aria-label="Desktop task result">{answer}</div>}
            {error&&<p role="alert" className="desktop-error"><AlertTriangle size={16}/>{error}</p>}
          </div>
        </div>
      </div>
      <footer className="desktop-studio-footer"><div><ShieldCheck size={16}/><span>{running?'Task running':!allowScreen?'Screen consent required · read-only default':allowActions?'Every desktop action asks for approval':'Read-only access granted'}<small>Keep the target window visible. Ordinary chats cannot access this bridge.</small></span></div>
        {running?<button onClick={stop} className="desktop-stop"><Square size={15}/> Stop</button>:<button disabled={!api||busy||loadingModels||!ready||!prompt.trim()||!allowScreen} onClick={()=>void submit()} className="primary-action desktop-start"><Play size={15}/>{allowActions?'Start desktop task':'Start read-only task'}</button>}
      </footer>
    </section>
  </div>
}
