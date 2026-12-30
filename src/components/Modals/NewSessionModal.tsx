import './studio-settings.css'
import { ProviderModelPicker } from '../Shared/AssistantModelPicker'
import { useDialogFocus } from '../Shared/useDialogFocus'
import { BrandMark } from '../Shared/BrandMark'
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { X, Folder, Code2, MessageCircle, Compass, Loader2, ExternalLink, ArrowRight, Film } from 'lucide-react'
import type { SessionMode } from '../../types'
import type { LocalModelInfo } from '../../types/localModels'

interface NewSessionModalProps {
  open: boolean
  onClose: () => void
  onCreated?: (sessionId:string)=>void
  /** Preselect a session type (e.g. the sidebar Browser entry opens with 'browser'). */
  initialMode?: SessionMode
  initialProvider?: string
  initialModel?: string
}

export function NewSessionModal({ open, onClose, onCreated, initialMode, initialProvider, initialModel }: NewSessionModalProps) {
  const dialogRef = useDialogFocus(open)
  const appConfig = useAppStore((s) => s.appConfig)
  const providers = useAppStore((s) => s.providers)
  const credentials=useAppStore(s=>s.credentials)
  const updateBasaltAvailability=useAppStore(s=>s.updateBasaltAvailability)
  const [availableModels, setAvailableModels] = useState<LocalModelInfo[]>([])
  const pickDirectory = useAppStore((s) => s.pickDirectory)
  const createSession = useAppStore((s) => s.createSession)
  const saveCredential = useAppStore((s) => s.saveCredential)
  const runAuthFlow = useAppStore((s) => s.runAuthFlow)

  const [mode, setMode] = useState<SessionMode>('code')
  const [cwd, setCwd] = useState(appConfig.lastCwd || '')
  const [provider, setProvider] = useState<string>(appConfig.lastProvider || '')
  const [model, setModel] = useState<string>(appConfig.lastModel || '')
  const [loading, setLoading] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)
  // Per-load status so we can show a useful empty-state instead of just
  // disabling the dropdown silently when LM Studio / Ollama / a custom
  // OpenAI-compat endpoint isn't reachable or has no models loaded.
  const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
  const [modelError, setModelError] = useState<string | null>(null)
  const [manualModel, setManualModel] = useState(false)
  // Inline provider setup (paste an API key for a cloud provider that has none)
  // + a tick to re-fetch models after connecting.
  const [setupKey, setSetupKey] = useState('')
  const [setupSaving, setSetupSaving] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    if (open) {
      setMode(initialMode ?? 'code')
      setCwd(appConfig.lastCwd || '')
      const preferred = initialProvider || appConfig.lastProvider || 'lmstudio'
      const nextProvider = preferred==='copilot'?'':initialMode === 'creator' && !['lmstudio','ollama','basalt','custom'].includes(preferred) ? 'lmstudio' : preferred
      setProvider(nextProvider)
      setModel(nextProvider !== preferred ? '' : initialProvider ? (initialModel || '') : appConfig.lastModel || '')
      setLaunchError(null)
      setManualModel(false)
      setModelStatus('idle')
      setModelError(null)
    }
  // Snapshot defaults only when the dialog opens; changing configuration
  // while it is open must not erase the user's draft selections.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, initialProvider, initialModel])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Fetch models for the active provider. We call IPC directly (rather than
  // the store's loadModels) so we can observe ok/empty/error and surface the
  // distinction to the user — the store path collapses errors into a silent
  // empty list, which is what made the dropdown look broken.
  const credentialVersion=credentials.find(c=>c.provider===provider)?.createdAt
  useEffect(() => {
    if (!provider || !open) return
    let cancelled = false
    setModelStatus('loading')
    setModelError(null)
    setAvailableModels([])
    let timer:ReturnType<typeof setTimeout>|undefined
    const read=()=>void window.electron.llm.listModels(provider).then((res) => {
      if (cancelled) return
      if(provider==='basalt')updateBasaltAvailability(res.ok)
      setModelError(null)
      if (res.ok && res.models && res.models.length > 0) {
        setAvailableModels(res.models)
        setModelStatus('ready')
        setModel(current => {
          // Never silently replace an explicit or remembered model. If the
          // provider does not report it, show it as unverified below.
          return current && (['lmstudio','ollama','custom'].includes(provider)||res.models!.some(m=>m.id===current)) ? current : res.models!.find(m => m.loaded)?.id || res.models![0].id
        })
        return
      }
      setAvailableModels([])
      if (res.ok) {
        setModelStatus('empty')
          return
      }
      setModelStatus('error')
      setModelError(res.error || 'Could not load models')
    }).catch((err) => {
      if (cancelled) return
      setAvailableModels([])
      if(provider==='basalt')updateBasaltAvailability(false)
      setModelStatus('error')
      setModelError(String(err?.message ?? err ?? 'Could not load models'))
    }).finally(()=>{if(!cancelled&&provider==='basalt')timer=setTimeout(read,3000)})
    read()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [provider, open, reloadTick, credentialVersion,updateBasaltAvailability])

  if (!open) return null

  // Local OpenAI-compatible servers don't need a key (just need to be running).
  const LOCAL_PROVIDERS = ['ollama', 'lmstudio', 'basalt', 'custom']
  const selProvider = providers.find((p) => p.id === provider)
  const isLocal = LOCAL_PROVIDERS.includes(provider)
  // A cloud provider that's selected but has no credentials yet → offer inline setup.
  const needsSetup = !!selProvider && !selProvider.authed && !isLocal && selProvider.methods.includes('api-key')

  const connectProvider = async () => {
    if (!setupKey.trim() || !provider) return
    setSetupSaving(true)
    try {
      await saveCredential({ provider, apiKey: setupKey.trim(), baseUrl: '' })
      setSetupKey('')
      setReloadTick((t) => t + 1) // re-fetch models now that we're authed
    } finally { setSetupSaving(false) }
  }
  // OAuth: opens supported provider browser login (ChatGPT, OpenRouter).
  const doOAuth = async () => {
    if (!provider) return
    setSetupSaving(true)
    try {
      const r = await runAuthFlow(provider, 'oauth')
      if (r.ok) setReloadTick((t) => t + 1)
    } finally { setSetupSaving(false) }
  }
  const oauthLabel = provider === 'anthropic' ? 'Login with Claude (Pro/Max)' : provider === 'openai' ? 'Continue with ChatGPT' : `Sign in with ${selProvider?.name ?? 'provider'}`
  // Chat mode doesn't need a project directory — agent can't touch the
  // filesystem regardless. Default it to home so the cwd field stays valid
  // for downstream consumers (memory scope, etc.) without forcing the user
  // to pick anything.
  // Chat and browser sessions don't operate on a project directory, so default
  // the cwd to home and hide the picker.
  const noProjectDir = mode === 'chat' || mode === 'browser'
  const effectiveCwd = noProjectDir ? '~' : cwd
  const canCreate = (mode !== 'creator' || isLocal) && effectiveCwd && provider && model.trim() && !loading && modelStatus !== 'loading' && ((isLocal&&provider!=='basalt'&&manualModel) || availableModels.some(m=>m.id===model)) && !needsSetup && (provider !== 'custom' || !!selProvider?.authed)

  const handleCreate = async () => {
    if (!canCreate) return
    setLoading(true)
    setLaunchError(null)
    try {
      const id = await createSession({ cwd: effectiveCwd, provider, model: model.trim(), mode })
      if (id) {onCreated?.(id);onClose()}
      else setLaunchError(mode === 'creator' ? 'Creator needs a local HTTP /v1 model server. Check your provider URL in Settings.' : 'Could not create the session. Coding sessions require a dedicated project folder.')
    } catch { setLaunchError('Could not create the session. Check the selected provider.') } finally {
      setLoading(false)
    }
  }

  return (
    <div className="modal-backdrop fixed inset-0 z-40 flex items-center justify-center p-6"
         onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Start a new session" tabIndex={-1} className="modal-shell studio-new-session w-full max-w-[640px] max-h-[92vh] flex flex-col rounded-[20px] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 shrink-0"
             style={{ borderBottom: '1px solid var(--theme-hairline)' }}>
          <div className="flex items-center gap-3">
            <div
              className="assistant-mark w-9 h-9 rounded-xl flex items-center justify-center"
              style={{ color: 'var(--theme-primary)' }}
            >
              <BrandMark size={25} />
            </div>
            <div>
              <div className="text-[15px] font-semibold tracking-tight">{initialMode === 'creator' ? 'Launch Local Creator' : 'Start a new session'}</div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--theme-muted)' }}>Choose how you want to work and which intelligence to use.</div>
            </div>
          </div>
          <button
            aria-label="Close new session"
            onClick={onClose}
            className="toolbar-chip w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ color: 'var(--theme-muted)' }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto min-h-0 flex-1" style={{ color: 'var(--theme-text, #C0CAF5)' }}>
          {/* Creator is its own local-only session, not a global skill toggle. */}
          {initialMode === 'creator' ? <div className="mode-card is-active flex items-start gap-3 p-4 rounded-xl"><Film size={20}/><div><strong>Local Creator</strong><p className="text-[11px] opacity-70 mt-1">Analyze recordings with a local model, transcribe speech and render clips with FFmpeg. Keep source footage and edits on this PC. The local server itself must not forward requests.</p></div></div> : <div className="space-y-2">
            <div className="form-label">Session type</div>
            <div className="grid grid-cols-3 gap-2.5">
              <button
                onClick={() => setMode('code')}
                className={`mode-card flex items-start gap-2.5 px-3 py-3 rounded-xl text-left ${mode === 'code' ? 'is-active' : ''}`}
              >
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'color-mix(in srgb, var(--theme-primary) 12%, transparent)', color: mode === 'code' ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                >
                  <Code2 size={14} />
                </span>
                <div>
                  <div className="text-[12px] font-medium">Agent</div>
                  <div className="studio-subnote text-[12px] leading-tight mt-1">Files · shell · git</div>
                </div>
              </button>
              <button
                onClick={() => setMode('chat')}
                className={`mode-card flex items-start gap-2.5 px-3 py-3 rounded-xl text-left ${mode === 'chat' ? 'is-active' : ''}`}
              >
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'color-mix(in srgb, var(--theme-primary) 12%, transparent)', color: mode === 'chat' ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                >
                  <MessageCircle size={14} />
                </span>
                <div>
                  <div className="text-[12px] font-medium">Chat</div>
                  <div className="studio-subnote text-[12px] leading-tight mt-1">Talk · web search</div>
                </div>
              </button>
              <button
                onClick={() => setMode('browser')}
                className={`mode-card flex items-start gap-2.5 px-3 py-3 rounded-xl text-left ${mode === 'browser' ? 'is-active' : ''}`}
              >
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'color-mix(in srgb, var(--theme-primary) 12%, transparent)', color: mode === 'browser' ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                >
                  <Compass size={14} />
                </span>
                <div>
                  <div className="text-[12px] font-medium">Browser</div>
                  <div className="studio-subnote text-[12px] leading-tight mt-1">Agent drives</div>
                </div>
              </button>
            </div>
          </div>}

          {/* ── Project directory (code/agent mode only) ── */}
          {!noProjectDir && (
            <div className="space-y-2">
              <div className="form-label">{mode === 'creator' ? 'Recordings folder' : 'Project directory'}</div>
              <div className="flex items-center gap-2">
                <div className="field-shell flex-1 text-[11.5px] font-mono rounded-lg px-3 py-2.5 truncate">
                  {cwd || '(none)'}
                </div>
                <button
                  onClick={async () => { const p = await pickDirectory(); if (p) setCwd(p) }}
                  className="toolbar-chip flex items-center gap-1.5 px-3 py-2.5 rounded-lg text-[11.5px] font-medium"
                >
                  <Folder size={12} /> Pick
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="form-label">Provider</div>
            <select
              value={provider}
              aria-label="New session provider" disabled={loading || setupSaving} onChange={(e) => { if(e.target.value===provider)return; setProvider(e.target.value); setModel(''); setManualModel(false); setAvailableModels([]); setModelStatus('loading'); setSetupKey('') }}
              className="field-shell w-full text-[11.5px] font-mono px-3 py-2.5 rounded-lg outline-none"
            >
              <option value="">Choose a provider…</option>
              {(['local','cloud'] as const).map(group=><optgroup key={group} label={group==='local'?'Local / compatible servers':'Cloud API or account'}>{providers.filter(p=>p.id!=='copilot'&&!p.workspaceOnly&&(mode!=='creator'||LOCAL_PROVIDERS.includes(p.id))&&(LOCAL_PROVIDERS.includes(p.id)===(group==='local'))).map(p=><option key={p.id} value={p.id}>{p.name}{!p.authed&&!LOCAL_PROVIDERS.includes(p.id)?' · connect first':''}</option>)}</optgroup>)}
            </select>

            {!provider&&(initialProvider||appConfig.lastProvider)==='copilot'&&<div className="text-[11px] px-1" style={{color:'var(--theme-warning)'}}>GitHub Copilot now uses its own workspace. Choose another provider for this chat.</div>}
            {provider === 'custom' && !selProvider?.authed && <div className="text-[11px] px-1" style={{ color: 'var(--theme-warning)' }}>Configure your custom server URL in Settings → Providers before launching a session.</div>}
            {needsSetup && (
              <div className="mt-1.5 rounded-lg p-2.5 space-y-2" style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}>
                <div className="text-[11px]" style={{ color: 'var(--theme-muted)' }}>
                  {selProvider?.name} isn't set up. {selProvider?.methods.includes('oauth') ? 'Sign in with an eligible account, or use separately billed API access:' : 'Paste an API key to connect it:'}
                </div>

                {selProvider?.methods.includes('oauth') && (
                  <>
                    <button onClick={doOAuth} disabled={setupSaving} className="w-full text-[12px] px-3 py-2 rounded font-medium flex items-center justify-center gap-2 disabled:opacity-50" style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}>
                      {setupSaving ? <Loader2 size={12} className="animate-spin" /> : null}
                      {oauthLabel}
                    </button>
                    <div className="text-[10px] text-center opacity-40">— or —</div>
                  </>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    value={setupKey}
                    onChange={(e) => setSetupKey(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void connectProvider() }}
                    placeholder="sk-…  (API key)"
                    className="flex-1 min-w-0 text-xs font-mono px-2 py-1.5 rounded border bg-transparent outline-none"
                    style={{ borderColor: 'var(--theme-border)' }}
                  />
                  <button onClick={connectProvider} disabled={setupSaving || !setupKey.trim()} className="text-[11px] px-2.5 py-1.5 rounded font-medium shrink-0 disabled:opacity-40 flex items-center" style={{ border: '1px solid var(--theme-border)', color: 'var(--theme-text)' }}>
                    {setupSaving ? <Loader2 size={12} className="animate-spin" /> : 'Connect'}
                  </button>
                </div>
                {selProvider?.consoleUrl && (
                  <a href={selProvider.consoleUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10.5px] opacity-70 hover:opacity-100" style={{ color: 'var(--theme-secondary)' }}>
                    Get a {selProvider.name} key <ExternalLink size={9} />
                  </a>
                )}
              </div>
            )}
          </div>

          {launchError && <p role="alert" className="text-[12px]" style={{ color: 'var(--theme-warning)' }}>{launchError}</p>}
          <div className="space-y-2">
            <div className="form-label">Model</div>
            <ProviderModelPicker key={provider} value={{provider,model}} lockProvider label="Choose session model" disabled={!provider || needsSetup || setupSaving || loading}
              catalog={{models:availableModels,loading:modelStatus==='loading',error:modelError,refresh:()=>setReloadTick(t=>t+1)}}
              onSelect={v=>{setModel(v.model);setManualModel(!availableModels.some(m=>m.id===v.model));return true}}
              help="This model will be used to launch your session."/>
            {modelStatus === 'loading' && <p className="text-[11px]" style={{color:'var(--theme-muted)'}}>Checking provider…</p>}
            {provider && !needsSetup && modelStatus === 'error' && <p className="text-[11px]" style={{color:'var(--theme-warning)'}}>{modelError}</p>}
            {provider && !needsSetup && modelStatus === 'empty' && <p className="text-[11px]" style={{color:'var(--theme-warning)'}}>{provider==='basalt'?'No models reported yet. Start a model in Runtime control.':isLocal?'No models reported. Refresh or enter an exact model ID in the picker.':'No models reported for this account. Refresh or reconnect in Settings.'}</p>}
            {model && modelStatus!=='loading' && !availableModels.some(m=>m.id===model) && <p className="text-[11px]" style={{color:'var(--theme-warning)'}}>{manualModel?'Exact ID entered manually.':'Previously selected model.'} {isLocal?'Access is not confirmed by the catalog.':'Choose an available account model to continue.'}</p>}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-4 shrink-0"
             style={{ borderTop: '1px solid var(--theme-hairline)' }}>
          <div className="text-[10px] font-mono" style={{ color: 'var(--theme-muted)', opacity: 0.55 }}>
            Settings stay editable after launch
          </div>
          <div className="flex items-center gap-2">
          <button
            onClick={onClose}
            className="toolbar-chip px-3.5 py-2 rounded-lg text-[11.5px] font-medium"
          >
            Cancel
          </button>
          <button
            onClick={handleCreate}
            disabled={!canCreate}
            className="primary-action px-4 py-2 rounded-lg text-[11.5px] font-medium flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? 'Creating…' : 'Launch session'} {!loading && <ArrowRight size={13} />}
          </button>
          </div>
        </div>
      </div>
    </div>
  )
}
