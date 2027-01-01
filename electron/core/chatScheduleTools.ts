import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
import * as cron from './cron.js'

/** Trusted runtime context, never accepted from model tool arguments. Caller
 * must first verify the current actual endpoint is loopback and derive the
 * binding from the selected provider's current credential/route. */
export interface ChatScheduleContext {
  scope: string
  cwd: string
  provider: string
  model: string
  providerBinding: string | null
}
export type ChatScheduleAction = 'list' | 'create' | 'pause' | 'resume'
export type ChatScheduleStatus = 'ok' | 'denied' | 'error'
export interface ChatScheduleTask {
  id:string
  name:string
  enabled:boolean
  revision:number
  schedule:string
  next_run:string|null
  last_status:string|null
  provider:string
  model:string
  timezone:string|null
  schedule_error:string|null
  /** Bounded excerpt, not an executable instruction to this chat. */
  prompt:string
}
export interface ChatScheduleResult {
  ok:boolean
  status:ChatScheduleStatus
  action:ChatScheduleAction
  message:string
  task?:ChatScheduleTask
  tasks?:ChatScheduleTask[]
  more?:boolean
  changed?:boolean
}
export interface ChatSchedulePreview {ok:boolean;message:string}

const LOCAL_PROVIDERS=new Set(['basalt','lmstudio','ollama'])
const MAX_PROMPT=4096
const ACTIONS:Record<string,ChatScheduleAction>={schedule_list:'list',schedule_create:'create',schedule_pause:'pause',schedule_resume:'resume'}
const MATCH_PROPERTIES={
  id:{type:'string',description:'Exact task ID from schedule_list.'},
  name:{type:'string',description:'Exact task name from schedule_list, displayed for review.'},
  revision:{type:'integer',minimum:0,description:'Exact revision from the most recent schedule_list. If the task changed, list again and ask for fresh approval.'},
}
const SCHEDULE_NOTICE='Results stay in the local Scheduled history. Jobs use the selected local model, only public web search and reasoning, and cannot send messages, read private accounts, change files, or execute commands. Chat schedules run only while CodeMaxxing and the model are available.'

export const CHAT_SCHEDULE_TOOLS:ChatCompletionFunctionTool[]=[
  {type:'function',function:{name:'schedule_list',description:'List schedules created in this assistant, project or chat. Read-only. Shows actual state, ID, revision, next run and model. Other schedules are managed in the Scheduled workspace.',parameters:{type:'object',properties:{},additionalProperties:false}}},
  {type:'function',function:{name:'schedule_create',description:'Create a one-time reminder or recurring read-only task after explicit user approval. '+SCHEDULE_NOTICE+' Use an exact future run_at with UTC offset, or a five-field cron and exact machine timezone. Clarify ambiguous time/date, cadence or timezone before calling. Default paused; set start_paused=false only if the user explicitly wants it active.',parameters:{
    type:'object',properties:{
      name:{type:'string',maxLength:160,description:'Short recognizable name for the user.'},
      prompt:{type:'string',maxLength:MAX_PROMPT,description:'What the local assistant should report or remind the user at each run. No commands or external actions.'},
      run_at:{type:'string',description:'One-time future ISO 8601 date and time with explicit UTC offset, e.g. 2027-02-03T09:00:00-05:00. Mutually exclusive with cron/timezone.'},
      cron:{type:'string',description:'Five-field cron minute/hour/day/month/weekday in the machine timezone. Mutually exclusive with run_at; requires timezone.'},
      timezone:{type:'string',description:'Exact IANA timezone of this computer for a recurring cron, e.g. America/New_York. Do not guess; ask if unknown. No timezone field for one-time run_at.'},
      start_paused:{type:'boolean',description:'Default true. False only when explicitly asked to activate the schedule now (still requires approval).'},
    },required:['name','prompt'],additionalProperties:false}}},
  {type:'function',function:{name:'schedule_pause',description:'Pause future executions of an exact schedule in this chat scope after explicit user approval. Does not stop an already running job. List schedules first.',parameters:{type:'object',properties:MATCH_PROPERTIES,required:['id','name','revision'],additionalProperties:false}}},
  {type:'function',function:{name:'schedule_resume',description:'Resume an exact paused schedule in this chat scope after explicit user approval. Requires the same current model and provider identity and a still-valid schedule. This is not Run now. List schedules first.',parameters:{type:'object',properties:MATCH_PROPERTIES,required:['id','name','revision'],additionalProperties:false}}},
]
export const CHAT_SCHEDULE_TOOL_NAMES:ReadonlySet<string>=new Set(CHAT_SCHEDULE_TOOLS.map(t=>t.function.name))
export function requiresChatScheduleApproval(name:string):boolean {
  return CHAT_SCHEDULE_TOOL_NAMES.has(name)&&name!=='schedule_list'
}

