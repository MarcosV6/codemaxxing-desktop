import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../store/appStore'
import type { LocalModelInfo } from '../../types/localModels'
import { Check, ChevronDown, Search, Settings, RefreshCw } from 'lucide-react'

const labels: Record<string,string> = {
  openai: 'OpenAI / ChatGPT', anthropic: 'Claude', lmstudio: 'LM Studio',
  ollama: 'Ollama', custom: 'Custom endpoint', openrouter: 'OpenRouter',
  gemini: 'Gemini', qwen: 'Qwen', copilot: 'GitHub Copilot',
}

/** Change both provider and model without recreating the browser session.
 * Choosing a provider only browses its models; nothing changes until the
 * user selects an explicit model. Unlisted IDs are deliberately unverified. */
export function AssistantModelPicker() {
  const activeSession = useAppStore(s => s.activeSession)
  const isRunning = useAppStore(s => s.isRunning)
  const providers = useAppStore(s => s.providers)
  const updateSessionModel = useAppStore(s => s.updateSessionModel)
  const openSettings = useAppStore(s => s.openSettings)
  const [availableModels, setAvailableModels] = useState<LocalModelInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [providerId, setProviderId] = useState('')
  const [filter, setFilter] = useState('')
  const [refresh, setRefresh] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  const provider = providers.find(p => p.id === providerId)
  const canRead = Boolean(providerId && (provider?.authed || provider?.local || providerId === activeSession?.provider))
  const providerName = (id: string) => labels[id] || providers.find(p => p.id === id)?.name || id

  useEffect(() => {
    setOpen(false)
    setFilter('')
    setSaveError(null)
  }, [activeSession?.id])

  useEffect(() => {
    if (!open || !providerId) return
    let cancelled = false
    setAvailableModels([]); setError(null); setLoading(canRead)
    if (!canRead) return
    window.electron.llm.listModels(providerId).then(result => {
      if (cancelled) return
      if (result.ok) setAvailableModels(result.models ?? [])
      else setError(result.error ?? 'Provider unavailable')
    }).catch(() => { if (!cancelled) setError('Connection failed. Check your provider.') }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, providerId, canRead, refresh])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigger.current?.focus() }
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!activeSession) return null
  const query = filter.trim().toLowerCase()
  const models = availableModels.filter(m => !query || m.name.toLowerCase().includes(query) || m.id.toLowerCase().includes(query))
  const manualId = filter.trim()
  const providerIds = [...new Set([...providers.map(p=>p.id), activeSession.provider])]
  const select = async (model: string) => {
    if (saving || isRunning || !providerId || !model) return
    setSaving(true); setSaveError(null)
    try {
      const changed = await updateSessionModel(activeSession.id, providerId, model)
      if (changed) { setOpen(false); setFilter(''); trigger.current?.focus() }
      else setSaveError('Could not change the model. Try again after the current run.')
    } catch { setSaveError('Could not save your selection. Please try again.') }
    finally { setSaving(false) }
  }

  return <div className="assistant-picker" ref={ref}>
    <button type="button" ref={trigger} disabled={isRunning || saving} className="assistant-picker-trigger focus-ring"
      aria-label="Choose provider and model" aria-expanded={open} aria-haspopup="dialog"
      title={`${providerName(activeSession.provider)} · ${activeSession.model} — change provider and model`}
      onClick={() => { if (open) setOpen(false); else { setProviderId(activeSession.provider); setAvailableModels([]); setError(null); setLoading(true); setFilter(''); setSaveError(null); setOpen(true) } }}>
      <span className="assistant-picker-provider">{providerName(activeSession.provider)}</span>
      <span className="assistant-picker-dot" aria-hidden="true">·</span>
      <span className="assistant-picker-model">{activeSession.model}</span>
      <ChevronDown size={13} className={open ? 'rotate-180' : ''}/>
    </button>
    {open && <div className="assistant-picker-popup" role="dialog" aria-label="Change provider and model">
      <div className="assistant-picker-fields">
        <label><span>Provider</span>
          <select aria-label="Provider" value={providerId} disabled={saving || isRunning} onChange={e=>{setAvailableModels([]);setError(null);setLoading(true);setProviderId(e.target.value);setFilter('');setSaveError(null)}}>
            {providerIds.map(id => <option key={id} value={id}>{providerName(id)}{id !== activeSession.provider && !providers.find(p=>p.id===id)?.authed && !providers.find(p=>p.id===id)?.local ? ' (connect)' : ''}</option>)}
          </select>
        </label>
        {canRead && <><label><span>Model</span>
          <span className="assistant-picker-search"><Search size={13}/><input value={filter} autoFocus aria-label="Find model or enter exact ID" placeholder="Find model or enter exact ID" onChange={e=>setFilter(e.target.value)} disabled={saving || isRunning}/></span>
        </label><button type="button" className="assistant-picker-refresh focus-ring" aria-label="Refresh model list" title="Refresh models" disabled={loading || saving || isRunning} onClick={()=>setRefresh(v=>v+1)}><RefreshCw size={13}/></button></>}
      </div>
      <div className="assistant-picker-results" aria-live="polite">
        {!canRead ? <div className="assistant-picker-notice">Connect {providerName(providerId)} in Settings → Providers first.
          <button type="button" onClick={()=>{setOpen(false);openSettings()}} className="assistant-picker-settings focus-ring"><Settings size={13}/> Open settings</button>
        </div> : loading ? <p className="assistant-picker-notice">Checking provider…</p> : <>
          {error && <p className="assistant-picker-notice">{error}</p>}
          {!error && !models.length && !manualId && <p className="assistant-picker-notice">No models reported. Check your provider or enter an exact model ID.</p>}
          {models.map(m=>{
            const active = providerId === activeSession.provider && m.id === activeSession.model
            return <button type="button" className="assistant-picker-choice focus-ring" key={m.id} title={m.id} aria-label={`Use ${m.name}`} aria-pressed={active} disabled={saving || isRunning} onClick={()=>void select(m.id)}>
              <span><strong>{m.name}</strong>{m.name !== m.id && <small>{m.id}</small>}</span>{active && <Check size={14}/>}
            </button>
          })}
          {manualId && !availableModels.some(m=>m.id===manualId) && <button type="button" disabled={saving || isRunning} className="assistant-picker-choice assistant-picker-manual focus-ring" onClick={()=>void select(manualId)}><span><strong>Use exact ID: {manualId}</strong><small>Not verified by the provider catalog</small></span></button>}
        </>}
        {saveError && <p className="assistant-picker-notice" role="alert">{saveError}</p>}
      </div>
      <div className="assistant-picker-foot">Only the selected model changes; your conversation stays here.</div>
    </div>}
  </div>
}
