import '../Modals/studio-settings.css'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '../../store/appStore'
import type { LocalModelInfo } from '../../types/localModels'
import { Check, ChevronDown, Search, Settings, RefreshCw, Cpu } from 'lucide-react'

const labels: Record<string,string> = {
  openai: 'OpenAI / ChatGPT', anthropic: 'Claude', lmstudio: 'LM Studio',
  ollama: 'Ollama', basalt: 'Basalt', custom: 'Custom endpoint', openrouter: 'OpenRouter',
  gemini: 'Gemini', qwen: 'Qwen', copilot: 'GitHub Copilot',
}
export type ModelSelection = {provider:string;model:string}
type Catalog = { models:LocalModelInfo[]; loading:boolean; error:string|null; refresh:()=>void }

/** One shared chooser for assistants, new sessions and independent tasks.
 * A provider browse is provisional: no existing selection is mutated until
 * a model is explicitly chosen and its save succeeds. */
export function ProviderModelPicker({value, onSelect, disabled=false, label='Choose provider and model', variant='field', lockProvider=false, localOnly=false, privateLocalOnly=false, catalog, help='Choose a provider, then select a model.'}:{
  value:ModelSelection
  onSelect:(selection:ModelSelection)=>boolean|Promise<boolean>
  disabled?:boolean
  label?:string
  variant?:'panel'|'toolbar'|'composer'|'field'
  lockProvider?:boolean
  localOnly?:boolean
  privateLocalOnly?:boolean
  catalog?:Catalog
  help?:string
}) {
  const providers=useAppStore(s=>s.providers)
  const openSettings=useAppStore(s=>s.openSettings)
  const updateBasaltAvailability=useAppStore(s=>s.updateBasaltAvailability)
  const credentials=useAppStore(s=>s.credentials)
  const [models,setModels]=useState<LocalModelInfo[]>([])
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState<string|null>(null)
  const [saving,setSaving]=useState(false)
  const [saveError,setSaveError]=useState<string|null>(null)
  const [open,setOpen]=useState(false)
  const [providerId,setProviderId]=useState('')
  const [filter,setFilter]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [position,setPosition]=useState<{left:number;top:number;width:number;maxHeight:number;above:boolean}|null>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const popup=useRef<HTMLDivElement>(null)
  const provider=providers.find(p=>p.id===providerId)
  const credentialVersion=credentials.find(c=>c.provider===providerId)?.createdAt
  const canRead=Boolean(providerId&&(provider?.authed||provider?.local||providerId==='lmstudio'||providerId==='ollama'||providerId==='basalt'))
  const providerName=(id:string)=>labels[id]||providers.find(p=>p.id===id)?.name||id
  const loadedModels=catalog?.models??models
  const catalogLoading=catalog?.loading??loading
  const catalogError=catalog?.error??error

  useEffect(()=>{if(disabled&&!saving)setOpen(false)},[disabled,saving])
  useEffect(()=>{
    if(!open||!providerId||catalog)return
    let cancelled=false
    setModels([]);setError(null);setLoading(canRead)
    if(!canRead)return
    let timer:ReturnType<typeof setTimeout>|undefined
    const read=async()=>{
      try {
        const result=await window.electron.llm.listModels(providerId)
        if(cancelled)return
        if(providerId==='basalt')updateBasaltAvailability(result.ok)
        setModels(result.ok?result.models??[]:[])
        setError(result.ok?null:result.error??'Provider unavailable')
      }catch{if(!cancelled){setModels([]);setError('Connection failed. Check your provider.');if(providerId==='basalt')updateBasaltAvailability(false)}}
      finally{if(!cancelled){setLoading(false);if(providerId==='basalt')timer=setTimeout(read,3000)}}
    }
    void read()
    return()=>{cancelled=true;clearTimeout(timer)}
  },[open,providerId,canRead,refresh,catalog,credentialVersion,updateBasaltAvailability])

  // A portal prevents scroll containers, native browser surfaces and the
  // compact composer from clipping the selector. Flip above on short windows.
  useLayoutEffect(()=>{
    if(!open)return
    const place=()=>{
      const r=trigger.current?.getBoundingClientRect();if(!r)return
      const width=Math.max(180,Math.min(variant==='panel'?r.width:Math.max(300,r.width),innerWidth-16))
      const left=Math.max(8,Math.min(r.right-width,innerWidth-width-8))
      const below=innerHeight-r.bottom-12,above=r.top-12
      const flip=below<280&&above>below
      const maxHeight=Math.max(100,Math.min(400,flip?above:below))
      setPosition({left,top:flip?r.top-6:r.bottom+6,width,maxHeight,above:flip})
    }
    const onScroll=(event:Event)=>{if(!(event.target instanceof Node)||!popup.current?.contains(event.target))place()}
    const container=trigger.current?.closest('.modal-shell')||trigger.current?.parentElement
    const observer=typeof ResizeObserver!=='undefined'&&container?new ResizeObserver(place):null
    if(observer&&container)observer.observe(container)
    place();window.addEventListener('resize',place);document.addEventListener('scroll',onScroll,true)
    return()=>{observer?.disconnect();window.removeEventListener('resize',place);document.removeEventListener('scroll',onScroll,true)}
  },[open,variant])
  useEffect(()=>{
    if(!open)return
    const onDoc=(e:MouseEvent)=>{const t=e.target as Node;if(!trigger.current?.contains(t)&&!popup.current?.contains(t))setOpen(false)}
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);trigger.current?.focus()}}
    document.addEventListener('mousedown',onDoc);document.addEventListener('keydown',onKey,true)
    return()=>{document.removeEventListener('mousedown',onDoc);document.removeEventListener('keydown',onKey,true)}
  },[open])

  const query=filter.trim().toLowerCase()
  const shown=loadedModels.filter(m=>!query||m.name.toLowerCase().includes(query)||m.id.toLowerCase().includes(query))
  const allowManual=['custom','ollama','lmstudio'].includes(providerId)||(['qwen','gemini'].includes(providerId)&&!!catalogError)
  const manualId=filter.trim()
  const localIds = ['lmstudio','ollama','basalt','custom']
  const providerIds=[...new Set([...providers.filter(p=>!p.workspaceOnly&&p.id!=='copilot').map(p=>p.id),value.provider].filter(Boolean))].filter(id => (!localOnly || localIds.includes(id)) && (!privateLocalOnly || id!=='custom'))
  const select=async(model:string)=>{
    if(saving||disabled||!providerId||!model)return
    setSaving(true);setSaveError(null)
    try{
      if(await onSelect({provider:providerId,model})){setOpen(false);setFilter('');trigger.current?.focus()}
      else setSaveError('Could not save this model selection. Please try again.')
    }catch{setSaveError('Could not save this model selection. Please try again.')}
    finally{setSaving(false)}
  }
  const toggle=()=>{
    if(open){setOpen(false);return}
    const next=value.provider||providers.find(p=>p.local&&p.authed)?.id||providers.find(p=>p.authed)?.id||'lmstudio'
    setProviderId(next);setModels([]);setError(null);setLoading(true);setFilter('');setSaveError(null);setPosition(null);setOpen(true)
  }
  return <div className={`assistant-picker model-picker-${variant}`}>
    <button type="button" ref={trigger} disabled={disabled||saving} className="assistant-picker-trigger focus-ring"
      aria-label={label} aria-expanded={open} aria-haspopup="dialog"
      title={value.model?`${providerName(value.provider)} · ${value.model} — change provider and model`:label} onClick={toggle}>
      {variant!=='panel'&&<Cpu size={13} className="assistant-picker-cpu"/>}
      {value.provider&&<span className="assistant-picker-provider">{providerName(value.provider)}</span>}
      {value.provider&&<span className="assistant-picker-dot" aria-hidden="true">·</span>}
      <span className="assistant-picker-model">{value.model||'Choose model'}</span>
      <ChevronDown size={13} className={open?'rotate-180':''}/>
    </button>
    {open&&position&&createPortal(<div ref={popup} className="assistant-picker-popup model-picker-portal studio-model-picker" role="dialog" aria-label={label}
      style={{position:'fixed',left:position.left,top:position.above?'auto':position.top,bottom:position.above?innerHeight-position.top:'auto',width:position.width,maxHeight:position.maxHeight,zIndex:100}}>
      <div className="assistant-picker-fields">
        {!lockProvider&&<label><span>Provider</span><select aria-label="Provider" value={providerId} disabled={saving||disabled} onChange={e=>{setModels([]);setError(null);setLoading(true);setProviderId(e.target.value);setFilter('');setSaveError(null)}}>
          {(['local','cloud'] as const).map(group=><optgroup key={group} label={group==='local'?'Local / compatible servers':'Cloud accounts'}>{providerIds.filter(id=>localIds.includes(id)===(group==='local')).map(id=><option key={id} value={id}>{providerName(id)}{!providers.find(p=>p.id===id)?.authed&&!localIds.includes(id)?' (connect)':''}</option>)}</optgroup>)}
        </select></label>}
        {canRead&&<><label><span>Model</span><span className="assistant-picker-search"><Search size={13}/><input value={filter} autoFocus aria-label={allowManual?'Find model or enter exact ID':'Search available models'} placeholder={allowManual?'Find model or enter exact ID':'Search available models'} onChange={e=>setFilter(e.target.value)} disabled={saving||disabled}/></span></label>
          <button type="button" className="assistant-picker-refresh focus-ring" aria-label="Refresh model list" title="Refresh models" disabled={catalogLoading||saving||disabled} onClick={()=>catalog?catalog.refresh():setRefresh(v=>v+1)}><RefreshCw size={13}/></button></>}
      </div>
      <div className="assistant-picker-results" aria-live="polite">
        {!canRead?<div className="assistant-picker-notice">{providerId==='copilot'?'GitHub Copilot runs in Workspaces → GitHub Copilot. Choose another provider for this chat.':<>Connect {providerName(providerId)} in Settings → Providers first.</>}
          <button type="button" onClick={()=>{setOpen(false);openSettings()}} className="assistant-picker-settings focus-ring"><Settings size={13}/> Open settings</button></div>
        :catalogLoading?<p className="assistant-picker-notice">Checking provider…</p>:<>
          {catalogError&&<div className="assistant-picker-notice">{catalogError}{<button type="button" className="assistant-picker-settings focus-ring" onClick={()=>{setOpen(false);openSettings()}}><Settings size={13}/> Provider settings</button>}</div>}
          {!catalogError&&!shown.length&&(!allowManual||!manualId)&&<p className="assistant-picker-notice">{query?'No matching models.':allowManual?'No models reported. Check the server or enter an exact model ID.':providerId==='basalt'?'No models reported yet. Start a local model in Runtime control.':'No models reported for this account. Refresh or check provider settings.'}</p>}
          {!catalogError&&loadedModels.length>0&&<div className="studio-picker-count">{loadedModels.length} reported model{loadedModels.length===1?'':'s'} · generation verifies access</div>}
          {shown.map(m=>{const active=providerId===value.provider&&m.id===value.model;return <button type="button" className="assistant-picker-choice focus-ring" key={m.id} title={m.id} aria-label={`Use ${m.name}`} aria-pressed={active} disabled={saving||disabled} onClick={()=>void select(m.id)}>
            <span><strong>{m.name}</strong>{m.name!==m.id&&<small>{m.id}</small>}</span>{m.loaded===true&&<small className="model-picker-loaded">Loaded</small>}{active&&<Check size={14}/>}
          </button>})}
          {allowManual&&!manualId&&value.model&&providerId===value.provider&&!loadedModels.some(m=>m.id===value.model)&&<button type="button" disabled={saving||disabled} className="assistant-picker-choice assistant-picker-manual focus-ring" onClick={()=>void select(value.model)}><span><strong>Use existing ID: {value.model}</strong><small>Not verified by the provider catalog</small></span></button>}
          {allowManual&&manualId&&!loadedModels.some(m=>m.id===manualId)&&<button type="button" disabled={saving||disabled} className="assistant-picker-choice assistant-picker-manual focus-ring" onClick={()=>void select(manualId)}><span><strong>Use exact ID: {manualId}</strong><small>Not verified by the provider catalog</small></span></button>}
        </>}
        {saveError&&<p className="assistant-picker-notice" role="alert">{saveError}</p>}
      </div>
      <div className="assistant-picker-foot">{help}</div>
    </div>,document.body)}
  </div>
}

/** The session variant reuses the same chooser in every live AI workspace.
 * Each mounted instance reads the current session, so switching updates the
 * header, composer and workspace assistants together. */
export function AssistantModelPicker({variant='panel',disabled=false,label='Choose provider and model'}:{variant?:'panel'|'toolbar'|'composer'|'field';disabled?:boolean;label?:string}={}) {
  const session=useAppStore(s=>s.activeSession)
  const running=useAppStore(s=>s.isRunning||s.modelSwitching)
  const update=useAppStore(s=>s.updateSessionModel)
  if(!session)return null
  return <ProviderModelPicker key={session.id} value={{provider:session.provider,model:session.model}} disabled={running||disabled} localOnly={session.mode==='creator'||session.privateWorkspace===true} privateLocalOnly={session.privateWorkspace===true}
    label={label} variant={variant} onSelect={v=>update(session.id,v.provider,v.model)}
    help={session.privateWorkspace?'Private Google data stays with local models.':'Next send uses this model and may include conversation context.'}/>
}
