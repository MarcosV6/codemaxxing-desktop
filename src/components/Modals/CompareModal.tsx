import { useDialogFocus } from '../Shared/useDialogFocus'
import './studio-tools.css'
import React, { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { X, Play, Loader2, Plus, Trash2, Eye, EyeOff, Trophy, Zap, Gavel, Copy, Check } from 'lucide-react'
import type { CompareResult } from '../../types'
import { ProviderModelPicker } from '../Shared/AssistantModelPicker'
import { MarkdownText } from '../Chat/MessageBubble'

interface Column { provider: string; model: string }

/** Pull a renderable HTML document/snippet out of a model answer — a ```html
 *  fence, a raw <!DOCTYPE>/<html> document, or any fence that contains one. */
function extractHtml(text: string): string | null {
  const fence = text.match(/```html\s*([\s\S]*?)```/i)
  if (fence && fence[1].trim()) return fence[1]
  const anyFence = text.match(/```(?:\w+)?\s*((?:<!DOCTYPE|<html)[\s\S]*?)```/i)
  if (anyFence && anyFence[1].trim()) return anyFence[1]
  const start = text.search(/<!DOCTYPE html|<html[\s>]/i)
  if (start >= 0) {
    const end = text.lastIndexOf('</html>')
    return end > start ? text.slice(start, end + 7) : text.slice(start)
  }
  return null
}

/** A candidate's answer: live sandboxed preview when it contains HTML (so
 *  "which model builds the better site" is judged by LOOKING, not reading
 *  code walls), markdown otherwise, with a Preview/Code toggle. */
function ResultBody({ text }: { text: string }) {
  const html = useMemo(() => extractHtml(text), [text])
  const [view, setView] = useState<'preview' | 'text'>('preview')
  const showPreview = html !== null && view === 'preview'
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {html !== null && (
        <div className="flex items-center gap-1 mb-2 shrink-0">
          {(['preview', 'text'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className="px-2 py-0.5 rounded text-[10.5px] transition-colors"
              style={{
                backgroundColor: view === v ? 'color-mix(in srgb, var(--theme-primary) 15%, transparent)' : 'transparent',
                color: view === v ? 'var(--theme-primary)' : 'var(--theme-muted)',
                border: '1px solid var(--theme-border)',
              }}
            >
              {v === 'preview' ? 'Preview' : 'Code'}
            </button>
          ))}
        </div>
      )}
      {showPreview ? (
        <iframe
          sandbox="allow-scripts"
          srcDoc={html!}
          title="candidate preview"
          className="flex-1 w-full rounded-lg"
          style={{ border: '1px solid var(--theme-border)', backgroundColor: '#ffffff', minHeight: 280 }}
        />
      ) : (
        <div className="flex-1 overflow-y-auto text-[12.5px] leading-[1.55] pr-1" style={{ color: 'var(--theme-text)' }}>
          <MarkdownText text={text} />
        </div>
      )}
    </div>
  )
}

/** Copy-to-clipboard with a brief confirmation flash. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors"
      style={{ color: copied ? 'var(--theme-success)' : 'var(--theme-muted)', border: '1px solid var(--theme-border)' }}
      title="Copy this answer"
    >
      {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/**
 * Compare — send one prompt to 2–3 models and view answers side-by-side, with
 * latency/token stats and A/B/tie voting. Models run in safe chat mode (no
 * destructive tools) via the `compare:run` IPC.
 */
