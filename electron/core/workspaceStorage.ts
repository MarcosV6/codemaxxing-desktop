import Database from 'better-sqlite3'
import { mkdirSync, readFileSync, openSync, closeSync, writeFileSync, fsyncSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export interface DocumentRecord { id: string; title: string; content: string; updatedAt: number }
export interface NoteRecord { id: string; text: string; createdAt: number }
export interface TaskRecord extends NoteRecord { done: boolean }
interface Documents { documents: DocumentRecord[] }
interface Notes { notes: NoteRecord[]; tasks: TaskRecord[] }
export class WorkspaceConflict extends Error {}
export class WorkspaceDataError extends Error {}

function validArray<T>(v: unknown, test: (row: any) => boolean): v is T[] {
  if (!Array.isArray(v) || !v.every(test)) return false
  return new Set(v.map(x=>x.id)).size === v.length
}
function validId(row:any) { return !!row && typeof row === 'object' && typeof row.id === 'string' && !!row.id }
const validDoc = (row:any) => validId(row) && typeof row.title==='string' && typeof row.content==='string' && Number.isSafeInteger(row.updatedAt)
const validNote = (row:any) => validId(row) && typeof row.text==='string' && Number.isSafeInteger(row.createdAt)
const validTask = (row:any) => validNote(row) && typeof row.done==='boolean'
function docsValid(v: any): v is Documents {return !!v && validArray<DocumentRecord>(v.documents, validDoc)}
function notesValid(v: any): v is Notes {return !!v && validArray<NoteRecord>(v.notes,validNote) && validArray<TaskRecord>(v.tasks,validTask)}

function readStore<T>(path:string, defaults:()=>T, validate:(x:unknown)=>x is T):T {
  let text:string
  try { text=readFileSync(path,'utf8') }
  catch (err:any) {
    if (err?.code==='ENOENT') return defaults()
    throw new WorkspaceDataError('Could not read the saved workspace. Existing data was not changed.')
  }
  try { const value:unknown=JSON.parse(text); if(validate(value))return value }
  catch { /* refuse to overwrite malformed data */ }
  throw new WorkspaceDataError('Saved workspace data is malformed. The original file has been left untouched; restore a valid backup before saving.')
}

/** Commit complete JSON bytes atomically in the same directory. The original
 * remains intact if writing or replacement fails; directory fsync is best effort
 * on filesystems that permit it (Windows does not support opening directories). */
function atomicWrite(path:string,value:unknown) {
  const dir=dirname(path)
  mkdirSync(dir,{recursive:true,mode:0o700})
  const temp=join(dir,'.workspace-'+randomUUID()+'.tmp')
  let fd:number|undefined
  try{
    fd=openSync(temp,'wx',0o600)
    writeFileSync(fd,JSON.stringify(value,null,2),'utf8')
    fsyncSync(fd);closeSync(fd);fd=undefined
    renameSync(temp,path)
    try { const dirFd=openSync(dir,'r'); try{fsyncSync(dirFd)}finally{closeSync(dirFd)} } catch { /* platform-specific */ }
  }finally{
    if(fd!==undefined)try{closeSync(fd)}catch{/* already closed */}
    try{unlinkSync(temp)}catch{/* moved or not created */}
  }
}

/** A SQLite IMMEDIATE transaction is a crash-released, cross-process write
 * lock. Retain the existing JSON format and avoid stale manual lock files.
 * Read/current-revision check/write run synchronously under the lock. */
export class WorkspaceStorage {
  private readonly docsPath:string
  private readonly notesPath:string
  constructor(private dir:string){
    this.docsPath=join(dir,'documents.json'); this.notesPath=join(dir,'notes.json')
  }
  private mutation<R>(run:()=>R):R {
    mkdirSync(this.dir,{recursive:true,mode:0o700})
    const db=new Database(join(this.dir,'workspace-write-lock.db'))
    try{
      db.pragma('busy_timeout = 1500')
      return db.transaction(run).immediate()
    } finally {db.close()}
  }
  listDocuments():DocumentRecord[]{return readStore(this.docsPath,()=>({documents:[]}),docsValid).documents}
  saveDocument(input:{id?:string;title:string;content:string;expectedUpdatedAt?:number}):DocumentRecord{
    if(typeof input.title!=='string'||typeof input.content!=='string')throw Error('Invalid document.')
    return this.mutation(()=>{
      const store=readStore(this.docsPath,()=>({documents:[]}),docsValid)
      const docs=store.documents
      if(input.id!==undefined){
        const doc=docs.find(d=>d.id===input.id)
        if(!doc)throw new WorkspaceConflict('The document was deleted. Save your draft as a new copy.')
        if(!Number.isSafeInteger(input.expectedUpdatedAt)||doc.updatedAt!==input.expectedUpdatedAt)throw new WorkspaceConflict('The saved document changed. Save your draft as a copy or reload.')
        doc.title=input.title||'Untitled';doc.content=input.content;doc.updatedAt=Math.max(Date.now(),doc.updatedAt+1)
        atomicWrite(this.docsPath,store);return {...doc}
      }
      const doc={id:randomUUID(),title:input.title||'Untitled',content:input.content,updatedAt:Date.now()}
      docs.unshift(doc);atomicWrite(this.docsPath,store);return doc
    })
  }
  deleteDocument(id:string,expectedUpdatedAt:number|undefined):void {
    this.mutation(()=>{
      const store=readStore(this.docsPath,()=>({documents:[]}),docsValid)
      const doc=store.documents.find(d=>d.id===id)
      if(!doc||!Number.isSafeInteger(expectedUpdatedAt)||doc.updatedAt!==expectedUpdatedAt)throw new WorkspaceConflict('The document has changed or been deleted. Reload before deleting.')
      store.documents=store.documents.filter(d=>d.id!==id);atomicWrite(this.docsPath,store)
    })
  }
  listNotes():Notes{return readStore(this.notesPath,()=>({notes:[],tasks:[]}),notesValid)}
  changeNotes<R>(update:(store:Notes)=>R):R{
    return this.mutation(()=>{
      const store=this.listNotes(), result=update(store)
      if(!notesValid(store))throw Error('Invalid notes or tasks.')
      atomicWrite(this.notesPath,store);return result
    })
  }
}
