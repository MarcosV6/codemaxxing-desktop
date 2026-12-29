import { useCallback, useEffect, useState } from 'react'
import { Bot, CalendarClock, ChevronRight, Clock, Edit3, MessageCircle, Pause, Play, Plus, Trash2 } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { ProviderModelPicker } from '../Shared/AssistantModelPicker'
import type { AssistantProfile, ScheduledTaskRecord, ScheduledRunRecord } from '../../types/electron'
import './personal-assistants.css'
type Choice = {provider:string;model:string}
const blankChoice = {provider:'',model:''}
const msg = (e:unknown) => e instanceof Error ? e.message : String(e)
function when(s:string|null) {
  if (!s) return 'Never'
  const d=new Date(s.includes('T')?s:s.replace(' ','T')+'Z')
  return Number.isNaN(d.getTime())?s:d.toLocaleString()
}
function useDefaultModel(): Choice {
  const active=useAppStore(s=>s.activeSession)
  const config=useAppStore(s=>s.appConfig)
  return active ? {provider:active.provider, model:active.model} : {provider:config.lastProvider||'',model:config.lastModel||''}
}
export function AssistantsPane() {
  const [profiles,setProfiles]=useState<AssistantProfile[]>([])
  const [form,setForm]=useState<{id?:string;name:string;instructions:string}&Choice|null>(null)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState('')
  const defaultModel=useDefaultModel()
  const load=async()=>{const r=await window.electron.assistants.list();if(!r.ok)throw new Error(r.error||'Could not load assistants');setProfiles(r.profiles||[])}
  useEffect(()=>{void load().catch(e=>setError(msg(e)))},[])
  const action=async(fn:()=>Promise<void>)=>{setError('');setBusy(true);try {await fn()} catch(e){setError(msg(e))} finally {setBusy(false)}}
  const open=async(id:string,fresh=false)=>action(async()=>{
    const r=await window.electron.assistants.open(id,fresh)
    if(!r.ok||!r.session)throw new Error(r.error||'Could not open assistant')
    const store=useAppStore.getState()
    store.closeEmail();store.closeDocuments();store.closeCalendar();store.setDrawer(null)
    await store.loadSessions();await store.switchSession(r.session.id)
  })
  return <div className="personal-workspace">
    <div className="personal-hero"><div className="personal-kicker"><Bot size={15}/> YOUR AI TEAM</div><h2>Assistants, made yours.</h2><p>Create a dedicated assistant with its own instructions, model, and ongoing chat. Profiles and conversations stay on this computer. Each assistant has isolated memory. Use /memory global then /memory share ID to explicitly share a selected global memory with its model.</p>
      <button className="personal-primary" onClick={()=>{setError('');setForm({name:'',instructions:'',...defaultModel})}}><Plus size={16}/> New assistant</button>
    </div>
    {error&&<div role="alert" className="personal-error">{error}</div>}
    {form&&<form className="personal-card personal-form" onSubmit={e=>{e.preventDefault();void action(async()=>{const r=await window.electron.assistants.save(form);if(!r.ok)throw new Error(r.error||'Could not save assistant');await load();setForm(null)})}}>
      <h3>{form.id?'Edit assistant':'Create an assistant'}</h3>
      <label>Name<input required maxLength={80} value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="e.g. Rune, IT coach"/></label>
      <label>Instructions<textarea required maxLength={32000} rows={6} value={form.instructions} onChange={e=>setForm({...form,instructions:e.target.value})} placeholder="What should this assistant know? How should it help?"/></label>
      <ProviderModelPicker value={form} onSelect={v=>{setForm({...form,...v});return true}} label="Assistant model" help="Choose the provider and model for new conversations."/>
      <p>Changes to instructions apply to its future chat turns. Model changes apply to new chats; existing chats keep their selected model.</p>
      <div className="personal-actions"><button type="button" onClick={()=>setForm(null)}>Cancel</button><button className="personal-primary" disabled={busy||!form.name.trim()||!form.instructions.trim()||!form.model||!form.provider}>Save assistant</button></div>
    </form>}
    {!profiles.length&&!form&&<div className="personal-empty"><Bot size={28}/><h3>Your first assistant starts here</h3><p>Try a coding coach, a content planner, or a daily fitness assistant.</p></div>}
    {profiles.map(p=><article key={p.id} className="personal-card"><div className="personal-card-head"><span className="personal-avatar"><Bot size={22}/></span><div className="min-w-0 flex-1"><h3>{p.name}</h3><p className="personal-model">{p.provider} · {p.model}</p></div></div>
      <p className="personal-preview">{p.instructions}</p>
      <div className="personal-actions flex-wrap"><button className="personal-primary" disabled={busy} onClick={()=>void open(p.id)}><MessageCircle size={14}/> Open chat <ChevronRight size={13}/></button><button disabled={busy} onClick={()=>void open(p.id,true)}><Plus size={14}/> New chat</button><button onClick={()=>setForm(p)} aria-label={'Edit '+p.name}><Edit3 size={14}/> Edit</button><button aria-label={'Delete '+p.name} onClick={()=>{if(confirm!==p.id){setConfirm(p.id);return}void action(async()=>{if(!(await window.electron.assistants.delete(p.id)).ok)throw new Error('Delete failed');setConfirm('');await load()})}}><Trash2 size={14}/>{confirm===p.id?'Confirm delete':'Delete'}</button></div>
    </article>)}
  </div>
}
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const recurringOptions=[['daily','Daily'],['weekdays','Weekdays'],['weekly','Weekly'],['hourly','Hourly'],['frequent','Every 15 minutes'],['custom','Advanced / custom cron']] as const
function recurrence(value:string) {
  if(value==='*/15 * * * *') return {kind:'frequent',time:'09:00',day:'1'}
  if(value==='0 * * * *') return {kind:'hourly',time:'09:00',day:'1'}
  const m=/^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(value)
  if(!m||Number(m[1])>59||Number(m[2])>23)return {kind:'custom',time:'09:00',day:'1'}
  return {kind:m[3]==='*'?'daily':m[3]==='1-5'?'weekdays':'weekly',time:`${m[2].padStart(2,'0')}:${m[1].padStart(2,'0')}`,day:/^[0-6]$/.test(m[3])?m[3]:'1'}
}
function recurrenceCron(kind:string,time:string,day:string) {
  if(kind==='custom')return ''
  if(kind==='frequent') return '*/15 * * * *'
  if(kind==='hourly') return '0 * * * *'
  const [h,m]=time.split(':').map(Number)
  return `${m} ${h} * * ${kind==='daily'?'*':kind==='weekdays'?'1-5':day}`
}
function scheduleLabel(value:string){
  if(value.startsWith('@once '))return 'Once · '+when(value.slice(6))
  const r=recurrence(value)
  if(r.kind==='custom')return value+' (local time)'
  const [hour,minute]=r.time.split(':').map(Number)
  const t=new Date(2026,0,1,hour,minute).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})
  return r.kind==='daily'?`Daily at ${t}`:r.kind==='weekdays'?`Weekdays at ${t}`:r.kind==='weekly'?`${weekdays[Number(r.day)]}s at ${t}`:r.kind==='hourly'?'Hourly':'Every 15 minutes'
}
function localInput(value:string) {const d=new Date(value);return Number.isNaN(d.getTime())?'':new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
const initialTask= {name:'',prompt:'',schedule:'0 9 * * *',date:'',once:false,...blankChoice}
export function ScheduledPane() {
  const tasks=useAppStore(s=>s.cronTasks)
  const load=useAppStore(s=>s.loadCronTasks)
  const defaultModel=useDefaultModel()
  const draft=useAppStore(s=>s.scheduleDraft)
  const {provider: draftProvider, model: draftModel} = defaultModel
  const [form,setForm]=useState<(typeof initialTask & {id?:string})|null>(null)
  useEffect(()=>{if(draft){setForm({...initialTask,provider:draftProvider,model:draftModel,prompt:draft});useAppStore.setState({scheduleDraft:null})}},[draft,draftProvider,draftModel])
  const repeat=recurrence(form?.schedule||'0 9 * * *')
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState('')
  const [historyId,setHistoryId]=useState(''),[history,setHistory]=useState<ScheduledRunRecord[]>([])
  const refresh=useCallback(async()=>{await load();if(historyId){const r=await window.electron.cron.history(historyId);setHistory(r.runs||[])}},[load,historyId])
  useEffect(()=>{void refresh().catch(e=>setError(msg(e)));const stop=window.electron.cron.onFired(()=>void refresh().catch(e=>setError(msg(e))));return()=>stop()},[refresh])
  const action=async(fn:()=>Promise<void>)=>{setError('');setBusy(true);try{await fn();await refresh()}catch(e){setError(msg(e))}finally{setBusy(false)}}
  const edit=(t:ScheduledTaskRecord)=>setForm({id:t.id,name:t.name,prompt:t.prompt,provider:t.provider,model:t.model,once:t.schedule.startsWith('@once '),date:localInput(t.schedule.slice(6)),schedule:t.schedule.startsWith('@once ')?'0 9 * * *':t.schedule})
  const save=()=>form&&action(async()=>{
    const schedule=form.once?'@once '+new Date(form.date).toISOString():form.schedule.trim()
    const opts={name:form.name.trim(),prompt:form.prompt.trim(),provider:form.provider,model:form.model,schedule,cwd:'~'}
    const r=form.id?await window.electron.cron.update(form.id,opts):await window.electron.cron.create(opts)
    if(!r.ok)throw new Error('error' in r && typeof r.error === 'string' ? r.error : 'Could not save task; check schedule and model.')
    setForm(null)
  })
  return <div className="personal-workspace">
    <div className="personal-hero"><div className="personal-kicker"><CalendarClock size={15}/> WORK ON YOUR TERMS</div><h2>Scheduled.</h2><p>Recurring research, reminders and reports using your chosen AI. Runs locally while your PC, app and selected provider are available.</p><details className="personal-timing-note"><summary>How scheduling works</summary><p>Type /schedule followed by a prompt to draft from chat. Missed recurring runs are skipped; missed one-time tasks run at next launch. Queued jobs survive restart. Interrupted or stopped one-time executions can be retried manually. Pause affects future runs; Stop ends the active run. Tasks run one at a time with public web search, no writes or shell commands. Older imported jobs stay paused. Re-save a task after changing its provider account or endpoint.</p></details><button className="personal-primary" onClick={()=>setForm({...initialTask,...defaultModel})}><Plus size={16}/> New task</button></div>
    {error&&<div role="alert" className="personal-error">{error}</div>}
    {form&&<form className="personal-card personal-form" onSubmit={e=>{e.preventDefault();void save()}}>
      <h3>{form.id?'Edit task':'Schedule a task'}</h3><label>Task name<input required value={form.name} maxLength={160} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Morning briefing"/></label>
      <label>What should the assistant do?<textarea required rows={4} value={form.prompt} onChange={e=>setForm({...form,prompt:e.target.value})} placeholder="Give me a summary of the latest local AI model releases."/></label>
      <label>When<select value={form.once?'once':'repeat'} onChange={e=>setForm({...form,once:e.target.value==='once'})}><option value="repeat">Recurring</option><option value="once">Once</option></select></label>
      {form.once?<label>Local date and time<input type="datetime-local" required value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>:<><label>Frequency<select value={repeat.kind} onChange={e=>setForm({...form,schedule:recurrenceCron(e.target.value,repeat.time,repeat.day)})}>{recurringOptions.map(([value,name])=><option key={value} value={value}>{name}</option>)}</select></label>{['daily','weekdays','weekly'].includes(repeat.kind)&&<label>Time (local)<input type="time" required value={repeat.time} onChange={e=>{if(e.target.value)setForm({...form,schedule:recurrenceCron(repeat.kind,e.target.value,repeat.day)})}}/></label>}{repeat.kind==='weekly'&&<label>Day of week<select value={repeat.day} onChange={e=>setForm({...form,schedule:recurrenceCron('weekly',repeat.time,e.target.value)})}>{weekdays.map((day,i)=><option value={String(i)} key={i}>{day}</option>)}</select></label>}{repeat.kind==='custom'&&<label>Local cron (min hour day month weekday)<input value={form.schedule} required onChange={e=>setForm({...form,schedule:e.target.value})} placeholder="0 9 * * *"/></label>}</>}
      <ProviderModelPicker value={form} label="Scheduled task model" onSelect={v=>{setForm({...form,...v});return true}} help="Model and prompt are fixed until you edit this task."/>
      <div className="personal-actions"><button type="button" onClick={()=>setForm(null)}>Cancel</button><button className="personal-primary" disabled={busy||!form.model||!form.provider||!form.name.trim()||!form.prompt.trim()}>Save task</button></div>
    </form>}
    {!tasks.length&&!form&&<div className="personal-empty"><Clock size={26}/><h3>No scheduled tasks yet</h3><p>Make your first AI-powered reminder or recurring report.</p></div>}
    {tasks.map(t=><article className="personal-card" key={t.id}>
      <div className="personal-card-head"><span className="personal-avatar"><CalendarClock size={20}/></span><div className="min-w-0 flex-1"><h3>{t.name}</h3><p>{scheduleLabel(t.schedule)}</p></div><span className="personal-badge">{t.last_status==='stopping'?'Stopping…':t.last_status==='running'?'Running':t.last_status==='queued'?'Queued':t.enabled?'Active':t.last_status==='interrupted'?'Interrupted':'Paused / completed'}</span></div>
      <p className="personal-model">{t.provider} · {t.model}</p><p className="personal-preview">{t.prompt}</p>
      <p>Last run: {when(t.last_run)} {t.last_status?'· '+t.last_status:''}</p>
      {t.next_run&&t.enabled&&<p>Next run: {when(t.next_run)}</p>}{t.schedule_error&&<p role="alert" className="personal-error">{t.schedule_error}</p>}
      {['interrupted','cancelled'].includes(t.last_status||'')&&<p>Last execution did not complete. Run now to retry, or resume an unfinished one-time schedule.</p>}
      {t.last_status==='stopping'&&<p>Stopping the model request. New runs wait until it settles.</p>}
      <div className="personal-actions flex-wrap"><button className="personal-primary" disabled={busy||['queued','running','stopping'].includes(t.last_status||'')} onClick={()=>void action(async()=>{const r=await window.electron.cron.run(t.id);if(!r.ok)throw new Error(r.error||'Could not start');setHistoryId(t.id)})}><Play size={14}/> Run now</button>{t.last_status==='running'&&t.active_run_id&&<button disabled={busy} onClick={()=>void action(async()=>{const r=await window.electron.cron.stop(t.id,t.active_run_id!);if(!r.ok)throw new Error(r.error||'Could not stop this run')})}>Stop run</button>}{t.last_status==='queued'&&<button disabled={busy} onClick={()=>void action(async()=>{const r=await window.electron.cron.cancelQueued(t.id);if(!r.ok)throw new Error(r.error||'Could not cancel queued run')})}>Cancel queued run</button>}<button disabled={busy||((t.last_status==='running'||t.last_status==='stopping')&&t.schedule.startsWith('@once ')&&!t.enabled)} onClick={()=>void action(async()=>{const r=await window.electron.cron.update(t.id,{enabled:t.enabled?0:1});if(!r.ok)throw new Error(r.error||'Could not change schedule')})}><Pause size={14}/>{t.enabled?'Pause future runs':'Resume future runs'}</button><button onClick={()=>edit(t)}><Edit3 size={14}/> Edit</button><button onClick={()=>{setHistory([]);setHistoryId(historyId===t.id?'':t.id)}}><Clock size={14}/> History</button><button disabled={busy||['running','stopping'].includes(t.last_status||'')} onClick={()=>{if(confirm!==t.id){setConfirm(t.id);return}void action(async()=>{if(!(await window.electron.cron.delete(t.id)).ok)throw new Error('Could not delete');setConfirm('');setHistoryId('')})}}><Trash2 size={14}/>{confirm===t.id?'Confirm':'Delete'}</button></div>
      {historyId===t.id&&<div className="personal-history"><h3>Run history</h3>{!history.length&&<p>No runs recorded.</p>}{history.map(r=><details key={r.id} open={r.status==='running'||r.status==='stopping'||r.status==='queued'||undefined}><summary>{when(r.started_at)} · {r.status}</summary>{r.result&&<pre>{r.result}</pre>}{r.error&&<p role="alert">{r.error}</p>}{!r.result&&!r.error&&<p>Waiting for result.</p>}</details>)}</div>}
    </article>)}
  </div>
}
