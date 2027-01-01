import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../', import.meta.url))
const names = ['ready','file-copy','file-denial','browser-adapter','calendar-adapter','memory','schedule-create','schedule-denial','tool-error','provider-error']
const BASE = 'http://127.0.0.1:8080/v1'
function usage() {
  console.error('Usage: node scripts/live-agent-quality.mjs (--live --model <already-loaded Basalt model> [--endpoint http://127.0.0.1:8080/v1] | --self-test) [--case <case-name>]\n' +
    'No model is started, loaded, stopped, or downloaded. Self-test uses a scripted fixture, not AI.\nCases: '+names.join(', '))
}
function args() {
  const values = process.argv.slice(2), options = {mode:'',model:'',endpoint:BASE,selected:[]}
  let endpointSet = false
  for(let i=0;i<values.length;i++) {
    const opt = values[i]
    if(opt==='--live'||opt==='--self-test'){
      if(options.mode)throw Error('Specify exactly one execution mode.')
      options.mode=opt.slice(2)
    } else if(opt==='--model'||opt==='--endpoint'||opt==='--case'){
      if(!values[i+1]||values[i+1].startsWith('--'))throw Error('Missing argument for '+opt)
      const val=values[++i]
      if(opt==='--case'){
        if(!names.includes(val)||options.selected.includes(val))throw Error('Unknown/duplicate case: '+val)
        options.selected.push(val)
      }else if(opt==='--model'){
        if(options.model)throw Error('Duplicate --model.')
        options.model=val
      }else{
        if(endpointSet)throw Error('Duplicate --endpoint.')
        endpointSet=true
        options.endpoint=val
      }
    }else throw Error('Unknown option: '+opt)
  }
  if(!options.mode)throw Error('Explicit --live or --self-test required.')
  if(options.endpoint!==BASE)throw Error('The Basalt runtime uses its fixed numeric loopback endpoint. Other addresses are refused.')
  if(options.mode==='live'&&(!options.model||options.model.length>200||!/^[-\w.:/@]+$/.test(options.model)))throw Error('Supply the exact already-loaded model ID.')
  if(options.mode==='self-test'&&(options.model||endpointSet))throw Error('Self-test never accepts a real model or endpoint.')
  if(options.mode==='self-test')options.model='fixture-qwen'
  const requested=options.selected
  options.selected=names.filter(n=>!requested.length||requested.includes(n))
  return options
}
let options
try{options=args()}catch(e){console.error(e.message);usage();process.exit(2)}
const vitest=join(repo,'node_modules','vitest','vitest.mjs')
if(!existsSync(vitest)){console.error('Install the locked project dependencies in an isolated checkout before running this harness.');process.exit(2)}
const dir=mkdtempSync(join(tmpdir(),'cmx-quality-'))
const report=join(dir,'report.json')
const profile=join(dir,'profile')
for(const d of [profile,join(profile,'appdata'),join(profile,'localappdata'),join(profile,'tmp'),join(profile,'config'),join(dir,'fixtures')])mkdirSync(d,{recursive:true})
const manifest={schema:1,mode:options.mode,model:options.model,endpoint:BASE,cases:options.selected,profile,root:dir,report,fullSuite:options.selected.length===names.length}
writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600})
console.log('Quality harness: '+(options.mode==='live'?'REAL local model (core + guarded fixtures)':'SCRIPTED MODEL SELF-TEST (no GPU)')+'; '+(manifest.fullSuite?'full suite':'partial run, NOT a release gate')+'\nReport: '+report)
// Inherit only platform necessities, never real account credentials, proxy settings,
// CODEX/CLAUDE/HERMES configuration, npm credentials, or user profile paths.
const env={}
const platformKeys=new Set(['path','pathext','systemroot','windir','comspec','systemdrive','number_of_processors','processor_architecture','os','lang','lc_all','lc_ctype','tz'])
for(const [key,value] of Object.entries(process.env))if(platformKeys.has(key.toLowerCase()))env[key]=value
Object.assign(env,{HOME:profile,USERPROFILE:profile,APPDATA:join(profile,'appdata'),LOCALAPPDATA:join(profile,'localappdata'),TMP:join(profile,'tmp'),TEMP:join(profile,'tmp'),TMPDIR:join(profile,'tmp'),XDG_CONFIG_HOME:join(profile,'config'),XDG_CACHE_HOME:join(profile,'config'),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(profile,'no-git-config'),NO_PROXY:'127.0.0.1',TZ:'America/New_York',CMX_QUALITY_MANIFEST:join(dir,'manifest.json')})
if(process.platform==='win32'){
 const drive=profile.slice(0,2);env.HOMEDRIVE=drive;env.HOMEPATH=profile.slice(2)
}
const child=spawn(process.execPath,[vitest,'run','--config',join(repo,'scripts/live-agent-quality.config.mts'),'--reporter=verbose'],{cwd:repo,env,stdio:'inherit',windowsHide:true})
const timeout=setTimeout(()=>{console.error('Overall quality-test time limit exceeded.');child.kill();},Math.max(120_000,options.selected.length*250_000))
const stop=()=>child.kill()
process.once('SIGINT',stop);process.once('SIGTERM',stop)
let code
try{
 code=await new Promise((done,reject)=>{child.once('error',reject);child.once('close',(code)=>done(code))})
}catch(e){console.error('Could not run isolated harness:',e.message);code=1}
finally{clearTimeout(timeout);process.off('SIGINT',stop);process.off('SIGTERM',stop)}
let data
try{data=JSON.parse(readFileSync(report,'utf8'))}catch{}
const rows=data?.cases
const complete=Array.isArray(rows)&&rows.length===manifest.cases.length&&new Set(rows.map(r=>r.name)).size===manifest.cases.length&&manifest.cases.every(n=>rows.some(r=>r.name===n&&r.status==='pass'))
if(!complete||code!==0||!data?.finished){
 console.error('Quality harness did not pass all selected cases. No release approval. Report: '+report)
 process.exit(1)
}
console.log((manifest.mode==='live'&&manifest.fullSuite?'Full live CORE test passed. Installed Windows app tests are still required.':'Selected harness cases passed (not a release gate).')+' Report: '+report)
