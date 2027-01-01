import { configDirectory } from './profilePaths.js'
import Database from 'better-sqlite3'
import { existsSync, mkdirSync, chmodSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'

const CONFIG_DIR = configDirectory()
const DB_PATH = join(CONFIG_DIR, 'sessions.db')

let db: Database.Database | null = null

function getDb(): Database.Database {
  if (db) return db
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  db = new Database(DB_PATH)
  try { chmodSync(DB_PATH, 0o600) } catch { /* best-effort */ }
  db.pragma('journal_mode = WAL')
  // NORMAL is durable across app crashes; only sacrifices durability across
  // OS crashes — acceptable trade-off for ~3-5x write throughput on the hot
  // saveMessage path. busy_timeout retries instead of throwing SQLITE_BUSY
  // when WAL writers contend (briefly) with checkpoint reads. foreign_keys
  // turns on the ON DELETE CASCADE we declared in the schema.
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT,
      cwd TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      message_count INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      content_type TEXT NOT NULL DEFAULT 'legacy',
      tool_calls TEXT,
      tool_call_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, id);
    CREATE TABLE IF NOT EXISTS private_workspace_sessions (
      session_id TEXT PRIMARY KEY,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS assistant_profiles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL,
      provider TEXT NOT NULL, model TEXT NOT NULL
    );
  `)

  // ── Migrations: add columns to existing DBs ──
  // SQLite ALTER TABLE ADD COLUMN is idempotent only when it's missing — wrap
  // in a try/catch so a re-run on an already-migrated DB doesn't crash.
  try {
    const cols = (db.prepare(`PRAGMA table_info(sessions)`).all() as Array<{ name: string }>).map(c => c.name)
    if (!cols.includes('assistant_id')) db.exec('ALTER TABLE sessions ADD COLUMN assistant_id TEXT')
    if (!cols.includes('assistant_instructions')) db.exec('ALTER TABLE sessions ADD COLUMN assistant_instructions TEXT')
    if (!cols.includes('assistant_name')) {
      db.exec('ALTER TABLE sessions ADD COLUMN assistant_name TEXT')
      db.exec('UPDATE sessions SET assistant_name=COALESCE((SELECT name FROM assistant_profiles WHERE id=sessions.assistant_id),title) WHERE assistant_id IS NOT NULL')
    }
    if (!cols.includes('mode')) {
      db.exec(`ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'code'`)
    }
  } catch { /* best-effort migration */ }

  // Preserve old rows verbatim: ambiguous legacy content is decoded conservatively
  // on read, while newly written messages always carry an explicit content type.
  const messageCols = (db.prepare('PRAGMA table_info(messages)').all() as Array<{name:string}>).map(c=>c.name)
  if (!messageCols.includes('content_type')) db.exec("ALTER TABLE messages ADD COLUMN content_type TEXT NOT NULL DEFAULT 'legacy'")
  return db
}

export type SessionMode = 'code' | 'chat' | 'browser' | 'creator'

function generateId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let id = ''
  for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)]
  return id
}

export interface SessionInfo {
  id: string
  title: string | null
  cwd: string
  provider: string
  model: string
  created_at: string
  updated_at: string
  message_count: number
  prompt_tokens: number
  completion_tokens: number
  estimated_cost: number
  /** 'code' (default) — full coding agent. 'chat' — plain LLM chat with web tools only. */
  mode: SessionMode
  assistant_id?: string | null
  assistant_instructions?: string | null
  assistant_name?: string | null
  privateWorkspace?: boolean
}

/** Expand a leading ~ — Node never does, and a session cwd of literal "~"
 *  (the chat/browser-session default) breaks every file tool + shell exec. */
function expandTilde(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2))
  return p
}

export function createSession(
  cwd: string,
  provider: string,
  model: string,
  title?: string,
  mode: SessionMode = 'code',
  assistantId?: string,
  instructions?: string,
  assistantName?: string,
): string {
  const id = generateId()
  getDb()
    .prepare(`INSERT INTO sessions (id, title, cwd, provider, model, mode, assistant_id, assistant_instructions, assistant_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, title || null, expandTilde(cwd), provider, model, mode, assistantId || null, instructions || null, assistantName || null)
  return id
}

export function updateSessionTitle(sessionId: string, title: string): void {
  getDb().prepare(`UPDATE sessions SET title = ? WHERE id = ?`).run(title, sessionId)
}