class ScheduleInputError extends Error {}
function reject(message:string):never {throw new ScheduleInputError(message)}
function knownAction(name:string):ChatScheduleAction {
  if(!CHAT_SCHEDULE_TOOL_NAMES.has(name))reject('Unknown schedule tool.')
  return ACTIONS[name]
}
function validateContext(ctx:ChatScheduleContext):void {
  if(!ctx||typeof ctx.scope!=='string'||!ctx.scope.trim()||ctx.scope.length>4096||ctx.scope.includes('\0')||typeof ctx.cwd!=='string'||!ctx.cwd.trim())reject('Schedule tools require an active scoped local chat.')
  if(!LOCAL_PROVIDERS.has(ctx.provider)||typeof ctx.model!=='string'||!ctx.model.trim()||ctx.model.length>300||typeof ctx.providerBinding!=='string'||!/^[0-9a-f]{64}$/i.test(ctx.providerBinding))reject('Select an available local model and its verified connection before using schedules.')
}
function objectArgs(args:unknown,keys:string[]):Record<string,unknown> {
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!keys.includes(k)))reject('Invalid schedule arguments. Do not supply execution, scope, provider, model or delivery settings.')
  return args as Record<string,unknown>
}
function requiredText(value:unknown,field:string,limit:number):string {
  if(typeof value!=='string'||!value.trim()||value.length>limit||value.includes('\0'))reject('Provide '+field+' (maximum '+limit+' characters).')
  return value.trim()
}
function checkedName(value:unknown):string {
  const name=requiredText(value,'a schedule name',160)
  if(/[\r\n\t]/.test(name))reject('Use a single-line schedule name.')
  return name
}
/** Explicit offset required; Date.parse alone silently rolls invalid calendar
 * dates and accepts ambiguous locale/timezone formats. Normalize for cron DB. */
export function scheduleInstant(raw:unknown,now=Date.now()):string {
  if(typeof raw!=='string')reject('Provide an exact future ISO 8601 time with an explicit UTC offset.')
  const match=/^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.exec(raw)
  if(!match||match[4]==='-00:00')reject('Provide an exact ISO 8601 date and time with a known UTC offset, such as 2027-02-03T09:00:00-05:00.')
  const local=match[1]+':'+(match[2]??'00')
  const fraction=match[3]??''
  const zone=match[4]
  const hours=zone==='Z'?0:Number(zone.slice(1,3)),minutes=zone==='Z'?0:Number(zone.slice(4,6))
  if(hours>14||minutes>59||(hours===14&&minutes!==0))reject('Invalid UTC offset.')
  const offset=zone==='Z'?0:(hours*60+minutes)*(zone.startsWith('-')?-1:1)
  const stamp=Date.parse(local+fraction+zone)
  if(!Number.isFinite(stamp)||new Date(stamp+offset*60_000).toISOString().slice(0,19)!==local)reject('Invalid calendar date or time.')
  if(stamp<=now)reject('Choose a future time.')
  return '@once '+new Date(stamp).toISOString()
}
function recurringSchedule(raw:unknown,zone:unknown):{schedule:string;timezone:string} {
  if(typeof raw!=='string'||raw.length>256||!raw.trim())reject('Provide a valid five-field cron expression.')
  const schedule=raw.trim().replace(/\s+/g,' ')
  if(schedule.split(' ').length!==5||!cron.validSchedule(schedule))reject('Provide a valid five-field cron expression with a possible next occurrence.')
  if(typeof zone!=='string'||!zone.trim())reject('Recurring schedules require the machine timezone: '+cron.machineTimezone()+'.')
  let canonical:string
  try{canonical=Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone}catch{reject('Invalid IANA timezone. Confirm this computer’s timezone: '+cron.machineTimezone()+'.')}
  if(canonical!==cron.machineTimezone())reject('Recurring schedules must match this computer’s timezone ('+cron.machineTimezone()+'). For another timezone, use a one-time ISO offset or manage the schedule on that machine.')
  return {schedule,timezone:canonical}
}

