import { spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, readdirSync } from 'node:fs'
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { ChatCompletionFunctionTool } from 'openai/resources/chat/completions'
import { killTree } from './backgroundCommands.js'

const actions = ['check','inspect','prepare','transcribe','plan','render'] as const
type Action = typeof actions[number]
const media = new Set(['.mp4','.mkv','.mov','.webm','.avi','.m4v','.ts','.m2ts'])
const options:Record<Action,string[]> = {
  check:[], inspect:['source'], prepare:['source','project','frame_interval','speech_tracks','whisper_model','transcript_json'],
  transcribe:['source','project','frame_interval','speech_tracks','whisper_model','transcript_json'],
  plan:['project','vision','window','brief','format','max_short_seconds','max_episode_seconds'],
  render:['project','review_name','audio_tracks','gains','crop_shorts','resume','outro'],
}

export const CREATOR_STEP_TOOL:ChatCompletionFunctionTool={
  type:'function',function:{
    name:'creator_step',
    description:'Run one bundled local Creator operation directly (no shell): check, inspect, prepare, transcribe, plan or render. Project is a named child folder of the selected recordings folder. Plan uses the current local model automatically. No publishing, downloads or overwrites of finished exports. Render after the user has approved the plan/audio/output. These operations can take time, and Stop cancels them.',
    parameters:{type:'object',additionalProperties:false,required:['action'],properties:{
      action:{type:'string',enum:[...actions]},
      source:{type:'string',description:'Recording file inside the selected workspace; for prepare/transcribe/inspect.'},
      project:{type:'string',description:'Named child directory of the selected workspace; for prepare/transcribe/plan/render.'},
      frame_interval:{type:'integer',minimum:10,maximum:600},speech_tracks:{type:'string',description:'Comma-separated zero-based stream indexes.'},
      whisper_model:{type:'string',description:'Existing local faster-whisper directory (no downloads).'},
      transcript_json:{type:'string',description:'Existing timestamped JSON transcript inside the workspace.'},
      vision:{type:'boolean'},window:{type:'integer',minimum:60,maximum:600},brief:{type:'string'},format:{type:'string',enum:['both','shorts','episode']},
      max_short_seconds:{type:'number',minimum:0.1,maximum:180},max_episode_seconds:{type:'number',minimum:0.1,maximum:1800},
      review_name:{type:'string'},audio_tracks:{type:'string'},gains:{type:'string'},crop_shorts:{type:'boolean'},resume:{type:'boolean'},outro:{type:'string'}
    }}
  }
}

