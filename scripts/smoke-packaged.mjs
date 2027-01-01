import { access, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'

const [platform, arch] = process.argv.slice(2)
if (!platform || !arch) {
  console.error('Usage: node scripts/smoke-packaged.mjs <mac|win|linux> <arch>')
  process.exit(2)
}

const candidates = {
  mac: [
    resolve(`release/mac-${arch}/Codemaxxing.app/Contents/MacOS/Codemaxxing`),
    resolve('release/mac/Codemaxxing.app/Contents/MacOS/Codemaxxing'),
  ],
  win: [
    resolve(arch === 'x64' ? 'release/win-unpacked/Codemaxxing.exe' : `release/win-${arch}-unpacked/Codemaxxing.exe`),
  ],
  linux: [
    resolve(arch === 'x64' ? 'release/linux-unpacked/codemaxxing-desktop' : `release/linux-${arch}-unpacked/codemaxxing-desktop`),
  ],
}

if (!(platform in candidates)) {
  console.error(`Unsupported platform: ${platform}`)
  process.exit(2)
}

let executable = ''
for (const candidate of candidates[platform]) {
  try {
    await access(candidate)
    executable = candidate
    break
  } catch {
    // Try the next electron-builder output directory.
  }
}

if (!executable) {
  console.error(`Packaged executable not found for ${platform} ${arch}`)
  process.exit(1)
}

const command = platform === 'linux' ? 'xvfb-run' : executable
// GitHub's unprivileged hosted runner cannot configure Electron's setuid
// sandbox helper as root:4755. Disable Chromium's sandbox only for this
// disposable CI launch; normal packaged-app launches remain sandboxed.
// On Windows Chromium's sandbox and known-folder lookup rely on the real
// USERPROFILE / APPDATA / LOCALAPPDATA values. Redirecting them before the
// executable starts can crash Electron before main.js can log (0x80000003).
// Windows smoke therefore uses the disposable hosted CI user for app settings
// and an explicit isolated Chromium profile; never run this harness against
// a person's real Windows profile.
if (platform === 'win' && process.env.GITHUB_ACTIONS !== 'true') {
  console.error('Run the packaged Windows smoke on a disposable GitHub Actions runner.')
  process.exit(2)
}
const profile = await mkdtemp(join(tmpdir(), 'cmx-native-smoke-'))
const readyFile = join(profile,'ready.json')
const checkIsolated=process.env.CMX_SMOKE_ISOLATED==='1'&&process.env.GITHUB_ACTIONS==='true'
const isolatedQa=checkIsolated?await mkdtemp(join(tmpdir(),'cmx-isolated-')):null
for (const name of ['home','appdata','localappdata','electron','claude','copilot','gh']) await mkdir(join(profile,name))
const electronArgs = [`--user-data-dir=${join(profile,'electron')}`, '--enable-logging=stderr']
const args = platform === 'linux'
  ? ['-a', executable, '--no-sandbox', ...electronArgs]
  : electronArgs
const isolatedEnv = platform === 'win' ? {} : {
  HOME:join(profile,'home'),
  USERPROFILE:join(profile,'home'),
  APPDATA:join(profile,'appdata'),
  LOCALAPPDATA:join(profile,'localappdata'),
}
const checkClaude=process.env.CMX_SMOKE_CLAUDE==='1'&&process.env.GITHUB_ACTIONS==='true'
const checkCopilot=process.env.CMX_SMOKE_COPILOT==='1'&&process.env.GITHUB_ACTIONS==='true'
const checkBrowserPermission=process.env.CMX_SMOKE_BROWSER_PERMISSION==='1'&&process.env.GITHUB_ACTIONS==='true'
const smokeEnv={...process.env,...isolatedEnv,ELECTRON_ENABLE_LOGGING:'1',CMX_SMOKE_READY_FILE:readyFile}
if(isolatedQa)smokeEnv.CMX_ISOLATED_PROFILE=isolatedQa
else delete smokeEnv.CMX_ISOLATED_PROFILE
delete smokeEnv.CMX_QA_MODEL
if(checkClaude){
  // Never use a runner's real account or cloud credentials for the test.
  for(const key of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY'])delete smokeEnv[key]
  smokeEnv.CLAUDE_CONFIG_DIR=join(profile,'claude')
  smokeEnv.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1'
}
if(checkCopilot){
  for(const key of Object.keys(smokeEnv))if(['GH_TOKEN','GITHUB_TOKEN','COPILOT_GITHUB_TOKEN','COPILOT_TOKEN','COPILOT_OFFLINE','COPILOT_MODEL','GH_HOST','COPILOT_GH_HOST'].includes(key)||key.startsWith('COPILOT_PROVIDER_'))delete smokeEnv[key]
  smokeEnv.COPILOT_HOME=join(profile,'copilot')
  smokeEnv.GH_CONFIG_DIR=join(profile,'gh')
  smokeEnv.COPILOT_AUTO_UPDATE='false'
}
const output = []
const child = spawn(command, args, {
  // xvfb-run starts both Xvfb and Electron. Give the wrapper its own process
  // group so cleanup can terminate the entire tree after the healthy window.
  detached: platform === 'linux',
  env:smokeEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
})

const capture = (chunk) => {
  if (output.join('').length < 32_000) output.push(String(chunk))
}
child.stdout.on('data', capture)
child.stderr.on('data', capture)

const exitResult = new Promise((resolveExit) => {
  child.once('error', (error) => resolveExit({ early: true, error }))
  child.once('exit', (code, signal) => resolveExit({ early: true, code, signal }))
})
const healthyResult = (async()=>{
  for(let i=0;i<(checkCopilot?200:120);i++){
    try {const state=JSON.parse(await readFile(readyFile,'utf8'));if(state.sessionOk&&state.providersOk&&state.providerCount>0){if(state.ptyOk===true&&(!checkClaude||state.claudeOk===true)&&(!checkCopilot||state.copilotOk===true)&&(!checkBrowserPermission||state.browserPermissionOk===true)&&(!checkIsolated||state.isolatedProfileOk===true))return {early:false,state};if(state.ptyOk===false||checkClaude&&state.claudeOk===false||checkCopilot&&state.copilotOk===false||checkBrowserPermission&&state.browserPermissionOk===false||checkIsolated&&state.isolatedProfileOk===false)return {early:false,failed:true,state}}} catch {}
    await new Promise(r=>setTimeout(r,400))
  }
  return {early:false, timeout:true}
})()

const result = await Promise.race([exitResult, healthyResult])
if (result.early) {
  process.stdout.write(output.join(''))
  console.error(`Packaged app exited before the smoke window: ${JSON.stringify(result)}`)
  await rm(profile,{recursive:true,force:true}).catch(()=>{})
  if(isolatedQa)await rm(isolatedQa,{recursive:true,force:true}).catch(()=>{})
  process.exit(1)
}

const stopChildTree = (signal) => {
  try {
    if (platform === 'linux' && child.pid) process.kill(-child.pid, signal)
    else child.kill(signal)
  } catch {
    child.kill(signal)
  }
}

stopChildTree('SIGTERM')
await Promise.race([
  exitResult,
  new Promise((resolveWait) => setTimeout(resolveWait, 5_000)),
])
if (child.exitCode === null && child.signalCode === null) stopChildTree('SIGKILL')

process.stdout.write(output.join(''))
await rm(profile,{recursive:true,force:true}).catch(()=>{})
  if(isolatedQa)await rm(isolatedQa,{recursive:true,force:true}).catch(()=>{})
if(result.timeout||result.failed){console.error('Packaged native renderer/IPC/PTY/official client readiness failed:',result.state??'timed out');process.exit(1)}
console.log(`Packaged renderer and native IPC smoke passed: ${platform} ${arch}`,result.state)