type CreateArgs={name:string;prompt:string;schedule:string;timezone:string|null;paused:boolean;requestedTime?:string}
function parseCreate(args:unknown):CreateArgs {
  const a=objectArgs(args,['name','prompt','run_at','cron','timezone','start_paused'])
  const name=checkedName(a.name),prompt=requiredText(a.prompt,'a task prompt',MAX_PROMPT)
  if(a.start_paused!==undefined&&typeof a.start_paused!=='boolean')reject('start_paused must be true or false.')
  if((a.run_at!==undefined)===(a.cron!==undefined))reject('Specify exactly one of run_at or cron.')
  let when:{schedule:string;timezone:string|null}
  if(a.run_at!==undefined){
    if(a.timezone!==undefined)reject('A one-time run_at must include its UTC offset; omit timezone.')
    when={schedule:scheduleInstant(a.run_at),timezone:null}
  }else when=recurringSchedule(a.cron,a.timezone)
  return {name,prompt,...when,paused:a.start_paused!==false,requestedTime:typeof a.run_at==='string'?a.run_at:undefined}
}
type ExistingArgs={task:cron.ScheduledTask;revision:number}
function parseExisting(args:unknown,ctx:ChatScheduleContext,action:'pause'|'resume'):ExistingArgs {
  const a=objectArgs(args,['id','name','revision'])
  const id=requiredText(a.id,'a schedule ID',100),name=requiredText(a.name,'a schedule name',160)
  if(typeof a.revision!=='number'||!Number.isSafeInteger(a.revision)||a.revision<0)reject('List schedules first and supply the exact revision.')
  const task=cron.getChatScheduledTask(id,ctx.scope)
  if(!task)reject('Schedule not found in this chat. Other schedules can be managed in the Scheduled workspace.')
  if(task.name!==name||(task.revision??0)!==a.revision)reject('Schedule changed. List again and request fresh approval.')
  if(action==='resume'){
    if(!cron.chatScheduleIdentityMatches(id,ctx.scope,ctx.provider,ctx.model,ctx.providerBinding!))reject('The selected model or account changed. Open the Scheduled workspace to review this job.')
    const once=cron.onceTimestamp(task.schedule)
    if(once!==null&&once<=Date.now())reject('The one-time date has passed. Create a new reminder instead.')
    if(task.schedule_error)reject('This schedule cannot resume: '+task.schedule_error)
    if(task.prompt.length>MAX_PROMPT)reject('This task has a longer prompt than can be reviewed in chat. Review and resume it in the Scheduled workspace.')
  }
  return {task,revision:a.revision}
}
function summarize(task:cron.ScheduledTask):ChatScheduleTask {
  return {
    id:task.id,name:task.name,enabled:task.enabled===1,revision:task.revision??0,schedule:task.schedule,
    next_run:task.next_run??null,last_status:task.last_status,provider:task.provider,model:task.model,
    timezone:task.chat_timezone??null,schedule_error:task.schedule_error??null,
    prompt:task.prompt.length>500?task.prompt.slice(0,500)+'…':task.prompt,
  }
}
function whenText(schedule:string,timezone:string|null):string {
  return schedule.startsWith('@once ')?schedule.slice(6):schedule+' ('+(timezone??cron.machineTimezone())+')'
}
function quoted(value:string):string {return JSON.stringify(value)}
function approvalSummary(action:ChatScheduleAction,args:unknown,ctx:ChatScheduleContext):string {
  validateContext(ctx)
  if(action==='list'){objectArgs(args,[]);return 'List schedules in this chat scope.'}
  if(action==='create'){
    const a=parseCreate(args)
    return 'Create '+(a.paused?'PAUSED':'ACTIVE')+' schedule '+quoted(a.name)+'\nWhen: '+(a.requestedTime?a.requestedTime+' (UTC '+whenText(a.schedule,a.timezone)+')':whenText(a.schedule,a.timezone))+'\nLocal model: '+ctx.provider+' / '+ctx.model+'\nTask prompt: '+a.prompt+'\n'+SCHEDULE_NOTICE+'\nNothing has been saved yet.'
  }
  const {task}=parseExisting(args,ctx,action)
  const base=(action==='pause'?'Pause future runs of ':'Resume ')+quoted(task.name)+'\nWhen: '+whenText(task.schedule,task.chat_timezone??null)+'\nLocal model: '+task.provider+' / '+task.model
  return action==='pause'?base+'\nThis will cancel queued future executions, not stop an already running job.':base+'\nTask prompt: '+task.prompt+'\n'+SCHEDULE_NOTICE
}

