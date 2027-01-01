import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, realpathSync, unlinkSync, writeSync, type Stats } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve, sep, parse, win32 } from 'node:path'

export const MAX_WORKSPACE_COPY_BYTES = 32 * 1024 * 1024
const CHUNK = 64 * 1024
const outside = (p: string): boolean => isAbsolute(p) || p === '..' || p.startsWith('../') || p.startsWith('..\\')
const samePath = (a: string,b: string): boolean => relative(a,b) === ''
const identity = (a: Stats,b: Stats): boolean => a.dev === b.dev && a.ino === b.ino
const sameSource = (a: Stats,b: Stats): boolean => identity(a,b) && b.isFile() && b.nlink === 1 && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
function present(path: string): Stats | null {
  try { return lstatSync(path) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e }
}
interface DirectoryIdentity {path:string; stat:Stats}
export interface WorkspaceCopyPlan {
  source: string
  destination: string
  sourceParts: string[]
  destinationParts: string[]
  root: string
  sourceStat: Stats
  sourceParents: DirectoryIdentity[]
  destinationParents: DirectoryIdentity[]
}
export type WorkspaceCopyCheck = {ok:true;plan:WorkspaceCopyPlan} | {ok:false;reason:string}

class CopyRefusal extends Error {}
function refuse(reason:string):never { throw new CopyRefusal(reason) }

