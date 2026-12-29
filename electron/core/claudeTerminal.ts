import type { IPty } from 'node-pty'
import { statSync, realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { findClaudeCode } from './claudeCode.js'

export type TerminalSize={cols:number;rows:number}
export type TerminalStart=TerminalSize&{id:string;cwd:string}
type Exit={exitCode:number;signal?:number}
type Disposable={dispose():void}
type PtyHandle=Pick<IPty,'write'|'resize'|'kill'|'onData'|'onExit'>
type TerminalEvents={data:(id:string,data:string)=>void;exit:(id:string,exit:Exit)=>void}
type SpawnNative=(executable:string,cwd:string,size:TerminalSize,args?:string[])=>Promise<PtyHandle>
export const OFFICIAL_WINGET_ARGS=['install','--id','Anthropic.ClaudeCode','--exact'] as const
export async function findWinget():Promise<string|null>{
  if(process.platform!=='win32')return null
  try{const {stdout}=await promisify(execFile)('where.exe',['winget.exe'],{timeout:3000,windowsHide:true});return stdout.split(/\r?\n/).map(x=>x.trim()).find(isAbsolute)??null}catch{return null}
}
type ResolveCli=()=>Promise<string|null>
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,64}$/.test(id)
export function checkedTerminalSize(value:TerminalSize):TerminalSize{
  if(!value||!Number.isInteger(value.cols)||!Number.isInteger(value.rows)||value.cols<2||value.cols>400||value.rows<2||value.rows>200)throw Error('Invalid terminal dimensions.')
  return {cols:value.cols,rows:value.rows}
}
export function checkedTerminalCwd(cwd:string):string{
  if(typeof cwd!=='string'||!isAbsolute(cwd))throw Error('Choose an existing folder before starting.')
  try{const path=realpathSync(cwd);if(!statSync(path).isDirectory())throw Error();return path}
  catch{throw Error('The selected folder is not available. Choose another folder.')}
}
export async function spawnNativeClaude(executable:string,cwd:string,size:TerminalSize,args:string[]=[]):Promise<PtyHandle>{
  const native=await import('node-pty')
  // Launch the installed executable directly. No shell, injected prompt,
  // custom authentication method, permission flags, credential, or agent.
  return native.spawn(executable,args,{name:'xterm-256color',cwd,cols:size.cols,rows:size.rows,env:{...process.env,TERM:'xterm-256color',COLORTERM:'truecolor'}})
}
type Active={id:string;pty:PtyHandle;listeners:Disposable[];events:TerminalEvents}
export class ClaudeTerminalHost{
  private active:Active|null=null
  private pendingId:string|null=null
  constructor(private resolveCli:ResolveCli=findClaudeCode,private spawn:SpawnNative=spawnNativeClaude,private resolveInstaller:ResolveCli=findWinget,private installerArgs:readonly string[]=OFFICIAL_WINGET_ARGS,private clientName='Claude Code'){}
  async start(request:TerminalStart,events:TerminalEvents,kind:'claude'|'install'='claude'):Promise<void>{
    if(this.active||this.pendingId)throw Error(`A ${this.clientName} session is already open.`)
    if(!request||!validId(request.id))throw Error('Invalid session identifier.')
    const size=checkedTerminalSize(request),cwd=checkedTerminalCwd(request.cwd),id=request.id
    this.pendingId=id
    let pty:PtyHandle|undefined
    try{
      const executable=await (kind==='install'?this.resolveInstaller():this.resolveCli())
      if(!executable||!isAbsolute(executable))throw Error(kind==='install'?'WinGet is not available. Use the official installation link.':`Install the official ${this.clientName} client, then refresh.`)
      if(this.pendingId!==id)throw Error('Session cancelled.')
      pty=await this.spawn(executable,cwd,size,kind==='install'?[...this.installerArgs]:[])
      if(this.pendingId!==id){pty.kill();pty=undefined;throw Error('Session cancelled.')}
      const active:Active={id,pty,listeners:[],events}
      this.active=active
      active.listeners.push(pty.onData(data=>{
        if(this.active===active)events.data(id,data)
      }),pty.onExit(exit=>{
        if(this.active!==active)return
        this.active=null
        for(const listener of active.listeners)listener.dispose()
        events.exit(id,exit)
      }))
    }catch(error){
      if(pty&&this.active?.pty!==pty){try{pty.kill()}catch{}}
      if(this.active?.id===id)this.stop(id)
      throw error
    }finally{if(this.pendingId===id)this.pendingId=null}
  }
  write(id:unknown,data:unknown):boolean{
    if(!validId(id)||this.active?.id!==id||typeof data!=='string'||data.length>16_384)return false
    try{this.active.pty.write(data);return true}catch{return false}
  }
  resize(id:unknown,size:TerminalSize):boolean{
    if(!validId(id)||this.active?.id!==id)return false
    try{const {cols,rows}=checkedTerminalSize(size);this.active.pty.resize(cols,rows);return true}catch{return false}
  }
  stop(id?:unknown):boolean{
    if(id!==undefined&&!validId(id))return false
    let stopped=false
    if(this.pendingId&&(id===undefined||this.pendingId===id)){this.pendingId=null;stopped=true}
    const active=this.active
    if(!active||(id!==undefined&&id!==active.id))return stopped
    // Native PTY shutdown, including the console's own subprocesses. Do not
    // claim a stop if the native call actually throws before exiting.
    try{active.pty.kill()}catch{return false}
    if(this.active===active){this.active=null;for(const listener of active.listeners)listener.dispose()}
    return true
  }
}

/** Disposable build-smoke fixture, not callable through application IPC.
 * Verify the packaged node-pty binary can allocate, resize, send input,
 * receive program output, and close. It never launches Claude or signs in. */
export async function smokeNativePty():Promise<boolean>{
  const native=await import('node-pty')
  const win=process.platform==='win32'
  const pty=native.spawn(win?(process.env.ComSpec||'cmd.exe'):'/bin/sh',win?['/d','/q']:[],{name:'xterm-256color',cwd:homedir(),cols:80,rows:24,env:process.env})
  return new Promise(resolve=>{
    let finished=false,output=''
    const subscriptions:{data?:Disposable;exit?:Disposable;timer?:ReturnType<typeof setTimeout>}={}
    const finish=(ok:boolean)=>{
      if(finished)return
      finished=true
      if(subscriptions.timer)clearTimeout(subscriptions.timer)
      subscriptions.data?.dispose();subscriptions.exit?.dispose()
      try{pty.kill()}catch{}
      resolve(ok)
    }
    subscriptions.data=pty.onData(text=>{output=(output+text).slice(-16_384);if(output.includes('CMX_PTY_ROUNDTRIP_OK'))finish(true)})
    subscriptions.exit=pty.onExit(()=>finish(false))
    subscriptions.timer=setTimeout(()=>finish(false),10_000)
    try{
      pty.resize(96,28)
      if(win){pty.write('set CMX_PTY_A=ROUNDTRIP\r');pty.write('echo CMX_PTY_%CMX_PTY_A%_OK\r')}
      else pty.write("printf '%s%s\\n' 'CMX_PTY_' 'ROUNDTRIP_OK'\n")
    }catch{finish(false)}
  })
}
