import { beforeEach, afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStorage, WorkspaceConflict, WorkspaceDataError } from '../electron/core/workspaceStorage'
let root:string
beforeEach(()=>{root=mkdtempSync(join(tmpdir(),'cm-workspace-storage-'))})
afterEach(()=>rmSync(root,{recursive:true,force:true}))
it('loads legacy document JSON and rejects stale revision saves between two storage instances',()=>{
 const path=join(root,'documents.json')
 writeFileSync(path,JSON.stringify({documents:[{id:'legacy',title:'Original',content:'base',updatedAt:1}]}))
 const a=new WorkspaceStorage(root),b=new WorkspaceStorage(root)
 const revision=a.listDocuments()[0].updatedAt
 const first=b.saveDocument({id:'legacy',title:'Original',content:'first writer',expectedUpdatedAt:revision})
 expect(first.updatedAt).toBeGreaterThan(revision)
 expect(()=>a.saveDocument({id:'legacy',title:'Original',content:'stale writer',expectedUpdatedAt:revision})).toThrow(WorkspaceConflict)
 expect(a.listDocuments()[0].content).toBe('first writer')
 expect(()=>a.saveDocument({id:'legacy',title:'Original',content:'missing CAS'})).toThrow(WorkspaceConflict)
 expect(readdirSync(root).filter(p=>p.endsWith('.tmp'))).toEqual([])
})
it('rejects stale delete, refuses saving a deleted ID, and permits explicit saving as new copy',()=>{
 const storage=new WorkspaceStorage(root)
 const first=storage.saveDocument({title:'doc',content:'hello'})
 const changed=storage.saveDocument({id:first.id,title:'doc',content:'changed',expectedUpdatedAt:first.updatedAt})
 expect(()=>storage.deleteDocument(first.id,first.updatedAt)).toThrow(WorkspaceConflict)
 storage.deleteDocument(first.id,changed.updatedAt)
 expect(()=>storage.saveDocument({id:first.id,title:'doc',content:'draft',expectedUpdatedAt:changed.updatedAt})).toThrow(WorkspaceConflict)
 const copy=storage.saveDocument({title:'copy',content:'draft'})
 expect(copy.id).not.toBe(first.id);expect(storage.listDocuments()).toEqual([copy])
})
it('fails closed on malformed JSON or schema without replacing the original bytes',()=>{
 const storage=new WorkspaceStorage(root)
 const docs=join(root,'documents.json'),notes=join(root,'notes.json')
 const invalidDoc='{"documents":[{"id":"fixture","content":"preserve original"}]}'
 const invalidNotes='{"notes":[{"id":"fixture"}],"tasks":[]}'
 writeFileSync(docs,invalidDoc);writeFileSync(notes,invalidNotes)
 expect(()=>storage.listDocuments()).toThrow(WorkspaceDataError)
 expect(()=>storage.saveDocument({title:'new',content:'new'})).toThrow(WorkspaceDataError)
 expect(()=>storage.changeNotes(s=>s.notes.push({id:'x',text:'x',createdAt:1}))).toThrow(WorkspaceDataError)
 expect(readFileSync(docs,'utf8')).toBe(invalidDoc);expect(readFileSync(notes,'utf8')).toBe(invalidNotes)
})
it('serializes note/task updates and preserves current values across instances',()=>{
 const a=new WorkspaceStorage(root),b=new WorkspaceStorage(root)
 a.changeNotes(s=>s.notes.push({id:'n',text:'note',createdAt:1}))
 b.changeNotes(s=>s.tasks.push({id:'t',text:'task',createdAt:1,done:false}))
 a.changeNotes(s=>{s.tasks[0].done=true})
 expect(b.listNotes()).toEqual({notes:[{id:'n',text:'note',createdAt:1}],tasks:[{id:'t',text:'task',createdAt:1,done:true}]})
 expect(readdirSync(root).filter(p=>p.endsWith('.tmp'))).toEqual([])
})
