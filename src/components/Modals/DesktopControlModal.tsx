import { useEffect, useRef, useState } from 'react'
import { Monitor, X, ExternalLink, FolderOpen, RefreshCw, ShieldCheck, Eye, MousePointer, Square, Check, AlertTriangle, Settings2, ChevronDown } from 'lucide-react'
import type { DesktopEvent, DesktopProvider } from '../../types/electron'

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
  return value === 'ollama' || value === 'custom' ? value : 'lmstudio'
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
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')
  const [image, setImage] = useState('')
  const [approval, setApproval] = useState<{ id: string; action: unknown } | null>(null)
  const runRef = useRef(false)
  const api = window.electron?.deskdive

  useEffect(() => {
    if (!open || !api) return
    setPrompt(initialPrompt)
    setConfigure(false)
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
      if (event.kind === 'status') setStatus(event.text)
      else if (event.kind === 'observation') { setImage(event.image); setStatus('Screen observed') }
      else if (event.kind === 'approval') { setApproval(event); setStatus('Action needs your approval') }
      else if (event.kind === 'text') setAnswer(event.text)
    })
  }, [open, api])

  useEffect(() => {
    if (!open || !api) return
    let cancelled = false
    setLoadingModels(true); setModel(''); setModels([]); setEndpoint(''); setError('')
    void api.models(provider).then(result => {
      if (cancelled) return
      if (result.ok) { setModels(result.models ?? []); setEndpoint(result.endpoint ?? ''); setModel(readPreference('cmx-desktop-model-' + provider) || result.models?.[0] || '') }
      else setError(result.error ?? 'Model server not reachable. Start your local server.')
    }).catch(() => { if (!cancelled) setError('Could not reach the local model server.') })
      .finally(() => { if (!cancelled) setLoadingModels(false) })
    return () => { cancelled = true }
  }, [open, provider, api])

  useEffect(() => () => { if (runRef.current) void window.electron?.deskdive?.stop() }, [])

  const refresh = async () => {
    if (!api || running || loadingModels) return
    setLoadingModels(true); setError('')
    try {
      const result = await api.models(provider)
      if (!result.ok) { setEndpoint(''); setModels([]); setError(result.error || 'Local model server unavailable.'); return }
      setModels(result.models ?? []); setEndpoint(result.endpoint ?? '')
      if (!model) {setModel(result.models?.[0] ?? '');setAllowScreen(false);setAllowActions(false)}
    } catch { setEndpoint(''); setError('Local model server unavailable.') }
    finally { setLoadingModels(false) }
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
    if (!api || runRef.current || !allowScreen || !path || !model.trim() || !prompt.trim() || !endpoint) return
    savePreference('cmx-desktop-provider', provider); savePreference('cmx-desktop-model-' + provider, model.trim())
    runRef.current = true; setConfigure(false); setRunning(true); setApproval(null); setAnswer(''); setImage(''); setError(''); setStatus('Starting local task…')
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
    const id = approval.id; setApproval(null); setStatus(allow ? 'Approved once' : 'Denied')
    try { if (!(await api.approve(id, allow)).ok) setError('That approval has expired. No action was authorized.') }
    catch { setError('Approval failed. Stop the task if needed.') }
  }

  if (!open) return null
  const showSetup = configure || !path
  return (
    <div className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
      <section role="dialog" aria-modal="true" aria-label="Desktop control" className="modal-shell w-full max-w-[1000px] max-h-[92vh] overflow-hidden rounded-2xl flex flex-col" style={{ background: 'var(--theme-bg)' }}>
        <header className="flex items-center gap-3 px-5 py-4 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <span className="local-studio-icon"><Monitor size={21}/></span>
          <div className="min-w-0 flex-1"><h2 className="studio-display text-[28px]">Desktop control</h2><p className="text-[12px]" style={{color:'var(--theme-muted)'}}>Powered by DeskDive · local, opt-in screen assistant</p></div>
          {path && <button disabled={running} onClick={() => setConfigure(v => !v)} className="toolbar-chip rounded-lg px-3 py-2 flex items-center gap-2 text-[12px]" aria-expanded={showSetup}><Settings2 size={15}/>{showSetup ? 'Done' : 'Configure'}</button>}
          <button onClick={close} title={running ? 'Stop task before closing' : 'Close desktop control'} className="toolbar-chip rounded-lg p-2"><X size={18}/></button>
        </header>
        <div className="overflow-auto grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-5 p-5" style={{color:'var(--theme-text)'}}>
          <div className="space-y-4 min-w-0">
            {!showSetup && <button disabled={running} onClick={() => setConfigure(true)} className="local-provider-card w-full flex items-center gap-3 p-3 text-left focus-ring">
              <span className="local-studio-icon" style={{width:36,height:36}}><Check size={17}/></span>
              <span className="flex-1 min-w-0"><strong className="block text-[13px]">DeskDive is configured</strong><span className="block text-[11px]" style={{color:'var(--theme-muted)'}}>Executable setup</span></span>
              <ChevronDown size={15}/>
            </button>}
            {showSetup && <>
            <div className="local-provider-card p-4 space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-semibold text-[14px]">Connect DeskDive</h3><button className="text-[11px] flex gap-1 items-center" style={{color:'var(--theme-primary)'}} onClick={() => void window.electron.openExternal('https://github.com/lymvista/DeskDive/releases')}>Official download <ExternalLink size={12}/></button></div>
              <p className="text-[12px] leading-relaxed" style={{color:'var(--theme-muted)'}}>Install or extract DeskDive from its official release. Select its executable. Keep the target window visible. DeskDive starts only when you submit a task; do not run another DeskDive task concurrently.</p>
              <button disabled={!api || running || busy} onClick={() => void pick()} className="toolbar-chip w-full px-3 py-2.5 flex items-center gap-2 rounded-lg text-[12px] disabled:opacity-40"><FolderOpen size={15}/><span className="truncate">{path ? path : 'Choose DeskDive executable'}</span></button>
              {path && <div className="flex items-center justify-between"><span className="local-connection connected"><Check size={12}/> Saved</span><button disabled={running} onClick={() => void forget()} className="text-[11px]" style={{color:'var(--theme-muted)'}}>Forget executable</button></div>}
            </div>
            </>}
            <div className="local-provider-card p-4 space-y-2">
              <h3 className="font-semibold text-[14px]">Select a local vision model</h3>
              <div className="flex items-center gap-2">
                <select disabled={running} value={provider} onChange={e => { const next = e.target.value as DesktopProvider; setEndpoint('');setModel('');setModels([]);setAllowScreen(false);setAllowActions(false);setProvider(next); savePreference('cmx-desktop-provider', next) }} aria-label="Desktop model provider" className="field-shell flex-1 rounded-lg p-2 text-[12px] focus-ring" style={{color:'var(--theme-text)',background:'var(--theme-bg-raised)'}}>
                  <option value="lmstudio">LM Studio</option><option value="ollama">Ollama</option><option value="custom">Custom loopback server</option>
                </select>
                <button disabled={running || loadingModels || !api} onClick={() => void refresh()} className="toolbar-chip p-2 rounded-lg" title="Refresh desktop models"><RefreshCw className={loadingModels ? 'animate-spin' : ''} size={15}/></button>
              </div>
              <input disabled={running || loadingModels} list="deskdive-models" value={model} onChange={e => { setModel(e.target.value);setAllowScreen(false);setAllowActions(false);savePreference('cmx-desktop-model-' + provider, e.target.value) }} placeholder="Model ID" aria-label="Desktop model ID" className="field-shell w-full rounded-lg p-2 text-[12px]" style={{color:'var(--theme-text)'}}/>
              <datalist id="deskdive-models">{models.map(m => <option key={m} value={m}/>)}</datalist>
              <p className="text-[11px] break-all" style={{color:'var(--theme-muted)'}}>{endpoint || 'Connect a loopback server in Settings → Providers.'} · Needs image input and tool calling.</p>
            </div>
            <div className="local-provider-card p-4 space-y-3">
              <h3 className="font-semibold text-[14px]">What should I do on your desktop?</h3>
              <textarea aria-label="Desktop task" disabled={running} rows={4} maxLength={8000} value={prompt} onChange={e => setPrompt(e.target.value)} className="field-shell w-full rounded-lg p-2.5 resize-y text-[13px]" placeholder="Look at the open window and help me understand what to do next…" style={{color:'var(--theme-text)'}}/>

            </div>
          </div>
          <div className="flex flex-col gap-3 min-w-0">
            <div className="local-provider-card px-4 py-3 flex items-center gap-2"><span className="w-2 h-2 rounded-full shrink-0" style={{background:running?'var(--theme-success)':'var(--theme-muted)'}}/><span role="status" className="min-w-0 flex-1 text-[13px]">{status}</span></div>
            <div className="local-provider-card flex flex-col min-h-[200px]">
              <div className="px-3 py-2 text-[11px] flex items-center gap-2" style={{color:'var(--theme-muted)',borderBottom:'1px solid var(--theme-border)'}}><Eye size={13}/> Last screen observation</div>
              {image ? <img src={image} alt="Latest DeskDive desktop observation" className="w-full max-h-[320px] object-contain"/> : <div className="flex-1 min-h-[200px] flex flex-col justify-center items-center gap-3 text-[12px]" style={{color:'var(--theme-muted)'}}><Monitor size={35} strokeWidth={1.3}/><span>No screen captured</span></div>}
            </div>
            <div className="local-provider-card p-4 space-y-3">
              <h3 className="font-semibold text-[14px]">Task permissions</h3>
              <label className="flex items-start gap-2 text-[12px]"><input type="checkbox" disabled={running} checked={allowScreen} onChange={e => setAllowScreen(e.target.checked)}/><span>Allow screen observation for this task. Screenshots go to your selected local endpoint; ensure it does not forward to cloud services.</span></label>
              <label className="flex items-start gap-2 text-[12px]"><input type="checkbox" disabled={running} checked={allowActions} onChange={e => setAllowActions(e.target.checked)}/><span>Allow proposed clicks, scrolling and typing. Each action needs approval. DeskDive's native confirmations still apply.</span></label>
            </div>
            {approval && <div className="local-provider-card p-4 space-y-3" style={{borderColor:'var(--theme-warning)'}}>
              <h3 className="text-[14px] font-semibold flex items-center gap-2"><MousePointer size={16}/> Approve this one action?</h3>
              <pre className="text-[11px] max-h-[140px] overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(approval.action,null,2)}</pre>
              <p className="text-[11px]" style={{color:'var(--theme-muted)'}}>Review the observed screen and action. If DeskDive shows its native Confirm card, review that separately.</p>
              <div className="flex justify-end gap-2">
                <button onClick={() => void respond(false)} className="toolbar-chip rounded-lg px-3 py-2 text-[12px]">Deny and stop</button>
                <button onClick={() => void respond(true)} className="primary-action rounded-lg px-3 py-2 text-[12px] font-medium">Approve once</button>
              </div>
            </div>}
            {answer && <div className="local-provider-card p-4 whitespace-pre-wrap break-words text-[13px]">{answer}</div>}
            {error && <p role="alert" className="rounded-lg p-3 text-[12px] flex items-start gap-2" style={{border:'1px solid var(--theme-border)',color:'var(--theme-error)'}}><AlertTriangle className="shrink-0" size={15}/>{error}</p>}
            <p className="text-[11px] leading-relaxed flex items-start gap-2" style={{color:'var(--theme-muted)'}}><ShieldCheck size={14} className="shrink-0"/> No desktop task history is saved by CodeMaxxing. Screen access is renewed per task; remote and ordinary chat agents cannot use this bridge. DeskDive has its own independent configuration and native stop controls.</p>
          </div>
        </div>
        <footer className="shrink-0 flex items-center justify-between gap-3 px-5 py-3" style={{borderTop:'1px solid var(--theme-border)'}}>
          <span className="flex items-center gap-2 text-[11px]" style={{color:'var(--theme-muted)'}}><ShieldCheck size={14}/>{running ? 'Desktop task active' : allowActions ? 'Every action requires approval' : 'Read-only by default'}</span>
          {running ?
            <button onClick={() => { setApproval(null); setStatus('Stopping…'); void api?.stop() }} className="toolbar-chip rounded-lg px-4 py-2.5 text-[13px] font-medium flex items-center gap-2" style={{color:'var(--theme-error)'}}><Square size={14}/> Stop</button> :
            <button disabled={!api || busy || loadingModels || !path || !endpoint || !model.trim() || !prompt.trim() || !allowScreen} onClick={() => void submit()} className="primary-action rounded-lg px-4 py-2.5 text-[13px] font-semibold flex items-center gap-2 disabled:opacity-40"><Eye size={15}/>{allowActions ? 'Start desktop task' : 'Start read-only task'}</button>}
        </footer>
      </section>
    </div>
  )
}
