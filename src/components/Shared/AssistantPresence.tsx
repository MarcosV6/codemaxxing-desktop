import { useEffect,useState } from 'react'
import { Bot, ChevronDown, ArrowUpRight } from 'lucide-react'
import { AssistantGlyph } from './AssistantIdentity'
import { useAppStore } from '../../store/appStore'
import { assistantColor,assistantIsPinned,useAssistantPreferences,useAssistantPresentation } from '../../utils/assistantIdentity'
import { assistantActivityLabel,busyAssistant,readyAssistantActivity,useAssistantActivityStore,type AssistantActivity } from '../../store/assistantActivityStore'
import type { AssistantProfile } from '../../types/electron'
import './assistant-presence.css'

function PresenceIcon({name,id,color,icon,phase,large=false}:{name:string;id:string;color?:number;icon?:string;phase:AssistantActivity['phase'];large?:boolean}) {
  return <span className={'assistant-presence-icon'+(large?' is-large':'')} data-phase={phase} style={{'--presence-tint':assistantColor(color,id)} as React.CSSProperties} aria-hidden="true">
    <AssistantGlyph name={name} icon={icon} size={large?27:17}/><i className="assistant-presence-dot"/>
  </span>
}

export function AssistantRoster({profiles,activeId,onOpen,onManage,disabled}:{profiles:AssistantProfile[];activeId?:string;onOpen:(id:string,sessionId?:string)=>void;onManage:()=>void;disabled?:boolean}) {
  const preferences=useAssistantPreferences()
  const sessions=useAppStore(s=>s.sessionList)
  const currentSession=useAppStore(s=>s.activeSession)
  const activity=useAssistantActivityStore(s=>s.bySession)
  const pinned=profiles.filter(p=>assistantIsPinned(preferences[p.id]))
  if(!pinned.length)return null
  return <section className="assistant-roster" aria-label="Pinned assistants">
    <div className="assistant-roster-heading"><span>YOUR ASSISTANTS</span><button className="focus-ring" type="button" onClick={onManage} aria-label="Manage assistants" title="Manage assistants"><ArrowUpRight size={14}/></button></div>
    <div className="assistant-roster-list">
      {pinned.map(p=>{
        const pref=preferences[p.id]??{}
        const chats=sessions.filter(s=>s.assistant_id===p.id)
        const working=chats.find(s=>busyAssistant(activity[s.id]))
        const current=currentSession?.assistantId===p.id?currentSession.id:undefined
        const target=working?.id??current??chats[0]?.id
        const status=target?activity[target]??readyAssistantActivity:readyAssistantActivity
        const selected=activeId===p.id
        return <button key={p.id} className={'assistant-roster-row focus-ring'+(selected?' is-active':'')} title={p.name+' · '+assistantActivityLabel(status)} aria-label={'Open assistant '+p.name} aria-current={selected?'page':undefined} disabled={disabled} onClick={()=>onOpen(p.id,working?.id)}>
          <PresenceIcon name={p.name} id={p.id} color={pref.color} icon={pref.icon} phase={status.phase}/>
          <span className="assistant-roster-name">{p.name}</span>
          {busyAssistant(status)&&<span className="assistant-roster-busy" aria-label={assistantActivityLabel(status)}>{status.phase==='approval'||status.phase==='question'?'Needs you':'Active'}</span>}
          {status.phase==='error'&&<span className="assistant-roster-busy">Needs you</span>}
        </button>
      })}
    </div>
  </section>
}

export function AssistantPresence({onManage}:{onManage:()=>void}) {
  const session=useAppStore(s=>s.activeSession)
  const running=useAppStore(s=>s.isRunning)
  const pendingApproval=useAppStore(s=>s.pendingApproval)
  const pendingAsk=useAppStore(s=>s.pendingAsk)
  const runningTool=useAppStore(s=>s.currentToolCalls.find(t=>t.status==='running'))
  const eventActivity=useAssistantActivityStore(s=>session?s.bySession[session.id]:undefined)
  const preference=useAssistantPresentation(session?.assistantId)
  const [open,setOpen]=useState(false)
  useEffect(()=>{setOpen(false)},[session?.id])
  if(!session?.assistantId||!session.assistantName)return null
  const actual:AssistantActivity=pendingApproval?.sessionId===session.id?{phase:'approval'}:pendingAsk?.sessionId===session.id?{phase:'question'}:running?(runningTool?{phase:'working',tool:runningTool.name}:busyAssistant(eventActivity)?eventActivity!:{phase:'working'}):(eventActivity&&!busyAssistant(eventActivity)?eventActivity:readyAssistantActivity)
  const status=assistantActivityLabel(actual)
  return <div className="assistant-presence" data-phase={actual.phase}>
    <div className="assistant-presence-anchor" onMouseLeave={()=>setOpen(false)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}}>
      <button className="assistant-presence-badge focus-ring" type="button" aria-expanded={open} aria-label={session.assistantName+' activity: '+status} onMouseEnter={()=>setOpen(true)} onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)} onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>
        <PresenceIcon name={session.assistantName} id={session.assistantId} color={preference.color} icon={preference.icon} phase={actual.phase} large/>
        <span className="assistant-presence-label"><strong>{session.assistantName}</strong><span className="assistant-presence-separator" aria-hidden>·</span><span role="status" className="assistant-presence-state">{status}</span><ChevronDown size={12}/></span>
      </button>
      {open&&<div className="assistant-presence-detail" role="region" aria-label="Assistant activity">
        <div><Bot size={15}/><strong>Current activity</strong></div><p>{status}</p>
        <small>{actual.phase==='ready'||actual.phase==='completed'?'Ready for your next message.':actual.phase==='approval'||actual.phase==='question'?'This assistant is waiting for your input.':actual.phase==='error'?'Check the conversation for details.':actual.phase==='stopped'?'The previous run was stopped.':'Live status from the current conversation.'}</small>
        <button className="focus-ring" onClick={onManage} type="button">Manage assistant <ArrowUpRight size={14}/></button>
      </div>}
    </div>
  </div>
}