function canonicalRelativePath(raw: unknown,selected:string,root:string):string[] {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || raw.startsWith('~') || /^[\\/]{2}/.test(raw) || Array.from(raw).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) refuse('Provide an ordinary in-project path without aliases or control characters.')
  if (process.platform !== 'win32' && (win32.isAbsolute(raw) && !isAbsolute(raw) || raw.includes('\\')) || /^[A-Za-z]:[^\\/]/.test(raw)) refuse('Use a path for this computer, not a drive-relative or foreign path.')
  const target = resolve(selected,raw)
  let rel = relative(selected,target)
  // A selected project may be reached through a parent alias (e.g. macOS
  // /tmp). Accept the canonical absolute path too, never an out-of-root path.
  if (isAbsolute(raw) && outside(rel)) rel = relative(root,target)
  if (!rel || outside(rel)) refuse('Both files must be inside the selected project.')
  const parts = rel.split(sep).filter(Boolean)
  if (process.platform === 'win32' && parts.some(p=>/[:*?"<>|]/.test(p) || /[ .]$/.test(p) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p))) refuse('Windows device names, alternate streams and ambiguous filenames are not supported.')
  return parts
}

function inspectParents(root:string,rootStat:Stats,parts:readonly string[]):DirectoryIdentity[] {
  const parents:DirectoryIdentity[]=[{path:root,stat:rootStat}]
  let path=root
  for (const part of parts.slice(0,-1)) {
    path=resolve(path,part)
    const stat=present(path)
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink() || !samePath(path,realpathSync(path))) refuse('Parent folders must already exist as ordinary directories; links and junctions are not supported.')
    parents.push({path,stat})
  }
  return parents
}

/** Shared policy/executor inspection. No copying into a home/root workspace,
 * no directory creation, no links, no existing destination, no unbounded read. */
export function inspectWorkspaceCopy(cwd:string,args:Record<string,unknown>):WorkspaceCopyCheck {
  try {
    if (Object.keys(args).some(key=>key!=='source'&&key!=='destination')) refuse('copy_file accepts only source and destination. Overwrite is never supported.')
    const selected=resolve(cwd)
    const selectedStat=lstatSync(selected)
    if (!selectedStat.isDirectory() || selectedStat.isSymbolicLink()) refuse('Select an ordinary project directory first.')
    const root=realpathSync(selected)
    const rootStat=lstatSync(root)
    const home=realpathSync(homedir())
    if (samePath(root,parse(root).root) || !outside(relative(root,home)) || !rootStat.isDirectory() || rootStat.isSymbolicLink() || !identity(rootStat,selectedStat)) refuse('Select a dedicated project directory, not your home or drive root.')
    const sourceParts=canonicalRelativePath(args.source,selected,root)
    const destinationParts=canonicalRelativePath(args.destination,selected,root)
    const source=resolve(root,...sourceParts),destination=resolve(root,...destinationParts)
    if (samePath(source,destination)) refuse('Source and destination must be different files.')
    const sourceParents=inspectParents(root,rootStat,sourceParts)
    const destinationParents=inspectParents(root,rootStat,destinationParts)
    const sourceStat=present(source)
    if (!sourceStat || !sourceStat.isFile() || sourceStat.isSymbolicLink() || sourceStat.nlink!==1 || !samePath(source,realpathSync(source))) refuse('Source must be an existing ordinary unlinked file inside the project.')
    if (sourceStat.size>MAX_WORKSPACE_COPY_BYTES) refuse('Source exceeds the 32 MiB exact-copy limit.')
    if (present(destination)) refuse('Destination already exists (including links). Choose a new path; copy_file never overwrites.')
    return {ok:true,plan:{source,destination,root,sourceParts,destinationParts,sourceStat,sourceParents,destinationParents}}
  } catch (e) {
    return {ok:false,reason:e instanceof CopyRefusal?e.message:'Could not safely inspect the selected project files.'}
  }
}

function sameParents(parents:readonly DirectoryIdentity[]):boolean {
  try {return parents.every(({path,stat})=>{const current=lstatSync(path);return current.isDirectory()&&!current.isSymbolicLink()&&identity(stat,current)&&samePath(path,realpathSync(path))})}catch{return false}
}
function sameNamedFile(path:string,stat:Stats):boolean {
  try {const current=lstatSync(path);return current.isFile()&&!current.isSymbolicLink()&&current.nlink===1&&identity(stat,current)&&samePath(path,realpathSync(path))}catch{return false}
}
function checkAbort(signal?:AbortSignal):void {if(signal?.aborted)refuse('Copy was stopped before completion.')}
function noFollow():number { return process.platform==='win32' ? 0 : (constants.O_NOFOLLOW ?? 0) }

/** Deterministic byte copy, including CRLF, final newlines, BOMs and arbitrary
 * binary data. Exclusive new-file open, checked file handles, bounded chunked
 * reads and writes, source stability and destination SHA-256 readback. No shell
 * or model text reconstruction. Parent identities are rechecked before/after
 * I/O; Node's portable path API does not provide a cross-platform openat lock
 * against a hostile concurrent filesystem actor replacing parent directories. */
export function copyWorkspaceFile(cwd:string,args:Record<string,unknown>,signal?:AbortSignal):string {
  const checked=inspectWorkspaceCopy(cwd,args)
  if(!checked.ok)return `Error copying file: ${checked.reason}`
  const plan=checked.plan
  let sourceFd:number|undefined,destinationFd:number|undefined,destinationStat:Stats|undefined
  let created=false,verified=false
  let failure=''
  try {
    checkAbort(signal)
    if(!sameParents(plan.sourceParents)||!sameParents(plan.destinationParents))refuse('A project folder changed; inspect the files again.')
    sourceFd=openSync(plan.source,constants.O_RDONLY|noFollow())
    const initial=fstatSync(sourceFd)
    if(!sameSource(plan.sourceStat,initial)||!sameNamedFile(plan.source,initial))refuse('Source changed before copying; inspect it again.')
    checkAbort(signal)
    if(!sameParents(plan.destinationParents)||present(plan.destination))refuse('Destination or parent changed; choose a new path.')
    destinationFd=openSync(plan.destination,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|noFollow(),0o600)
    created=true
    destinationStat=fstatSync(destinationFd)
    if(!destinationStat.isFile()||destinationStat.nlink!==1||!sameNamedFile(plan.destination,destinationStat)||!sameParents(plan.destinationParents))refuse('Could not confirm the exclusive new destination inside the project.')
    const buffer=Buffer.allocUnsafe(CHUNK)
    const sourceHash=createHash('sha256')
    let offset=0
    while(offset<initial.size){
      checkAbort(signal)
      const count=readSync(sourceFd,buffer,0,Math.min(buffer.length,initial.size-offset),offset)
      if(count<=0)refuse('Source changed during copying; no verified copy was produced.')
      sourceHash.update(buffer.subarray(0,count))
      let written=0
      while(written<count){
        const n=writeSync(destinationFd,buffer,written,count-written,offset+written)
        if(n<=0)refuse('Could not finish writing the destination.')
        written+=n
      }
      offset+=count
    }
    if(readSync(sourceFd,buffer,0,1,offset)!==0 || !sameSource(initial,fstatSync(sourceFd)) || !sameNamedFile(plan.source,initial) || !sameParents(plan.sourceParents))refuse('Source changed during copying; no verified copy was produced.')
    checkAbort(signal)
    fsyncSync(destinationFd)
    const destinationBeforeRead=fstatSync(destinationFd)
    const destinationHash=createHash('sha256')
    let readback=0
    while(readback<offset){
      checkAbort(signal)
      const count=readSync(destinationFd,buffer,0,Math.min(buffer.length,offset-readback),readback)
      if(count<=0)refuse('Destination readback was incomplete.')
      destinationHash.update(buffer.subarray(0,count))
      readback+=count
    }
    const destinationAfter=fstatSync(destinationFd)
    if(readSync(destinationFd,buffer,0,1,offset)!==0 || destinationAfter.size!==offset || !sameSource(destinationBeforeRead,destinationAfter) || !identity(destinationStat,destinationAfter)||!sameNamedFile(plan.destination,destinationAfter)||!sameParents(plan.destinationParents)||!sameSource(initial,fstatSync(sourceFd))||!sameNamedFile(plan.source,initial)||!sameParents(plan.sourceParents)||sourceHash.digest('hex')!==destinationHash.digest('hex'))refuse('Exact byte verification failed or a file changed during copying.')
    checkAbort(signal)
    verified=true
    return `✅ Copied ${offset} bytes exactly (SHA-256 verified) to ${plan.destinationParts.join(sep)}`
  } catch (e) {
    failure=e instanceof CopyRefusal?e.message:'The file copy could not be safely completed.'
  } finally {
    if(sourceFd!==undefined)try{closeSync(sourceFd)}catch{/* best effort */}
    if(destinationFd!==undefined)try{closeSync(destinationFd)}catch{/* best effort */}
    // Only clean up a partial file that we exclusively created and can still
    // prove has the same identity at the same ordinary in-project path.
    if(created&&!verified){
      try {
        if(destinationStat&&sameParents(plan.destinationParents)&&sameNamedFile(plan.destination,destinationStat))unlinkSync(plan.destination)
        else failure+=' A partial destination may remain; inspect it before retrying.'
      }catch{failure+=' A partial destination may remain; inspect it before retrying.'}
    }
  }
  return `Error copying file: ${failure}`
}