function inside(root:string,path:string){const rel=relative(root,path);return rel!==''&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../')&&!rel.startsWith('..\\')}
function fail(message:string):never{throw Error(message)}
function text(args:Record<string,unknown>,key:string,max=4000):string|undefined{
  if(args[key]===undefined)return undefined
  const val=args[key];if(typeof val!=='string'||!val.trim()||val.length>max||val.includes('\0'))fail('Invalid '+key)
  return val
}
function boolean(args:Record<string,unknown>,key:string):boolean{
  if(args[key]===undefined)return false
  if(typeof args[key]!=='boolean')fail('Invalid '+key)
  return args[key] as boolean
}
function inWorkspace(root:string,value:string,allowMissing=false):string{
  const path=resolve(root,value)
  if(!inside(root,path))fail('Creator path must be inside the selected workspace')
  let cursor=path
  while(cursor!==root){
    try{const stat=lstatSync(cursor);if(stat.isSymbolicLink())fail('Creator paths cannot traverse links');if(!inside(root,realpathSync(cursor)))fail('Creator path escapes workspace')}
    catch(e:any){if(e?.code!=='ENOENT'||!allowMissing)throw e}
    cursor=dirname(cursor)
  }
  return path
}
function existing(root:string,value:string,type:'media'|'json'|'dir',external=false):{path:string;local:boolean}{
  const path=resolve(root,value),local=inside(root,path)
  if(!local&&!external)fail('Creator input must stay inside the selected workspace')
  if(local)inWorkspace(root,path)
  const stat=lstatSync(path)
  if(stat.isSymbolicLink()||(type==='dir'?!stat.isDirectory():!stat.isFile()))fail('Creator expected an ordinary local input')
  if(type==='media'&&!media.has(extname(path).toLowerCase())||type==='json'&&extname(path).toLowerCase()!=='.json')fail('Unsupported Creator input')
  return {path:realpathSync(path),local}
}
type Step={argv:string[];trusted:boolean;action:Action}
export function buildCreatorStep(args:Record<string,unknown>,cwd:string,modelEndpoint:string,model:string):Step{
  if(!actions.includes(args.action as Action))fail('Unknown Creator action')
  const action=args.action as Action
  if(Object.keys(args).some(key=>key!=='action'&&!options[action].includes(key)))fail('Unsupported Creator argument')
  const root=realpathSync(cwd)
  const argv:string[]=[action==='transcribe'?'prepare':action]
  let trusted=true
  const requireText=(key:string)=>text(args,key)||fail('Missing '+key)
  const add=(key:string,value:string)=>argv.push('--'+key.replace(/_/g,'-'),value)
  const optionalNumber=(key:string,min:number,max:number,integer=false)=>{
    const val=args[key];if(val===undefined)return
    if(typeof val!=='number'||!Number.isFinite(val)||val<min||val>max||integer&&!Number.isInteger(val))fail('Invalid '+key)
    add(key,String(val))
  }
  const optionalCsv=(key:string,pattern:RegExp)=>{const val=text(args,key,200);if(val){if(!pattern.test(val))fail('Invalid '+key);add(key,val)}}
  const optionalBool=(key:string)=>{if(boolean(args,key))argv.push('--'+key.replace(/_/g,'-'))}
  let source:string|undefined,project:string|undefined
  if(['inspect','prepare','transcribe'].includes(action)){
    source=existing(root,requireText('source'),'media').path
    add('source',source)
  }
  if(['prepare','transcribe','plan','render'].includes(action)){
    project=inWorkspace(root,requireText('project'),true)
    if(dirname(project)!==root||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,76}$/.test(basename(project)))fail('Choose a dedicated named project folder directly inside the recordings folder')
    if(source&&inside(project,source))fail('The recording cannot be inside its generated project folder')
    add('project',project)
    const manifest=join(project,'manifest.json')
    if(existsSync(project)&&!lstatSync(project).isDirectory())fail('Creator project is not a directory')
    if(existsSync(manifest)){
      inWorkspace(root,manifest)
      const st=lstatSync(manifest);if(!st.isFile()||st.nlink!==1||st.size>10*1024*1024)fail('Creator manifest must be an ordinary project file')
      const data=JSON.parse(readFileSync(manifest,'utf8'))
      const original=existing(root,String(data.source),'media').path
      if(inside(project,original)||source&&source!==original)fail('Creator manifest references a different recording')
      if(action==='prepare'||action==='transcribe'){
        // Existing completed plans and exports must not silently be invalidated.
        if(existsSync(join(project,'edit-plan.json'))||readdirSync(project).some(name=>/^review/i.test(name)))trusted=false
        if(args.frame_interval===undefined&&Number.isInteger(data.frame_interval)&&data.frame_interval>=10&&data.frame_interval<=600)add('frame_interval',String(data.frame_interval))
      }
    }else{
      if(action==='plan'||action==='render'||action==='transcribe')fail('Prepare a project before this step')
      if(existsSync(project)&&readdirSync(project).length)fail('Choose a new or empty project folder')
    }
  }
  if(action==='prepare'||action==='transcribe'){
    optionalNumber('frame_interval',10,600,true);optionalCsv('speech_tracks',/^\d+(,\d+)*$/)
    const whisper=text(args,'whisper_model'),transcript=text(args,'transcript_json')
    if(whisper&&transcript)fail('Select one transcription input')
    if(action==='transcribe'&&!whisper&&!transcript)fail('Provide an existing local Whisper model or transcript')
    if(whisper){const file=existing(root,whisper,'dir',true);trusted&&=file.local;add('whisper_model',file.path)}
    if(transcript){const file=existing(root,transcript,'json');add('transcript_json',file.path)}
  }
  if(action==='plan'){
    if(existsSync(join(project!,'edit-plan.json')))fail('An edit plan already exists. Preserve it instead of overwriting.')
    const endpoint=new URL(modelEndpoint)
    if(endpoint.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(endpoint.hostname)||!endpoint.port||endpoint.pathname.replace(/\/$/,'')!=='/v1'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)fail('Creator requires a selected local endpoint')
    if(!model||model.length>300)fail('Creator model unavailable')
    add('endpoint',endpoint.href.replace(/\/$/,''));add('model',model)
    optionalBool('vision');optionalNumber('window',60,600,true)
    const brief=text(args,'brief');if(brief)add('brief',brief)
    const format=text(args,'format',16);if(format){if(!['both','shorts','episode'].includes(format))fail('Invalid format');add('format',format)}
    optionalNumber('max_short_seconds',.1,180);optionalNumber('max_episode_seconds',.1,1800)
  }
  if(action==='render'){
    const plan=inWorkspace(root,join(project!,'edit-plan.json'))
    if(!lstatSync(plan).isFile())fail('Missing approved edit plan')
    const name=text(args,'review_name',61)||'Review'
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(name))fail('Invalid review folder')
    const review=inWorkspace(root,join(project!,name),true)
    const resume=boolean(args,'resume')
    if(existsSync(review)&&!resume)fail('Review folder already exists; choose a new name')
    if(resume){trusted=false;argv.push('--resume')}
    add('review_name',name)
    optionalCsv('audio_tracks',/^\d+(,\d+)*$/);optionalCsv('gains',/^(?:[0-4](?:\.\d+)?)(?:,[0-4](?:\.\d+)?)*$/);optionalBool('crop_shorts')
    const outro=text(args,'outro');if(outro){trusted=false;add('outro',existing(root,outro,'media',true).path)}
  }
  return {argv,action,trusted}
}

