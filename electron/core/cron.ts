import { configDirectory } from './profilePaths.js'
import Database from 'better-sqlite3'
import { existsSync, mkdirSync, chmodSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'

const CONFIG_DIR = configDirectory()
// Separate from older betas: they ran cron tasks with full-auto tools.
// New unattended read-only schedules must never be picked up by those builds.
const DB_PATH = join(CONFIG_DIR, 'scheduled-v2.db')
const LEGACY_DB_PATH = join(CONFIG_DIR, 'cron.db')

export interface ScheduledTask {
  id: string
  name: string
  schedule: string // local 5-field cron or @once ISO timestamp
  cwd: string
  provider: string
  model: string
  prompt: string
  enabled: number
  last_run: string | null
  last_status: string | null
  created_at: string
  updated_at: string
  revision?: number
  provider_binding?: string | null
  active_run_id?: string | null
  next_run?: string | null
  schedule_error?: string | null
  /** Chat-created jobs belong to their originating assistant/project/chat.
   * Unscoped GUI and imported jobs cannot be enumerated or edited by a chat. */
  chat_scope?: string | null
  /** Recurring chat schedules are pinned to the machine's approved timezone. */
  chat_timezone?: string | null
  /** Earliest automatic run after explicit activation; don't replay today's
   * already-started matching minute when approving a recurring reminder. */
  chat_not_before?: string | null
}
export interface ScheduledRun {
  id: string; task_id: string; trigger_key: string; status: string
  started_at: string; finished_at: string | null; result: string | null; error: string | null
  revision?: number; owner_token?: string | null; queued_at?: string | null; background_agent_id?: string | null
}
type TaskInput = Pick<ScheduledTask,'name'|'schedule'|'cwd'|'provider'|'model'|'prompt'|'provider_binding'>
let db: Database.Database | null = null
const ownerToken = randomUUID()
let recoveredBackgrounds: ScheduledRun[] = []
function getDb(): Database.Database {
  if (db) return db
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  db = new Database(DB_PATH)
  try { chmodSync(DB_PATH, 0o600) } catch { /* best-effort */ }
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, schedule TEXT NOT NULL,
      cwd TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, last_run TEXT, last_status TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS scheduled_runs (
      id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
      trigger_key TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
      finished_at TEXT, result TEXT, error TEXT, UNIQUE(task_id, trigger_key)
    );
    CREATE INDEX IF NOT EXISTS scheduled_runs_task ON scheduled_runs(task_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS scheduler_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS scheduler_owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), pid INTEGER NOT NULL, token TEXT NOT NULL);
  `)
  const connection=db
  connection.transaction(() => {
    const taskCols = new Set((connection.prepare('PRAGMA table_info(scheduled_tasks)').all() as {name:string}[]).map(c=>c.name))
    const runCols = new Set((connection.prepare('PRAGMA table_info(scheduled_runs)').all() as {name:string}[]).map(c=>c.name))
    if (!taskCols.has('revision')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
    if (!taskCols.has('provider_binding')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN provider_binding TEXT')
    if (!taskCols.has('active_run_id')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN active_run_id TEXT')
    if (!taskCols.has('chat_scope')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN chat_scope TEXT')
    if (!taskCols.has('chat_timezone')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN chat_timezone TEXT')
    if (!taskCols.has('chat_not_before')) connection.exec('ALTER TABLE scheduled_tasks ADD COLUMN chat_not_before TEXT')
    connection.exec('CREATE INDEX IF NOT EXISTS scheduled_tasks_chat_scope ON scheduled_tasks(chat_scope, updated_at DESC)')
    if (!runCols.has('revision')) connection.exec('ALTER TABLE scheduled_runs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
    if (!runCols.has('owner_token')) connection.exec('ALTER TABLE scheduled_runs ADD COLUMN owner_token TEXT')
    if (!runCols.has('queued_at')) connection.exec('ALTER TABLE scheduled_runs ADD COLUMN queued_at TEXT')
    if (!runCols.has('background_agent_id')) connection.exec('ALTER TABLE scheduled_runs ADD COLUMN background_agent_id TEXT')
  }).immediate()
  importLegacySchedules(db)
  return db
}

function importLegacySchedules(target: Database.Database) {
  if (target.prepare("SELECT value FROM scheduler_meta WHERE key='legacy-import'").get()) return
  let legacy: Database.Database | null = null
  try {
    const rows = existsSync(LEGACY_DB_PATH)
      ? (legacy = new Database(LEGACY_DB_PATH, {readonly:true,fileMustExist:true})).prepare('SELECT * FROM scheduled_tasks').all() as ScheduledTask[]
      : []
    target.transaction(() => {
      if(target.prepare("SELECT value FROM scheduler_meta WHERE key='legacy-import'").get())return
      const insert = target.prepare("INSERT OR IGNORE INTO scheduled_tasks(id,name,schedule,cwd,provider,model,prompt,enabled,last_run,last_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,'imported-paused',?,?)")
      for (const t of rows) insert.run(t.id,t.name,t.schedule,t.cwd,t.provider,t.model,t.prompt,t.last_run,t.created_at,t.updated_at)
      target.prepare("INSERT INTO scheduler_meta(key,value) VALUES('legacy-import','done')").run()
    }).immediate()
  } catch { /* Leave existing data untouched; retry on next app launch. */ }
  finally { legacy?.close() }
}

/** Per-profile durable ownership. A second live process may read/edit settings,
 * but cannot claim, start or complete jobs or reset another owner's running jobs. */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid < 1) return false
  try { process.kill(pid, 0); return true } catch (err: any) { return err?.code !== 'ESRCH' }
}
export function ensureOwner(): boolean {
  const d=getDb()
  return d.transaction(() => {
    const owner=d.prepare('SELECT pid,token FROM scheduler_owner WHERE singleton=1').get() as {pid:number;token:string}|undefined
    if(owner?.token===ownerToken) return true
    if(owner && pidAlive(owner.pid)) return false
    d.prepare('INSERT OR REPLACE INTO scheduler_owner(singleton,pid,token) VALUES(1,?,?)').run(process.pid,ownerToken)
    // Only after the prior owner died: never reset a live process's runs.
    const stamp=new Date().toISOString()
    d.prepare("UPDATE scheduled_runs SET status='interrupted',finished_at=?,error='App closed during execution. Retry if needed.' WHERE status='running'").run(stamp)
    d.prepare("UPDATE scheduled_tasks SET last_status='interrupted',active_run_id=NULL WHERE last_status='running'").run()
    // A user stop was already accepted before the previous process exited.
    d.prepare("UPDATE scheduled_runs SET status='cancelled',result=NULL,error='Stopped by user; app closed before acknowledgement.',finished_at=? WHERE status='stopping'").run(stamp)
    d.prepare("UPDATE scheduled_tasks SET last_status='cancelled',active_run_id=NULL WHERE last_status='stopping'").run()
    recoveredBackgrounds=d.prepare("SELECT * FROM scheduled_runs WHERE status IN ('interrupted','cancelled') AND background_agent_id IS NOT NULL").all() as ScheduledRun[]
    return true
  }).immediate()
}

const BOUNDS = [[0,59],[0,23],[1,31],[1,12],[0,7]] as const
function values(field: string, lo: number, hi: number): Set<number> | null {
  const out = new Set<number>()
  for (const piece of field.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(piece)
    if (!m) return null
    const step = Number(m[2] || 1)
    if (!Number.isInteger(step) || step < 1 || step > (hi-lo+1)) return null
    const [a,b]=m[1]==='*'?[lo,hi]:m[1].split('-').map(Number)
    const end = b ?? (m[2] ? hi : a)
    if (a < lo || end > hi || a > end) return null
    for (let v=a;v<=end;v+=step) out.add(v)
  }
  return out
}
type ParsedCron = { vals:Set<number>[]; domAny:boolean; dowAny:boolean }
function parseCron(expr:string): ParsedCron|null {
  if(typeof expr!=='string'||expr.length>256)return null
  const fields=expr.trim().split(/\s+/)
  if(fields.length!==5)return null
  const parsed=fields.map((f,i)=>values(f,BOUNDS[i][0],BOUNDS[i][1]))
  if(parsed.some(v=>!v?.size))return null
  const vals=parsed as Set<number>[]
  if(vals[4].has(7)) { vals[4].delete(7);vals[4].add(0) }
  return {vals,domAny:fields[2]==='*',dowAny:fields[4]==='*'}
}
function validDay(c:ParsedCron,day:number,weekday:number) {
  const dom=c.vals[2].has(day),dow=c.vals[4].has(weekday)
  return c.domAny ? (c.dowAny || dow) : c.dowAny ? dom : dom || dow
}
export function onceTimestamp(expr: string): number | null {
  if (typeof expr!=='string'||!expr.startsWith('@once ')) return null
  const raw=expr.slice(6)
  // A one-shot is stored as an unambiguous ISO UTC instant.
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(raw))return null
  const t = Date.parse(raw)
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,19)!==raw.slice(0,19))return null
  return t
}
export function nextOccurrence(expr:string, now=new Date()):Date|null {
  if(expr.startsWith('@once ')){const t=onceTimestamp(expr);return t===null?null:new Date(Math.max(t,now.getTime()))}
  const c=parseCron(expr);if(!c)return null
  // Enumerate calendar days (eight-year horizon covers leap-day across
  // non-leap centuries), then matching hour/minute pairs. Respect local DST.
  const base=new Date(now.getTime());base.setHours(12,0,0,0)
  const hours=[...c.vals[1]].sort((a,b)=>a-b),minutes=[...c.vals[0]].sort((a,b)=>a-b)
  for(let i=0;i<8*366;i++){
    const day=new Date(base);day.setDate(base.getDate()+i)
    if(!c.vals[3].has(day.getMonth()+1)||!validDay(c,day.getDate(),day.getDay()))continue
    for(const h of hours)for(const m of minutes){
      const candidate=new Date(day);candidate.setHours(h,m,0,0)
      if(candidate.getHours()===h&&candidate.getMinutes()===m&&candidate.getTime()>now.getTime())return candidate
    }
  }
  return null
}
export function validSchedule(expr: string): boolean {
  if(typeof expr!=='string')return false
  return expr.startsWith('@once ') ? onceTimestamp(expr)!==null : nextOccurrence(expr)!==null
}
export function cronMatches(expr: string, now = new Date()): boolean {
  const c=parseCron(expr);if(!c)return false
  return c.vals[0].has(now.getMinutes())&&c.vals[1].has(now.getHours())&&c.vals[3].has(now.getMonth()+1)&&validDay(c,now.getDate(),now.getDay())
}
function validate(opts: TaskInput): void {
  if (typeof opts.name!=='string'||!opts.name.trim() || opts.name.length > 160 || typeof opts.prompt!=='string'||!opts.prompt.trim() || opts.prompt.length > 64000 || !opts.provider || !opts.model || opts.model.length > 300) throw new Error('Enter a name, prompt, provider and model.')
  if(!validSchedule(opts.schedule))throw new Error('Invalid schedule or no possible run date. Use five cron fields (minute hour day month weekday), or choose a future one-time date.')
}
function insertScheduledTask(opts: TaskInput, enabled: number, chatScope:string|null, chatTimezone:string|null): string {
  validate(opts)
  const once=onceTimestamp(opts.schedule)
  if (once !== null && once <= Date.now()) throw new Error('Choose a future time.')
  const id=randomUUID()
  const notBefore=chatScope&&enabled===1?nextOccurrence(opts.schedule)?.toISOString()??null:null
  getDb().prepare('INSERT INTO scheduled_tasks (id,name,schedule,cwd,provider,model,prompt,provider_binding,enabled,chat_scope,chat_timezone,chat_not_before) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,opts.name,opts.schedule,opts.cwd,opts.provider,opts.model,opts.prompt,opts.provider_binding??null,enabled,chatScope,chatTimezone,notBefore)
  return id
}
export function createScheduledTask(opts: TaskInput): string {
  return insertScheduledTask(opts,1,null,null)
}
/** Internal chat entry, intentionally separate from the renderer's generic
 * create route: a renderer/model cannot smuggle chat scope or enabled into opts.
 * Paused jobs are inserted disabled in one SQL statement. */
export function createChatScheduledTask(opts: TaskInput, scope:string, paused:boolean, timezone:string|null):{id:string;created:boolean} {
  if(typeof scope!=='string'||!scope.trim()||scope.length>4096||typeof paused!=='boolean')throw new Error('Missing scoped schedule context.')
  if(onceTimestamp(opts.schedule)===null && (!timezone||timezone!==machineTimezone()))throw new Error('Recurring schedule must use the machine timezone.')
  if(onceTimestamp(opts.schedule)!==null&&timezone!==null)throw new Error('One-time schedules must use an exact UTC instant.')
  const d=getDb()
  return d.transaction(()=>{
    // A model may repeat create after an interrupted response. Identical
    // approved requests should find the existing job, not double-fire it.
    const prior=d.prepare('SELECT id FROM scheduled_tasks WHERE chat_scope=? AND name=? AND schedule=? AND prompt=? AND provider=? AND model=? AND provider_binding IS ? AND chat_timezone IS ? AND cwd=? LIMIT 1').get(scope,opts.name,opts.schedule,opts.prompt,opts.provider,opts.model,opts.provider_binding??null,timezone,opts.cwd) as {id:string}|undefined
    return prior?{id:prior.id,created:false}:{id:insertScheduledTask(opts,paused?0:1,scope,timezone),created:true}
  }).immediate()
}
export function machineTimezone():string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}
function chatTimezoneMatches(t:ScheduledTask):boolean {
  return onceTimestamp(t.schedule)!==null||!t.chat_timezone||t.chat_timezone===machineTimezone()
}
const EDITABLE = new Set(['name','schedule','cwd','provider','model','prompt','enabled','provider_binding'])
function getRawTask(id:string):ScheduledTask|null {
  return getDb().prepare('SELECT * FROM scheduled_tasks WHERE id=?').get(id) as ScheduledTask || null
}
function decorate(t:ScheduledTask):ScheduledTask {
  const tzMatches=chatTimezoneMatches(t)
  const next=t.enabled&&tzMatches ? nextOccurrence(t.schedule) : null
  const {provider_binding: _binding, ...publicTask}=t
  return {...publicTask,next_run:next?.toISOString()??null,schedule_error:!tzMatches?'Machine timezone changed. This recurring chat schedule will not run until its approved timezone is restored.':!validSchedule(t.schedule)?'Invalid schedule: edit before running.':null}
}
export function listScheduledTasks(): ScheduledTask[] {
  return (getDb().prepare('SELECT * FROM scheduled_tasks ORDER BY updated_at DESC').all() as ScheduledTask[]).map(decorate)
}
export function getScheduledTask(id: string): ScheduledTask | null {
  const t=getRawTask(id);return t?decorate(t):null
}
export function listChatScheduledTasks(scope:string):{tasks:ScheduledTask[];more:boolean} {
  if(!scope)return {tasks:[],more:false}
  const rows=getDb().prepare('SELECT * FROM scheduled_tasks WHERE chat_scope=? ORDER BY updated_at DESC,id LIMIT 51').all(scope) as ScheduledTask[]
  return {tasks:rows.slice(0,50).map(decorate),more:rows.length>50}
}
export function getChatScheduledTask(id:string,scope:string):ScheduledTask|null {
  if(!scope)return null
  const t=getRawTask(id)
  return t?.chat_scope===scope?decorate(t):null
}
/** Match the current trusted provider identity without exposing the stored
 * binding or any credentials to the model. */
export function chatScheduleIdentityMatches(id:string,scope:string,provider:string,model:string,binding:string):boolean {
  const t=getRawTask(id)
  return !!scope&&t?.chat_scope===scope&&t.provider===provider&&t.model===model&&t.provider_binding===binding
}

function cancelQueued(d:Database.Database,id:string,reason:string): boolean {
  const t=getRawTask(id)
  if(t?.last_status!=='queued'||!t.active_run_id)return false
  const r=d.prepare("UPDATE scheduled_runs SET status='cancelled',finished_at=?,error=? WHERE id=? AND status='queued'").run(new Date().toISOString(),reason,t.active_run_id)
  if(r.changes)d.prepare("UPDATE scheduled_tasks SET last_status='cancelled',active_run_id=NULL WHERE id=?").run(id)
  return !!r.changes
}
export function cancelQueuedTask(id:string):boolean {
  const d=getDb()
  return d.transaction(()=>{
    const ok=cancelQueued(d,id,'Cancelled before execution by user.')
    if(ok)d.prepare("UPDATE scheduled_tasks SET enabled=0,revision=revision+1,updated_at=datetime('now') WHERE id=?").run(id)
    return ok
  }).immediate()
}
type ChatScheduleCondition={scope:string;name:string;revision:number;identity?:{provider:string;model:string;binding:string}}
export function updateScheduledTask(id: string, patch: Partial<ScheduledTask>): boolean {
  return updateScheduledTaskInternal(id,patch)
}
/** Recheck the exact scoped task revision within the write transaction after
 * approval. Resume additionally binds the account/model and future time. */
export function setChatScheduleEnabled(id:string,condition:ChatScheduleCondition,enabled:0|1):boolean {
  if(!condition.scope||!Number.isInteger(condition.revision)||![0,1].includes(enabled))return false
  if(enabled===1&&!condition.identity)return false
  return updateScheduledTaskInternal(id,{enabled},condition)
}
function updateScheduledTaskInternal(id: string, patch: Partial<ScheduledTask>, condition?:ChatScheduleCondition): boolean {
  const d=getDb()
  return d.transaction(()=>{
    const task=getRawTask(id)
    if (!task || !Object.keys(patch).length || Object.keys(patch).some(k=>!EDITABLE.has(k))) return false
    if(condition){
      if(task.chat_scope!==condition.scope||task.name!==condition.name||(task.revision??0)!==condition.revision)return false
      if(patch.enabled===1){
        const identity=condition.identity
        if(!identity||task.provider!==identity.provider||task.model!==identity.model||task.provider_binding!==identity.binding)return false
        const previousOnce=onceTimestamp(task.schedule)
        if(previousOnce!==null&&previousOnce<=Date.now())throw new Error('The one-time date has passed. Create a new reminder instead.')
        if(!chatTimezoneMatches(task))throw new Error('Machine timezone changed. Resume under the schedule’s approved timezone.')
      }
    }
    const next={...task,...patch}
    validate(next)
    if (![0,1].includes(next.enabled)) throw new Error('Invalid enabled value.')
    const once=onceTimestamp(next.schedule)
    if(once!==null&&next.schedule!==task.schedule&&once<=Date.now())throw new Error('Choose a future time.')
    if(once!==null&&patch.enabled===1&&next.schedule===task.schedule){
      const done=d.prepare("SELECT id FROM scheduled_runs WHERE task_id=? AND (trigger_key=? OR trigger_key LIKE ?) AND status='ok'").get(id,'once:'+once,'once:'+once+':%')
      if(done)throw new Error('This one-time task already ran. Choose a new time or Run now.')
    }
    // An explicit GUI schedule edit uses and pins the current machine's
    // timezone if converting a chat job to recurring. Pause/resume must never
    // silently rebind the timezone; the chat API exposes no arbitrary edits.
    const storedPatch:Partial<ScheduledTask>={...patch}
    if(task.chat_scope){
      if(typeof patch.schedule==='string'&&patch.schedule!==task.schedule)storedPatch.chat_timezone=once===null?machineTimezone():null
      if(next.enabled===1&&(task.enabled!==1||next.schedule!==task.schedule))storedPatch.chat_not_before=nextOccurrence(next.schedule)?.toISOString()??null
      else if(next.enabled===0&&task.enabled!==0)storedPatch.chat_not_before=null
    }
    const keys=Object.keys(storedPatch).filter(k=>(storedPatch as any)[k] !== (task as any)[k])
    if(!keys.length)return true
    // Cancel the durable queued occurrence on any changed settings, including
    // pause/resume; a new revision cannot execute the previous prompt.
    cancelQueued(d,id,'Task settings changed before execution.')
    return d.prepare(`UPDATE scheduled_tasks SET ${keys.map(k=>k+' = ?').join(', ')},revision=revision+1,updated_at=datetime('now') WHERE id=?`).run(...keys.map(k=>(storedPatch as any)[k]),id).changes>0
  }).immediate()
}
export function deleteScheduledTask(id: string): boolean {
  const d=getDb()
  return d.transaction(()=>{
    cancelQueued(d,id,'Deleted before execution.')
    return d.prepare("DELETE FROM scheduled_tasks WHERE id=? AND COALESCE(last_status,'') NOT IN ('running','stopping')").run(id).changes>0
  }).immediate()
}
function wallMinute(date:Date):string {
  return [date.getFullYear(),date.getMonth()+1,date.getDate(),date.getHours(),date.getMinutes()].map(n=>String(n).padStart(2,'0')).join('-')
}
/** Persist a queued occurrence before putting it on the executor. */
export function claimRun(id: string, manual = false, now = new Date()): ScheduledRun | null {
  if(!ensureOwner())return null
  const d=getDb()
  return d.transaction(()=>{
    const t=getRawTask(id)
    if(!t||['queued','running','stopping'].includes(t.last_status||'')||(!manual&&!isDue(t,now)))return null
    const once=onceTimestamp(t.schedule), revision=t.revision??0
    const base=manual?'manual:'+randomUUID():once!==null?'once:'+once:'wall:'+wallMinute(now)
    if(!manual&&once!==null&&d.prepare("SELECT 1 FROM scheduled_runs WHERE task_id=? AND (trigger_key=? OR trigger_key LIKE ?) AND status='ok'").get(id,base,base+':%')){
      d.prepare('UPDATE scheduled_tasks SET enabled=0 WHERE id=?').run(id);return null
    }
    if(!manual&&once===null&&d.prepare("SELECT 1 FROM scheduled_runs WHERE task_id=? AND (trigger_key=? OR trigger_key LIKE ?) AND (status IN ('ok','error','interrupted','running','queued','stopping') OR (status='cancelled' AND owner_token IS NOT NULL))").get(id,'minute:'+Math.floor(now.getTime()/60000),base+':%'))return null
    const key=base+':'+revision
    // A failed/interrupted once is explicitly retried by resuming (new revision),
    // while a cancelled recurring occurrence may be re-triggered after edit.
    const runId=randomUUID(), stamp=now.toISOString()
    const r=d.prepare("INSERT OR IGNORE INTO scheduled_runs(id,task_id,trigger_key,status,started_at,revision,queued_at) VALUES(?,?,?,'queued',?,?,?)").run(runId,id,key,stamp,revision,stamp)
    if(!r.changes)return null
    d.prepare("UPDATE scheduled_tasks SET last_run=?,last_status='queued',active_run_id=?,updated_at=datetime('now') WHERE id=?").run(stamp,runId,id)
    return d.prepare('SELECT * FROM scheduled_runs WHERE id=?').get(runId) as ScheduledRun
  }).immediate()
}
export function queuedRuns():ScheduledRun[] {
  if(!ensureOwner())return []
  return getDb().prepare("SELECT * FROM scheduled_runs WHERE status='queued' ORDER BY queued_at,id").all() as ScheduledRun[]
}
/** At dequeue, re-read the actual current task/revision and acquire ownership.
 * A queued edit/pause cannot run stale model, prompt, or account selection. */
export function beginRun(id:string):{run:ScheduledRun;task:ScheduledTask}|null {
  if(!ensureOwner())return null
  const d=getDb()
  return d.transaction(()=>{
    const run=d.prepare("SELECT * FROM scheduled_runs WHERE id=? AND status='queued'").get(id) as ScheduledRun|undefined
    if(!run)return null
    const t=getRawTask(run.task_id)
    if(!t||t.active_run_id!==id||t.revision!==run.revision)return null
    if(d.prepare("SELECT 1 FROM scheduled_runs WHERE status IN ('running','stopping') LIMIT 1").get())return null
    const once=onceTimestamp(t.schedule),automatic=!run.trigger_key.startsWith('manual:')
    if(automatic&&(!t.enabled||!chatTimezoneMatches(t))){cancelQueued(d,t.id,!t.enabled?'Paused before execution.':'Machine timezone changed before execution.');return null}
    const started=new Date().toISOString()
    d.prepare("UPDATE scheduled_runs SET status='running',owner_token=?,started_at=? WHERE id=?").run(ownerToken,started,id)
    d.prepare("UPDATE scheduled_tasks SET last_status='running',last_run=?,enabled=?,updated_at=datetime('now') WHERE id=?").run(started,automatic&&once!==null?0:t.enabled,t.id)
    return {run:{...run,status:'running',owner_token:ownerToken,started_at:started},task:t}
  }).immediate()
}
/** Persist the exact background job associated with this execution. */
export function bindBackgroundAgent(runId:string,backgroundId:string):boolean {
  return getDb().prepare("UPDATE scheduled_runs SET background_agent_id=? WHERE id=? AND owner_token=? AND status='running' AND background_agent_id IS NULL").run(backgroundId,runId,ownerToken).changes>0
}
/** A stale UI cannot stop a later run. Requesting a stop keeps the execution
 * lease held until the AbortSignal has actually settled. */
export function requestStop(taskId:string,runId:string):string|null {
  if(!ensureOwner())return null
  const d=getDb()
  return d.transaction(()=>{
    const task=getRawTask(taskId)
    if(task?.active_run_id!==runId||task.last_status!=='running')return null
    const row=d.prepare("SELECT * FROM scheduled_runs WHERE id=? AND task_id=? AND owner_token=? AND status='running'").get(runId,taskId,ownerToken) as ScheduledRun|undefined
    if(!row?.background_agent_id)return null
    d.prepare("UPDATE scheduled_runs SET status='stopping' WHERE id=?").run(runId)
    d.prepare("UPDATE scheduled_tasks SET last_status='stopping',updated_at=datetime('now') WHERE id=? AND active_run_id=?").run(taskId,runId)
    return row.background_agent_id
  }).immediate()
}
export function takeRecoveredBackgrounds():ScheduledRun[] {const rows=recoveredBackgrounds;recoveredBackgrounds=[];return rows}
export function activeRunById(runId:string):ScheduledRun|null {
  return getDb().prepare("SELECT * FROM scheduled_runs WHERE id=? AND status IN ('running','stopping')").get(runId) as ScheduledRun || null
}
/** Exact linked run IDs, including finished runs. Keep scheduled results in their own history. */
export function scheduledBackgroundIds(ids: string[]): Set<string> {
  if(!ids.length)return new Set()
  return new Set((getDb().prepare('SELECT DISTINCT background_agent_id FROM scheduled_runs WHERE background_agent_id IN ('+ids.map(()=>'?').join(',')+')').all(...ids) as Array<{background_agent_id:string}>).map(r=>r.background_agent_id))
}
export function activeRunForBackground(backgroundId:string):ScheduledRun|null {
  return getDb().prepare("SELECT * FROM scheduled_runs WHERE background_agent_id=? AND status IN ('running','stopping')").get(backgroundId) as ScheduledRun || null
}
export type RunOutcome='ok'|'error'|'cancelled'|'interrupted'
/** Completion is authoritative only for this owner and current run.
 * After the user requested a stop, even a late model success is discarded. */
export function finishRun(id:string,status:RunOutcome,result:string|null,error:string|null):RunOutcome|null {
  const d=getDb()
  return d.transaction(()=>{
    const run=d.prepare("SELECT * FROM scheduled_runs WHERE id=? AND status IN ('running','stopping') AND owner_token=?").get(id,ownerToken) as ScheduledRun|undefined
    if(!run)return null
    const outcome=run.status==='stopping'?'cancelled':status
    const note=outcome==='cancelled'?'Stopped by user.':outcome==='interrupted'?'App closed during execution. Retry if needed.':error
    d.prepare('UPDATE scheduled_runs SET status=?,result=?,error=?,finished_at=? WHERE id=?').run(outcome,outcome==='ok'?result:null,note,new Date().toISOString(),id)
    d.prepare("UPDATE scheduled_tasks SET last_status=?,active_run_id=NULL,updated_at=datetime('now') WHERE id=? AND active_run_id=?").run(outcome,run.task_id,id)
    return outcome
  }).immediate()
}
/** On intentional app quit mark owned executions interrupted before aborting.
 * Queued jobs are untouched and will be picked up by the next owner. */
export function interruptOwnedRuns():ScheduledRun[] {
  if(!db)return []
  const rows=db.prepare("SELECT * FROM scheduled_runs WHERE owner_token=? AND status IN ('running','stopping')").all(ownerToken) as ScheduledRun[]
  for(const row of rows)finishRun(row.id,'interrupted',null,null)
  return rows
}
export function listRuns(taskId: string): ScheduledRun[] {
  return getDb().prepare('SELECT * FROM scheduled_runs WHERE task_id=? ORDER BY started_at DESC,id DESC LIMIT 100').all(taskId) as ScheduledRun[]
}
function isDue(t: ScheduledTask, now: Date) {
  const once=onceTimestamp(t.schedule)
  return t.enabled===1 && chatTimezoneMatches(t) && (!t.chat_not_before||Date.parse(t.chat_not_before)<=now.getTime()) && (once!==null?once<=now.getTime():cronMatches(t.schedule, now))
}
export function dueTasks(now = new Date()): ScheduledTask[] {
  return (getDb().prepare('SELECT * FROM scheduled_tasks WHERE enabled=1').all() as ScheduledTask[]).filter(t=>isDue(t,now))
}
let tickerTimer: NodeJS.Timeout | null=null
export function startTicker(onDue:(task:ScheduledTask)=>void,onTick:()=>void=()=>{}) {
  if (tickerTimer) return
  const tick=()=>{
    if(!ensureOwner())return
    for (const t of dueTasks()) onDue(t)
    onTick()
  }
  tickerTimer=setInterval(tick,20_000); tick()
}
export function stopTicker() {
  if(tickerTimer){clearInterval(tickerTimer);tickerTimer=null}
}
export function closeDb() {
  stopTicker()
  if(db){
    // Graceful release: next owner can resume queued runs and mark interrupted
    // running ones. A late finish cannot overwrite a new owner's run.
    db.prepare('DELETE FROM scheduler_owner WHERE singleton=1 AND token=?').run(ownerToken)
    db.close();db=null
  }
}
