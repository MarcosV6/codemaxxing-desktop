import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Bot, CalendarClock, Check, ChevronDown, Clock, Code2, Edit3, Film,
  FolderLock, Globe2, History, Info, MessageCircle, Pause, Play, Plus, Search, ShieldCheck,
  Square, Star, Trash2, X, CircleAlert, CircleCheck, CirclePause, Loader2, Zap,
} from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { ProviderModelPicker } from '../Shared/AssistantModelPicker'
import type { AssistantProfile, MemoryRecord, ScheduledTaskRecord, ScheduledRunRecord } from '../../types/electron'
import { recurrence, recurrenceCron, schedulePreview, localInput, weekdays, recurringOptions } from './personalSchedule'
import './personal-assistants.css'
import { BackgroundRunsPane } from '../Modals/DrawerModal'
import { AssistantGlyph } from '../Shared/AssistantIdentity'
import { assistantColors as colors, assistantColorNames, assistantLogos, assistantColor, assistantIsPinned, readAssistantPreferences, writeAssistantPreferences, type AssistantLogoId, type ProfilePreferences } from '../../utils/assistantIdentity'

type Choice = {provider:string;model:string}
type AssistantDraft = Omit<AssistantProfile,'id'> & {id?:string; color?:number; icon?:AssistantLogoId}
type ViewFilter = 'all'|'upcoming'|'running'|'history'|'paused'
const blankChoice = {provider:'',model:''}
const errorText = (e:unknown) => e instanceof Error ? e.message : String(e)
const profilePresets=[
  {name:'Code partner',icon:Code2,logo:'code',color:3,description:'Review code, explain errors, and plan practical fixes.',instructions:'You are my coding partner. Explain problems clearly, ask for context when necessary, propose concrete changes, and distinguish verified behavior from guesses.'},
  {name:'Content planner',icon:Film,logo:'film',color:2,description:'Shape video ideas into stories and usable plans.',instructions:'You are my content planner. Turn rough ideas into clear hooks, outlines, and production plans. Never invent details from recordings you have not seen.'},
  {name:'Research companion',icon:Globe2,logo:'globe',color:0,description:'Explore a subject and summarize what matters.',instructions:'You are my research companion. Find trustworthy sources when using public research, separate facts from inference, and present useful conclusions with citations.'},
] as const

function useDefaultModel(): Choice {
  const active=useAppStore(s=>s.activeSession)
  const config=useAppStore(s=>s.appConfig)
  return active ? {provider:active.provider, model:active.model} : {provider:config.lastProvider||'',model:config.lastModel||''}
}
function parseDate(s:string|null|undefined): Date|null {
  if(!s)return null
  const d=new Date(s.includes('T')?s:s.replace(' ','T')+'Z')
  return Number.isNaN(d.getTime())?null:d
}
function when(s:string|null|undefined,long=false) {
  const d=parseDate(s)
  if(!d)return 'Not recorded'
  return d.toLocaleString(undefined,{month:'short',day:'numeric',...(long?{year:'numeric'}:{}),hour:'numeric',minute:'2-digit'})
}
function clockTime(d:Date) {return d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}
function Avatar({name,id,color,icon,large=false}:{name:string;id:string;color?:number;icon?:AssistantLogoId;large?:boolean}) {
  return <span className={'personal-avatar'+(large?' personal-avatar-large':'')} style={{'--avatar-color':assistantColor(color,id)} as React.CSSProperties} aria-hidden><AssistantGlyph name={name} icon={icon} size={large?34:25}/></span>
}
function ProviderState({provider,model}:{provider:string;model:string}) {
  const info=useAppStore(s=>s.providers.find(p=>p.id===provider))
  const local=provider==='lmstudio'||provider==='ollama'||provider==='basalt'
  const state=local?'Local server required':info?.authed?'Configured':'Connect provider'
  return <div className="personal-provider"><span className="personal-provider-model" title={model}>{model||'No model selected'}</span><span className="personal-provider-name">{info?.name||provider||'Provider'}<span className="personal-divider"/> <span className={'personal-connection'+(!local&&!info?.authed?' personal-connection-warning':'')}>{state}</span></span></div>
}
function WorkspaceHeader({label,title,sub,action}:{label:string;title:string;sub:string;action?:React.ReactNode}) {
  return <header className="personal-page-header"><div><div className="personal-kicker">{label}</div><h1>{title}</h1><p>{sub}</p></div>{action&&<div className="personal-header-action">{action}</div>}</header>
}
function PrivacyNote({children}:{children:React.ReactNode}) {
  return <div className="personal-notice"><ShieldCheck size={17} aria-hidden/><div>{children}</div></div>
}
function Empty({icon:Icon,title,children,action}:{icon:typeof Bot;title:string;children:React.ReactNode;action?:React.ReactNode}) {
  return <div className="personal-empty"><div className="personal-empty-icon"><Icon size={24}/></div><h3>{title}</h3><p>{children}</p>{action}</div>
}
function Field({label,help,children}:{label:string;help?:string;children:React.ReactNode}) {
  return <label className="personal-field"><span>{label}</span>{children}{help&&<small>{help}</small>}</label>
}
function FormSection({number,title,description,children}:{number:string;title:string;description:string;children:React.ReactNode}) {
  return <section className="personal-form-section"><div className="personal-section-heading"><span>{number}</span><div><h3>{title}</h3><p>{description}</p></div></div><div className="personal-fields">{children}</div></section>
}
function FormFooter({busy,valid,saveLabel,onCancel,note}:{busy:boolean;valid:boolean;saveLabel:string;onCancel:()=>void;note:string}) {
  return <footer className="personal-form-footer"><p><Info size={15}/>{note}</p><div className="personal-actions"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="submit" className="personal-primary" disabled={busy||!valid}>{busy?<Loader2 className="animate-spin" size={16}/>:<Check size={16}/>} {saveLabel}</button></div></footer>
}
function MemoryInspector({profileId}:{profileId:string}) {
  const [memories,setMemories]=useState<MemoryRecord[]|null>(null)
  const [error,setError]=useState('')
  const [confirm,setConfirm]=useState<number|null>(null)
  const load=async()=>{setError('');try{const r=await window.electron.memory.list(undefined,'assistant:'+profileId);if(!r.ok)throw new Error(r.error||'Could not load memory');setMemories((r.memories||[]).filter(m=>m.scope==='assistant:'+profileId))}catch(e){setError(errorText(e))}}
  const forget=async(id:number)=>{if(confirm!==id){setConfirm(id);return}try{if(!(await window.electron.memory.forget(id)).ok)throw new Error('Could not remove memory');setConfirm(null);await load()}catch(e){setError(errorText(e))}}
  return <details className="personal-memory-inspector" onToggle={e=>{if(e.currentTarget.open&&memories===null)void load()}}><summary><FolderLock size={16}/> Inspect isolated memory <ChevronDown size={15}/></summary>
    <p>Only this assistant's saved memories are shown. Deleted memories cannot be recalled by future turns.</p>
    {error&&<p role="alert" className="personal-error">{error}</p>}
    {memories===null&&!error&&<p>Loading…</p>}{memories?.length===0&&<p>No saved memories yet.</p>}
    {memories?.map(m=><div key={m.id} className="personal-memory-row"><div><strong>{m.key}</strong><p>{m.content}</p></div><button type="button" className="personal-quiet personal-danger" onClick={()=>void forget(m.id)}>{confirm===m.id?'Confirm remove':'Remove'}</button></div>)}
  </details>
}

