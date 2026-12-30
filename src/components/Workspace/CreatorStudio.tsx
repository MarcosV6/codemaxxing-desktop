import { useEffect, useState } from 'react'
import { Film, FolderOpen, RefreshCw, Folder, FileVideo, Scissors, Mic, Sparkles, ListChecks, Clapperboard, Download, ChevronRight, ArrowLeft, ShieldCheck, Settings2, CheckCircle2, AlertCircle } from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { ChatArea, type ComposerDraft } from '../Chat/ChatArea'
import type { Session } from '../../types'
import './creatorStudio.css'

type Entry = { name:string;path:string;dir:boolean;size:number;hidden:boolean }
type ArtifactState = { prepared:boolean; transcriptRows:number|null; plan:boolean; gallery:string; exports:boolean }
const emptyArtifacts:ArtifactState={prepared:false,transcriptRows:null,plan:false,gallery:'',exports:false}
const videoPattern=/\.(mp4|mkv|mov|webm|avi|ts)$/i
const steps=[
  {id:'prepare',title:'Prepare',detail:'Inspect & sample frames',icon:Film},
  {id:'transcribe',title:'Transcribe',detail:'Timestamped speech',icon:Mic},
  {id:'plan',title:'Plan',detail:'Select edit candidates',icon:Sparkles},
  {id:'review',title:'Review',detail:'Approve the cut list',icon:ListChecks},
  {id:'render',title:'Render',detail:'Local FFmpeg exports',icon:Clapperboard},
  {id:'export',title:'Export',detail:'Find the review gallery',icon:Download},
] as const
type Stage=typeof steps[number]['id']
function joinLocal(base:string,name:string){return base.replace(/[\\/]+$/,'')+(base.includes('\\')?'\\':'/')+name}
function formatSize(bytes:number){return bytes>=1024**3?(bytes/1024**3).toFixed(1)+' GB':(bytes/1024**2).toFixed(1)+' MB'}
function defaultProject(name:string){return 'Creator-'+name.replace(/\.[^.]+$/,'').replace(/[^\w-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,52)}
function projectNameValid(value:string){return /^[A-Za-z0-9][A-Za-z0-9_-]{0,76}$/.test(value)}

export function CreatorStudio(){
  const active=useAppStore(s=>s.activeSession)
  return active?.mode==='creator'?<CreatorWorkspace key={active.id} session={active}/>:null
}

function CreatorWorkspace({session}:{session:Session}){
  const busy=useAppStore(s=>s.isRunning)
  const updateFolder=useAppStore(s=>s.updateSessionCwd)
  const cwd=session.cwd
  const [folder,setFolder]=useState(cwd)
  const [parents,setParents]=useState<string[]>([])
  const [files,setFiles]=useState<Entry[]>([])
  const [source,setSource]=useState<Entry|null>(null)
  const [projectName,setProjectName]=useState('Creator-project')
  const [brief,setBrief]=useState('Create a tight highlight edit with an authentic hook, rising stakes and a clear payoff. Preserve dialogue and gameplay context; avoid dead air.')
  const [format,setFormat]=useState<'both'|'episode'|'shorts'>('both')
  const [draft,setDraft]=useState<ComposerDraft>()
  const [artifacts,setArtifacts]=useState<ArtifactState>(emptyArtifacts)
  const [refresh,setRefresh]=useState(0)
  const [loading,setLoading]=useState(false)
  const [err,setErr]=useState('')
  const [artifactError,setArtifactError]=useState('')
  const [panel,setPanel]=useState<'workflow'|'editor'>('workflow')
  const project=projectNameValid(projectName)?joinLocal(cwd,projectName):''
  useEffect(()=>{setFolder(cwd);setParents([]);setSource(null);setProjectName('Creator-project')},[cwd])
  useEffect(()=>{
    let current=true
    setLoading(true);setErr('')
    void window.electron.files.tree({path:folder}).then(r=>{
      if(current){setFiles(r.ok?(r.entries??[]).filter(e=>!e.hidden&&(e.dir||videoPattern.test(e.name))):[]);if(!r.ok)setErr(r.error||'Could not read this folder.')}
    }).catch(()=>{if(current){setFiles([]);setErr('Could not read this folder.')}}).finally(()=>{if(current)setLoading(false)})
    return ()=>{current=false}
  },[folder,refresh,busy])
  useEffect(()=>{
    let current=true
    setArtifacts(emptyArtifacts);setArtifactError('')
    if(!project)return
    ;(async()=>{
      try{
        const listed=await window.electron.files.tree({path:project})
        if(!current||!listed.ok)return
        const entries=listed.entries??[]
        const manifest=entries.find(e=>!e.dir&&e.name==='manifest.json')
        let prepared=false,transcriptRows:number|null=null
        if(manifest){
          const data=await window.electron.files.read({path:manifest.path,maxBytes:1024*1024})
          if(data.ok&&!data.truncated&&data.content){
            try{const value=JSON.parse(data.content);prepared=value.status==='prepared';transcriptRows=Array.isArray(value.transcript)?value.transcript.length:null}catch{if(current)setArtifactError('Manifest could not be parsed; ask the editor to inspect it.')}
          } else if(current)setArtifactError('Manifest exceeds the workspace preview limit; ask the editor to inspect it.')
        }
        const plan=entries.some(e=>!e.dir&&e.name==='edit-plan.json')
        let gallery='',exports=false
        const reviewDirs=entries.filter(e=>e.dir&&/^Review(?:[-_\d].*)?$/i.test(e.name)).slice(0,8)
        for(const dir of reviewDirs){
          const result=await window.electron.files.tree({path:dir.path})
          if(!current)return
          const saved=result.entries??[]
          const found=saved.find(e=>!e.dir&&e.name==='START-HERE.html')
          if(found){gallery=found.path;exports=saved.some(e=>!e.dir&&e.name==='exports.json');break}
        }
        if(current)setArtifacts({prepared,transcriptRows,plan,gallery,exports})
      }catch{if(current)setArtifactError('Could not inspect project artifacts. Refresh to try again.')}
    })()
    return ()=>{current=false}
  },[project,refresh,busy])
  const chooseFolder=async()=>{
    try{
      const origin=session.id
      const result=await window.electron.project.pickDirectory()
      if(result.ok&&result.path&&useAppStore.getState().activeSessionId===origin&&!useAppStore.getState().isRunning){
        await updateFolder(origin,result.path)
        if(useAppStore.getState().activeSession?.cwd!==result.path)setErr('Choose a dedicated recordings folder. The session was not changed.')
      }
    }catch{setErr('Could not choose a recordings folder.')}
  }
  const pickSource=(item:Entry)=>{
    if(item.dir){setParents(v=>[...v,folder]);setFolder(item.path);return}
    setSource(item);setProjectName(defaultProject(item.name)||'Creator-project')
  }
  const stage=(kind:Stage|'check')=>{
    if(busy||!project)return
    const sourceLine=source?JSON.stringify(source.path):'the recording declared by the existing project manifest'
    const target=JSON.stringify(project)
    const base='Use the structured creator_step tool for bundled local editing operations and the selected loopback model. Preserve source footage; no downloads, publishing, cloud services, or clearing existing artifacts. '
    const task={
      check:'Check the local Creator setup using its check command. Report FFmpeg, FFprobe, Python and installed transcription support; do not install anything.',
      prepare:`Inspect the selected recording ${sourceLine}, then prepare sampled frames and metadata in project ${target}. Use a new empty project directory or a matching existing manifest only. Do not plan, transcribe or render yet.`,
      transcribe:`For project ${target} and recording ${sourceLine}, inspect the manifest and audio streams. Ask which speech tracks to use if unclear. Transcribe using an installed local whisper model or import explicitly provided timestamps. Reuse the original frame interval; if local transcription is unavailable, explain the dependency. Do not download, plan or render.`,
      plan:`For existing prepared project ${target}, run the local Creator plan step with vision where supported. Output format: ${format}. Editing brief: ${JSON.stringify(brief)}. Report the plan with candidate timings and uncertainty; do not render or replace an existing edit plan.`,
      review:`Read ${target}'s manifest and edit-plan.json. Present the proposed timeline, hooks/payoffs, selected format and audio assumptions for review; wait for my edits or approval. Do not change files or render.`,
      render:`Render the reviewed edit plan in ${target} with FFmpeg. I am requesting this render explicitly; ask if the plan, audio track choices or output folder are unclear; do not overwrite existing exports. Use a new Review folder or resume only an identical verified render. Keep all source media untouched, preserve dialogue and review the actual exports. Do not upload.`,
      export:`Check verified renders and review gallery in ${target}. Report the existing export paths, duration and any missing outputs. Do not render or publish anything.`,
    }[kind]
    setDraft({sessionId:session.id,text:base+task});setPanel('editor')
  }
  const statuses:Record<Stage,string>={
    prepare:artifacts.prepared?'Manifest prepared':'Inspect & sample frames',
    transcribe:artifacts.transcriptRows!==null&&artifacts.transcriptRows>0?`${artifacts.transcriptRows} rows in manifest`:'Local speech / imported text',
    plan:artifacts.plan?'Edit plan exists':'Pick edit candidates',
    review:'Manual review required',
    render:artifacts.exports?'Export manifest exists':'Confirm before rendering',
    export:artifacts.gallery?'Review gallery found':'Locate finished files',
  }
  const complete=(id:Stage)=>id==='prepare'?artifacts.prepared:id==='transcribe'?!!artifacts.transcriptRows:id==='plan'?artifacts.plan:id==='render'?artifacts.exports:id==='export'?!!artifacts.gallery:false
  return <section className="creator-studio" data-panel={panel}>
    <header className="creator-studio-header">
      <div className="creator-studio-title"><div className="creator-mark"><Film size={22}/></div><div><div className="creator-eyebrow">CREATIVE WORKSPACE</div><h1>Local Creator</h1><p>Shape long recordings into a story, on your computer.</p></div></div>
      <span className="creator-local-badge"><ShieldCheck size={15}/> Local model · source preserved</span>
    </header>
    <div className="creator-steps" aria-label="Creator workflow">
      {steps.map(s=>{const Icon=s.icon;return <button key={s.id} disabled={busy||!project||(s.id==='prepare'&&!source)} onClick={()=>stage(s.id)} className={complete(s.id)?'has-artifact':''} title={'Draft '+s.title.toLowerCase()+' instructions; no action is started'}><span className="creator-step-icon">{complete(s.id)?<CheckCircle2 size={17}/>:<Icon size={17}/>}</span><span><strong>{s.title}</strong><small>{statuses[s.id]}</small></span></button>})}
    </div>
    <div className="creator-mobile-switch"><button aria-pressed={panel==='workflow'} onClick={()=>setPanel('workflow')}>Project</button><button aria-pressed={panel==='editor'} onClick={()=>setPanel('editor')}>Editor chat</button></div>
    <div className="creator-grid">
      <div className="creator-workflow-pane">
        <div className="creator-pane-head"><span className="creator-eyebrow">01 / SOURCE MEDIA</span><button className="creator-icon-btn" aria-label="Refresh project files" onClick={()=>setRefresh(v=>v+1)} title="Refresh files"><RefreshCw size={15} className={loading?'animate-spin':''}/></button></div>
        <button className="creator-folder" onClick={()=>void chooseFolder()} disabled={busy} title={cwd}><FolderOpen size={18}/><span><strong>{cwd.split(/[\\/]/).filter(Boolean).at(-1)||cwd}</strong><small>Choose recordings folder</small></span><ChevronRight size={15}/></button>
        {parents.length>0&&<button className="creator-text-btn" onClick={()=>{setFolder(parents.at(-1)!);setParents(v=>v.slice(0,-1))}}><ArrowLeft size={14}/> Back to parent</button>}
        {source&&<div className="creator-recording-selected"><FileVideo size={16}/><span title={source.path}>{source.name}</span><span>{formatSize(source.size)}</span></div>}
        <div className="creator-file-list" aria-label="Recordings and folders">
          {loading?<p>Loading folder…</p>:files.length===0?<p>No recordings or subfolders here.</p>:files.map(file=><button key={file.path} disabled={busy} aria-pressed={source?.path===file.path} onClick={()=>pickSource(file)} title={file.path}>{file.dir?<Folder size={16}/>:<FileVideo size={16}/>}<span>{file.name}</span>{file.dir?<ChevronRight size={14}/>:<small>{formatSize(file.size)}</small>}</button>)}
        </div>
        {err&&<p role="alert" className="creator-error"><AlertCircle size={15}/>{err}</p>}
        <div className="creator-divider"/>
        <span className="creator-eyebrow">02 / EDIT PROJECT</span>
        <label className="creator-field">Project folder<input value={projectName} onChange={e=>setProjectName(e.target.value)} disabled={busy} placeholder="Creator-project" list="creator-project-folders"/></label>
        <datalist id="creator-project-folders">{folder===cwd&&files.filter(f=>f.dir&&projectNameValid(f.name)).map(f=><option key={f.path} value={f.name}/>)}</datalist>
        <div className="creator-form-note">{project?project:'Use letters, numbers, dashes or underscores.'}</div>
        <fieldset className="creator-format"><legend>Output format</legend>{(['both','episode','shorts'] as const).map(v=><button type="button" key={v} disabled={busy} onClick={()=>setFormat(v)} aria-pressed={format===v}>{v==='both'?'Both':v==='episode'?'Landscape':'Shorts'}</button>)}</fieldset>
        <label className="creator-field">Editing brief<textarea value={brief} disabled={busy} onChange={e=>setBrief(e.target.value)} rows={4}/></label>
        <div className="creator-divider"/>
        <span className="creator-eyebrow">03 / LOCAL OUTPUT</span>
        <p className="creator-artifact-note">{artifacts.gallery?'A review page exists in the selected project. Check the exports before sharing.':'The review gallery will appear here when it exists on disk. No render has been started by this panel.'}</p>
        {artifactError&&<p className="creator-form-note">{artifactError}</p>}
        <button className="creator-secondary" disabled={!artifacts.gallery} onClick={()=>void window.electron.showItemInFolder(artifacts.gallery)}><FolderOpen size={16}/> Show review gallery in folder</button>
        <button className="creator-text-btn" disabled={busy||!project} onClick={()=>stage('check')}><Settings2 size={15}/> Check Creator setup</button>
      </div>
      <div className="creator-editor-pane">
        <header className="creator-editor-header"><div><span className="creator-eyebrow">AI EDITOR</span><h2>Editorial conversation</h2></div><span><Scissors size={14}/> Project permissions apply</span></header>
        <div className="creator-chat"><ChatArea draftRequest={draft} hideSuggestions/></div>
        <footer className="creator-editor-footer">Workflow buttons prepare a message. Review, then press Send to start the selected step.</footer>
      </div>
    </div>
  </section>
}