export function updateSessionModel(sessionId: string, provider: string, model: string): void {
  getDb().prepare(`UPDATE sessions SET provider = ?, model = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(provider, model, sessionId)
}

export function updateSessionMode(sessionId: string, mode: 'code' | 'chat'): void {
  getDb().prepare(`UPDATE sessions SET mode = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(mode, sessionId)
}

export function updateSessionCwd(sessionId: string, cwd: string): void {
  getDb().prepare(`UPDATE sessions SET cwd = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(cwd, sessionId)
}

// Prepared statements live at module scope so we don't pay parse cost on
// every saveMessage. The returns are lazily initialized on first use after
// `getDb()` runs, which is when the pragmas + schema are applied.
let _stmtInsertMessage: Database.Statement | null = null
let _stmtTouchSession: Database.Statement | null = null
type MessageWrite = { sessionId: string; role: string; content: string | null; contentType: 'text'|'multipart'|'null'; toolCalls: string|null; toolCallId: string|null; createdAt: string|null }
export interface MessageRecord { id:number; created_at:string; message:ChatCompletionMessageParam }
type MessageRow = {id:number;created_at:string;role:string;content:string|null;content_type:string;tool_calls:string|null;tool_call_id:string|null}

let _stmtSaveMessageTx: ((args: MessageWrite) => void) | null = null

function encodeMessage(sessionId:string, message:ChatCompletionMessageParam, createdAt:string|null=null):MessageWrite {
  const value = message.content
  return {
    sessionId, role:message.role,
    content: typeof value === 'string' ? value : value == null ? null : JSON.stringify(value),
    contentType: typeof value === 'string' ? 'text' : value == null ? 'null' : 'multipart',
    toolCalls: 'tool_calls' in message && message.tool_calls ? JSON.stringify(message.tool_calls) : null,
    toolCallId: 'tool_call_id' in message ? message.tool_call_id : null,
    createdAt,
  }
}
function ensureSaveMessageStatements():void {
  if (_stmtSaveMessageTx) return
  const d=getDb()
  _stmtInsertMessage=d.prepare(`INSERT INTO messages (session_id,role,content,content_type,tool_calls,tool_call_id,created_at) VALUES (@sessionId,@role,@content,@contentType,@toolCalls,@toolCallId,COALESCE(@createdAt,strftime('%Y-%m-%dT%H:%M:%fZ','now')))`)
  _stmtTouchSession=d.prepare("UPDATE sessions SET updated_at = datetime('now'), message_count = message_count + 1 WHERE id = ?")
  const insert=_stmtInsertMessage,touch=_stmtTouchSession
  _stmtSaveMessageTx=d.transaction((a:MessageWrite)=>{insert.run(a);touch.run(a.sessionId)})
}

export function saveMessage(sessionId:string,message:ChatCompletionMessageParam):void {
  ensureSaveMessageStatements()
  _stmtSaveMessageTx!(encodeMessage(sessionId,message))
}

/** Legacy app only wrote multipart arrays for user images. No heuristic can
 * distinguish an exactly matching literal JSON image array; favor text for
 * every other ambiguous legacy shape. Keep original DB bytes intact. */
function legacyImageParts(value:unknown):boolean {
  return Array.isArray(value) && value.length>0 && value.some(p=>p?.type==='image_url') &&
    value.every(p=>p && typeof p==='object' && !Array.isArray(p) &&
      (p.type==='text' && typeof p.text==='string' && Object.keys(p).every(k=>['type','text'].includes(k)) ||
       p.type==='image_url' && typeof p.image_url?.url==='string' && /^data:image\/[^;,]+;base64,[A-Za-z0-9+/=\s]+$/.test(p.image_url.url) &&
       Object.keys(p).every(k=>['type','image_url'].includes(k))))
}

function decodeMessage(row:MessageRow):ChatCompletionMessageParam {
  let content:unknown=row.content
  if(row.content_type==='null') content=null
  else if(row.content_type==='multipart' && typeof content==='string'){
    try {content=JSON.parse(content)} catch {/* retain raw row text if malformed */}
  } else if(row.content_type==='legacy' && row.role==='user' && typeof content==='string' && content.startsWith('[')){
    try {const parsed=JSON.parse(content);if(legacyImageParts(parsed))content=parsed} catch {/* preserve text */}
  } else if(row.content_type==='legacy' && row.role==='assistant' && row.tool_calls && content==='null') {
    content=null
  }
  const msg:any={role:row.role,content}
  if(row.tool_calls){try{msg.tool_calls=JSON.parse(row.tool_calls)}catch{/* malformed historical tool call */}}
  if(row.tool_call_id)msg.tool_call_id=row.tool_call_id
  return msg as ChatCompletionMessageParam
}

export function loadMessageRecords(sessionId:string,afterId=0):MessageRecord[] {
  const rows=getDb().prepare('SELECT id,created_at,role,content,content_type,tool_calls,tool_call_id FROM messages WHERE session_id=? AND id>? ORDER BY id').all(sessionId,afterId) as MessageRow[]
  return rows.map(row=>({id:row.id,created_at:row.created_at,message:decodeMessage(row)}))
}
// Persist the local-only boundary independently of conversation compaction.
export function markPrivateWorkspaceSession(sessionId: string): void {
  getDb().prepare('INSERT OR IGNORE INTO private_workspace_sessions(session_id) VALUES (?)').run(sessionId)
}
export function isPrivateWorkspaceSession(sessionId: string): boolean {
  return !!getDb().prepare('SELECT 1 FROM private_workspace_sessions WHERE session_id=?').get(sessionId)
}

export function loadMessages(sessionId:string,afterId=0):ChatCompletionMessageParam[]{
  return loadMessageRecords(sessionId,afterId).map(record=>record.message)
}

/** Atomically replace for explicit checkpoint restore, preserving timestamps of
 * surviving messages by their original occurrence. Runtime snapshots should
 * use non-destructive context storage, not this restore primitive. */
export function replaceMessages(sessionId:string,messages:ChatCompletionMessageParam[]):void {
  ensureSaveMessageStatements()
  const d=getDb(),insert=_stmtInsertMessage!
  d.transaction(()=>{
    contextDb().prepare('DELETE FROM session_context WHERE session_id = ?').run(sessionId)
    const times=new Map<string,string[]>()
    for(const r of loadMessageRecords(sessionId)){
      const key=JSON.stringify(r.message)
      const q=times.get(key)??[];q.push(r.created_at);times.set(key,q)
    }
    d.prepare('DELETE FROM messages WHERE session_id=?').run(sessionId)
    for(const m of messages)insert.run(encodeMessage(sessionId,m,times.get(JSON.stringify(m))?.shift()??null))
    d.prepare("UPDATE sessions SET updated_at=datetime('now'),message_count=? WHERE id=?").run(messages.length,sessionId)
  })()
}


function normalizeRow(row: any): SessionInfo {
  return {
    ...row,
    privateWorkspace: isPrivateWorkspaceSession(row.id),
    // Historical rows may carry a literal "~" cwd from before expandTilde.
    cwd: typeof row?.cwd === 'string' ? expandTilde(row.cwd) : row?.cwd,
    mode: (row?.mode === 'chat' ? 'chat' : row?.mode === 'browser' ? 'browser' : row?.mode === 'creator' ? 'creator' : 'code') as SessionMode,
  }
}

export function listSessions(limit = -1, offset = 0): SessionInfo[] {
  const rows=getDb().prepare('SELECT * FROM sessions ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?').all(limit,offset) as any[]
  return rows.map(normalizeRow)
}

/** Search across all session metadata and text-bearing message contents.
 * Literal case-insensitive substring, not LIKE pattern interpolation. */
export function searchSessions(query:string):SessionInfo[] {
  const term=query.trim().slice(0,1000)
  if(!term)return listSessions()
  const rows=getDb().prepare(`SELECT s.* FROM sessions s WHERE
    instr(lower(coalesce(s.title,'')),lower(@term))>0 OR
    instr(lower(s.model),lower(@term))>0 OR instr(lower(s.cwd),lower(@term))>0 OR
    instr(lower(coalesce(s.assistant_name,'')),lower(@term))>0 OR EXISTS(
      SELECT 1 FROM messages m WHERE m.session_id=s.id AND
      CASE WHEN m.content_type='multipart' AND json_valid(m.content) THEN EXISTS(
        SELECT 1 FROM json_each(m.content) p WHERE CASE WHEN json_valid(p.value) AND p.type='object' THEN instr(lower(coalesce(json_extract(p.value,'$.text'),'')),lower(@term))>0 ELSE 0 END)
      ELSE instr(lower(coalesce(m.content,'')),lower(@term))>0 END
    ) ORDER BY s.updated_at DESC,s.id DESC`).all({term}) as any[]
  return rows.map(normalizeRow)
}

export function getSession(sessionId: string): SessionInfo | null {
  const row = getDb().prepare(`SELECT * FROM sessions WHERE id = ?`).get(sessionId) as any
  return row ? normalizeRow(row) : null
}

export function deleteSession(sessionId: string): boolean {
  const d = getDb()
  // Wrap in a transaction so a crash between the two statements can't leave
  // us with orphan messages — and so the row count we return reflects the
  // committed state. With foreign_keys=ON the DELETE on sessions would
  // cascade on its own, but the explicit messages DELETE is kept as
  // belt-and-braces against a future migration that drops the FK.
  const tx = d.transaction((id: string) => {
    d.prepare(`DELETE FROM messages WHERE session_id = ?`).run(id)
    return d.prepare(`DELETE FROM sessions WHERE id = ?`).run(id).changes
  })
  return tx(sessionId) > 0
}

export function updateSessionCost(sessionId: string, promptTokens: number, completionTokens: number, cost: number): void {
  getDb()
    .prepare(`UPDATE sessions SET prompt_tokens = prompt_tokens + ?, completion_tokens = completion_tokens + ?, estimated_cost = estimated_cost + ? WHERE id = ?`)
    .run(promptTokens, completionTokens, cost, sessionId)
}

export function closeDb(): void {
  if (db) { db.close(); db = null }
  // Cached prepared statements hold a reference to the now-closed db.
  // Drop them so the next getDb() rebuild re-prepares against the fresh handle.
  _stmtInsertMessage = null
  _stmtTouchSession = null
  _stmtSaveMessageTx = null
}

export interface AssistantProfile { id: string; name: string; instructions: string; provider: string; model: string }
export function listAssistantProfiles(): AssistantProfile[] {
  return getDb().prepare('SELECT * FROM assistant_profiles ORDER BY name COLLATE NOCASE').all() as AssistantProfile[]
}
export function saveAssistantProfile(input: Omit<AssistantProfile, 'id'> & {id?: string}): AssistantProfile {
  const name = input.name?.trim(), instructions = input.instructions?.trim(), provider = input.provider?.trim(), model = input.model?.trim()
  if (!name || name.length > 80 || !instructions || instructions.length > 32000 || !provider || !model || model.length > 300) throw new Error('Enter a name, instructions and a valid model.')
  const id = input.id || 'asst_' + generateId()
  const d = getDb()
  d.transaction(() => {
    d.prepare('INSERT INTO assistant_profiles (id,name,instructions,provider,model) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,instructions=excluded.instructions,provider=excluded.provider,model=excluded.model').run(id,name,instructions,provider,model)
    d.prepare('UPDATE sessions SET assistant_instructions = ?, assistant_name = ? WHERE assistant_id = ?').run(instructions,name,id)
  })()
  return { id, name, instructions, provider, model }
}
export function deleteAssistantProfile(id: string): boolean {
  // Deleting a profile preserves its conversations and their last instructions.
  return getDb().prepare('DELETE FROM assistant_profiles WHERE id=?').run(id).changes > 0
}
export function openAssistantProfile(id: string, fresh = false): SessionInfo {
  const d = getDb()
  const profile = d.prepare('SELECT * FROM assistant_profiles WHERE id=?').get(id) as AssistantProfile | undefined
  if (!profile) throw new Error('Assistant not found.')
  const prior = !fresh && d.prepare("SELECT id FROM sessions WHERE assistant_id=? ORDER BY updated_at DESC LIMIT 1").get(id) as {id:string}|undefined
  if (prior) return getSession(prior.id)!
  return getSession(createSession(homedir(), profile.provider, profile.model, profile.name, 'chat', profile.id, profile.instructions, profile.name))!
}

// The compaction snapshot is model input only: the transcript retains
// original messages, attachments, tool calls, and its existing session ID.
function contextDb(): Database.Database {
  const d = getDb()
  d.exec(`CREATE TABLE IF NOT EXISTS session_context (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    through_id INTEGER NOT NULL,
    messages TEXT NOT NULL
  )`)
  return d
}

// A process may die between journaling a tool invocation and its result.
// Preserve all recorded results, and mark only unknown results as interrupted;
// downstream providers require each assistant tool call to have a reply.
export function completeInterruptedBatches(messages: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] {
  const safe: ChatCompletionMessageParam[] = []
  let pending = new Set<string>()
  const flush = () => {
    for (const id of pending) safe.push({ role: 'tool', tool_call_id: id, content: 'No result was recorded before interruption. Verify any external effects before retrying.' })
    pending = new Set()
  }
  for (const message of messages) {
    if (message.role === 'tool') {
      if (pending.delete(message.tool_call_id)) safe.push(message)
      continue
    }
    flush()
    safe.push(message)
    if (message.role === 'assistant') for (const call of message.tool_calls ?? []) pending.add(call.id)
  }
  flush()
  return safe
}

export function loadContextMessages(sessionId: string): ChatCompletionMessageParam[] {
  const d = contextDb()
  const snapshot = d.prepare('SELECT * FROM session_context WHERE session_id = ?').get(sessionId) as { through_id: number; messages: string } | undefined
  if (!snapshot) return completeInterruptedBatches(loadMessages(sessionId))
  try {
    const compacted = JSON.parse(snapshot.messages)
    if (Array.isArray(compacted)) return completeInterruptedBatches([...compacted, ...loadMessages(sessionId, snapshot.through_id)])
  } catch { /* use intact transcript */ }
  return completeInterruptedBatches(loadMessages(sessionId))
}

export function saveContextSnapshot(sessionId: string, messages: ChatCompletionMessageParam[]): void {
  const d = contextDb()
  d.transaction(() => {
    const row = d.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE session_id = ?').get(sessionId) as { id: number }
    d.prepare(`INSERT INTO session_context (session_id, through_id, messages) VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET through_id=excluded.through_id, messages=excluded.messages`).run(sessionId, row.id, JSON.stringify(messages))
  })()
}