export function previewChatScheduleTool(name:string,args:unknown,ctx:ChatScheduleContext):ChatSchedulePreview {
  try{return {ok:true,message:approvalSummary(knownAction(name),args,ctx)}}
  catch(err){return {ok:false,message:err instanceof ScheduleInputError?err.message:'Unable to verify this schedule. Open the Scheduled workspace before retrying.'}}
}
function result(action:ChatScheduleAction,status:ChatScheduleStatus,message:string,extra:Omit<Partial<ChatScheduleResult>,'action'|'status'|'ok'|'message'>={}):ChatScheduleResult {
  return {ok:status==='ok',status,action,message,...extra}
}

/** Performs only scoped reads or explicitly approved schedule mutations. An
 * approval preview is not a persistence confirmation. Revalidate after the
 * caller's async approval (including model/account pin and task revision).
 * Never trigger or execute a scheduled job from this API. */
export function executeChatScheduleTool(name:string,args:unknown,ctx:ChatScheduleContext,approved=false):ChatScheduleResult {
  const action=CHAT_SCHEDULE_TOOL_NAMES.has(name)?ACTIONS[name]:'list'
  let mutationAttempted=false
  try{
    knownAction(name)
    validateContext(ctx)
    if(action==='list'){
      objectArgs(args,[])
      const {tasks,more}=cron.listChatScheduledTasks(ctx.scope)
      return result(action,'ok',tasks.length?'Found '+tasks.length+' schedule'+(tasks.length===1?'':'s')+' in this scope.'+(more?' Showing the latest 50; view all in the Scheduled workspace.':''):'No schedules created in this chat scope. Other schedules are in the Scheduled workspace.',{tasks:tasks.map(summarize),more})
    }
    if(approved!==true)return result(action,'denied','Schedule action not approved. Nothing was saved or changed.',{changed:false})
    if(action==='create'){
      const a=parseCreate(args)
      mutationAttempted=true
      const {id,created}=cron.createChatScheduledTask({name:a.name,prompt:a.prompt,schedule:a.schedule,cwd:ctx.cwd,provider:ctx.provider,model:ctx.model,provider_binding:ctx.providerBinding},ctx.scope,a.paused,a.timezone)
      const task=cron.getChatScheduledTask(id,ctx.scope)
      if(!task)return result(action,'error','Could not verify the saved schedule. Check the Scheduled workspace before retrying to avoid duplicates.')
      const state=task.enabled===1?'active':'paused'
      return result(action,'ok',(created?'Created ':'Matching schedule already exists; no duplicate created: ')+state+' schedule '+quoted(task.name)+' for '+whenText(task.schedule,task.chat_timezone??null)+'. '+(state==='paused'?'It will not run automatically.':'Its results will appear in Scheduled history.'),{task:summarize(task),changed:created})
    }
    const {task,revision}=parseExisting(args,ctx,action)
    const enabled=action==='resume'?1:0
    mutationAttempted=true
    if(!cron.setChatScheduleEnabled(task.id,{scope:ctx.scope,name:task.name,revision,identity:action==='resume'?{provider:ctx.provider,model:ctx.model,binding:ctx.providerBinding!}:undefined},enabled))return result(action,'error','Schedule changed or is no longer available. List again and request fresh approval.',{changed:false})
    const updated=cron.getChatScheduledTask(task.id,ctx.scope)
    if(!updated||updated.enabled!==enabled)return result(action,'error','Could not verify the schedule state. Check the Scheduled workspace before retrying.')
    return result(action,'ok',(enabled===1?'Active schedule ':'Paused schedule ')+quoted(updated.name)+'. '+(enabled===1?'No execution was triggered by this action.':'Future runs are disabled; an existing running job is not stopped.'),{task:summarize(updated),changed:task.enabled!==updated.enabled})
  }catch(err){
    if(err instanceof ScheduleInputError)return result(action,'error',err.message,{changed:false})
    return result(action,'error',mutationAttempted?'Could not verify the schedule change. Check the Scheduled workspace before retrying.':'Unable to load schedules. Open the Scheduled workspace before retrying.')
  }
}