export function AssistantsPane() {
  const [profiles,setProfiles]=useState<AssistantProfile[]>([])
  const [form,setForm]=useState<AssistantDraft|null>(null)
  const [preferences,setPreferences]=useState<ProfilePreferences>(readAssistantPreferences)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true)
  const [confirm,setConfirm]=useState('')
  const [search,setSearch]=useState('')
  const [pinnedOnly,setPinnedOnly]=useState(false)
  const workspaceRef=useRef<HTMLDivElement>(null)
  const nameInputRef=useRef<HTMLInputElement>(null)
  const editing=!!form
  useLayoutEffect(()=>{
    if(workspaceRef.current) workspaceRef.current.scrollTop=0
    if(editing) nameInputRef.current?.focus({preventScroll:true})
  },[editing])
  const defaultModel=useDefaultModel()
  const sessionList=useAppStore(s=>s.sessionList)
  const load=useCallback(async()=>{const r=await window.electron.assistants.list();if(!r.ok)throw new Error(r.error||'Could not load assistants');setProfiles(r.profiles||[])},[])
  useEffect(()=>{void load().catch(e=>setError(errorText(e))).finally(()=>setLoading(false));void useAppStore.getState().loadSessions()},[load])
  const savePreferences=(next:ProfilePreferences)=>{setPreferences(next);writeAssistantPreferences(next)}
  const setPreference=(id:string,patch:ProfilePreferences[string])=>savePreferences({...preferences,[id]:{...preferences[id],...patch}})
  const action=async(fn:()=>Promise<void>)=>{setError('');setBusy(true);try {await fn()} catch(e){setError(errorText(e))} finally {setBusy(false)}}
  const goToChat=async(id:string)=>{const store=useAppStore.getState();store.closeEmail();store.closeDocuments();store.closeCalendar();store.setDrawer(null);await store.loadSessions();await store.switchSession(id)}
  const open=async(id:string,fresh=false)=>action(async()=>{const r=await window.electron.assistants.open(id,fresh);if(!r.ok||!r.session)throw new Error(r.error||'Could not open assistant');await goToChat(r.session.id)})
  const newProfile=(preset?:typeof profilePresets[number])=>{setError('');setForm({name:preset?.name||'',instructions:preset?.instructions||'',color:preset?.color??1,icon:preset?.logo??'sparkles',...defaultModel})}
  const save=()=>form&&action(async()=>{const {color,icon,...value}=form;const r=await window.electron.assistants.save(value);if(!r.ok||!r.profile)throw new Error(r.error||'Could not save assistant');setPreference(r.profile.id,{color,icon:icon??'initials',...(!form.id?{pinned:true}:{})});await load();setForm(null);if(!form.id){const opened=await window.electron.assistants.open(r.profile.id,false);if(opened.ok&&opened.session)await goToChat(opened.session.id);else setError(opened.error||'Assistant saved, but could not open its conversation.')}})
  const filtered=useMemo(()=>profiles.filter(p=>(!pinnedOnly||assistantIsPinned(preferences[p.id]))&&[p.name,p.instructions,p.model,p.provider].join(' ').toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>Number(assistantIsPinned(preferences[b.id]))-Number(assistantIsPinned(preferences[a.id]))||a.name.localeCompare(b.name)),[profiles,preferences,pinnedOnly,search])
  const chatsFor=(id:string)=>sessionList.filter(s=>(s as typeof s & {assistant_id?:string}).assistant_id===id).sort((a,b)=>(parseDate(b.updated_at)?.getTime()||0)-(parseDate(a.updated_at)?.getTime()||0))
  const pinnedCount=profiles.filter(p=>assistantIsPinned(preferences[p.id])).length

  if(form)return <div ref={workspaceRef} className="personal-workspace personal-editor">
    <div className="personal-content"><button className="personal-back personal-quiet" onClick={()=>{setForm(null);setError('')}} disabled={busy}><ArrowLeft size={15}/> All assistants</button>
      <WorkspaceHeader label="ASSISTANTS / PROFILE" title={form.id?'Edit assistant':'Create an assistant'} sub="Give it a clear identity, reusable instructions and a model you choose."/>
      {error&&<p role="alert" className="personal-error">{error}</p>}
      <form className="personal-editor-form" onSubmit={e=>{e.preventDefault();void save()}}>
        <FormSection number="01" title="Identity" description="Give your assistant a recognizable name, logo and color.">
          <div className="personal-identity-edit">
            <div className="personal-identity-preview"><Avatar name={form.name||'AI'} id={form.id||form.name} color={form.color} icon={form.icon} large/><small>Preview</small></div>
            <div className="personal-identity-fields">
              <Field label="Name"><input ref={nameInputRef} required maxLength={80} value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="e.g. Rune, IT coach"/></Field>
              <div className="personal-identity-option"><span>Logo</span><div className="personal-logo-picker" role="group" aria-label="Assistant logo" style={{'--avatar-color':assistantColor(form.color,form.id||form.name)} as React.CSSProperties}>{assistantLogos.map(({id,label})=><button type="button" key={id} aria-label={label} title={label} aria-pressed={(form.icon??'initials')===id} onClick={()=>setForm({...form,icon:id})}><AssistantGlyph name={form.name||'AI'} icon={id} size={18}/></button>)}</div></div>
              <div className="personal-identity-option"><span>Color</span><div className="personal-color-picker" role="group" aria-label="Avatar color">{colors.map((color,i)=><button type="button" key={color} style={{background:color}} aria-label={assistantColorNames[i]} title={assistantColorNames[i]} aria-pressed={assistantColor(form.color,form.id||form.name)===color} onClick={()=>setForm({...form,color:i})}>{assistantColor(form.color,form.id||form.name)===color&&<Check size={14}/>}</button>)}</div></div>
            </div>
          </div>
        </FormSection>
        <FormSection number="02" title="Instructions" description="Describe what this assistant is responsible for, its voice and constraints.">
          <Field label="System instructions" help="Updates apply to future turns in this assistant's existing chats."><textarea required maxLength={32000} rows={7} value={form.instructions} onChange={e=>setForm({...form,instructions:e.target.value})} placeholder="What should this assistant know? How should it help?"/></Field>
          <small className="personal-field-count">{form.instructions.length.toLocaleString()} / 32,000 characters</small>
        </FormSection>
        <FormSection number="03" title="Model" description="Choose the provider and model used for new conversations.">
          <ProviderModelPicker value={form} onSelect={v=>{setForm({...form,...v});return true}} label="Assistant model" help="Existing conversations keep their selected model."/>
        </FormSection>
        <FormSection number="04" title="Memory & permissions" description="You stay in control of what this assistant knows and does.">
          <PrivacyNote><strong>Isolated assistant memory</strong><p>Profiles, chats and memories are stored on this computer. The selected provider receives the context needed to answer. Global memory is never included implicitly. In chat, use <code>/memory global</code> then <code>/memory share ID</code> to share one item. Tool approvals follow the conversation's permission controls.</p></PrivacyNote>
          {form.id&&<MemoryInspector key={form.id} profileId={form.id}/>}
        </FormSection>
        <FormFooter busy={busy} valid={!!(form.name.trim()&&form.instructions.trim()&&form.model&&form.provider)} saveLabel="Save assistant" onCancel={()=>setForm(null)} note="Stored locally. Model messages go to the provider you select."/>
      </form>
    </div>
  </div>

  return <div ref={workspaceRef} className="personal-workspace"><div className="personal-content">
    <WorkspaceHeader label="YOUR AI TEAM" title="Assistants" sub="Build an AI team that knows how you want to work." action={<button className="personal-primary" onClick={()=>newProfile()}><Plus size={17}/> New assistant</button>}/>
    {error&&<p role="alert" className="personal-error">{error}</p>}
    {profiles.length>0&&<section className="personal-section">
      <div className="personal-section-toolbar"><div><h2>Your assistants <span className="personal-count">{profiles.length}</span></h2><p>Continue a conversation or start fresh with the same instructions.</p></div><div className="personal-list-controls"><div className="personal-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find assistant" aria-label="Search assistants"/></div><button className={pinnedOnly?'personal-filter-active':''} aria-pressed={pinnedOnly} onClick={()=>setPinnedOnly(v=>!v)}><Star size={15}/> Pinned {pinnedCount>0&&<span>{pinnedCount}</span>}</button></div></div>
      <div className="personal-profile-grid">
        {filtered.map(p=>{const pref=preferences[p.id]||{};const pinned=assistantIsPinned(pref);const chats=chatsFor(p.id);const recent=chats[0];return <article key={p.id} className="personal-profile-card">
          <div className="personal-profile-top"><Avatar name={p.name} id={p.id} color={pref.color} icon={pref.icon}/><div><h3>{p.name}</h3><span className="personal-micro"><FolderLock size={12}/> Isolated memory</span></div><button className={'personal-icon-button'+(pinned?' personal-pinned':'')} aria-label={(pinned?'Unpin ':'Pin ')+p.name} title={pinned?'Unpin assistant':'Pin assistant'} aria-pressed={pinned} onClick={()=>setPreference(p.id,{pinned:!pinned})}><Star size={17} fill={pinned?'currentColor':'none'}/></button></div>
          <p className="personal-profile-purpose">{p.instructions}</p>
          <ProviderState provider={p.provider} model={p.model}/>
          <div className="personal-recent-chat">{recent?<><div><History size={14}/><span>Recent conversation</span></div><button className="personal-quiet" title={recent.title||p.name} disabled={busy} onClick={()=>void action(()=>goToChat(recent.id))}>{recent.title||p.name}<ArrowRight size={14}/></button><small>{when(recent.updated_at)} · {chats.length} {chats.length===1?'chat':'chats'}</small></>:<><div><MessageCircle size={14}/> No conversations yet</div><small>Start one to get to know this assistant.</small></>}</div>
          <div className="personal-card-actions"><button className="personal-primary" disabled={busy} onClick={()=>void open(p.id)}><MessageCircle size={15}/> Open chat</button><button disabled={busy} onClick={()=>void open(p.id,true)}><Plus size={15}/> New chat</button><button className="personal-icon-button" aria-label={'Edit '+p.name} title="Edit assistant" disabled={busy} onClick={()=>{setError('');setForm({...p,color:pref.color,icon:pref.icon??'initials'})}}><Edit3 size={16}/></button><button className="personal-icon-button personal-danger" aria-label={'Delete '+p.name} title="Delete assistant" disabled={busy} onClick={()=>setConfirm(p.id)}><Trash2 size={15}/></button></div>
          {confirm===p.id&&<div className="personal-inline-confirm"><strong>Delete {p.name}?</strong><p>Existing conversations are kept.</p><div className="personal-actions"><button onClick={()=>setConfirm('')}>Cancel</button><button className="personal-danger" disabled={busy} onClick={()=>void action(async()=>{if(!(await window.electron.assistants.delete(p.id)).ok)throw new Error('Delete failed');const next={...preferences};delete next[p.id];savePreferences(next);setConfirm('');await load()})}>Confirm delete</button></div></div>}
        </article>})}
      </div>
      {!filtered.length&&<Empty icon={Search} title="No matching assistants" action={<button onClick={()=>{setSearch('');setPinnedOnly(false)}}>Clear filters</button>}>Try another search or show all assistants.</Empty>}
    </section>}
    {loading?<div className="personal-loading"><Loader2 size={17} className="animate-spin"/> Loading your assistants…</div>:profiles.length===0?<div className="personal-empty-launch"><span className="personal-launch-icon"><Bot size={32}/></span><div><span className="personal-kicker">MAKE IT PERSONAL</span><h2>One assistant, a whole new way to work.</h2><p>Create your first assistant, or start with a preset below. Every profile retains its own instructions and memory across conversations.</p></div><button className="personal-primary" onClick={()=>newProfile()}><Plus size={16}/> Create assistant</button></div>:null}
    <section className="personal-section personal-templates"><div className="personal-section-toolbar"><div><h2>Start with a template</h2><p>Customize any of these before saving.</p></div></div>
      <div className="personal-template-grid">{profilePresets.map(p=><button key={p.name} className="personal-template-card" onClick={()=>newProfile(p)}><span className="personal-template-icon" style={{color:colors[p.color],background:'color-mix(in srgb,'+colors[p.color]+' 15%, transparent)'}}><p.icon size={19}/></span><span><strong>{p.name}</strong><small>{p.description}</small></span><ArrowRight size={16}/></button>)}</div>
    </section>
    <PrivacyNote><strong>Local profiles. Isolated memory.</strong><p>Global memory is only shared when you choose an item in chat. Prompts and their context go to the selected model provider, which may be local or cloud-hosted.</p></PrivacyNote>
  </div></div>
}

