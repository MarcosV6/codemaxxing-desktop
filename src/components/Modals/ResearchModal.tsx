import { useDialogFocus } from '../Shared/useDialogFocus'
import './studio-tools.css'
import React, { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { X, Search, Loader2, Globe, Bookmark, Copy, Check } from 'lucide-react'
import { AssistantModelPicker } from '../Shared/AssistantModelPicker'
import { MarkdownText } from '../Chat/MessageBubble'

interface Step { id: string; kind: 'search' | 'read'; label: string }

/**
 * Deep Research — ask a question; the agent plans, runs web_search / web_fetch
 * across multiple sources, and synthesizes a cited Markdown report. Progress
 * (the search/read trail + streamed synthesis) arrives over research:progress.
 */
export function ResearchModal() {
  const open = useAppStore((s) => s.researchOpen)
  const close = useAppStore((s) => s.closeResearch)
  const dialogRef=useDialogFocus(open)
  const activeSession = useAppStore((s) => s.activeSession)
  const composerDraft=useAppStore(s=>s.researchDraft)

  const [query, setQuery] = useState('')
  const [running, setRunning] = useState(false)
  useEffect(()=>{if(open&&composerDraft!==null&&!running){setQuery(composerDraft);useAppStore.setState({researchDraft:null})}},[open,composerDraft,running])
  const [steps, setSteps] = useState<Step[]>([])
  const [liveText, setLiveText] = useState('')
  const [report, setReport] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved,setSaved]=useState(false)
  const [saving,setSaving]=useState(false)
  const [copied,setCopied]=useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const unsub = window.electron.research.onProgress((e) => {
      if (e.kind === 'tool' && e.call && (e.call.name === 'web_search' || e.call.name === 'web_fetch')) {
        const a = (e.call.args || {}) as Record<string, unknown>
        const label = e.call.name === 'web_search' ? String(a.query ?? '') : String(a.url ?? '')
        setSteps((prev) => [...prev, { id: e.call!.id || `${Date.now()}-${prev.length}`, kind: e.call!.name === 'web_search' ? 'search' : 'read', label }])
      } else if (e.kind === 'text' && e.delta) {
        setLiveText((prev) => prev + e.delta)
      }
    })
    return unsub
  }, [])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [liveText, steps])

  // Escape closes — matches the drawer behavior.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!open) return null

  const canRun = !running && !!query.trim() && !!activeSession
  const run = async () => {
    if(running)return
    setRunning(true); setSteps([]); setLiveText(''); setReport(null); setError(null);setSaved(false);setCopied(false)
    try {
      const res = await window.electron.research.run({ sessionId: activeSession?.id, cwd: activeSession?.cwd ?? undefined, query: query.trim() })
      if (res.ok) setReport(res.report ?? '')
      else setError(res.error ?? 'Research failed')
    } catch(err) {setError(err instanceof Error?err.message:'Research failed.')} finally {
      setRunning(false)
    }
  }

  const started = running || steps.length > 0 || report != null || error != null
  const saveReport=async()=>{if(!report||saved||saving)return;setSaving(true);try{const r=await window.electron.documents.save({title:'Research: '+query.trim().slice(0,100),content:report});if(r.ok)setSaved(true);else setError(r.error||'Could not save the report.')}catch{setError('Could not save the report.')}finally{setSaving(false)}}
  const copyReport=async()=>{if(report){try{setCopied(await window.electron.clipboard.writeText(report))}catch{setError('Could not copy report.')}}}

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-6"
      onClick={(e) => { if (e.target === e.currentTarget) close() }}
    >
      <div
        ref={dialogRef} role="dialog" aria-modal="true" aria-label="Deep Research" tabIndex={-1} className="studio-tool-modal w-full max-w-[960px] h-full max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--theme-bg)', border: '1px solid var(--theme-border)' }}
      >
        <div className="h-12 flex items-center justify-between px-4 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <div className="flex items-center gap-2">
            <Search size={14} style={{ color: 'var(--theme-primary)' }} />
            <div className="studio-tool-heading"><strong>Deep Research</strong><small>Explore sources and turn them into a useful report.</small></div>
          </div>
          <button onClick={close} aria-label={running?"Hide research while running":"Close research"} title={running?"Hide research while running":"Close research"} className="w-8 h-8 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5"><X size={14} /></button>
        </div>

        <div className="p-4 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <div className="flex items-center gap-2">
            <input
              value={query}
              aria-label="Research question" disabled={running} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && canRun) void run() }}
              placeholder="What should I research? (searches the web across multiple sources)"
              className="flex-1 bg-transparent outline-none text-[13.5px] rounded-xl px-3 py-2.5"
              style={{ color: 'var(--theme-text)', backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}
            />
            <button
              onClick={run}
              disabled={!canRun}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-[12px] font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
              style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
            >
              {running ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} {running ? 'Researching…' : 'Research'}
            </button>
          </div>
          {activeSession && <div className="mt-2 max-w-[340px]"><AssistantModelPicker variant="field" disabled={running} label="Change research session provider and model"/></div>}
          {!activeSession && <div className="text-[11.5px] mt-2" style={{ color: 'var(--theme-warning)' }}>Open a session first — research uses its model.</div>}
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-5 space-y-4 studio-tool-results">
          {!started && (
            <div className="studio-tool-empty"><Globe size={30}/><h3>Follow your curiosity.</h3><p>Ask a focused question. Research searches public sources, reads the results and creates a report you can keep.</p>
            </div>
          )}
          {steps.length > 0 && (
            <div className="space-y-1.5">
              <div className="studio-tool-label">Research trail · {steps.length} observed steps</div>
              {steps.map((s) => (
                <div key={s.id} className="studio-research-step flex items-center gap-2 text-[13px]" style={{ color: 'var(--theme-muted)' }}>
                  {s.kind === 'search' ? <Search size={11} style={{ color: 'var(--theme-primary)' }} /> : <Globe size={11} style={{ color: 'var(--theme-primary)' }} />}
                  <span className="break-words min-w-0">{s.kind === 'search' ? 'Searched' : 'Read'}: {s.label}</span>
                </div>
              ))}
            </div>
          )}
          {error && <div role="alert" className="studio-tool-notice">{error}</div>}
          {report != null ? (
            <div className="text-[13px] leading-[1.6]" style={{ color: 'var(--theme-text)' }}>
              <div className="studio-tool-report-actions"><span>Research report</span><button onClick={()=>void copyReport()}>{copied?<Check size={14}/>:<Copy size={14}/>} {copied?"Copied":"Copy"}</button><button disabled={saved||saving} onClick={()=>void saveReport()}>{saved?<Check size={14}/>:<Bookmark size={14}/>} {saved?"Saved to Documents":saving?"Saving…":"Save to Documents"}</button></div>
              <MarkdownText text={report} />
            </div>
          ) : running ? (
            <div className="text-[13px] leading-[1.6] whitespace-pre-wrap" style={{ color: 'var(--theme-text)' }}>
              {liveText}
              <span className="inline-flex items-center ml-1 opacity-60 align-middle"><Loader2 size={12} className="animate-spin" /></span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
