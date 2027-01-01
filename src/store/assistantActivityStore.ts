import { create } from 'zustand'

export type AssistantActivityPhase='ready'|'starting'|'thinking'|'working'|'responding'|'approval'|'question'|'stopping'|'completed'|'stopped'|'error'
export type AssistantActivity={phase:AssistantActivityPhase;tool?:string}
const idle:AssistantActivity={phase:'ready'}
export const readyAssistantActivity=idle
export const busyAssistant=(a?:AssistantActivity)=>!!a&&['starting','thinking','working','responding','approval','question','stopping'].includes(a.phase)
const toolLabels:Record<string,string>={
  web_search:'Searching the web',web_fetch:'Reading a web page',browser_navigate:'Opening a page',browser_read:'Reading the page',browser_inspect:'Inspecting page controls',browser_bookmarks:'Managing saved sites',browser_tabs:'Managing browser tabs',
  read_file:'Reading a file',list_files:'Checking files',search_files:'Searching files',write_file:'Writing a file',edit_file:'Editing a file',run_command:'Running a command',remember:'Saving a memory',recall:'Recalling memory',creator_step:'Working on media',calendar_list:'Checking calendar',email_search:'Searching Gmail',email_read:'Reading email',
}
export function assistantActivityLabel(a?:AssistantActivity):string{
  const activity=a??idle
  switch(activity.phase){
    case 'starting':return 'Starting…'
    case 'thinking':return 'Thinking…'
    case 'working':return activity.tool?toolLabels[activity.tool]??'Using a tool…':'Working…'
    case 'responding':return 'Responding…'
    case 'approval':return 'Waiting for approval'
    case 'question':return 'Waiting for your reply'
    case 'stopping':return 'Stopping…'
    case 'completed':return 'Finished'
    case 'stopped':return 'Stopped'
    case 'error':return 'Needs attention'
    default:return 'Ready'
  }
}
interface AssistantActivityStore{
  bySession:Record<string,AssistantActivity>
  record:(id:string,activity:AssistantActivity)=>void
  remove:(id:string)=>void
}
export const useAssistantActivityStore=create<AssistantActivityStore>((set,get)=>({
  bySession:{},
  record:(id,activity)=>{
    const previous=get().bySession[id]
    if(['thinking','responding'].includes(activity.phase)&&previous?.phase==='working'&&previous.tool)return
    if(previous?.phase===activity.phase&&previous?.tool===activity.tool)return
    // Never store prompt text, arguments, secrets, or hidden reasoning in the badge.
    set(s=>({bySession:{...s.bySession,[id]:activity}}))
  },
  remove:id=>set(s=>{const next={...s.bySession};delete next[id];return {bySession:next}}),
}))
