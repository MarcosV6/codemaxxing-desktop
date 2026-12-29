import Database from 'better-sqlite3'
import { existsSync, mkdirSync, chmodSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { randomUUID } from 'crypto'

const CONFIG_DIR = join(homedir(), '.codemaxxing-mac')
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
}
export interface ScheduledRun {
  id: string; task_id: string; trigger_key: string; status: string
  started_at: string; finished_at: string | null; result: string | null; error: string | null
}
type TaskInput = Pick<ScheduledTask,'name'|'schedule'|'cwd'|'provider'|'model'|'prompt'>
let db: Database.Database | null = null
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
    UPDATE scheduled_tasks SET last_status='interrupted' WHERE last_status='running';
    UPDATE scheduled_runs SET status='interrupted', finished_at=datetime('now'), error='App closed before completion.' WHERE status='running';
  `)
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
      const insert = target.prepare("INSERT OR IGNORE INTO scheduled_tasks(id,name,schedule,cwd,provider,model,prompt,enabled,last_run,last_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,?,'imported-paused',?,?)")
      for (const t of rows) insert.run(t.id,t.name,t.schedule,t.cwd,t.provider,t.model,t.prompt,t.last_run,t.created_at,t.updated_at)
      target.prepare("INSERT INTO scheduler_meta(key,value) VALUES('legacy-import','done')").run()
    })()
  } catch { /* Leave existing data untouched; retry on next app launch. */ }
  finally { legacy?.close() }
}

const BOUNDS = [[0,59],[0,23],[1,31],[1,12],[0,6]] as const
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
export function onceTimestamp(expr: string): number | null {
  if (!expr.startsWith('@once ')) return null
  const t = Date.parse(expr.slice(6))
  return Number.isFinite(t) ? t : null
}
export function validSchedule(expr: string): boolean {
  if (expr.startsWith('@once ')) return onceTimestamp(expr) !== null
  const parts=expr.trim().split(/\s+/)
  return parts.length===5 && parts.every((f,i)=>!!values(f,BOUNDS[i][0],BOUNDS[i][1]))
}
export function cronMatches(expr: string, now = new Date()): boolean {
  if (!validSchedule(expr) || expr.startsWith('@once ')) return false
  const nums=[now.getMinutes(),now.getHours(),now.getDate(),now.getMonth()+1,now.getDay()]
  return expr.trim().split(/\s+/).every((f,i)=>values(f,BOUNDS[i][0],BOUNDS[i][1])!.has(nums[i]))
}
function validate(opts: TaskInput): void {
  if (!opts.name.trim() || opts.name.length > 160 || !opts.prompt.trim() || opts.prompt.length > 64000 || !opts.provider || !opts.model || opts.model.length > 300 || !validSchedule(opts.schedule)) throw new Error('Enter a name, prompt, provider, model and a valid schedule.')
}
export function createScheduledTask(opts: TaskInput): string {
  validate(opts)
  const once=onceTimestamp(opts.schedule)
  if (once !== null && once <= Date.now()) throw new Error('Choose a future time.')
  const id=randomUUID()
  getDb().prepare('INSERT INTO scheduled_tasks (id,name,schedule,cwd,provider,model,prompt) VALUES (?,?,?,?,?,?,?)').run(id,opts.name,opts.schedule,opts.cwd,opts.provider,opts.model,opts.prompt)
  return id
}
const EDITABLE = new Set(['name','schedule','cwd','provider','model','prompt','enabled'])
export function updateScheduledTask(id: string, patch: Partial<ScheduledTask>): boolean {
  const task=getScheduledTask(id)
  if (!task || !Object.keys(patch).length || Object.keys(patch).some(k=>!EDITABLE.has(k))) return false
  const next={...task,...patch}
  validate(next)
  if (![0,1].includes(next.enabled)) throw new Error('Invalid enabled value.')
  const once = onceTimestamp(next.schedule)
  if (once !== null && next.schedule !== task.schedule && once <= Date.now()) throw new Error('Choose a future time.')
  if (once !== null && next.enabled === 1 && !task.enabled && next.schedule === task.schedule && getDb().prepare('SELECT id FROM scheduled_runs WHERE task_id=? AND trigger_key=?').get(id,'once:'+once)) throw new Error('This one-time task already ran. Edit it to choose a new time.')
  if (patch.enabled===1 && onceTimestamp(next.schedule)!==null &&
      getDb().prepare("SELECT 1 FROM scheduled_runs WHERE task_id=? AND trigger_key=?").get(id,'once:'+onceTimestamp(next.schedule))) {
    throw new Error('This one-time task already ran. Edit its date before resuming.')
  }
  const keys=Object.keys(patch)
  return getDb().prepare(`UPDATE scheduled_tasks SET ${keys.map(k=>k+' = ?').join(', ')}, updated_at=datetime('now') WHERE id=?`).run(...keys.map(k=>(patch as any)[k]),id).changes>0
}
export function listScheduledTasks(): ScheduledTask[] {
  return getDb().prepare('SELECT * FROM scheduled_tasks ORDER BY updated_at DESC').all() as ScheduledTask[]
}
export function getScheduledTask(id: string): ScheduledTask | null {
  return getDb().prepare('SELECT * FROM scheduled_tasks WHERE id=?').get(id) as ScheduledTask || null
}
export function deleteScheduledTask(id: string): boolean {
  return getDb().prepare("DELETE FROM scheduled_tasks WHERE id=? AND last_status IS NOT 'running'").run(id).changes>0
}
export function markRun(id: string, status: string): void {
  getDb().prepare("UPDATE scheduled_tasks SET last_run=datetime('now'),last_status=?,updated_at=datetime('now') WHERE id=?").run(status,id)
}
/** A transaction and unique trigger key prevent duplicate execution after restart, or while a job is still running. */
export function claimRun(id: string, manual = false, now = new Date()): ScheduledRun | null {
  const d=getDb()
  return d.transaction(() => {
    const t=getScheduledTask(id)
    if (!t || t.last_status==='running' || (!manual && !isDue(t,now))) return null
    const once=onceTimestamp(t.schedule)
    const trigger=manual?'manual:'+randomUUID():once!==null?'once:'+once:'minute:'+Math.floor(now.getTime()/60000)
    const runId=randomUUID()
    const r=d.prepare("INSERT OR IGNORE INTO scheduled_runs(id,task_id,trigger_key,status,started_at) VALUES(?,?,?,'running',?)").run(runId,id,trigger,now.toISOString())
    if (!r.changes) {
      if (!manual && once !== null) d.prepare("UPDATE scheduled_tasks SET enabled=0 WHERE id=?").run(id)
      return null
    }
    d.prepare("UPDATE scheduled_tasks SET last_run=?,last_status='running',enabled=?,updated_at=datetime('now') WHERE id=?").run(now.toISOString(),!manual&&once!==null?0:t.enabled,id)
    return d.prepare('SELECT * FROM scheduled_runs WHERE id=?').get(runId) as ScheduledRun
  })()
}
export function finishRun(id: string, status: 'ok'|'error', result: string|null, error: string|null): void {
  const d=getDb()
  d.transaction(() => {
    const run=d.prepare('SELECT * FROM scheduled_runs WHERE id=?').get(id) as ScheduledRun | undefined
    if (!run) return
    d.prepare('UPDATE scheduled_runs SET status=?,result=?,error=?,finished_at=? WHERE id=?').run(status,result,error,new Date().toISOString(),id)
    d.prepare("UPDATE scheduled_tasks SET last_status=?,updated_at=datetime('now') WHERE id=?").run(status,run.task_id)
  })()
}
export function listRuns(taskId: string): ScheduledRun[] {
  return getDb().prepare('SELECT * FROM scheduled_runs WHERE task_id=? ORDER BY started_at DESC LIMIT 100').all(taskId) as ScheduledRun[]
}
function isDue(t: ScheduledTask, now: Date) {
  const once=onceTimestamp(t.schedule)
  return t.enabled===1 && (once!==null?once<=now.getTime():cronMatches(t.schedule, now))
}
export function dueTasks(now = new Date()): ScheduledTask[] { return listScheduledTasks().filter(t=>isDue(t,now)) }
let tickerTimer: NodeJS.Timeout | null=null
let lastTickMinute=-1
export function startTicker(onDue:(task:ScheduledTask)=>void) {
  if (tickerTimer) return
  const tick=()=>{
    const now=new Date(), minute=Math.floor(now.getTime()/60000)
    if (minute===lastTickMinute) return
    lastTickMinute=minute
    for (const t of dueTasks(now)) onDue(t)
  }
  tickerTimer=setInterval(tick,20_000); tick()
}
export function stopTicker() {
  if(tickerTimer){clearInterval(tickerTimer);tickerTimer=null}
  lastTickMinute=-1
}
export function closeDb() { stopTicker(); if(db){db.close();db=null} }
