import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useAppStore } from '../../store/appStore'
import { WorkspaceAssistant } from './WorkspaceAssistant'
import { GoogleConnectCard } from './GoogleConnectCard'
import { ArrowLeft, Loader2, RefreshCw, Settings as Cog, MapPin, CalendarDays, ChevronLeft, ChevronRight, Plus, Clock, X, CheckCircle2 } from 'lucide-react'

import { addDays, dayStart, eventsOnDay, localInput, navigateDate, sameDay, visibleRange, type CalendarEvent, type CalendarMode } from './calendarGrid'
import './productivity-studio.css'
type Ev = CalendarEvent
interface Account { url: string; username: string; passwordSet: boolean; authType?: 'google'|'caldav' }

const dayLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const timeLabel = (ms: number) => (ms ? new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '')

/**
 * Calendar as a full-page workspace: an agenda of upcoming events (or CalDAV
 * setup), the agent assistant docked on the right. The loaded events are
 * reported to main so calendar_list sees them; calendar_add creates events and
 * the agenda re-syncs on calendar:changed.
 */
export function CalendarView({ onNewSession }: { onNewSession: () => void }) {
  const close = useAppStore((s) => s.closeCalendar)

  const [account, setAccount] = useState<Account | null>(null)
  const [view, setView] = useState<'list' | 'setup'>('list')
  const [events, setEvents] = useState<Ev[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ url: '', username: '', password: '' })
  const [saving, setSaving] = useState(false)
  const accountGeneration = useRef(0)
  const requestId=useRef(0)
  const savingLock=useRef(false)
  const [mode,setMode]=useState<CalendarMode>('month')
  const [anchor,setAnchor]=useState(()=>dayStart(new Date()))
  const [selectedDay,setSelectedDay]=useState(()=>dayStart(new Date()))
  const [accountLoading,setAccountLoading]=useState(true)
  const [detail,setDetail]=useState<Ev|null>(null)
  const [creating,setCreating]=useState(false)
  const [newEvent,setNewEvent]=useState({summary:'',start:'',end:'',location:''})
  const [posting,setPosting]=useState(false)
  const [notice,setNotice]=useState('')
  const range=useMemo(()=>visibleRange(anchor,mode),[anchor,mode])
  const selectedEvents=useMemo(()=>eventsOnDay(events,selectedDay),[events,selectedDay])
  const rangeRef=useRef(range)
  useEffect(()=>{rangeRef.current=range},[range])

  const loadEvents = useCallback(async () => {
    const generation=accountGeneration.current, request=++requestId.current
    setLoading(true);setErr(null)
    const {start,end}=rangeRef.current
    try {
      const r=await window.electron.calendar.events({start:start.getTime(),end:end.getTime()})
      if(generation!==accountGeneration.current||request!==requestId.current)return
      if(r.ok){setEvents(r.events||[]);window.electron.calendar.setEvents((r.events||[]).map(e=>({summary:e.summary,start:e.start,end:e.end,location:e.location})))}
      else setErr(r.error||'Failed to load events')
    } catch {if(generation===accountGeneration.current&&request===requestId.current)setErr('Could not sync your calendar. Try refreshing.')}
    finally {if(generation===accountGeneration.current&&request===requestId.current)setLoading(false)}
  },[])

  useEffect(() => {
    const reloadAccount=async()=>{
      const generation=++accountGeneration.current
      ++requestId.current;setAccountLoading(true);setErr(null);setEvents([]);setAccount(null);setView('setup');setLoading(false);setDetail(null);setCreating(false);setNotice('')
      window.electron.calendar.setEvents([])
      try {
        const r=await window.electron.calendar.getAccount()
        if(generation!==accountGeneration.current)return
        const acct=r.ok?r.account:null
        setAccount(acct)
        if(acct){setF(p=>({...p,url:acct.url,username:acct.username,password:''}));setView('list')}
      }catch{if(generation===accountGeneration.current)setErr('Could not check your calendar connection.')}
      finally{if(generation===accountGeneration.current)setAccountLoading(false)}
    }
    void reloadAccount()
    const unsubscribe=window.electron.google.onChanged(()=>void reloadAccount())
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return()=>{++accountGeneration.current;++requestId.current;unsubscribe();window.electron.calendar.setEvents([])}
  },[])
  useEffect(()=>{
    if(!account||view!=='list')return
    setEvents([]);setDetail(null);window.electron.calendar.setEvents([]);void loadEvents()
    // Invalidate the most recent request when the visible range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return()=>{++requestId.current}
  },[account,view,range,loadEvents])
  useEffect(()=>window.electron.calendar.onChanged(()=>{if(account&&view==='list')void loadEvents()}),[account,view,loadEvents])
  const save=async()=>{
    setSaving(true)
    try{const saved=await window.electron.calendar.saveAccount(f);if(!saved.ok){setErr('error' in saved&&typeof saved.error==='string'?saved.error:'Could not connect calendar');return}const r=await window.electron.calendar.getAccount();setAccount(r.ok?r.account:null);setView('list')}
    catch{setErr('Could not save your calendar account.')}finally{setSaving(false)}
  }
  const move=(direction:number)=>{const d=navigateDate(anchor,mode,direction);setAnchor(d);setSelectedDay(d);setDetail(null)}
  const today=()=>{const d=dayStart(new Date());setAnchor(d);setSelectedDay(d);setDetail(null)}
  const chooseMode=(next:CalendarMode)=>{setMode(next);setAnchor(selectedDay);setDetail(null)}
  const create=(date:Date)=>{
    const start=new Date(date.getFullYear(),date.getMonth(),date.getDate(),9), end=new Date(start.getTime()+3600000)
    setNewEvent({summary:'',start:localInput(start),end:localInput(end),location:''});setCreating(true);setDetail(null);setErr(null)
  }
  const saveEvent=async()=>{
    const start=new Date(newEvent.start).getTime(),end=new Date(newEvent.end).getTime()
    if(!account||savingLock.current||!newEvent.summary.trim()||!Number.isFinite(start)||!Number.isFinite(end)||end<=start){setErr('Give the event a title and an end time after its start.');return}
    const generation=accountGeneration.current
    savingLock.current=true;setPosting(true);setErr(null)
    try{
      const r=await window.electron.calendar.add({summary:newEvent.summary.trim(),start,end,location:newEvent.location.trim(),expectedAccount:account.username})
      if(generation!==accountGeneration.current)return
      if(r.ok){setCreating(false);setNotice('Event added to your calendar.');const d=dayStart(new Date(start));setAnchor(d);setSelectedDay(d);void loadEvents()}
      else setErr(r.error||'Event could not be created. Check your calendar before retrying.')
    }catch{if(generation===accountGeneration.current)setErr('Event creation could not be confirmed. Refresh before retrying.')}
    finally{savingLock.current=false;setPosting(false)}
  }

  const field = (label: string, value: string, onChange: (v: string) => void, type = 'text', placeholder = '') => (
    <label className="flex flex-col gap-1 text-[11.5px]" style={{ color: 'var(--theme-muted)' }}>
      {label}
      <input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="bg-transparent outline-none text-[12.5px] rounded-lg px-2.5 py-2" style={{ color: 'var(--theme-text)', backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }} />
    </label>
  )

  const monthLabel=anchor.toLocaleDateString(undefined,{month:'long',year:'numeric'})
  const eventTime=(e:Ev)=>e.allDay?'All day':timeLabel(e.start)
  const dateRangeLabel=mode==='month'?monthLabel:range.start.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' – '+addDays(range.end,-1).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})
  const eventRow=(ev:Ev,i:number)=><button key={i} className="calendar-event-row" onClick={()=>{setDetail(ev);setCreating(false)}}><i/><span className="min-w-0 flex-1"><strong>{ev.summary}</strong><small>{ev.allDay?'All day':eventTime(ev)+(ev.end>ev.start?' – '+timeLabel(ev.end):'')}{ev.location?' · '+ev.location:''}</small></span><ChevronRight size={14}/></button>

  return (
    <div className="workspace-studio productivity-studio flex-1 flex overflow-hidden">
      <div className="studio-content flex-1 flex flex-col min-w-0">
        <div className="productivity-bar"><div className="flex-1 min-w-0"><div className="productivity-kicker"><CalendarDays size={14}/> Workspace / Calendar</div><h2>Calendar</h2></div>{account&&view==='list'&&<><button onClick={()=>create(selectedDay)} className="productivity-primary"><Plus size={16}/> New event</button><button onClick={()=>void loadEvents()} className="productivity-icon" title="Refresh calendar" aria-label="Refresh calendar" disabled={loading}><RefreshCw size={16} className={loading?'animate-spin':''}/></button></>}{account&&<button onClick={()=>setView('setup')} className="productivity-icon" title="Calendar account" aria-label="Calendar account"><Cog size={16}/></button>}<button onClick={close} className="productivity-icon" title="Exit Calendar" aria-label="Exit Calendar"><ArrowLeft size={16}/></button></div>
        {err&&<div role="alert" className="productivity-alert">{err}<button onClick={()=>setErr(null)} aria-label="Dismiss error"><X size={14}/></button></div>}
        {notice&&<div role="status" className="productivity-notice"><CheckCircle2 size={15}/>{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss notification"><X size={14}/></button></div>}
        {accountLoading?<div className="productivity-empty flex-1"><Loader2 size={22} className="animate-spin"/><p>Checking your connection…</p></div>: view === 'setup' ? (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-[460px] mx-auto space-y-3">
              {/* The easy path: one Google sign-in connects calendar AND email. */}
              <GoogleConnectCard onConnected={() => {}} />
              <details className="rounded-xl p-3 space-y-3" style={{border:'1px solid var(--theme-border)'}}><summary className="cursor-pointer text-[12px]" style={{color:'var(--theme-muted)'}}>Advanced: connect a CalDAV server manually</summary>
              <div className="text-[12.5px] mb-1" style={{ color: 'var(--theme-muted)' }}>Pick a provider or enter any CalDAV URL (Radicale, Nextcloud…). Apple/Fastmail need an app password, links below.</div>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { name: 'iCloud', url: 'https://caldav.icloud.com/', help: 'https://appleid.apple.com/account/manage', label: 'Create an Apple app-specific password' },
                  { name: 'Fastmail', url: 'https://caldav.fastmail.com/dav/', help: 'https://app.fastmail.com/settings/security/devicekeys', label: 'Create a Fastmail app password' },
                ] as const).map((p) => {
                  const active = f.url === p.url
                  return (
                    <button
                      key={p.name}
                      onClick={() => setF({ ...f, url: p.url })}
                      className="px-2 py-2 rounded-lg text-[12px] font-medium transition-colors"
                      style={{
                        border: active ? '1px solid var(--theme-primary)' : '1px solid var(--theme-border)',
                        backgroundColor: active ? 'color-mix(in srgb, var(--theme-primary) 10%, transparent)' : 'transparent',
                        color: active ? 'var(--theme-primary)' : 'var(--theme-text)',
                      }}
                    >
                      {p.name}
                    </button>
                  )
                })}
              </div>
              {(() => {
                const preset = [
                  { url: 'https://caldav.icloud.com/', help: 'https://appleid.apple.com/account/manage', label: 'iCloud needs an app-specific password — create one here' },
                  { url: 'https://caldav.fastmail.com/dav/', help: 'https://app.fastmail.com/settings/security/devicekeys', label: 'Fastmail needs an app password — create one here' },
                ].find((p) => p.url === f.url)
                return preset ? (
                  <a href={preset.help} target="_blank" rel="noreferrer" className="block text-[11.5px] underline underline-offset-2" style={{ color: 'var(--theme-primary)' }}>
                    {preset.label} ↗
                  </a>
                ) : null
              })()}
              {field('CalDAV URL', f.url, (v) => setF({ ...f, url: v }), 'text', 'https://caldav.example.com/')}
              {field('Username', f.username, (v) => setF({ ...f, username: v }), 'text', 'you@example.com')}
              {field(account?.passwordSet ? 'Password (leave blank to keep current)' : 'Password / app password', f.password, (v) => setF({ ...f, password: v }), 'password', '••••••••')}
              <div className="flex items-center gap-2 pt-1">
                <button onClick={save} disabled={saving || !f.url || !f.username} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium disabled:opacity-40" style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}>{saving ? <Loader2 size={13} className="animate-spin" /> : null} Save &amp; sync</button>
                {account && <button onClick={() => setView('list')} className="px-3 py-2 rounded-lg text-[12px]" style={{ color: 'var(--theme-muted)', border: '1px solid var(--theme-border)' }}>Cancel</button>}
              </div>
              </details>

            </div>
          </div>
        ) : (
          <div className="calendar-workspace">
            <div className="calendar-toolbar">
              <div className="calendar-title"><h2>{dateRangeLabel}</h2><small>{account?.authType==='google'?'Google · Primary calendar':account?.username} · {loading?'Syncing…':events.length+' events in view'}</small></div>
              <div className="calendar-controls"><button className="productivity-icon" aria-label="Previous period" onClick={()=>move(-1)}><ChevronLeft size={18}/></button><button className="studio-action" onClick={today}>Today</button><button className="productivity-icon" aria-label="Next period" onClick={()=>move(1)}><ChevronRight size={18}/></button><div className="calendar-mode">{(['month','week','agenda'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>chooseMode(m)}>{m[0].toUpperCase()+m.slice(1)}</button>)}</div></div>
            </div>
            {creating?<form className="calendar-editor" onSubmit={e=>{e.preventDefault();void saveEvent()}}><div className="flex items-center justify-between"><h3>New event</h3><button type="button" className="productivity-icon" aria-label="Close event form" onClick={()=>setCreating(false)} disabled={posting}><X size={17}/></button></div><p className="studio-caption">Save to {account?.authType==='google'?'your primary Google calendar':'your first connected calendar'}.</p>{field('Title',newEvent.summary,v=>setNewEvent(p=>({...p,summary:v})),'text','Team meeting')}<div className="calendar-form-dates">{field('Starts',newEvent.start,v=>setNewEvent(p=>({...p,start:v})),'datetime-local')}{field('Ends',newEvent.end,v=>setNewEvent(p=>({...p,end:v})),'datetime-local')}</div>{field('Location (optional)',newEvent.location,v=>setNewEvent(p=>({...p,location:v})),'text','Add location')}<div className="flex gap-2 justify-end"><button type="button" className="studio-action" disabled={posting} onClick={()=>setCreating(false)}>Cancel</button><button type="submit" className="productivity-primary" disabled={posting||!newEvent.summary.trim()}>{posting?<Loader2 size={15} className="animate-spin"/>:<CheckCircle2 size={15}/>} Save event</button></div></form>:detail?<div className="calendar-editor calendar-detail"><div className="flex items-center justify-between gap-2"><span className="productivity-kicker">Event details</span><button className="productivity-icon" aria-label="Close event details" onClick={()=>setDetail(null)}><X size={17}/></button></div><h3>{detail.summary}</h3><p><CalendarDays size={15}/>{dayLabel(detail.start)}{detail.end>detail.start&&!sameDay(new Date(detail.start),new Date(detail.allDay?detail.end-1:detail.end))?' – '+dayLabel(detail.allDay?detail.end-1:detail.end):''}</p><p><Clock size={15}/>{detail.allDay?'All day':eventTime(detail)+' – '+timeLabel(detail.end)}</p>{detail.location&&<p><MapPin size={15}/>{detail.location}</p>}<small>{detail.calendar}</small></div>:null}
            {mode==='agenda'?<div className="calendar-agenda">
              {loading&&!events.length?<div className="productivity-empty"><Loader2 size={24} className="animate-spin"/><p>Syncing calendar…</p></div>:!events.length?<div className="productivity-empty"><CalendarDays size={30}/><h3>No events in this range</h3><p>{err?'Refresh to try again.':'A little breathing room for your schedule.'}</p><button className="studio-action" onClick={()=>create(selectedDay)}><Plus size={15}/> New event</button></div>:range.days.map(d=>{const list=eventsOnDay(events,d);return list.length?<section className="calendar-agenda-section" key={d.getTime()}><div><strong>{d.getDate()}</strong><small>{d.toLocaleDateString(undefined,{weekday:'short'})}</small></div><div>{list.map(eventRow)}</div></section>:null})}
            </div>:<><div className={'calendar-grid '+(mode==='week'?'week-grid':'month-grid')}>
              {range.days.slice(0,7).map(d=><div className="calendar-weekday" key={d.getTime()}>{d.toLocaleDateString(undefined,{weekday:'short'})}</div>)}
              {range.days.map(d=>{
                const list=eventsOnDay(events,d), selected=sameDay(d,selectedDay), isToday=sameDay(d,new Date())
                return <button className="calendar-cell" key={d.getTime()} data-selected={selected} data-outside={mode==='month'&&d.getMonth()!==anchor.getMonth()} data-today={isToday} onClick={()=>{setSelectedDay(d);setDetail(null)}} aria-label={dayLabel(d.getTime())+', '+list.length+' events'} aria-pressed={selected}><span className="calendar-date">{d.getDate()}</span>{list.slice(0,mode==='week'?6:3).map((e,i)=><span key={i} className="calendar-chip"><i/><span><small>{eventTime(e)}</small> {e.summary}</span></span>)}{list.length>(mode==='week'?6:3)&&<small className="calendar-more">+{list.length-(mode==='week'?6:3)} more</small>}</button>
              })}
            </div><section className="calendar-day-panel"><div className="flex items-center justify-between gap-2"><div><span className="productivity-kicker">Selected day</span><h3>{dayLabel(selectedDay.getTime())}</h3></div><button className="studio-action" onClick={()=>create(selectedDay)}><Plus size={15}/> Add event</button></div>{selectedEvents.length?selectedEvents.map(eventRow):<p className="studio-caption">{loading?'Syncing…':err?'Events unavailable.':'Nothing scheduled for this day.'}</p>}</section></>}
            <footer className="calendar-footer"><span><i/> {account?.authType==='google'?'Primary Google calendar':'Connected calendar'}</span><span>Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}</span></footer>
          </div>
        )}
      </div>

      <WorkspaceAssistant focusMode onNewSession={onNewSession} hint="Calendar · visible date range · local models only" />
    </div>
  )
}
