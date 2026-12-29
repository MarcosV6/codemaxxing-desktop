// Native Claude Code handoff. The user owns the official CLI and its auth.
// No credentials or transcript are read from Claude's account files.
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { existsSync } from 'node:fs'

const run=promisify(execFile)
type ClaudeStatus={installed:boolean;loggedIn?:boolean;subscription?:boolean}
export const CLAUDE_INSTALL_URL='https://code.claude.com/docs/en/setup'
export function parseClaudeCodeStatus(raw:string):ClaudeStatus{
  try{
    const data=JSON.parse(raw)
    if(typeof data.loggedIn!=='boolean')return {installed:true}
    return {installed:true,loggedIn:data.loggedIn,subscription:data.loggedIn&&data.authMethod==='claude.ai'}
  }catch{return {installed:true}}
}
export async function findClaudeCode():Promise<string|null>{
  const windows=process.platform==='win32'
  const likely=join(homedir(),'.local','bin',windows?'claude.exe':'claude')
  if(existsSync(likely))return likely
  // WinGet updates PATH asynchronously; its portable link is usable immediately.
  const wingetLink=windows&&process.env.LOCALAPPDATA?join(process.env.LOCALAPPDATA,'Microsoft','WinGet','Links','claude.exe'):null
  if(wingetLink&&existsSync(wingetLink))return wingetLink
  try{
    const {stdout}=await run(windows?'where.exe':'which',[windows?'claude.exe':'claude'],{timeout:3000,windowsHide:true})
    return stdout.split(/\r?\n/).map(x=>x.trim()).find(p=>isAbsolute(p)&&existsSync(p))??null
  }catch{return null}
}
export async function claudeCodeStatus():Promise<ClaudeStatus>{
  const executable=await findClaudeCode()
  if(!executable)return {installed:false}
  try{
    const {stdout}=await run(executable,['auth','status'],{cwd:homedir(),timeout:7000,windowsHide:true,maxBuffer:64*1024})
    return parseClaudeCodeStatus(stdout)
  }catch(error){
    // The official client returns code 1 when logged out. Never return its
    // raw status or account metadata, and don't treat a timeout as logout.
    const e=error as {code?:unknown;stdout?:unknown}
    if(e.code===1&&typeof e.stdout==='string')return parseClaudeCodeStatus(e.stdout)
    return {installed:true}
  }
}
export function nativeClaudeLaunch(executable:string,platform=process.platform){
  if(!isAbsolute(executable))throw Error('Claude Code path must be absolute.')
  if(platform==='win32')return {
    command:'powershell.exe',args:['-NoProfile','-NonInteractive','-Command','Start-Process -FilePath $env:CMX_CLAUDE_CODE_EXECUTABLE -WorkingDirectory $env:CMX_CLAUDE_CODE_HOME'],
  }
  if(platform==='darwin')return {command:'osascript',args:['-e','tell application "Terminal" to do script ("cd " & quoted form of (system attribute "CMX_CLAUDE_CODE_HOME") & "; " & quoted form of (system attribute "CMX_CLAUDE_CODE_EXECUTABLE"))','-e','tell application "Terminal" to activate']}
  return {command:'x-terminal-emulator',args:['-e',executable]}
}
export async function openClaudeCode():Promise<void>{
  const executable=await findClaudeCode()
  if(!executable)throw Error('Install the official Claude Code client, then reopen CodeMaxxing.')
  const {command,args}=nativeClaudeLaunch(executable)
  const env={...process.env,CMX_CLAUDE_CODE_EXECUTABLE:executable,CMX_CLAUDE_CODE_HOME:homedir()}
  // No application credentials are passed. The terminal has the user's own
  // normal environment, and the official CLI owns all login choices.
  if(process.platform==='linux'){
    await new Promise<void>((resolve,reject)=>{
      const child=spawn(command,args,{cwd:homedir(),env,detached:true,stdio:'ignore'})
      child.once('spawn',()=>{child.unref();resolve()});child.once('error',reject)
    })
  }else await run(command,args,{cwd:homedir(),env,timeout:10000,windowsHide:true,maxBuffer:64*1024})
}
