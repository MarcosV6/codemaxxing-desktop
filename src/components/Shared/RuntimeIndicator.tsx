import { useEffect,useState } from 'react'
import { Activity, ChevronDown, Gauge, ArrowUpRight, ShieldCheck } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { isLocalEndpoint } from '../../types/runtimeTelemetry'
import { contextReading, formatRuntimeTokens as count, speedReading } from '../../utils/runtimeTelemetry'

function cost(n:number) { return n===0?'$0.00':n<.01?'<$0.01':`$${n.toFixed(n<1?3:2)}` }

/** Runtime information is optional telemetry, not a second model picker.
 * Show measured throughput when available and keep context/cost/MCP details
 * one click away without implying GPU placement or provider connectivity. */
export function RuntimeIndicator({compact=false}:{compact?:boolean}={}) {
  const session=useAppStore(s=>s.activeSession)
  const stats=useAppStore(s=>s.currentStats)
  const credentialBase=useAppStore(s=>s.credentials.find(c=>c.provider===s.activeSession?.provider)?.baseUrl)
  const usage=useAppStore(s=>s.currentUsage)
  const config=useAppStore(s=>s.appConfig)
  const mcp=useAppStore(s=>s.mcpStatuses)
  const update=useAppStore(s=>s.updateAvailable)
  const setDrawer=useAppStore(s=>s.setDrawer)
  const [open,setOpen]=useState(false)
  const local = stats?.isLocal ?? (session?.provider==='lmstudio' || session?.provider==='ollama' || session?.provider==='basalt' || (session?.provider==='custom' && isLocalEndpoint(credentialBase)))
  const [allocation,setAllocation]=useState<{key:string;tokens:number}|null>(null)
  const modelKey = session ? `${session.id}/${session.provider}/${session.model}/${credentialBase ?? ''}` : ''
  useEffect(()=>setOpen(false),[session?.id])
  useEffect(()=>{
    if(!session||!local||!session.provider)return
    let cancelled=false
    const {provider,model}=session
    void window.electron.llm.listModels(provider).then(r=>{
      const value=r.ok?r.models?.find(m=>m.id===model)?.contextLength:undefined
      if(!cancelled)setAllocation(typeof value==='number'&&Number.isSafeInteger(value)&&value>0?{key:modelKey,tokens:value}:null)
    }).catch(()=>{if(!cancelled)setAllocation(null)})
    return()=>{cancelled=true}
  // Model/account changes only, not each streamed token.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[modelKey,local])
  if(!session)return null
  const reading=contextReading(stats,local,allocation?.key===modelKey?allocation.tokens:undefined)
  const windowTokens=reading?.tokens??0
  const prompt=stats?.promptTokens
  const promptMeasured=typeof prompt==='number'&&Number.isSafeInteger(prompt)&&prompt>0
  const used=promptMeasured?prompt:0,fill=windowTokens?Math.min(100,Math.round(100*used/windowTokens)):0
  const threshold=Math.round((config.autoCompactThreshold??.85)*100)
  const compactOn=config.autoCompactEnabled!==false
  const warning=compactOn&&promptMeasured&&fill>=threshold
  const speed=speedReading(stats)
  const budget=config.costBudget??0
  const sessionCost=session.estimatedCost??0
  const budgetNear=budget>0&&sessionCost>=budget*.8
  const unhealthy=Object.entries(mcp).filter(([,status])=>status.startsWith('error')||status==='denied')
  return <div className={`studio-runtime ${compact?'studio-runtime-compact':''}`}>
    <div className="studio-runtime-row">
      <button type="button" className="studio-runtime-trigger focus-ring" aria-expanded={open} aria-label="Runtime details" title="Runtime details and context"
        onClick={()=>setOpen(v=>!v)}>
        <Gauge size={14}/><span>Runtime</span>
        {reading&&<span className="studio-runtime-summary" style={{color:warning?'var(--theme-warning)':undefined}}>{reading.verified?(promptMeasured?`${count(used)} / ${count(windowTokens)}`:`${count(windowTokens)} context`):`~${count(windowTokens)} budget`}</span>}
        {local&&!reading&&<span className="studio-runtime-summary">Context unknown</span>}
        <ChevronDown size={13} className={open?'rotate-180':''}/>
      </button>
      {local&&<button type="button" className="studio-runtime-trigger focus-ring" title="Open local model controls" onClick={()=>window.dispatchEvent(new Event('cmx:local-model-studio'))}><Activity size={13}/><span>Local models</span></button>}
      {speed&&<span className="studio-runtime-speed" title={speed.detail}><Activity size={13}/>{speed.label}</span>}
      {budgetNear&&<span className="studio-runtime-warning">Budget {sessionCost>=budget?'reached':'near limit'}</span>}
      {unhealthy.length>0&&<button className="studio-runtime-warning focus-ring" onClick={()=>setOpen(true)}>{unhealthy.length} connection {unhealthy.length===1?'issue':'issues'}</button>}
      {!compact&&<span className="studio-runtime-privacy" title="Only the selected provider receives your request. Chats are stored on this device."><ShieldCheck size={13}/> Stored locally</span>}
    </div>
    {open&&<section className="studio-runtime-detail" aria-label="Runtime telemetry">
      <div className="studio-runtime-metrics">
        {(local||reading)&&<div><small>Last input tokens</small><strong>{!promptMeasured?'Not measured':count(used)}</strong><span>{reading?(reading.verified?`${count(windowTokens)} ${reading.source==='runtime'?'runtime context':'provider context'}`:`~${count(windowTokens)} compaction budget (capacity unverified)`):'Capacity unknown'}</span></div>}
        {local&&<div><small>Generation speed</small><strong>{speed?.label??'Not measured'}</strong><span>{speed?.detail??(usage?`${count(usage.completionTokens)} reported output tokens`:'Waiting for measured output')}</span></div>}
        <div><small>Session spend</small><strong>{cost(sessionCost)}</strong><span>{budget>0?`${cost(budget)} budget`:'No budget set'}</span></div>
      </div>
      {reading?.verified&&promptMeasured&&<div className="studio-context-track" role="progressbar" aria-label="Last input as percent of reported context capacity" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fill}><div style={{width:`${fill}%`,background:warning?'var(--theme-warning)':'var(--theme-primary)'}}/></div>}
      <p>{compactOn?`Automatic compaction is configured at ${threshold}% context usage.`:'Automatic compaction is disabled.'}</p>
      {Object.entries(mcp).length>0&&<div className="studio-runtime-mcp"><strong>Connected tools</strong>{Object.entries(mcp).map(([name,status])=><span key={name} title={status}><i style={{background:status.startsWith('connected')?'var(--theme-success)':status.startsWith('error')||status==='denied'?'var(--theme-error)':'var(--theme-warning)'}}/>{name} · {status}</span>)}</div>}
      <div className="studio-runtime-links">
        <button className="toolbar-chip focus-ring" onClick={()=>{setOpen(false);setDrawer('cockpit')}}>Conversation details <ArrowUpRight size={12}/></button>
        {update&&<button className="toolbar-chip focus-ring" onClick={()=>window.open(update.url)}>Version {update.version} available <ArrowUpRight size={12}/></button>}
      </div>
    </section>}
  </div>
}
