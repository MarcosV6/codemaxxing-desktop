import { useDialogFocus } from '../Shared/useDialogFocus'
import './studio-tools.css'
import { useEffect, useState, useCallback } from 'react'
import { ProviderModelPicker, type ModelSelection } from '../Shared/AssistantModelPicker'
import { useAppStore } from '../../store/appStore'
import {
  X, BookmarkCheck, Plus, Trash2, Loader2, CheckCircle2,
  AlertCircle, PlayCircle, Cpu, HardDrive, Download, Gauge, Scissors,
} from 'lucide-react'
import { contextReading, formatRuntimeTokens } from '../../utils/runtimeTelemetry'
import { isLocalEndpoint } from '../../types/runtimeTelemetry'
import type { HardwareProfile, Recommendation, FitClass, PullProgress } from '../../types'

export function DrawerModal() {
  const activeDrawer = useAppStore(s=>s.activeDrawer)
  const setDrawer = useAppStore(s=>s.setDrawer)
  const isOpen = activeDrawer==='cockpit'||activeDrawer==='checkpoints'
  const dialogRef=useDialogFocus(isOpen)
  useEffect(()=>{
    if(!isOpen)return
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape')setDrawer(null)}
    window.addEventListener('keydown',close)
    return()=>window.removeEventListener('keydown',close)
  },[isOpen,setDrawer])
  if(!isOpen)return null
  return <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm" onClick={e=>{if(e.target===e.currentTarget)setDrawer(null)}}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Conversation details" tabIndex={-1} className="studio-tool-drawer h-full w-full max-w-[560px] flex flex-col overflow-hidden" style={{backgroundColor:'var(--theme-bg)',borderLeft:'1px solid var(--theme-border)'}}>
      <header className="h-12 flex items-center justify-between px-4 shrink-0" style={{borderBottom:'1px solid var(--theme-border)'}}>
        <div className="flex items-center gap-2"><Gauge size={16}/><span className="text-[15px] font-semibold">Conversation details</span></div>
        <button aria-label="Close conversation details" onClick={()=>setDrawer(null)} className="studio-icon-button focus-ring"><X size={16}/></button>
      </header>
      <div className="px-5 pt-4 shrink-0">
        <div className="studio-segmented" role="group" aria-label="Conversation detail view">
          <button aria-pressed={activeDrawer==='cockpit'} onClick={()=>setDrawer('cockpit')}><Gauge size={14}/> Context</button>
          <button aria-pressed={activeDrawer==='checkpoints'} onClick={()=>setDrawer('checkpoints')}><BookmarkCheck size={14}/> Chat snapshots</button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-5">{activeDrawer==='cockpit'?<CockpitPane/>:<CheckpointsPane/>}</div>
    </div>
  </div>
}

function estimateTokens(m: { content?: string; toolCalls?: Array<{ result?: string | null; diff?: string | null; args?: Record<string, unknown> }> }): number {
  let chars = (m.content || '').length
  for (const t of m.toolCalls || []) {
    chars += (t.result || '').length + (t.diff || '').length + JSON.stringify(t.args || {}).length
  }
  return Math.max(1, Math.round(chars / 4))
}