function scheduleLabel(value:string){
  if(value.startsWith('@once '))return 'Once · '+when(value.slice(6))
  const r=recurrence(value)
  if(r.kind==='custom')return 'Custom · '+value
  const [hour,minute]=r.time.split(':').map(Number)
  const t=clockTime(new Date(2026,0,1,hour,minute))
  return r.kind==='daily'?`Daily at ${t}`:r.kind==='weekdays'?`Weekdays at ${t}`:r.kind==='weekly'?`${weekdays[Number(r.day)]}s at ${t}`:r.kind==='hourly'?'Hourly':'Every 15 minutes'
}
const initialTask= {name:'',prompt:'',schedule:'0 9 * * *',date:'',once:false,...blankChoice}
type TaskDraft=typeof initialTask & {id?:string}
const zone=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g,' ')}catch{return 'Device local time'}}
const runningState=(s:string|null|undefined)=>['queued','running','stopping'].includes(s||'')
const failedState=(s:string|null|undefined)=>['error','interrupted','cancelled'].includes(s||'')
const statusLabel=(s:string|null|undefined)=>s==='ok'?'Completed':s==='error'?'Failed':s==='interrupted'?'Interrupted':s==='cancelled'?'Stopped':s==='running'?'Running':s==='stopping'?'Stopping':s==='queued'?'Queued':s==='imported-paused'?'Imported · paused':'Not run yet'
function Status({status}:{status:string|null|undefined}) {
  const Icon=status==='ok'?CircleCheck:status==='error'||status==='interrupted'?CircleAlert:status==='cancelled'?Square:status==='running'||status==='stopping'?Loader2:status==='queued'?Clock:status==='imported-paused'?CirclePause:Clock
  const tone=status==='ok'?'success':status==='error'||status==='interrupted'?'error':runningState(status)?'accent':'muted'
  return <span className={'personal-status personal-status-'+tone}><Icon size={13} className={status==='running'||status==='stopping'?'animate-spin':''}/>{statusLabel(status)}</span>
}

