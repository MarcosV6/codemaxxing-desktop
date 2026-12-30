import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, statSync, realpathSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, dirname, basename, win32 } from 'node:path'
import { homedir, totalmem, freemem } from 'node:os'
import { createConnection } from 'node:net'
import { promisify } from 'node:util'
import { BASALT_CONTEXTS, BASALT_DEFAULTS, BASALT_EFFORT, BASALT_KV, type BasaltSettings, type BasaltSetup, type BasaltStatus, type BasaltModel, type BasaltResult } from '../../src/types/basalt'
import { killTree } from './backgroundCommands'
const fileExec=promisify(execFile)
const ROOT='http://127.0.0.1:8080'
const rec=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{}
const num=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:undefined
const str=(x:unknown)=>typeof x==='string'&&x.length<500?x:undefined
function integer(x:unknown,min:number,max:number):x is number{return typeof x==='number'&&Number.isInteger(x)&&x>=min&&x<=max}
export function validateBasaltSettings(input:unknown):BasaltSettings {
  const a=rec(input)
  if(typeof a.model!=='string'||a.model.length>4096||!BASALT_CONTEXTS.includes(a.context as typeof BASALT_CONTEXTS[number])||
    !BASALT_KV.includes(a.kv as typeof BASALT_KV[number])||!integer(a.ramBudget,1,128)||!integer(a.vramReserve,512,8192)||
    typeof a.vision!=='boolean'||!BASALT_EFFORT.includes(a.effort as typeof BASALT_EFFORT[number])||!integer(a.idleUnload,0,86400))
    throw new Error('Invalid runtime settings. Choose a supported context, cache and memory budget.')
  return {model:a.model,context:a.context as number,kv:a.kv as BasaltSettings['kv'],ramBudget:a.ramBudget,vramReserve:a.vramReserve,vision:a.vision,effort:a.effort as BasaltSettings['effort'],idleUnload:a.idleUnload}
}
export function buildBasaltConfig(s:BasaltSettings) {
  s=validateBasaltSettings(s)
  if(!s.model.toLowerCase().endsWith('.basalt'))throw new Error('Choose a .basalt model file.')
  return {version:2,server:{host:'127.0.0.1',port:8080},models:[{model:s.model,gpu:0,alias:'qwen4',...(s.idleUnload?{'idle-unload':s.idleUnload}:{}),...(s.effort==='default'?{}:{'reasoning-effort':s.effort}),'max-context':s.context,kv:s.kv,'resident-budget-gib':s.ramBudget,'vram-reserve-mib':s.vramReserve,vision:s.vision?'dynamic':'off','max-running':1,'kv-pool':'full','prompt-cache':0}]}
}
export function parseBasaltStatus(payload:unknown) {
  const p=rec(payload)
  if(p.service!=='basalt')return null
  const ctx=rec(p.context), last=rec(p.last_timings), activity=rec(p.activity), load=rec(p.load)
  return {model:str(p.model),context:num(p.cache_max_tokens)??num(ctx.max_positions)??num(p.max_context),loaded:p.loaded===true,loading:p.loading===true||p.status==='starting'||p.status==='loading',busy:num(activity.in_flight),progress:num(load.percent)??num(p.percent),lastTps:num(last.predicted_per_second),lastPrefill:num(last.prompt_per_second),lastTokens:num(last.predicted_n)}
}
function file(path:string):boolean {try{return statSync(path).isFile()}catch{return false}}
function folders(path:string){try{return readdirSync(path,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>join(path,e.name)).slice(0,100)}catch{return []}}
function modelInfo(path:string):BasaltModel|null {try{const abs=realpathSync(path),s=statSync(abs);return s.isFile()&&abs.toLowerCase().endsWith('.basalt')?{path:abs,name:basename(abs),size:s.size}:null}catch{return null}}
function executable(path:string):string|null {try{const abs=realpathSync(path),root=dirname(dirname(abs));return basename(abs).toLowerCase()==='basalt.exe'&&file(abs)&&existsSync(join(root,'serve','server.py'))?abs:null}catch{return null}}
function freePort():Promise<boolean>{return new Promise(r=>{const s=createConnection({host:'127.0.0.1',port:8080});let done=false;const end=(free:boolean)=>{if(done)return;done=true;s.destroy();r(free)};s.setTimeout(700,()=>end(false));s.once('connect',()=>end(false));s.once('error',(e:NodeJS.ErrnoException)=>end(e.code==='ECONNREFUSED'))})}
async function json(path:string):Promise<unknown|null>{try{const r=await fetch(ROOT+path,{signal:AbortSignal.timeout(1500),redirect:'error'});return r.ok||r.status===503?await r.json():null}catch{return null}}
async function hardware():Promise<BasaltStatus['gpu']>{if(process.platform!=='win32')return;try{
  const exe=win32.join(process.env.SystemRoot||'C:\\Windows','System32','nvidia-smi.exe')
  const {stdout}=await fileExec(exe,['--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu','--format=csv,noheader,nounits','-i','0'],{windowsHide:true,timeout:2500,maxBuffer:10000})
  const [name,total,used,util,temp]=stdout.trim().split(',').map(x=>x.trim())
  const values=[total,used,util,temp].map(Number);if(!name||values.some(v=>!Number.isFinite(v)||v<0))return
  return {name,totalMiB:values[0],usedMiB:values[1],util:values[2],temperature:values[3]}
}catch{return}}
export class BasaltControl {
  private child:ChildProcess|null=null
  private transition=false
  private log=''
  private lastError=''
  private chosenExe:string|null=null
  private chosenModels=new Set<string>()
  private settings:BasaltSettings={...BASALT_DEFAULTS}
  private readonly folder:string
  constructor(folder:string,private readonly home=homedir()) {
    this.folder=folder
    try{const x=rec(JSON.parse(readFileSync(join(folder,'basalt-studio.json'),'utf8')));this.settings=validateBasaltSettings(x.settings);this.chosenExe=typeof x.executable==='string'?executable(x.executable):null;for(const p of Array.isArray(x.models)?x.models:[]){if(typeof p==='string'&&modelInfo(p))this.chosenModels.add(realpathSync(p))}}catch{/* clean default */}
  }
  setup():BasaltSetup {
    if(process.platform!=='win32')return {supported:false,executable:null,models:[],settings:{...this.settings}}
    const base=join(this.home,'Basalt')
    if(!this.chosenExe){const dirs=[base,...folders(base),...folders(base).flatMap(f=>folders(f))];this.chosenExe=dirs.map(d=>executable(join(d,'bin','basalt.exe'))).find(Boolean)??null}
    const modelDir=join(base,'models')
    try{for(const f of readdirSync(modelDir,{withFileTypes:true}))if(f.isFile()&&f.name.toLowerCase().endsWith('.basalt')){const info=modelInfo(join(modelDir,f.name));if(info)this.chosenModels.add(info.path)}}catch{/* no installed models */}
    const models=Array.from(this.chosenModels).map(modelInfo).filter((m):m is BasaltModel=>m!==null)
    if(!models.some(m=>m.path===this.settings.model))this.settings={...this.settings,model:models[0]?.path??''}
    return {supported:true,executable:this.chosenExe,models,settings:{...this.settings}}
  }
  private persist(){mkdirSync(this.folder,{recursive:true});const p=join(this.folder,'basalt-studio.json'),tmp=p+'.tmp';writeFileSync(tmp,JSON.stringify({settings:this.settings,executable:this.chosenExe,models:[...this.chosenModels]},null,2));renameSync(tmp,p)}
  pickExecutable(path:string):BasaltResult{const e=executable(path);if(!e)return {ok:false,error:'Select basalt.exe inside a complete installed Basalt release (bin folder).'};if(this.child||this.transition)return {ok:false,error:'Stop the managed server first.'};this.chosenExe=e;this.persist();return {ok:true,setup:this.setup()}}
  pickModel(path:string):BasaltResult{const info=modelInfo(path);if(!info)return {ok:false,error:'Select an existing .basalt model.'};if(this.child||this.transition)return {ok:false,error:'Stop the managed server first.'};this.chosenModels.add(info.path);this.settings={...this.settings,model:info.path};this.persist();return {ok:true,setup:this.setup()}}
  private selected(input:unknown):BasaltSettings{const setup=this.setup(),s=validateBasaltSettings(input);if(!setup.supported||!setup.executable)throw new Error('Locate the installed Basalt executable first.');if(!setup.models.some(m=>m.path===s.model))throw new Error('Choose a model from the discovered list or browse for one.');return s}
  save(input:unknown):BasaltResult{try{if(this.child||this.transition)throw new Error('Stop the server before saving changed settings.');this.settings=this.selected(input);this.persist();return {ok:true,setup:this.setup()}}catch(e){return {ok:false,error:String(e)}}}
  async status():Promise<BasaltStatus>{
    const [raw,gpu]=await Promise.all([json('/v1/status'),hardware()])
    const parsed=parseBasaltStatus(raw)??parseBasaltStatus(await json('/health'))
    const managed=!!this.child, state:BasaltStatus['state']=parsed?(managed?(parsed.loading?'starting':parsed.loaded?'ready':'unloaded'):'external'):managed?'starting':!(await freePort())?'occupied':this.lastError?'error':'offline'
    return {state,managed,...(parsed??{}),gpu,ram:{usedGiB:(totalmem()-freemem())/2**30,totalGiB:totalmem()/2**30},...(this.lastError?{error:this.lastError}:{}),...(this.log?{log:this.log.slice(-16000)}:{})}
  }
  async start(input:unknown,allowBusy=false):Promise<BasaltResult>{
    if(this.child||this.transition)return {ok:false,error:'A managed server is already starting or running.'}
    this.transition=true
    try{
      const s=this.selected(input), exe=this.chosenExe!
      if(!await freePort())throw new Error('Port 8080 is already in use. Stop the other server first; CodeMaxxing never kills an unmanaged process.')
      const gpu=await hardware()
      if(gpu&&gpu.util>65&&!allowBusy)throw new Error('GPU is busy. Finish your game or explicitly confirm starting anyway.')
      if(s.ramBudget>Math.floor(totalmem()/2**30)-4)throw new Error('RAM budget must leave at least 4 GiB for Windows and other apps.')
      this.settings=s;this.persist();const path=join(this.folder,'basalt-managed-config.json')
      writeFileSync(path,JSON.stringify(buildBasaltConfig(s),null,2))
      const root=dirname(dirname(exe))
      await fileExec(exe,['config','check',path],{cwd:root,windowsHide:true,timeout:15000,maxBuffer:65536})
      if(!await freePort())throw new Error('Port 8080 became occupied.')
      this.lastError='';this.log=''
      const child=spawn(exe,['serve','--config',path],{cwd:root,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']})
      this.child=child
      const append=(x:Buffer)=>{this.log=(this.log+x.toString('utf8')).slice(-32000)}
      child.stdout?.on('data',append);child.stderr?.on('data',append)
      child.on('error',error=>{if(this.child===child){this.lastError=error.message;this.child=null}})
      child.on('exit',code=>{if(this.child===child){this.child=null;if(!this.transition&&code!==0)this.lastError='Basalt exited with code '+code+'. Open diagnostics for details.'}})
      return {ok:true}
    }catch(e){return {ok:false,error:String(e)}}finally{this.transition=false}
  }
  async unload():Promise<BasaltResult>{
    if(!this.child||this.transition)return {ok:false,error:'Only an active CodeMaxxing-managed server can be unloaded here.'}
    this.transition=true
    try{const status=parseBasaltStatus(await json('/v1/status'));if(!status||status.busy===undefined||status.busy>0||status.loading)throw new Error('Wait until the server is idle.');const r=await fetch(ROOT+'/unload',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('Basalt declined unloading: HTTP '+r.status);return {ok:true}}catch(e){return {ok:false,error:String(e)}}finally{this.transition=false}
  }
  async stop():Promise<BasaltResult>{
    if(!this.child||this.transition)return {ok:false,error:'No managed server can be stopped right now.'}
    this.transition=true
    try{const child=this.child, status=parseBasaltStatus(await json('/v1/status'));if(status?.busy&&status.busy>0)throw new Error('A request is in flight. Wait or cancel it first.')
      if(status?.loaded){if(status.busy===undefined)throw new Error('Cannot verify that the server is idle.');const r=await fetch(ROOT+'/unload',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('Could not unload safely. Try again once idle.')}
      if(this.child===child&&child.pid) {
        await fileExec(win32.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000}).catch(e=>{if(child.exitCode===null&&child.signalCode===null)throw e})
        for(let i=0;i<15&&this.child===child;i++)await new Promise(r=>setTimeout(r,100))
        if(this.child===child){if(child.exitCode===null&&child.signalCode===null)throw new Error('Server exit was not verified. Try stop again.');this.child=null}
      }
      if(!await freePort())throw new Error('Managed process stopped, but port 8080 is still in use. Check the other process manually.')
      this.lastError=''
      return {ok:true}
    }catch(e){return {ok:false,error:String(e)}}finally{this.transition=false}
  }
  quit(){const child=this.child;if(child?.pid){this.child=null;killTree(child.pid,true)}}
}
