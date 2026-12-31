import { beforeAll, afterAll, describe, expect,it,vi } from 'vitest'
import { rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
const {home}=await vi.hoisted(async()=>{const os=await import('node:os');const fs=await import('node:fs');const path=await import('node:path');return {home:fs.mkdtempSync(path.join(os.tmpdir(),'cmx-history-'))}})
vi.mock('os',()=>({homedir:()=>home}))
import * as sessions from '../electron/core/sessions'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
const parts=[{type:'text' as const,text:'picture fixture'},{type:'image_url' as const,image_url:{url:'data:image/png;base64,AAAA'}}]
const toolCall={id:'call_1',type:'function' as const,function:{name:'fixture',arguments:'{"arg":1}'}}
const dbPath=join(home,'.codemaxxing-mac','sessions.db')
beforeAll(()=>{
  mkdirSync(join(home,'.codemaxxing-mac'),{recursive:true})
  const db=new Database(dbPath)
  db.exec(`CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,cwd TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),updated_at TEXT NOT NULL DEFAULT (datetime('now')),message_count INTEGER NOT NULL DEFAULT 0,prompt_tokens INTEGER NOT NULL DEFAULT 0,completion_tokens INTEGER NOT NULL DEFAULT 0,estimated_cost REAL NOT NULL DEFAULT 0);
  CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT NOT NULL,role TEXT NOT NULL,content TEXT,tool_calls TEXT,tool_call_id TEXT,created_at TEXT NOT NULL DEFAULT (datetime('now')));
  INSERT INTO sessions(id,title,cwd,provider,model) VALUES ('old','Legacy','/tmp','custom','fixture');`)
  const insert=db.prepare('INSERT INTO messages(session_id,role,content,created_at) VALUES (?,?,?,?)')
  insert.run('old','user','{"legacy":"valid JSON"}','2025-12-01 12:01:02')
  insert.run('old','assistant','[1,2,3]','2025-12-01 12:01:03')
  insert.run('old','user',JSON.stringify(parts),'2025-12-01 12:01:04')
  insert.run('old','user','[{"type":"text","text":"literal"}]','2025-12-01 12:01:05')
  db.close()
})
afterAll(()=>{sessions.closeDb();rmSync(home,{recursive:true,force:true})})
describe('history content and metadata',()=>{
  it('migrates ambiguous legacy text without changing bytes, recognizes old images',()=>{
    const records=sessions.loadMessageRecords('old')
    expect(records.map(r=>r.message.content)).toEqual(['{"legacy":"valid JSON"}','[1,2,3]',parts,'[{"type":"text","text":"literal"}]'])
    expect(records[0].created_at).toBe('2025-12-01 12:01:02')
    expect(sessions.loadMessages('old',records[1].id)).toEqual(records.slice(2).map(r=>r.message))
    const raw=new Database(dbPath,{readonly:true})
    expect(raw.prepare("SELECT content FROM messages WHERE id=1").get()).toEqual({content:'{"legacy":"valid JSON"}'})
    raw.close()
  })
  it('round trips JSON text, exact matching literal image array, actual image and tool calls',()=>{
    const id=sessions.createSession(home,'custom','fixture','roundtrip','chat')
    const messages:ChatCompletionMessageParam[]=[
      {role:'user',content:'{"x":1}'},
      {role:'assistant',content:'[1,2,3]'},
      {role:'user',content:JSON.stringify(parts)},
      {role:'user',content:parts},
      {role:'assistant',content:null,tool_calls:[toolCall]},
      {role:'tool',content:'{"result":true}',tool_call_id:'call_1'},
    ]
    for(const m of messages)sessions.saveMessage(id,m)
    expect(sessions.loadMessages(id)).toEqual(messages)
    const records=sessions.loadMessageRecords(id)
    sessions.closeDb()
    expect(sessions.loadMessages(id)).toEqual(messages)
    sessions.replaceMessages(id,messages)
    expect(sessions.loadMessageRecords(id).map(x=>x.created_at)).toEqual(records.map(x=>x.created_at))
  })
  it('lists 205+ sessions and searches hidden history including multipart text',()=>{
    const id=sessions.createSession(home,'custom','fixture','old needle','chat')
    sessions.saveMessage(id,{role:'user',content:'A distinctive full text phrase'})
    const raw=new Database(dbPath)
    raw.prepare("UPDATE sessions SET updated_at='2020-01-01 00:00:00' WHERE id=?").run(id);raw.close()
    for(let i=0;i<205;i++)sessions.createSession(home,'custom','fixture','bulk '+i,'chat')
    expect(sessions.listSessions(200).find(s=>s.id===id)).toBeUndefined()
    expect(sessions.listSessions().find(s=>s.id===id)).toBeTruthy()
    expect(sessions.listSessions(30,200)).toContainEqual(expect.objectContaining({id}))
    expect(sessions.searchSessions('FULL TEXT PHRASE').map(s=>s.id)).toEqual([id])
    expect(sessions.searchSessions('picture fixture')).toContainEqual(expect.objectContaining({title:'roundtrip'}))
    expect(sessions.searchSessions('does not exist')).toEqual([])
  })
})

it('preserves the private-workspace session boundary across restarts and history replacement',()=>{
  const id=sessions.createSession(home,'lmstudio','fixture','Private Google workspace','chat')
  const other=sessions.createSession(home,'openai','fixture','Unrelated chat','chat')
  expect(sessions.isPrivateWorkspaceSession(id)).toBe(false)
  sessions.markPrivateWorkspaceSession(id)
  sessions.markPrivateWorkspaceSession(id)
  sessions.saveMessage(id,{role:'user',content:'fixture'})
  sessions.replaceMessages(id,[])
  sessions.closeDb()
  expect(sessions.isPrivateWorkspaceSession(id)).toBe(true)
  expect(sessions.isPrivateWorkspaceSession(other)).toBe(false)
})