export function ScheduledHub({background}: {background:boolean}) {
  const setDrawer=useAppStore(s=>s.setDrawer)
  return <div className="personal-hub">
    <nav className="personal-hub-tabs" aria-label="Scheduled workspace views">
      <button aria-pressed={!background} onClick={()=>setDrawer('cron')}><CalendarClock size={16}/> Scheduled tasks</button>
      <button aria-pressed={background} onClick={()=>setDrawer('bg-agents')}><Zap size={16}/> Background runs</button>
    </nav>
    <div className="personal-hub-panel" hidden={background}><ScheduledPane/></div>
    <div className="personal-hub-panel" hidden={!background}>
      <div className="personal-workspace"><div className="personal-content">
        <WorkspaceHeader label="WORK ON YOUR TERMS" title="Background runs" sub="Launch read-only project tasks and review their results. No file changes or shell commands."/>
        <BackgroundRunsPane/>
      </div></div>
    </div>
  </div>
}

export function ScheduledPane() {
  const tasks=useAppStore(s=>s.cronTasks)
  const load=useAppStore(s=>s.loadCronTasks)
  const defaultModel=useDefaultModel()
  const draft=useAppStore(s=>s.scheduleDraft)
  const {provider:draftProvider,model:draftModel}=defaultModel
  const [form,setForm]=useState<TaskDraft|null>(null)
  useEffect(()=>{if(draft){setForm({...initialTask,provider:draftProvider,model:draftModel,prompt:draft});useAppStore.setState({scheduleDraft:null})}},[draft,draftProvider,draftModel])
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState('')
  const [filter,setFilter]=useState<ViewFilter>('all')
  const [search,setSearch]=useState('')
  const [historyId,setHistoryId]=useState('')
  const [history,setHistory]=useState<Record<string,ScheduledRunRecord[]>>({})
  const refresh=useCallback(async()=>{
    await load()
    if(historyId){const r=await window.electron.cron.history(historyId);if(!r.ok)throw new Error('Could not load run history.');setHistory(prev=>({...prev,[historyId]:r.runs||[]}))}
  },[load,historyId])
  useEffect(()=>{void refresh().catch(e=>setError(errorText(e)));const stop=window.electron.cron.onFired(()=>void refresh().catch(e=>setError(errorText(e))));return()=>stop()},[refresh])
  // History and queued state can change while another profile instance owns
  // the scheduler; reconcile from IPC while this page is visible.
  useEffect(()=>{const timer=setInterval(()=>void refresh().catch(e=>setError(errorText(e))),15000);return()=>clearInterval(timer)},[refresh])
  const action=async(fn:()=>Promise<void>)=>{setError('');setBusy(true);try{await fn();await refresh()}catch(e){setError(errorText(e))}finally{setBusy(false)}}
  const edit=(t:ScheduledTaskRecord)=>{setError('');setForm({id:t.id,name:t.name,prompt:t.prompt,provider:t.provider,model:t.model,once:t.schedule.startsWith('@once '),date:t.schedule.startsWith('@once ')?localInput(t.schedule.slice(6)):'',schedule:t.schedule.startsWith('@once ')?'0 9 * * *':t.schedule})}
  const create=()=>{setError('');setForm({...initialTask,...defaultModel})}
  const save=()=>form&&action(async()=>{
    const schedule=form.once?'@once '+new Date(form.date).toISOString():form.schedule.trim()
    const opts={name:form.name.trim(),prompt:form.prompt.trim(),provider:form.provider,model:form.model,schedule,cwd:'~'}
    const r=form.id?await window.electron.cron.update(form.id,opts):await window.electron.cron.create(opts)
    if(!r.ok)throw new Error('error' in r&&typeof r.error==='string'?r.error:'Could not save task; check schedule and model.')
    setForm(null);setFilter('all')
  })
  const active=tasks.filter(t=>runningState(t.last_status))
  const upcoming=tasks.filter(t=>t.enabled&&!runningState(t.last_status))
  const withHistory=tasks.filter(t=>t.last_run||t.last_status==='interrupted'||t.last_status==='cancelled')
  const nextUp=upcoming.filter(t=>t.next_run&&parseDate(t.next_run)).sort((a,b)=>(parseDate(a.next_run)?.getTime()||Infinity)-(parseDate(b.next_run)?.getTime()||Infinity))[0]
  const filtered=useMemo(()=>tasks.filter(t=>(filter==='all'||(filter==='upcoming'&&t.enabled&&!runningState(t.last_status))||(filter==='running'&&runningState(t.last_status))||(filter==='history'&&!!t.last_run)||(filter==='paused'&&!t.enabled&&!runningState(t.last_status)))&&[t.name,t.prompt,t.provider,t.model].join(' ').toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>filter==='history'?(parseDate(b.last_run)?.getTime()||0)-(parseDate(a.last_run)?.getTime()||0):Number(runningState(b.last_status))-Number(runningState(a.last_status))||(parseDate(a.next_run)?.getTime()||Infinity)-(parseDate(b.next_run)?.getTime()||Infinity)||a.name.localeCompare(b.name)),[tasks,filter,search])
  const viewHistory=(id:string)=>setHistoryId(historyId===id?'':id)
  const chooseFilter=(value:ViewFilter)=>{
    setFilter(value)
    if(value==='history'&&!historyId){
      const recent=[...withHistory].sort((a,b)=>(parseDate(b.last_run)?.getTime()||0)-(parseDate(a.last_run)?.getTime()||0))[0]
      if(recent)setHistoryId(recent.id)
    }
  }
  const runTask=(id:string)=>action(async()=>{const r=await window.electron.cron.run(id);if(!r.ok)throw new Error(r.error||'Could not start');setHistoryId(id)})
  const stopTask=(task:ScheduledTaskRecord)=>action(async()=>{const r=await window.electron.cron.stop(task.id,task.active_run_id!);if(!r.ok)throw new Error(r.error||'Could not stop this run');setHistoryId(task.id)})
  const toggleFuture=(task:ScheduledTaskRecord)=>action(async()=>{const r=await window.electron.cron.update(task.id,{enabled:task.enabled?0:1});if(!r.ok)throw new Error(r.error||'Could not change schedule')})
  const cancelQueued=(id:string)=>action(async()=>{const r=await window.electron.cron.cancelQueued(id);if(!r.ok)throw new Error(r.error||'Could not cancel queued run');setHistoryId(id)})
  const repeat=recurrence(form?.schedule||'0 9 * * *')
  const preview=form?schedulePreview(form):[]
  const original=tasks.find(t=>t.id===form?.id)
  const unchangedOneTime=!!(form?.once&&original?.schedule.startsWith('@once ')&&localInput(original.schedule.slice(6))===form.date)
  if(form)return <div className="personal-workspace personal-editor"><div className="personal-content">
    <button className="personal-back personal-quiet" disabled={busy} onClick={()=>{setForm(null);setError('')}}><ArrowLeft size={15}/> All scheduled tasks</button>
    <WorkspaceHeader label="SCHEDULED / TASK" title={form.id?'Edit scheduled task':'Schedule a task'} sub="Set the prompt, local time and model. Review the run plan before saving."/>
    {error&&<p role="alert" className="personal-error">{error}</p>}
    <form className="personal-editor-form" onSubmit={e=>{e.preventDefault();void save()}}>
      <FormSection number="01" title="What should run?" description="Describe the work and the result you want to receive.">
        <Field label="Task name"><input autoFocus required value={form.name} maxLength={160} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Morning briefing"/></Field>
        <Field label="Prompt"><textarea required rows={5} value={form.prompt} onChange={e=>setForm({...form,prompt:e.target.value})} placeholder="Give me a summary of the latest local AI model releases."/></Field>
      </FormSection>
      <FormSection number="02" title="When should it run?" description={'All times are local to this device · '+zone()+'.'}>
        <div className="personal-field-grid"><Field label="When"><select value={form.once?'once':'repeat'} onChange={e=>setForm({...form,once:e.target.value==='once'})}><option value="repeat">Recurring</option><option value="once">Once</option></select></Field>
          {form.once?<Field label="Local date and time"><input type="datetime-local" required value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></Field>:<Field label="Frequency"><select value={repeat.kind} onChange={e=>setForm({...form,schedule:recurrenceCron(e.target.value,repeat.time,repeat.day)})}>{recurringOptions.map(([value,name])=><option key={value} value={value}>{name}</option>)}</select></Field>}
          {!form.once&&['daily','weekdays','weekly'].includes(repeat.kind)&&<Field label="Time (local)"><input type="time" required value={repeat.time} onChange={e=>{if(e.target.value)setForm({...form,schedule:recurrenceCron(repeat.kind,e.target.value,repeat.day)})}}/></Field>}
          {!form.once&&repeat.kind==='weekly'&&<Field label="Day of week"><select value={repeat.day} onChange={e=>setForm({...form,schedule:recurrenceCron('weekly',repeat.time,e.target.value)})}>{weekdays.map((day,i)=><option value={String(i)} key={i}>{day}</option>)}</select></Field>}
          {!form.once&&repeat.kind==='custom'&&<Field label="Local cron (min hour day month weekday)" help="The scheduler validates custom expressions on save."><input value={form.schedule} required onChange={e=>setForm({...form,schedule:e.target.value})} placeholder="0 9 * * *"/></Field>}
        </div>
        <div className="personal-occurrences"><div><CalendarClock size={17}/><strong>Proposed next {form.once?'run':'runs'}</strong><span>{zone()}</span></div>{preview.length>0?<ol>{preview.map((date,i)=><li key={date.toISOString()}><span>{i+1}</span><strong>{date.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}</strong><span>{clockTime(date)}</span></li>)}</ol>:<p>{!form.once&&repeat.kind==='custom'?'Exact next run will be calculated by the scheduler after validation.':unchangedOneTime?'The original one-time date has passed. Save other changes, or choose a new time.':form.once&&form.date?'Choose a valid future local time.':'Choose a date and time to preview the run.'}</p>}</div>
      </FormSection>
      <FormSection number="03" title="Model & availability" description="The configured account and endpoint are tied to this scheduled task.">
        <ProviderModelPicker value={form} label="Scheduled task model" onSelect={v=>{setForm({...form,...v});return true}} help="Re-save the task after changing its provider account or endpoint."/>
        <PrivacyNote><strong>Unattended, read-only work</strong><p>Public web search and reasoning are allowed. No file changes, shell commands or external actions. Your PC, app and model provider must be available when it runs.</p></PrivacyNote>
      </FormSection>
      <FormFooter busy={busy} valid={!!(form.model&&form.provider&&form.name.trim()&&form.prompt.trim()&&(form.once?(preview.length||unchangedOneTime):form.schedule.trim()))} saveLabel="Save task" onCancel={()=>setForm(null)} note="Requires this PC, app and selected model to be available."/>
    </form>
  </div></div>

  return <div className="personal-workspace"><div className="personal-content">
    <WorkspaceHeader label="WORK ON YOUR TERMS" title="Scheduled" sub="Set recurring briefings, reminders and research. Review each run in one place." action={<button className="personal-primary" onClick={create}><Plus size={17}/> New task</button>}/>
    {error&&<p role="alert" className="personal-error">{error}</p>}
    <div className="personal-schedule-overview">
      <button className="personal-metric" onClick={()=>chooseFilter('upcoming')}><span className="personal-metric-icon"><CalendarClock size={18}/></span><div><span>Upcoming</span><strong>{upcoming.length}</strong><small>{nextUp?when(nextUp.next_run):upcoming.length?'Waiting for next run data':'No active future tasks'}</small></div><ArrowRight size={15}/></button>
      <button className="personal-metric" onClick={()=>chooseFilter('running')}><span className="personal-metric-icon"><Zap size={18}/></span><div><span>In progress</span><strong>{active.length}</strong><small>{active.length?'Queued, running or stopping':'No active execution'}</small></div><ArrowRight size={15}/></button>
      <button className="personal-metric" onClick={()=>chooseFilter('history')}><span className="personal-metric-icon"><History size={18}/></span><div><span>Run history</span><strong>{withHistory.length}</strong><small>Tasks with recorded runs</small></div><ArrowRight size={15}/></button>
    </div>
    <section className="personal-section">
      <div className="personal-schedule-toolbar"><div className="personal-tabs" aria-label="Filter scheduled tasks">{([['all','All tasks'],['upcoming','Upcoming'],['running','Running'],['history','History'],['paused','Paused']] as const).map(([value,label])=><button key={value} aria-pressed={filter===value} className={filter===value?'personal-tab-active':''} onClick={()=>chooseFilter(value)}>{label}</button>)}</div><div className="personal-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search scheduled tasks" placeholder="Find a task"/></div></div>
      {nextUp&&filter==='all'&&!search&&<div className="personal-next-strip"><CalendarClock size={16}/><strong>Next up</strong><span>{nextUp.name}</span><time>{when(nextUp.next_run,true)} · {zone()}</time></div>}
      {filtered.length===0&&<Empty icon={CalendarClock} title={tasks.length===0?'Put your first task on the schedule':'Nothing in this view'} action={<button className={tasks.length?'':'personal-primary'} onClick={()=>tasks.length?(setFilter('all'),setSearch('')):create()}>{tasks.length?'Show all tasks':<><Plus size={16}/> New task</>}</button>}>{tasks.length?'Try a different filter or clear your search.':'Create a daily briefing, a weekly review or a one-time reminder. Work runs while this device and your chosen model are available.'}</Empty>}
      <div className="personal-task-list">{filtered.map(t=>{
        const running=t.last_status==='running',stopping=t.last_status==='stopping',queued=t.last_status==='queued',isActive=runningState(t.last_status)
        const runs=history[t.id]
        return <article className={'personal-task-card'+(isActive?' personal-task-active':'')} key={t.id}>
          <div className="personal-task-head"><span className="personal-task-icon"><CalendarClock size={20}/></span><div><div className="personal-task-title"><h3>{t.name}</h3><Status status={t.last_status}/></div><p>{scheduleLabel(t.schedule)}<span className="personal-divider"/> {t.enabled?'Future runs enabled':t.schedule.startsWith('@once ')&&t.last_status==='ok'?'One-time task complete':'Future runs paused'}</p></div></div>
          <div className="personal-task-body"><div className="personal-task-main"><p className="personal-task-prompt">{t.prompt}</p><ProviderState provider={t.provider} model={t.model}/></div><div className="personal-task-timing"><div><span>Next run</span><strong>{t.enabled&&t.next_run?when(t.next_run,true):t.enabled?'Not yet reported':'Not scheduled'}</strong></div><div><span>Last run</span><strong>{when(t.last_run,true)}</strong></div></div></div>
          {t.schedule_error&&<p role="alert" className="personal-error">{t.schedule_error}</p>}
          {failedState(t.last_status)&&!isActive&&<div className="personal-run-note"><CircleAlert size={15}/><span>The last execution did not complete. Review its history and retry when the model is available.</span></div>}
          {stopping&&<div role="status" className="personal-run-note"><Loader2 size={15} className="animate-spin"/><span>Stopping the model request. New runs wait until it settles.</span></div>}
          <div className="personal-task-actions"><div className="personal-actions">
            {running&&t.active_run_id?<button className="personal-stop" disabled={busy} onClick={()=>void stopTask(t)}><Square size={14} fill="currentColor"/> Stop run</button>:queued?<button className="personal-stop" disabled={busy} onClick={()=>void cancelQueued(t.id)}><X size={15}/> Cancel queued run</button>:stopping?<button disabled><Loader2 size={14} className="animate-spin"/> Stopping…</button>:<button className="personal-primary" disabled={busy} onClick={()=>void runTask(t.id)}><Play size={15}/> {failedState(t.last_status)?'Retry / Run now':'Run now'}</button>}
            <button disabled={busy||((running||stopping)&&t.schedule.startsWith('@once ')&&!t.enabled)} onClick={()=>void toggleFuture(t)}>{t.enabled?<Pause size={15}/>:<Play size={15}/>} {t.enabled?'Pause future runs':'Resume future runs'}</button>
          </div><div className="personal-actions"><button className="personal-quiet" onClick={()=>viewHistory(t.id)} aria-expanded={historyId===t.id}><History size={15}/> History <ChevronDown size={14} className={historyId===t.id?'rotate-180':''}/></button><button className="personal-icon-button" aria-label={'Edit '+t.name} title="Edit task" disabled={busy} onClick={()=>edit(t)}><Edit3 size={16}/></button><button className="personal-icon-button personal-danger" aria-label={'Delete '+t.name} title="Delete task" disabled={busy||running||stopping} onClick={()=>setConfirm(t.id)}><Trash2 size={16}/></button></div></div>
          {confirm===t.id&&<div className="personal-inline-confirm"><strong>Delete {t.name}?</strong><p>This removes its schedule and run history.</p><div className="personal-actions"><button onClick={()=>setConfirm('')}>Cancel</button><button className="personal-danger" disabled={busy} onClick={()=>void action(async()=>{if(!(await window.electron.cron.delete(t.id)).ok)throw new Error('Could not delete');setConfirm('');setHistoryId('')})}>Confirm delete</button></div></div>}
          {historyId===t.id&&<div className="personal-history"><div className="personal-history-heading"><h3>Run history</h3><span>{runs?.length||0} recorded</span></div>{!runs?<p>Loading runs…</p>:runs.length===0?<p>No runs recorded.</p>:runs.map((r,i)=><details key={r.id} open={i===0||runningState(r.status)||undefined}><summary><Status status={r.status}/><span>{when(r.started_at,true)}</span><ChevronDown size={15}/></summary>{r.result&&<pre>{r.result}</pre>}{r.error&&<p role="alert" className={r.status==='error'?'personal-result-error':''}>{r.error}</p>}{!r.result&&!r.error&&<p>{runningState(r.status)?'Waiting for result.':'No report was returned.'}</p>}</details>)}</div>}
        </article>})}</div>
    </section>
    <div className="personal-notice personal-schedule-note"><Info size={17}/><div><strong>Local time: {zone()}</strong><p>Tasks run one at a time while your PC, app and selected model provider are available. Unattended work uses public web search and reasoning only.</p><details><summary>How scheduling works</summary><p>Ask a local-model chat or assistant to create a reminder, or type <code>/schedule</code> followed by a prompt to open a manual draft. Chat-created tasks are paused by default and require your approval. Missed recurring runs are skipped; missed one-time tasks run at next launch. Queued jobs survive a restart. Pause affects future executions; Stop ends the active run. Interrupted or stopped one-time executions can be retried manually. Older imported jobs stay paused. Re-save a task after changing its provider account or endpoint.</p></details></div></div>
  </div></div>
}