export function CompareModal() {
  const open = useAppStore((s) => s.compareOpen)
  const close = useAppStore((s) => s.closeCompare)
  const dialogRef=useDialogFocus(open)
  const providers = useAppStore((s) => s.providers)
  const activeSession = useAppStore((s) => s.activeSession)
  const composerDraft=useAppStore(s=>s.compareDraft)

  const authed = useMemo(() => providers.filter(p=>p.authed||p.local), [providers])
  const [columns, setColumns] = useState<Column[]>([])
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  useEffect(()=>{if(open&&composerDraft!==null&&!running){setPrompt(composerDraft);useAppStore.setState({compareDraft:null})}},[open,composerDraft,running])
  const [runError,setRunError]=useState<string|null>(null)
  const [results, setResults] = useState<CompareResult[] | null>(null)
  const [blind, setBlind] = useState(false)
  const [vote, setVote] = useState<number | 'tie' | null>(null)
  // Council layer: the chair's synthesized verdict + a live progress stage.
  const [verdict, setVerdict] = useState<{ provider: string; model: string; text: string } | null>(null)
  const [stage, setStage] = useState<string | null>(null)
  const [chairIdx, setChairIdx] = useState(0)

  // Seed two columns the first time the modal opens; reset any prior verdict.
  useEffect(() => {
    if (!open) return
    if(running)return
    setRunError(null)
    setVote(null)
    // Keep completed output available when this tool is reopened.
    setStage(null)
    if (columns.length === 0 && authed.length > 0) {
      const a = activeSession && authed.some(p=>p.id===activeSession.provider) ? activeSession.provider : authed[0].id
      const b = authed.find(p=>p.id!==a)?.id || a
      setColumns([
        { provider: a, model: activeSession?.provider===a?activeSession.model:'' },
        { provider: b, model: '' },
      ])
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes — matches the drawer behavior.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // Live progress while the council deliberates ("Consulting…", "weighing…").
  useEffect(() => {
    if (!open) return
    return window.electron.council?.onProgress?.((p) => setStage(p.stage === 'Done' ? null : p.stage))
  }, [open])

  if (!open) return null

  const setCol = (i: number, patch: Partial<Column>) =>
    setColumns((cols) => cols.map((c, idx) => (idx === i ? { ...c, ...patch } : c)))
  const addCol = () => setColumns((cols) => (cols.length >= 3 ? cols : [...cols, { provider: authed[0]?.id || '', model: '' }]))
  const removeCol = (i: number) => setColumns((cols) => cols.filter((_, idx) => idx !== i))

  const canRun = !running && !!prompt.trim() && columns.length >= 2 && columns.every((c) => c.provider && c.model)

  const run = async () => {
    if(running)return
    setVerdict(null)
    setRunning(true)
    setRunError(null)
    setResults(null)
    setVote(null)
    try {
      const res = await window.electron.compare.run({
        prompt: prompt.trim(),
        cwd: activeSession?.cwd ?? undefined,
        entries: columns,
      })
      if(res.ok&&res.results)setResults(res.results);else setRunError(res.error||'Comparison returned no results. Check the selected providers.')
    } catch(err) { setRunError(err instanceof Error?err.message:'Comparison failed.') } finally {
      setRunning(false)
    }
  }

  // Convene the council: gather candidate answers, then the chair synthesizes
  // one combined verdict (a single `council:run` call does both phases).
  const runCouncil = async () => {
    if(running)return
    setRunning(true);setResults(null);setVerdict(null);setStage(null)
    setRunError(null);setVote(null)
    try {
      const res = await window.electron.council.run({
        prompt: prompt.trim(),
        cwd: activeSession?.cwd ?? undefined,
        entries: columns,
        judge: columns[chairIdx] || columns[0],
      })
      if(res.ok&&res.candidates){setResults(res.candidates);setVerdict(res.verdict??null)}else setRunError(res.error||'Council returned no results.')
    } catch(err) {setRunError(err instanceof Error?err.message:'Council failed.')} finally {
      setRunning(false)
      setStage(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-6"
      onClick={(e) => { if (e.target === e.currentTarget) close() }}
    >
      <div
        ref={dialogRef} role="dialog" aria-modal="true" aria-label="Compare and council" tabIndex={-1} className="studio-tool-modal w-full max-w-[1100px] h-full max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--theme-bg)', border: '1px solid var(--theme-border)' }}
      >
        {/* header */}
        <div className="h-12 flex items-center justify-between px-4 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <div className="flex items-center gap-2">
            <Zap size={14} style={{ color: 'var(--theme-primary)' }} />
            <div className="studio-tool-heading"><strong>Compare &amp; council</strong><small>Compare perspectives or synthesize a joint answer.</small></div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setBlind((b) => !b)}
              className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] transition-colors hover:bg-white/5"
              style={{ color: 'var(--theme-muted)' }}
              title="Hide model names until you vote"
            >
              {blind ? <EyeOff size={12} /> : <Eye size={12} />} {blind ? 'Blind' : 'Named'}
            </button>
            <button onClick={close} aria-label={running?"Hide compare while running":"Close compare"} title={running?"Hide compare while running":"Close compare"} className="w-8 h-8 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-white/5">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* prompt + model pickers */}
        <div className="p-4 space-y-3 shrink-0" style={{ borderBottom: '1px solid var(--theme-border)' }}>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            aria-label="Prompt for all candidate models" placeholder="Enter a prompt to send to every model…"
            className="w-full bg-transparent resize-none outline-none text-[13.5px] leading-[1.5] rounded-xl px-3 py-2.5 min-h-[64px] max-h-[160px]"
            style={{ color: 'var(--theme-text)', backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}
          />
          {authed.length < 2 && (
            <div className="text-[11.5px]" style={{ color: 'var(--theme-warning)' }}>
              Tip: add credentials for more providers in Settings to compare across them.
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {columns.map((c, i) => (
              <div key={i} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5" style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }}>
                <span className="text-[10px] font-mono opacity-50">{String.fromCharCode(65 + i)}</span>
                <div className="w-[235px] max-w-full min-w-0"><ProviderModelPicker value={c} disabled={running} variant="field" label={`Choose model for candidate ${String.fromCharCode(65+i)}`} onSelect={v=>{setCol(i,v);return true}} help="Only this comparison candidate changes."/></div>
                {columns.length > 2 && (
                  <button disabled={running} onClick={() => removeCol(i)} className="opacity-50 hover:opacity-100" title="Remove"><Trash2 size={11} /></button>
                )}
              </div>
            ))}
            {columns.length < 3 && (
              <button
                onClick={addCol} disabled={running}
                className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] opacity-70 hover:opacity-100"
                style={{ border: '1px dashed var(--theme-border)', color: 'var(--theme-muted)' }}
              >
                <Plus size={12} /> Add
              </button>
            )}
            <div className="ml-auto flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg px-2 py-1.5" style={{ border: '1px solid var(--theme-border)', color: 'var(--theme-muted)' }} title="Which model chairs the council (synthesizes the final verdict)">
                <Gavel size={11} />
                <span className="text-[10px] uppercase tracking-wider opacity-70">chair</span>
                <select
                  value={chairIdx}
                  onChange={(e) => setChairIdx(Number(e.target.value))}
                  className="bg-transparent text-[11px] outline-none max-w-[120px]"
                  style={{ color: 'var(--theme-text)' }}
                >
                  {columns.map((c, i) => (
                    <option key={i} value={i} style={{ color: 'var(--theme-text)', backgroundColor:'var(--theme-bg)' }}>{c.model || `Model ${String.fromCharCode(65 + i)}`}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={runCouncil}
                disabled={!canRun}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
                style={{ border: '1px solid var(--theme-primary)', color: 'var(--theme-primary)' }}
                title="Every model answers, then the chair critiques + synthesizes one best answer"
              >
                <Gavel size={13} /> Convene council
              </button>
              <button
                onClick={run}
                disabled={!canRun}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
                style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
                title="Run side-by-side only (no synthesis)"
              >
                {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} {running ? 'Running…' : 'Run'}
              </button>
            </div>
          </div>
        </div>

        {/* results */}
        <div className="flex-1 overflow-y-auto px-5 py-5 studio-tool-results">
          {runError&&<div role="alert" className="studio-tool-notice">{runError}</div>}
          {running && stage && (
            <div className="mb-3 flex items-center gap-2 text-[12px]" style={{ color: 'var(--theme-primary)' }}>
              <Loader2 size={13} className="animate-spin" /> {stage}
            </div>
          )}
          {verdict && (
            <div className="mb-4 rounded-xl p-4" style={{ border: '1px solid var(--theme-primary)', backgroundColor: 'color-mix(in srgb, var(--theme-primary) 8%, transparent)' }}>
              <div className="flex items-center gap-2 mb-2">
                <Gavel size={13} style={{ color: 'var(--theme-primary)' }} />
                <span className="text-[12px] font-semibold" style={{ color: 'var(--theme-primary)' }}>Council verdict</span>
                <span className="text-[10.5px] font-mono opacity-60" style={{ color: 'var(--theme-muted)' }}>chair · {verdict.model}</span>
                <span className="flex-1" />
                <CopyButton text={verdict.text} />
              </div>
              <div className="text-[13px] leading-[1.6] flex flex-col" style={{ color: 'var(--theme-text)', minHeight: 60 }}>
                <ResultBody text={verdict.text} />
              </div>
            </div>
          )}
          {!results && !running ? (
            <div className="studio-tool-empty"><Zap size={28}/><h3>Different minds. One prompt.</h3><p>Choose two models, enter a question and compare their responses. Convene a council when you want a separate synthesis.</p>
            </div>
          ) : (
            <div className="studio-compare-results grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
              {columns.map((c, i) => {
                const r = results ? results[i] : undefined
                const won = vote === i
                const revealName = !blind || vote !== null
                return (
                  <div
                    key={i}
                    className="rounded-xl p-3 flex flex-col min-h-[220px]"
                    style={{ backgroundColor: 'var(--theme-bg-subtle)', border: won ? '1px solid var(--theme-primary)' : '1px solid var(--theme-border)' }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[11.5px] font-medium truncate">
                        {revealName ? (r?.model || c.model) : `Model ${String.fromCharCode(65 + i)}`}
                      </span>
                      {r?.ok && (
                        <span className="text-[10px] font-mono opacity-60 shrink-0 flex items-center gap-1" style={{ color: 'var(--theme-muted)' }}>
                          {r.latencyMs != null && <span>{(r.latencyMs / 1000).toFixed(1)}s</span>}
                          {r.completionTokens != null && <span>· {r.completionTokens}t</span>}
                        </span>
                      )}
                    </div>
                    {running && !results ? (
                      <div className="flex-1 text-[12.5px]">
                        <span className="opacity-50 flex items-center gap-1.5" style={{ color: 'var(--theme-text)' }}><Loader2 size={12} className="animate-spin" /> thinking…</span>
                      </div>
                    ) : r?.ok ? (
                      <ResultBody text={r.text ?? ''} />
                    ) : (
                      <div className="flex-1 text-[12.5px]" style={{ color: 'var(--theme-error)' }}>{r?.error || 'No response'}</div>
                    )}
                    {results && (
                      <div className="mt-2 flex items-center gap-1.5">
                        {r?.ok && <CopyButton text={r.text ?? ''} />}
                        <button
                          onClick={() => setVote(i)}
                          className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors"
                          style={{
                            backgroundColor: won ? 'color-mix(in srgb, var(--theme-primary) 18%, transparent)' : 'transparent',
                            color: won ? 'var(--theme-primary)' : 'var(--theme-muted)',
                            border: '1px solid var(--theme-border)',
                          }}
                        >
                          <Trophy size={11} /> {won ? 'Winner' : 'Vote'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {results && (
            <div className="flex justify-center mt-3">
              <button
                onClick={() => setVote('tie')}
                className="px-3 py-1.5 rounded-lg text-[11px] transition-colors"
                style={{
                  color: vote === 'tie' ? 'var(--theme-primary)' : 'var(--theme-muted)',
                  border: '1px solid var(--theme-border)',
                  backgroundColor: vote === 'tie' ? 'color-mix(in srgb, var(--theme-primary) 14%, transparent)' : 'transparent',
                }}
              >
                Call it a tie
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
