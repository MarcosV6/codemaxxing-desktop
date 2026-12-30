import './studio-settings.css'
import { BasaltPanel } from './BasaltPanel'
import { useDialogFocus } from '../Shared/useDialogFocus'
import { useEffect, useState, useCallback } from 'react'
import { Cpu, RefreshCw, X, Check, CircleAlert, Eye, Wrench, ArrowRight, Download, Settings, Zap } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { contextReading, speedReading } from '../../utils/runtimeTelemetry'
import type { LocalModelInfo } from '../../types/localModels'

type Report = { ok: boolean; models?: LocalModelInfo[]; error?: string }
const PROVIDER_IDS = ['basalt', 'lmstudio', 'ollama', 'custom']
const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`
const context = (n: number) => n%1024===0?`${n/1024}K`:n>=1000?`${Math.round(n/1000)}k`:String(n)

export function LocalModelsModal({ open, onClose, onChoose, home=false }: {
  open: boolean; home?:boolean; onClose: () => void; onChoose: (provider: string, model: string, newChat?: boolean) => boolean | Promise<boolean>
}) {
  const providers = useAppStore(s => s.providers)
  const active = useAppStore(s => home?null:s.activeSession)
  const stats = useAppStore(s => home?null:s.currentStats)
  const updateBasaltAvailability=useAppStore(s=>s.updateBasaltAvailability)
  const running = useAppStore(s => s.isRunning)
  const openSettings = useAppStore(s => s.openSettings)
  const setDrawer = useAppStore(s => s.setDrawer)
  const [reports, setReports] = useState<Record<string, Report>>({})
  const [revision, setRevision] = useState(0)
  const [switchError, setSwitchError] = useState('')
  const [switching, setSwitching] = useState(false)
  const dialogRef=useDialogFocus(open)
  const [view,setView]=useState<'installed'|'running'|'discover'|'basalt'>('basalt')
  const [query,setQuery]=useState('')
  const [newChat, setNewChat] = useState(false)
  const choose=async(provider:string,model:string)=>{setSwitchError('');setSwitching(true);try{if(!await onChoose(provider,model,newChat))setSwitchError('Could not change the model. Try again.')}catch{setSwitchError('Could not save your selection.')}finally{setSwitching(false)}}
  const refresh = useCallback(() => { setReports({}); setRevision(n => n + 1) }, [])
  useEffect(() => {
    if (!open) return
    setSwitchError('');setNewChat(false)
    let disposed = false
    setReports({})
    let basaltTimer:ReturnType<typeof setTimeout>|undefined
    const scan=(id:string)=>{
      void window.electron.llm.listModels(id).then(report => {
        if (!disposed) {setReports(previous => ({ ...previous, [id]: report }));if(id==='basalt')updateBasaltAvailability(report.ok)}
      }).catch(error => {
        if (!disposed) {setReports(previous => ({ ...previous, [id]: { ok: false, error: String(error) } }));if(id==='basalt')updateBasaltAvailability(false)}
      }).finally(()=>{if(!disposed&&id==='basalt')basaltTimer=setTimeout(()=>scan(id),3000)})
    }
    for(const id of PROVIDER_IDS)scan(id)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { disposed = true; clearTimeout(basaltTimer); window.removeEventListener('keydown', onKey) }
  }, [open, revision, onClose, updateBasaltAvailability])
  useEffect(()=>{if(!open)return;let disposed=false;void window.electron.app.getPlatform().then(p=>{if(!disposed&&p!=='win32')setView(v=>v==='basalt'?'installed':v)}).catch(()=>{});return()=>{disposed=true}},[open])
  if (!open) return null
  const scanned = PROVIDER_IDS.filter(id => Boolean(reports[id])).length
  const connected = PROVIDER_IDS.filter(id => reports[id]?.ok).length
  const models = PROVIDER_IDS.flatMap(id => reports[id]?.ok ? reports[id].models ?? [] : [])
  const loaded = models.filter(model => model.loaded === true).length
  const reading = contextReading(stats, !!stats?.isLocal)
  const speed = speedReading(stats)
  return (
    <div className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-5" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Local model studio" className="modal-shell local-model-studio w-full max-w-[900px] max-h-[90vh] overflow-hidden rounded-2xl flex flex-col">
        <header className="flex items-center gap-3 px-6 py-5 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <div className="local-studio-icon"><Cpu size={21} /></div>
          <div className="flex-1 min-w-0">
            <h2 className="studio-display local-studio-title">Local model studio</h2>
            <p className="text-[12px] mt-1" style={{ color: 'var(--theme-muted)' }}>Connect and inspect your models. No generation runs during a scan.</p>
          </div>
          <button onClick={refresh} className="toolbar-chip rounded-lg p-2" aria-label="Refresh local models"><RefreshCw size={16} /></button>
          <button onClick={onClose} className="toolbar-chip rounded-lg p-2" aria-label="Close local model studio"><X size={17} /></button>
        </header>
        <div className="overflow-y-auto p-5 space-y-4">
          <div className="local-studio-overview" aria-live="polite">
            <div><span>Connections</span><strong>{connected}<small> / {PROVIDER_IDS.length}</small></strong><p>{scanned < PROVIDER_IDS.length ? 'Scanning providers…' : 'Servers reachable'}</p></div>
            <div><span>Models reported</span><strong>{models.length}</strong><p>{scanned < PROVIDER_IDS.length ? 'Scan in progress' : 'Across providers'}</p></div>
            <div><span>Confirmed loaded</span><strong>{loaded}</strong><p>Server-reported only</p></div>
          </div>
          {stats?.isLocal && active && <div className="local-model-metrics"><div><span>Current model</span><strong title={active.model}>{active.model}</strong></div><div><span>{reading?.verified?'Reported context':'Estimated budget'}</span><strong>{reading?`${reading.verified?'':'~'}${context(reading.tokens)}`:'Unknown'}</strong></div><div><span>Last generation</span><strong title={speed?.detail}>{speed?.label??'Not measured'}</strong></div></div>}
          <div className="studio-model-toolbar"><div className="studio-segmented" aria-label="Local models view">{(['basalt','installed','running','discover'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{v==='basalt'?'Runtime control':v==='installed'?'Installed / reported':v==='running'?'Running':'Discover'}</button>)}</div>{view!=='discover'&&view!=='basalt'&&<label className="studio-settings-search"><input aria-label="Find local model" placeholder="Find model or exact ID" value={query} onChange={e=>setQuery(e.target.value)}/></label>}</div>
          {view==='basalt'?<BasaltPanel onChanged={refresh} onBrowseModels={()=>{setView('installed');refresh()}}/>:view==='discover'?<div className="studio-discover"><Download size={28}/><h3>Find your next local model</h3><p>Explore the built-in Cookbook for model families, hardware considerations and runtime setup. Discovering a model does not download or load it.</p><button className="primary-action px-4 py-2 rounded-lg" onClick={()=>{onClose();setDrawer('cookbook')}}>Open Cookbook <ArrowRight size={14}/></button></div>:PROVIDER_IDS.map(id => {
            const report = reports[id]
            const visibleModels=report?.models?.filter(m=>(view!=='running'||m.loaded===true)&&(m.name+' '+m.id).toLowerCase().includes(query.toLowerCase()))??[]
            const name = providers.find(p => p.id === id)?.name ?? (id === 'basalt' ? 'Basalt' : id === 'lmstudio' ? 'LM Studio' : id === 'ollama' ? 'Ollama' : 'Custom server')
            return <div className="local-provider-card" key={id}>
              <div className="flex items-center gap-2.5 px-4 py-3">
                <div className="flex-1 min-w-0"><h3 className="font-semibold text-[14px]">{name}</h3><p className="text-[11px] mt-0.5" style={{ color: 'var(--theme-muted)' }}>{id === 'basalt' ? 'Auto-detected runtime models — no API key required' : id === 'custom' ? 'llama.cpp and other OpenAI-compatible servers' : id === 'lmstudio' ? 'Downloaded and loaded models' : 'Installed and running models'}</p></div>
                <span className={`local-connection ${report?.ok ? 'connected' : ''}`}>{!report ? <><RefreshCw className="animate-spin" size={12} /> Checking</> : report.ok ? <><Check size={13} /> Connected</> : <><CircleAlert size={13} /> Unavailable</>}</span>
              </div>
              {report && !report.ok && <div className="px-4 pb-3 text-[12px] leading-relaxed" style={{ color: 'var(--theme-muted)' }}>{id === 'basalt' ? 'Start Basalt under Runtime control. Models appear automatically when the server is ready.' : id === 'lmstudio' ? 'Start the local server in LM Studio’s Developer tab and load a model.' : id === 'ollama' ? 'Open Ollama or run ollama serve, then pull a model.' : 'Set your server URL in Settings → Providers.'}<details className="mt-1"><summary className="cursor-pointer text-[11px]">Connection details</summary><p className="break-all mt-1">{report.error}</p></details></div>}
              {report?.ok && !report.models?.length && <p className="px-4 pb-3 text-[12px]" style={{ color: 'var(--theme-muted)' }}>Server reached. No chat models reported.</p>}
              {report?.ok&&Boolean(report.models?.length)&&visibleModels.length===0&&<p className="studio-subnote px-4 pb-3">{view==='running'?'No confirmed loaded models match. The server may not report load state.':'No models match your search.'}</p>}
              {report?.ok && visibleModels.map(m => <div className="local-model-row" key={m.id}>
                <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="text-[13px] font-medium truncate" title={m.id}>{m.name}</span>{m.loaded !== undefined && <span className={`local-model-tag ${m.loaded ? 'loaded' : ''}`}>{m.loaded ? 'Loaded' : 'Installed'}</span>}</div>
                  {m.name!==m.id&&<div className="studio-model-id" title={m.id}>{m.id}</div>}
                  <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                    {m.contextLength ? <span className="local-model-tag">{context(m.contextLength)} {m.loaded===true?'loaded context':'runtime context'}</span> : m.maxContextLength ? <span className="local-model-tag">{context(m.maxContextLength)} model max</span> : null}
                    {m.quantization && <span className="local-model-tag">{m.quantization}</span>}
                    {m.sizeBytes !== undefined && <span className="local-model-tag">{gb(m.sizeBytes)}</span>}
                    {m.supportsVision === true && <span className="local-model-tag"><Eye size={11} /> Vision</span>}
                    {m.supportsTools === true && <span className="local-model-tag"><Wrench size={11} /> Tools</span>}
                    {m.gpuBytes !== undefined && m.runtimeBytes && <span className="local-model-tag"><Zap size={11} /> {Math.min(100, Math.round(100 * m.gpuBytes / m.runtimeBytes))}% GPU reported</span>}
                  </div>
                </div>
                <button disabled={running || switching} onClick={() => void choose(id, m.id)} title={running ? 'Wait for the current generation to finish' : active && !newChat ? 'Use this model in the current session' : 'Start a new chat with this model'} className="local-use-model toolbar-chip rounded-lg px-3 py-2 text-[12px] font-medium flex items-center gap-1.5 disabled:opacity-40">{active && !newChat ? "Switch model" : "New chat"} <ArrowRight size={13} /></button>
              </div>)}
            </div>
          })}
          <p className="text-[11px] leading-relaxed px-1" style={{ color: 'var(--theme-muted)' }}>Loaded context and GPU allocation are shown only when the server reports them. A model’s advertised maximum context does not mean it fits in VRAM. Custom servers may be remote.</p>
        </div>
        {switchError&&<p role="alert" className="px-5 pb-2 text-[12px]" style={{color:'var(--theme-error)'}}>{switchError}</p>}
        {active&&<label className="px-5 py-2 flex items-center gap-2 text-[11px]" style={{color:'var(--theme-muted)'}}><input type="checkbox" checked={newChat} disabled={running||switching} onChange={e=>setNewChat(e.target.checked)}/> Start a new chat instead of switching this session</label>}
        <footer className="flex items-center justify-between gap-2 px-5 py-3" style={{ borderTop: '1px solid var(--theme-border)' }}>
          <button onClick={() => { onClose(); setDrawer('cookbook') }} className="toolbar-chip rounded-lg px-3 py-2 text-[12px] flex items-center gap-2"><Download size={14} /> Explore models</button>
          <button onClick={() => { onClose(); openSettings() }} className="toolbar-chip rounded-lg px-3 py-2 text-[12px] flex items-center gap-2"><Settings size={14} /> Providers & settings</button>
        </footer>
      </div>
    </div>
  )
}