function CockpitPane() {
  const activeSession=useAppStore(s=>s.activeSession)
  const currentStats=useAppStore(s=>s.currentStats)
  const credentialBase=useAppStore(s=>s.credentials.find(c=>c.provider===s.activeSession?.provider)?.baseUrl)
  const config=useAppStore(s=>s.appConfig)
  const isRunning=useAppStore(s=>s.isRunning)
  const compactSession=useAppStore(s=>s.compactSession)
  const [busy,setBusy]=useState(false)
  const [compactError,setCompactError]=useState('')
  const [allocation,setAllocation]=useState<{key:string;tokens:number}|null>(null)
  const key=activeSession?activeSession.id+'/'+activeSession.provider+'/'+activeSession.model+'/'+(credentialBase??''):''
  const local=currentStats?.isLocal??(activeSession?.provider==='lmstudio'||activeSession?.provider==='ollama'||activeSession?.provider==='basalt'||(activeSession?.provider==='custom'&&isLocalEndpoint(credentialBase)))
  useEffect(()=>{
    if(!activeSession||!local)return
    let cancelled=false
    void window.electron.llm.listModels(activeSession.provider).then(r=>{
      const n=r.ok?r.models?.find(m=>m.id===activeSession.model)?.contextLength:undefined
      if(!cancelled)setAllocation(typeof n==='number'&&Number.isSafeInteger(n)&&n>0?{key,tokens:n}:null)
    }).catch(()=>{if(!cancelled)setAllocation(null)})
    return()=>{cancelled=true}
    // Recheck only for the selected model/endpoint, not on streamed messages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[key,local])
  const reading=contextReading(currentStats,!!local,allocation?.key===key?allocation.tokens:undefined)
  const measured=currentStats?.promptTokens
  const prompt=typeof measured==='number'&&Number.isSafeInteger(measured)&&measured>0?measured:null
  const usedPercent=reading?.verified&&prompt!==null?Math.min(100,Math.round(prompt/reading.tokens*100)):null
  const threshold=Math.round((config.autoCompactThreshold??.85)*100)
  const autoCompact=config.autoCompactEnabled!==false
  const messages=activeSession?.messages??[]
  const estimatedHistory=local?messages.reduce((n,m)=>n+estimateTokens(m),0):null
  if(!activeSession)return <p className="studio-caption">Open a conversation to see its details.</p>
  return <div className="space-y-4">
    <div className="studio-tool-intro"><span>{local?'LOCAL MODEL':'SELECTED PROVIDER'}</span><h2 className="break-words">{activeSession.model}</h2><p>{reading?.verified?'Capacity reported by the selected model or runtime.':local?'Local model capacity is shown only when available. An estimate is a planning budget, not measured VRAM or loaded context.':'The cloud provider has not reported context capacity. CodeMaxxing will not guess it.'}</p></div>
    <div className="grid grid-cols-2 gap-3">
      <div className="studio-detail-metric"><small>{reading?.verified?'Reported context':reading?'Estimated planning budget':'Context capacity'}</small><strong>{reading?(reading.verified?'':'~')+formatRuntimeTokens(reading.tokens):'Unknown'}</strong></div>
      <div className="studio-detail-metric"><small>Last reported input</small><strong>{prompt===null?'Not measured':formatRuntimeTokens(prompt)}</strong></div>
    </div>
    {usedPercent!==null&&<div><div className="flex justify-between text-[12px]"><span>Last input / reported capacity</span><strong>{usedPercent}%</strong></div><div className="studio-context-track" role="progressbar" aria-label="Last reported context use" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPercent}><div style={{width:usedPercent+'%',backgroundColor:autoCompact&&usedPercent>=threshold?'var(--theme-warning)':'var(--theme-primary)'}}/></div></div>}
    <div className="studio-tool-details"><p>{autoCompact?'Automatic context compaction is configured at '+threshold+'%.':'Automatic compaction is disabled.'}</p><p className="studio-caption mt-2">Compacting summarizes older turns; the saved conversation remains in history.</p>
      <button disabled={busy||isRunning||messages.length<4} className="toolbar-chip focus-ring flex items-center gap-2 px-3 py-2 mt-3 rounded-lg" onClick={async()=>{setBusy(true);setCompactError('');try{if(!await compactSession(6))setCompactError(useAppStore.getState().sessionActionError||'Could not compact this conversation.')}catch{setCompactError('Could not compact this conversation.')}finally{setBusy(false)}}}>{busy?<Loader2 size={14} className="animate-spin"/>:<Scissors size={14}/>} Compact conversation</button>
      {compactError&&<p role="alert" className="studio-caption mt-2">{compactError}</p>}
    </div>
    {local&&<details className="studio-tool-details"><summary>Stored history estimate</summary><p className="mt-2">~{estimatedHistory?.toLocaleString()} tokens across {messages.length} stored messages (rough text estimate). This is not the current prompt size or actual context use.</p></details>}
  </div>
}

// ── Cookbook (local model manager) ──────────────────────────────────────────
interface CookbookData {
  profile: HardwareProfile | null
  recommendations: Recommendation[]
  ollama: { installed: boolean; running: boolean; models: Array<{ name: string; size: number }> }
}

const fmtGb = (gb: number) => (Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`)

function FitBadge({ fit }: { fit: FitClass }) {
  const map = {
    comfortable: { label: 'Fits well', color: 'var(--theme-success)' },
    tight: { label: 'Tight', color: 'var(--theme-warning)' },
    'too-big': { label: 'Heavy', color: 'var(--theme-error)' },
  } as const
  const m = map[fit]
  return (
    <span
      className="text-[9.5px] px-1.5 py-0.5 rounded-full font-medium"
      style={{ color: m.color, backgroundColor: `color-mix(in srgb, ${m.color} 14%, transparent)` }}
    >
      {m.label}
    </span>
  )
}

export function ModelDiscoveryPane() {
  const [data, setData] = useState<CookbookData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error,setError]=useState('')
  const [progress, setProgress] = useState<Record<string, PullProgress>>({})

  const reload = useCallback(async () => {
    const api = window.electron.cookbook
    try {const [p, o] = await Promise.all([api.profile(), api.ollama()])
    setData({
      profile: p.ok ? p.profile ?? null : null,
      recommendations: p.ok ? p.recommendations ?? [] : [],
      ollama: { installed: !!o.installed, running: !!o.running, models: o.models ?? [] },
    })
    setError(!p.ok?'Could not read hardware profile.':!o.ok?'Could not check Ollama.':'')
    }catch{setError('Could not check hardware or Ollama.')}finally{setLoading(false)}
  }, [])

  useEffect(() => { void reload() }, [reload])

  useEffect(() => {
    const unsub = window.electron.cookbook.onPullProgress((pp) => {
      setProgress((prev) => ({ ...prev, [pp.id]: pp }))
      if (pp.done) void reload()
    })
    return unsub
  }, [reload])

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] opacity-60">
        <Loader2 size={13} className="animate-spin" /> Scanning your hardware…
      </div>
    )
  }

  const profile = data?.profile
  const ollama = data?.ollama
  const installed = new Set((ollama?.models ?? []).map((m) => m.name))

  return (
    <div className="space-y-4">
      <div className="local-discovery-heading"><div><h3>Discover Ollama models</h3><p>Optional model downloads. Recommendations use estimated hardware fit, not measured VRAM or live benchmark results.</p></div><button className="toolbar-chip rounded-lg px-3 py-2" onClick={()=>void reload()}>Refresh</button></div>
      {error&&<p role="alert" className="studio-caption">{error}</p>}
      <div className="rounded-xl p-3.5" style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}>
        <div className="flex items-center gap-2 mb-2">
          <Cpu size={14} style={{ color: 'var(--theme-primary)' }} />
          <span className="text-[12.5px] font-medium truncate">{profile?.chip || (profile?`${profile.platform} · ${profile.arch}`:'Hardware not reported')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]" style={{ color: 'var(--theme-muted)' }}>
          <span className="flex items-center gap-1"><HardDrive size={11} /> {profile?.totalRamGb ?? '?'} GB RAM</span>
          <span>{profile?.unifiedMemory ? 'Unified memory' : 'Discrete / unknown GPU'}</span>
          <span>~{profile?.vramBudgetGb ?? '?'} GB model budget</span>
        </div>
      </div>

      {!ollama?.installed ? (
        <div className="rounded-lg p-3 text-[12px]" style={{ backgroundColor: 'color-mix(in srgb, var(--theme-warning) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--theme-warning) 30%, transparent)' }}>
          <div className="font-medium mb-1" style={{ color: 'var(--theme-warning)' }}>Ollama not detected</div>
          <span style={{ color: 'var(--theme-text)' }}>Install Ollama to download &amp; serve local models — grab it from <span className="font-mono">ollama.com</span>, then reopen this panel.</span>
        </div>
      ) : !ollama.running ? (
        <div className="text-[11.5px]" style={{ color: 'var(--theme-muted)' }}>
          Ollama installed but idle — <span className="font-mono">ollama serve</span> starts automatically when you download a model.
        </div>
      ) : (
        <div className="text-[11.5px] flex items-center gap-1.5" style={{ color: 'var(--theme-success)' }}>
          <CheckCircle2 size={12} /> Ollama running · {ollama.models.length} model{ollama.models.length === 1 ? '' : 's'} installed
        </div>
      )}

      <div>
        <div className="text-[11px] uppercase tracking-wider opacity-50 mb-2" style={{ color: 'var(--theme-muted)' }}>
          Recommended for your machine
        </div>
        {(data?.recommendations ?? []).length === 0 && (
          <div className="text-[12px] opacity-50" style={{ color: 'var(--theme-muted)' }}>
            Couldn't read your hardware profile — no recommendations to show.
          </div>
        )}
        <div className="space-y-2">
          {(data?.recommendations ?? []).map(({ model, fit }) => {
            const pp = progress[model.id]
            const pulling = !!pp && !pp.done
            const done = installed.has(model.id) || (!!pp?.done && !!pp.ok)
            return (
              <div key={model.id} className="rounded-xl p-3" style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12.5px] font-medium">{model.label}</span>
                      {model.coder && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded-full" style={{ color: 'var(--theme-primary)', backgroundColor: 'color-mix(in srgb, var(--theme-primary) 14%, transparent)' }}>coder</span>
                      )}
                      <FitBadge fit={fit} />
                    </div>
                    <div className="text-[11px] mt-0.5 opacity-70" style={{ color: 'var(--theme-muted)' }}>{model.blurb}</div>
                    <div className="text-[10.5px] mt-1 font-mono opacity-60" style={{ color: 'var(--theme-muted)' }}>
                      {fmtGb(model.sizeGb)} · {model.quant} · {Math.round(model.contextWindow / 1000)}k advertised max
                    </div>
                  </div>
                  <div className="shrink-0">
                    {done ? (
                      <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--theme-success)' }}><CheckCircle2 size={13} /> Installed</span>
                    ) : (
                      <button
                        onClick={() => { setProgress((prev) => ({ ...prev, [model.id]: { id: model.id, status: 'Starting…', percent: 0 } })); void window.electron.cookbook.pull(model.id).then(r=>{if(!r.ok){setProgress(prev=>({...prev,[model.id]:{id:model.id,status:r.error||'Download failed',percent:0,done:true,ok:false}}))}}).catch(()=>setProgress(prev=>({...prev,[model.id]:{id:model.id,status:'Download failed',percent:0,done:true,ok:false}}))) }}
                        disabled={pulling || !ollama?.installed}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{ backgroundColor: 'color-mix(in srgb, var(--theme-primary) 16%, transparent)', color: 'var(--theme-primary)' }}
                        title={ollama?.installed ? `ollama pull ${model.id}` : 'Install Ollama first'}
                      >
                        {pulling ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                        {pulling ? `${pp?.percent ?? 0}%` : 'Download'}
                      </button>
                    )}
                  </div>
                </div>
                {pp?.done&&!pp.ok&&<p role="alert" className="text-[11px] mt-2" style={{color:'var(--theme-error)'}}>{pp.status||'Download failed'}</p>}
                {pulling && (
                  <div className="mt-2">
                    <div className="h-1 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--theme-border)' }}>
                      <div className="h-full transition-all" style={{ width: `${pp?.percent ?? 0}%`, backgroundColor: 'var(--theme-primary)' }} />
                    </div>
                    {pp?.status && <div className="text-[10px] mt-1 font-mono truncate opacity-60" style={{ color: 'var(--theme-muted)' }}>{pp.status}</div>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ── Checkpoints ────────────────────────────────────────────────────────────
function CheckpointsPane() {
  const activeSessionId = useAppStore((s) => s.activeSessionId)
  const allCheckpoints = useAppStore((s) => s.checkpoints)
  const checkpoints=allCheckpoints.filter(c=>c.session_id===activeSessionId)
  const running=useAppStore(s=>s.isRunning)
  const loadCheckpoints = useAppStore((s) => s.loadCheckpoints)
  const saveCheckpoint = useAppStore((s) => s.saveCheckpoint)
  const restoreCheckpoint = useAppStore((s) => s.restoreCheckpoint)
  const deleteCheckpoint = useAppStore((s) => s.deleteCheckpoint)
  const setDrawer = useAppStore((s) => s.setDrawer)
  const [label, setLabel] = useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState<{id:number;action:'restore'|'delete'}|null>(null)

  useEffect(() => {
    setConfirm(null);setError('');setLabel('');if (activeSessionId) void loadCheckpoints(activeSessionId).catch(()=>setError('Could not load chat snapshots.'))
  }, [activeSessionId, loadCheckpoints])

  if (!activeSessionId) {
    return <div className="text-[12.5px] opacity-60">Open a session to manage checkpoints.</div>
  }

  const save = async () => {
    if(busy||running)return
    setBusy(true);setError('')
    try{if(await saveCheckpoint(activeSessionId,label.trim()||undefined)===null)throw Error('Could not save chat snapshot.');setLabel('')}catch(e){setError(e instanceof Error?e.message:'Could not save chat snapshot.')}finally{setBusy(false)}
  }

  return (
    <div className="space-y-4">
      <div className="studio-tool-intro"><span>CONVERSATION ONLY</span><h2>Chat snapshots</h2><p>Restore saved conversation messages. A backup of the current messages is created before restore. Snapshots do not undo file edits, commands, emails or other external actions.</p></div>
      {error&&<p role="alert" className="studio-caption">{error}</p>}
      <div className="flex gap-2">
        <input
          placeholder="Label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
          className="flex-1 text-[12.5px] px-3 py-2 rounded-md outline-none"
          style={{
            backgroundColor: 'var(--theme-bg-subtle)',
            color: 'var(--theme-text)',
            border: '1px solid var(--theme-border)',
          }}
        />
        <button
          onClick={save} disabled={busy||running}
          className="flex items-center gap-1 px-3 py-2 rounded-md text-[12.5px] font-medium"
          style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
        >
          <Plus size={12} /> Save snapshot
        </button>
      </div>

      {checkpoints.length === 0 ? (
        <div className="text-[12.5px] opacity-60 py-8 text-center rounded-lg" style={{ border: '1px dashed var(--theme-border)' }}>
          No snapshots yet for this conversation.
        </div>
      ) : (
        <div className="space-y-2">
          {checkpoints.map((cp) => (
            <div
              key={cp.id}
              className="rounded-lg p-3 flex flex-col gap-3"
              style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}
            >
              <div className="flex items-center justify-between gap-3"><div className="min-w-0">
                <div className="text-[13px] truncate">{cp.label || `Checkpoint #${cp.id}`}</div>
                <div className="text-[11px] opacity-60 mt-0.5">
                  {cp.message_count} messages · {formatDate(cp.created_at)}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={()=>setConfirm({id:cp.id,action:'restore'})} disabled={running||busy}
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] hover:bg-white/5"
                  style={{ border: '1px solid var(--theme-border)' }}
                  title="Restore saved conversation messages"
                >
                  Restore
                </button>
                <button
                  onClick={()=>setConfirm({id:cp.id,action:'delete'})} disabled={busy} aria-label={'Delete snapshot '+(cp.label||cp.id)}
                  className="w-7 h-7 rounded-md flex items-center justify-center opacity-60 hover:opacity-100"
                  style={{ color: 'var(--theme-error)' }}
                  title="Delete"
                >
                  <Trash2 size={11} />
                </button>
              </div></div>
              {confirm?.id===cp.id&&<div className="studio-tool-details"><p>{confirm.action==='restore'?'Restore this snapshot? Your current messages will be backed up first.':'Delete this saved snapshot?'}</p><div className="flex gap-2 mt-2"><button onClick={()=>setConfirm(null)} className="toolbar-chip px-2 py-1 rounded-md">Cancel</button><button disabled={busy||(confirm.action==='restore'&&running)} onClick={async()=>{setBusy(true);setError('');try{const restore=confirm.action==='restore';const ok=restore?await restoreCheckpoint(cp.id):await deleteCheckpoint(cp.id);if(!ok)throw Error('Could not '+confirm.action+' this snapshot.');setConfirm(null);if(restore)setDrawer(null)}catch(e){setError(e instanceof Error?e.message:'Snapshot action failed.')}finally{setBusy(false)}}} className="toolbar-chip px-2 py-1 rounded-md">Confirm {confirm.action}</button></div></div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Background Agents ──────────────────────────────────────────────────────
export function BackgroundRunsPane() {
  const allRuns = useAppStore((s) => s.bgAgentList)
  const bgAgentList=allRuns.filter(a=>a.scheduled!==true)
  const bgAgentLiveText = useAppStore((s) => s.bgAgentLiveText)
  const loadBgAgents = useAppStore((s) => s.loadBgAgents)
  const createBgAgent = useAppStore((s) => s.createBgAgent)
  const deleteBgAgent = useAppStore((s) => s.deleteBgAgent)
  const activeSession = useAppStore((s) => s.activeSession)
  const canLaunch=activeSession?.mode==='code'&&!!activeSession.cwd
  const [form, setForm] = useState({ name: '', prompt: '' })
  const [open, setOpen] = useState(false)
  const [filter,setFilter]=useState<'all'|'running'|'history'>('all')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState('')
  const visible=bgAgentList.filter(a=>filter==='all'||(filter==='running'?(a.status==='running'||a.status==='idle'):!['running','idle'].includes(a.status)))
  const [modelChoice,setModelChoice]=useState<ModelSelection>({provider:'',model:''})

  useEffect(() => { void loadBgAgents().catch(()=>setError('Could not load background runs.')) }, [loadBgAgents])

  const submit = async () => {
    if (!activeSession||!canLaunch) return
    if (!form.name.trim() || !form.prompt.trim() || !modelChoice.provider || !modelChoice.model) return
    setBusy(true);setError('')
    try {
      const id=await createBgAgent({name:form.name.trim(),cwd:activeSession.cwd,provider:modelChoice.provider,model:modelChoice.model,prompt:form.prompt.trim()})
      if(!id)throw Error('Could not start the background run. Check your project and model.')
      setForm({name:'',prompt:''});setOpen(false)
    }catch(e){setError(e instanceof Error?e.message:'Could not start the background run.')}finally{setBusy(false)}
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-[11.5px] opacity-70">
{bgAgentList.length} {bgAgentList.length===1?'run':'runs'} · {bgAgentList.filter(a=>a.status==='running'||a.status==='idle').length} active
        </div>
        <button
          disabled={!canLaunch||busy} title={!canLaunch?'Open a coding project before creating a run':undefined}
          onClick={() => {if(!open&&activeSession)setModelChoice({provider:activeSession.provider,model:activeSession.model});setOpen(!open)}}
          className="personal-primary flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] hover:bg-white/5"
          style={{ border: '1px solid var(--theme-border)' }}
        >
          <Plus size={12} /> New run
        </button>
      </div>

      {!canLaunch&&<p className="studio-caption">Open a coding project to launch a one-off background run.</p>}
      {error&&<p role="alert" className="studio-caption">{error}</p>}
      {open && (
        <div
          className="rounded-lg p-3 space-y-2"
          style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}
        >
          <input
            placeholder="Name (e.g. review project structure)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full text-[12.5px] px-3 py-2 rounded-md outline-none"
            style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text)', border: '1px solid var(--theme-border)' }}
          />
          <textarea
            placeholder="Prompt — describe the task in detail."
            value={form.prompt}
            onChange={(e) => setForm({ ...form, prompt: e.target.value })}
            rows={4}
            className="w-full text-[12.5px] px-3 py-2 rounded-md outline-none resize-y"
            style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-text)', border: '1px solid var(--theme-border)' }}
          />
          <ProviderModelPicker value={modelChoice} label="Choose background task provider and model" onSelect={v=>{setModelChoice(v);return true}} help="Only the new background task changes."/>
          <div className="text-[11px] opacity-60">Runs in {activeSession?.cwd || '—'}.</div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => { setOpen(false); setForm({ name: '', prompt: '' }) }}
              className="px-2.5 py-1.5 rounded-md text-[12px] hover:bg-white/5"
              style={{ border: '1px solid var(--theme-border)' }}
            >
              Cancel
            </button>
            <button
              onClick={submit}
              disabled={busy || !form.name.trim() || !form.prompt.trim() || !canLaunch || !modelChoice.provider || !modelChoice.model}
              className="px-3 py-1.5 rounded-md text-[12px] font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
            >
              Launch
            </button>
          </div>
        </div>
      )}

      <div className="studio-segmented" role="group" aria-label="Background run filter">{(['all','running','history'] as const).map(v=><button key={v} aria-pressed={filter===v} onClick={()=>setFilter(v)}>{v==='all'?'All runs':v==='running'?'Active':'History'}</button>)}</div>
      {visible.length === 0 ? (
        <div className="text-[12.5px] opacity-60 py-8 text-center rounded-lg" style={{ border: '1px dashed var(--theme-border)' }}>
          {bgAgentList.length===0?'No one-off background runs yet.':'No runs match this filter.'}
        </div>
      ) : (
        <div className="space-y-2">
          {visible.map((a) => (
            <div
              key={a.id}
              className="rounded-lg p-3"
              style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusIcon status={a.status} />
                    <span className="text-[13px] font-medium truncate">{a.name}</span>
                  </div>
                  <div className="text-[11px] opacity-60 mt-0.5 truncate font-mono">{a.cwd}</div>
                </div>
                <button
                  onClick={()=>setConfirm(confirm===a.id?'':a.id)}
                  className="personal-icon-button personal-danger focus-ring"
                  aria-label={'Remove background run '+a.name} title={a.status === 'running' ? 'Stop and delete' : 'Delete'}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {confirm===a.id&&<div className="personal-inline-confirm"><p>{a.status==='running'?'Stop and remove this run?':'Remove this run and its result?'}</p><div className="flex gap-2"><button onClick={()=>setConfirm('')}>Cancel</button><button className="personal-danger" onClick={async()=>{try{if(!await deleteBgAgent(a.id))throw Error('Could not remove this run.');setConfirm('')}catch(e){setError(e instanceof Error?e.message:'Could not remove this run.')}}}>Confirm</button></div></div>}
              {(a.result || a.error) && (
                <div
                  className="mt-2 text-[11.5px] whitespace-pre-wrap max-h-[140px] overflow-y-auto font-mono rounded p-2"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    color: a.error ? 'var(--theme-error)' : 'var(--theme-muted)',
                    border: '1px solid var(--theme-border)',
                  }}
                >
                  {a.error || a.result}
                </div>
              )}
              {a.status === 'running' && bgAgentLiveText[a.id] && (
                <div
                  className="mt-2 text-[11.5px] whitespace-pre-wrap max-h-[140px] overflow-y-auto font-mono rounded p-2 opacity-80"
                  style={{ backgroundColor: 'var(--theme-bg)', color: 'var(--theme-muted)', border: '1px solid var(--theme-border)' }}
                >
                  {bgAgentLiveText[a.id]}
                  <span className="animate-pulse">▌</span>
                </div>
              )}
              <div className="flex items-center justify-between mt-2 text-[11px] opacity-60">
                <span>{formatDate(a.created_at)}</span>
                <span>{a.iterations} iter · {(a.prompt_tokens + a.completion_tokens).toLocaleString()} tok</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'running': return <Loader2 size={12} className="animate-spin" style={{ color: 'var(--theme-primary)' }} />
    case 'done': return <CheckCircle2 size={12} style={{ color: 'var(--theme-success)' }} />
    case 'error': return <AlertCircle size={12} style={{ color: 'var(--theme-error)' }} />
    case 'cancelled': return <X size={12} style={{ color: 'var(--theme-muted)' }} />
    default: return <PlayCircle size={12} style={{ color: 'var(--theme-muted)' }} />
  }
}

// ── Scheduled tasks ────────────────────────────────────────────────────────
// ── Cron helpers (renderer-side mirror of electron/core/cron.ts semantics:
//    *, integers, comma lists, ranges, /steps — keep in sync!) ──
function formatDate(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}