// Rendering is a new output action, not permission to select/publish cuts.
// The user's current message must request it; old assistant context cannot.
export function creatorRenderRequested(message:string):boolean {
  if (/\b(?:do not|don't|never|without|before)\s+render\b/i.test(message))return false
  return /I am requesting this render explicitly/i.test(message)||/^\s*(?:please\s+)?(?:render|export)\b/i.test(message)
}
export function canTrustCreatorStep(args:Record<string,unknown>,cwd:string,endpoint:string,model:string):boolean{
  try{return buildCreatorStep(args,cwd,endpoint,model).trusted}catch{return false}
}

function executablePath(root:string,toolDir:string){
  const paths=(process.env.PATH||process.env.Path||'').split(delimiter).flatMap(p=>{try{if(!isAbsolute(p))return [];const canonical=realpathSync(p);return canonical!==root&&!inside(root,canonical)&&lstatSync(canonical).isDirectory()?[canonical]:[]}catch{return []}})
  const python=process.platform==='win32'?'python.exe':'python3'
  const program=paths.map(p=>join(p,python)).find(p=>{try{return lstatSync(realpathSync(p)).isFile()&&!inside(root,realpathSync(p))}catch{return false}})
  if(!program)fail('Python not found outside the project. Check Creator setup.')
  if(toolDir===root||inside(root,toolDir))fail('Bundled Creator toolkit location is invalid')
  return {program,path:paths.join(delimiter)}
}

/** Run fixed bundled script with separate argv, never shell interpolation.
 * Cancel the entire process tree if the user stops the turn. */
export async function runCreatorStep(args:Record<string,unknown>,cwd:string,endpoint:string,model:string,signal?:AbortSignal):Promise<string>{
  try{
    const step=buildCreatorStep(args,cwd,endpoint,model)
    const script=process.env.CODEMAXXING_CREATOR_SCRIPT
    if(!script||!isAbsolute(script)||!existsSync(script))return 'Creator toolkit not installed.'
    const absolute=realpathSync(script),toolDir=dirname(absolute)
    const python=executablePath(realpathSync(cwd),toolDir)
    if(signal?.aborted)return 'Creator step cancelled before starting.'
    return await new Promise(resolveResult=>{
      const child=spawn(python.program,['-E',absolute,...step.argv],{shell:false,cwd:toolDir,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe'],env:{...process.env,PATH:python.path,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1'}})
      let output='',done=false,cancelled=false
      function finish(value:string){if(done)return;done=true;signal?.removeEventListener('abort',abort);resolveResult(value)}
      function abort(){if(done||cancelled)return;cancelled=true;if(child.pid)killTree(child.pid,true)}
      function collect(data:Buffer){output=(output+data.toString('utf8')).slice(-30000)}
      child.stdout?.on('data',collect);child.stderr?.on('data',collect)
      child.on('error',e=>finish('Creator step failed: '+e.message))
      child.on('close',code=>finish(cancelled?'Creator step cancelled. Existing source and exports are preserved.':code===0?output||'Creator step completed.':`Creator step failed (exit ${code}): ${output}`))
      signal?.addEventListener('abort',abort,{once:true})
      if(signal?.aborted)abort()
    })
  }catch(e){return 'Creator step blocked: '+(e instanceof Error?e.message:String(e))}
}
