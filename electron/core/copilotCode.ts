// Official GitHub Copilot CLI, not a private CAPI client. The official CLI
// owns its account, model choices and permissions.
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const run=promisify(execFile)
export const COPILOT_INSTALL_URL='https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli'
export const COPILOT_WORKSPACE_NOTICE='GitHub Copilot subscriptions use the official Copilot CLI. Open Workspaces → GitHub Copilot, sign in there, and use its /model picker. Choose another provider for standard CodeMaxxing chats.'
export const OFFICIAL_COPILOT_WINGET_ARGS=['install','--id','GitHub.Copilot','--exact'] as const

export async function findCopilotCode():Promise<string|null>{
  const windows=process.platform==='win32',home=homedir()
  const npmBin=windows&&process.env.APPDATA?join(process.env.APPDATA,'npm','node_modules','@github'):null
  const nativePackage=process.arch==='arm64'?'copilot-win32-arm64':'copilot-win32-x64'
  const candidates=[join(home,'.local','bin',windows?'copilot.exe':'copilot'),
    ...(windows&&process.env.LOCALAPPDATA?[join(process.env.LOCALAPPDATA,'Microsoft','WinGet','Links','copilot.exe')]:[]),
    ...(npmBin?[join(npmBin,nativePackage,'copilot.exe'),join(npmBin,'copilot','node_modules','@github',nativePackage,'copilot.exe')]:[])]
  for(const path of candidates)if(existsSync(path))return path
  try{
    const {stdout}=await run(windows?'where.exe':'which',[windows?'copilot.exe':'copilot'],{timeout:3000,windowsHide:true})
    return stdout.split(/\r?\n/).map(x=>x.trim()).find(p=>isAbsolute(p)&&existsSync(p))??null
  }catch{return null}
}
/** The official interactive client owns sign-in; don't probe its credential
 * files or infer login status from installed executable existence. */
export async function copilotCodeStatus():Promise<{installed:boolean}>{
  return {installed:!!await findCopilotCode()}
}
