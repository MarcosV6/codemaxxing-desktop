import { afterAll, expect, it, vi } from 'vitest'
import { rmSync } from 'node:fs'
const {home}=await vi.hoisted(async()=>{
  const os=await import('node:os'),fs=await import('node:fs'),path=await import('node:path')
  return {home:fs.mkdtempSync(path.join(os.tmpdir(),'cm-memory-literal-'))}
})
vi.mock('os',()=>({homedir:()=>home}))
import * as memory from '../electron/core/memory'
import { executeTool,TaskTracker } from '../electron/core/tools'

afterAll(()=>{memory.closeDb();rmSync(home,{recursive:true,force:true})})

it('persists exact synthetic literal through native remember and SQLite close/reopen without normalizing or crossing scopes',async()=>{
  const literal='  Fixture codename: QwEN-A_27.09!_Δ-007  '
  const ctx={cwd:home,scope:'synthetic-A',taskTracker:new TaskTracker()}
  expect(await executeTool('remember',{type:'project',key:'fixture-literal',content:literal},ctx)).toMatch(/^Saved memory #/)
  memory.closeDb()
  expect(memory.listAll('project','synthetic-A')).toEqual([expect.objectContaining({key:'fixture-literal',content:literal})])
  expect(memory.buildMemoryContext('synthetic-A')).toContain(literal)
  expect(await executeTool('recall',{query:''},ctx)).toContain(literal)
  expect(memory.buildMemoryContext('synthetic-B')).toBeNull()
  expect(memory.listAll('project','synthetic-B')).toEqual([])
})
