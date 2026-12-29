import { useEffect,useState } from 'react'
import { Activity, ChevronDown, Gauge, ArrowUpRight, ShieldCheck } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { getModelContextWindow } from '../../utils/modelContext'

function count(n:number) { return n>=1e6?`${(n/1e6).toFixed(n%1e6?1:0)}M`:n>=1000?`${Math.round(n/1000)}k`:String(n) }
function cost(n:number) { return n===0?'$0.00':n<.01?'<$0.01':`$${n.toFixed(n<1?3:2)}` }

/** Runtime information is optional telemetry, not a second model picker.
 * Show measured throughput when available and keep context/cost/MCP details
 * one click away without implying GPU placement or provider connectivity. */
export function RuntimeIndicator({compact=false}:{compact?:boolean}={}) {
  const session=useAppStore(s=>s.activeSession)
  const stats=useAppStore(s=>s.currentStats)
  const prompt=useAppStore(s=>s.lastPromptTokens)
  const usage=useAppStore(s=>s.currentUsage)
  const config=useAppStore(s=>s.appConfig)
  const mcp=useAppStore(s=>s.mcpStatuses)
  const update=useAppStore(s=>s.updateAvailable)
  const setDrawer=useAppStore(s=>s.setDrawer)
  const [open,setOpen]=useState(false)
  useEffect(()=>setOpen(false),[session?.id])
  if(!session)return null
  const windowTokens=stats?.contextWindow || getModelContextWindow(session.model,session.provider)
  const promptMeasured=typeof prompt==='number'&&Number.isFinite(prompt)&&prompt>0
  const used=prompt??0,fill=windowTokens?Math.min(100,Math.round(100*used/windowTokens)):0
  const threshold=Math.round((config.autoCompactThreshold??.85)*100)
  const compactOn=config.autoCompactEnabled!==false
  const warning=compactOn&&promptMeasured&&fill>=threshold
  const measured=typeof stats?.tokensPerSecond==='number'&&Number.isFinite(stats.tokensPerSecond)&&stats.tokensPerSecond>0
  const speed=measured?`${stats!.tokensPerSecond!>=100?Math.round(stats!.tokensPerSecond!):stats!.tokensPerSecond!.toFixed(1)} tok/s`:null
  const budget=config.costBudget??0
  const sessionCost=session.estimatedCost??0
  const budgetNear=budget>0&&sessionCost>=budget*.8
  const unhealthy=Object.entries(mcp).filter(([,status])=>status.startsWith('error')||status==='denied')
  return <div className={`studio-runtime ${compact?'studio-runtime-compact':''}`}>
    <div className="studio-runtime-row">
      <button type="button" className="studio-runtime-trigger focus-ring" aria-expanded={open} aria-label="Runtime details" title="Runtime details and context"
        onClick={()=>setOpen(v=>!v)}>
        <Gauge size={14}/><span>Runtime</span>
        {windowTokens>0&&<span className="studio-runtime-summary" style={{color:warning?'var(--theme-warning)':undefined}}>{promptMeasured?`${count(used)} / ${count(windowTokens)}`:`${stats?.contextWindow?'':'~'}${count(windowTokens)} context`}</span>}
        <ChevronDown size={13} className={open?'rotate-180':''}/>
      </button>
      {speed&&<span className="studio-runtime-speed" title="Reported generation throughput, not GPU residency"><Activity size={13}/>{speed}</span>}
      {budgetNear&&<span className="studio-runtime-warning">Budget {sessionCost>=budget?'reached':'near limit'}</span>}
      {unhealthy.length>0&&<button className="studio-runtime-warning focus-ring" onClick={()=>setOpen(true)}>{unhealthy.length} connection {unhealthy.length===1?'issue':'issues'}</button>}
      {!compact&&<span className="studio-runtime-privacy" title="Only the selected provider receives your request. Chats are stored on this device."><ShieldCheck size={13}/> Stored locally</span>}
    </div>
    {open&&<section className="studio-runtime-detail" aria-label="Runtime telemetry">
      <div className="studio-runtime-metrics">
        <div><small>Context used</small><strong>{!promptMeasured?'Not measured':count(used)}</strong><span>{windowTokens?`${count(windowTokens)} capacity${stats?.contextWindow?'':' (estimated)'}`:'Capacity unknown'}</span></div>
        <div><small>Generation</small><strong>{speed??'Not measured'}</strong><span>{usage?`${count(usage.completionTokens)} output tokens`:'Reported by model runtime'}</span></div>
        <div><small>Session spend</small><strong>{cost(sessionCost)}</strong><span>{budget>0?`${cost(budget)} budget`:'No budget set'}</span></div>
      </div>
      {windowTokens>0&&promptMeasured&&<div className="studio-context-track" role="progressbar" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fill}><div style={{width:`${fill}%`,background:warning?'var(--theme-warning)':'var(--theme-primary)'}}/></div>}
      <p>{compactOn?`Automatic compaction is configured at ${threshold}% context usage.`:'Automatic compaction is disabled.'}</p>
      {Object.entries(mcp).length>0&&<div className="studio-runtime-mcp"><strong>Connected tools</strong>{Object.entries(mcp).map(([name,status])=><span key={name} title={status}><i style={{background:status.startsWith('connected')?'var(--theme-success)':status.startsWith('error')||status==='denied'?'var(--theme-error)':'var(--theme-warning)'}}/>{name} · {status}</span>)}</div>}
      <div className="studio-runtime-links">
        <button className="toolbar-chip focus-ring" onClick={()=>{setOpen(false);setDrawer('cockpit')}}>Context Cockpit <ArrowUpRight size={12}/></button>
        {update&&<button className="toolbar-chip focus-ring" onClick={()=>window.open(update.url)}>Version {update.version} available <ArrowUpRight size={12}/></button>}
      </div>
    </section>}
  </div>
}
