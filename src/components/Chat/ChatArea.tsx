import './chat-studio.css'
import { BrandMark } from '../Shared/BrandMark'
import { AssistantGlyph } from '../Shared/AssistantIdentity'
import { assistantMarkStyle, useAssistantPresentation } from '../../utils/assistantIdentity'
import { AssistantModelPicker } from '../Shared/AssistantModelPicker'
import { RuntimeIndicator } from '../Shared/RuntimeIndicator'
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { useAppStore } from '../../store/appStore'
import { relativePathWithin } from '../../utils/platform'
import { requestsConnectedAccount, isLocalConnectionProvider } from '../../types/connectedIntent'
import { MessageBubble } from './MessageBubble'
import { InputArea } from './InputArea'
import { ToolCallBlock } from './ToolCallBlock'
import { ThinkingBlock } from './ThinkingBlock'
import { AskUserPrompt } from './AskUserPrompt'
import { PlanBanner } from './PlanBanner'
import { ArrowDown, Zap, FlaskConical, Wand2, Bug, ArrowRight, Upload, Globe, Lightbulb, BookOpen, MessageCircle, Film, ShieldCheck, CalendarDays, Paperclip } from 'lucide-react'
import type { ImageAttachment, MessageSegment, ChatMessage } from '../../types'
import { imageFilesFrom, processImageFiles } from '../../utils/imageAttach'
import { CREATOR_REFERENCE_ACCEPT, importCreatorReferences, isCreatorReferenceName } from '../../utils/creatorReferences'
import { changeComposer, currentComposer, useComposer, beginComposerIngest, composerIngesting } from '../../store/draftStore'

// Progress is grounded in the observed stage; no randomized status text.
function labelFor(segments: MessageSegment[], waitingFor: string|null): string {
  if (waitingFor) return waitingFor
  const last=segments[segments.length-1]
  if (!last) return 'Preparing your response'
  if (last.kind==='thinking') return 'Reasoning'
  if (last.kind==='text') return 'Writing response'
  if (last.call.status==='pending') return 'Waiting for approval'
  if (last.call.status==='running') return 'Running '+last.call.name.replace(/_/g,' ')
  if (last.call.status==='error'||last.call.status==='denied') return 'Reviewing result'
  return 'Working through your request'
}
function WorkingIndicator({segments,waitingFor}:{segments:MessageSegment[];waitingFor:string|null}) {
  const start=useRef(Date.now())
  const [seconds,setSeconds]=useState(0)
  useEffect(()=>{const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-start.current)/1000)),1000);return()=>clearInterval(timer)},[])
  const elapsed=seconds>=60?`${Math.floor(seconds/60)}m ${seconds%60}s`:`${seconds}s`
  return <div className="studio-working">
    <span className="studio-working-dot" aria-hidden="true"/>
    <span role="status">{labelFor(segments,waitingFor)}</span>
    <span className="studio-working-time" aria-hidden="true">{elapsed}</span>
  </div>
}

type EmptySuggestion = { icon: React.ComponentType<{ size?: number; strokeWidth?: number }>; label: string; hint: string }

const EMPTY_SUGGESTIONS_CODE: EmptySuggestion[] = [
  { icon: Bug, label: 'Investigate a bug', hint: 'Describe the issue or paste an error' },
  { icon: Wand2, label: 'Improve this code', hint: 'Refactor a file or review the project' },
  { icon: Zap, label: 'Improve performance', hint: 'Find bottlenecks and optimize' },
  { icon: FlaskConical, label: 'Write tests', hint: 'Add coverage for a feature' },
]
const EMPTY_SUGGESTIONS_CHAT: EmptySuggestion[] = [
  { icon: Globe, label: 'Research a topic', hint: 'Find and summarize information' },
  { icon: BookOpen, label: 'Explain an idea', hint: 'Learn a concept step by step' },
  { icon: Lightbulb, label: 'Brainstorm ideas', hint: 'Explore possible directions' },
  { icon: MessageCircle, label: 'Write something', hint: 'Draft, edit, or refine text' },
]

/** First-turn prompts are drafts, never automatically submitted. */
function EmptyState({ onPick, mode, assistantName }: { onPick: (label: string) => void; mode: 'code' | 'chat' | 'browser' | 'creator'; assistantName?: string; assistantId?: string }) {
  if (mode === 'browser') return <div className="browser-minimal-empty">
    <span className="browser-empty-mark"><BrandMark size={23}/></span>
    <h3>Ask about the web.</h3>
    <p>Ask a question, or tell me where to go.</p>
    <button onClick={()=>onPick('Research a topic: ')} className="browser-empty-suggestion focus-ring"><Globe size={13}/> Research a topic <ArrowRight size={12}/></button>
  </div>
  const heading = assistantName ? `How can ${assistantName} help?` : mode === 'creator' ? 'Make something worth watching.' : mode === 'chat' ? 'How can I help?' : 'What are we building?'
  const subtitle = assistantName ? 'Your personal assistant, with your instructions and selected model.' : mode === 'creator' ? 'Local model. Your recordings. Your edits.' : mode === 'chat' ? 'A thought, a question, or something you want to make.' : 'Bring a project, a question, or a task. Work in your own flow.'
  return (
    <div className="chat-welcome">
      <div className="chat-welcome-inner">
        <div className="chat-welcome-heading">
          {!assistantName&&<div className="chat-welcome-mark"><BrandMark size={30}/></div>}
          <h3 className="studio-display">{heading}</h3>
          <p>{subtitle}</p>
        </div>

      </div>
    </div>
  )
}

function StarterSuggestions({mode,onPick}:{mode:'code'|'chat'|'creator';onPick:(text:string)=>void}) {
  const suggestions = mode === 'creator' ? [
    { icon: Film, label: 'Make YouTube highlights and Shorts from a recording', hint: 'Choose the footage and plan edits locally' },
    { icon: Wand2, label: 'Check my local Creator setup', hint: 'Verify Python, FFmpeg and transcription' },
    { icon: BookOpen, label: 'Review an existing edit plan', hint: 'Inspect timestamps and render only after approval' },
  ] : mode === 'chat' ? EMPTY_SUGGESTIONS_CHAT : EMPTY_SUGGESTIONS_CODE
  return <div className="studio-starters">
    <div className="studio-starters-label">Start with an idea</div>
    <div className="studio-starter-grid">
      {suggestions.map(({icon:Icon,label,hint})=><button key={label} onClick={()=>onPick(label)} className="studio-starter focus-ring" title={hint}>
        <Icon size={17} strokeWidth={1.8}/><span><strong>{label}</strong><small>{hint}</small></span><ArrowRight size={15}/>
      </button>)}
    </div>
  </div>
}

/**
 * Normalize whitespace for live-stream rendering. Local models (Qwen3,
 * Llama, etc.) frequently emit runs of `\n` between tool calls and text
 * segments. With `whitespace-pre-wrap`, every `\n` becomes a visible blank
 * line — produces a huge dead space between the last word and the spinner.
 *
 * - Collapse 3+ consecutive newlines down to 2 (preserves paragraph breaks,
 *   kills excessive vertical gaps).
 * - Trim trailing whitespace so a model that emits `text\n\n\n` doesn't
 *   render with empty space below it. The next streaming delta will rebuild
 *   the string, so this is safe during streaming.
 *
 * NOT applied to MessageBubble — that uses MarkdownText, which already
 * collapses adjacent newlines via standard markdown semantics.
 */
function normalizeStreamingText(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').replace(/[ \t\n\r]+$/, '')
}

/**
 * Live tail rendered as the Virtuoso `Footer`. Reads live state directly from
 * the store so each token only re-renders this subtree, not the surrounding
 * (virtualized) message list. Pinned at the bottom of the scroll content so
 * sessionPlan / sessionAsk / WorkingIndicator visually flow after the last
 * historical message bubble.
 */
const ChatFooter = React.memo(function ChatFooter() {
  const isRunning = useAppStore((s) => s.isRunning)
  const currentSegments = useAppStore((s) => s.currentSegments)
  const pendingAsk = useAppStore((s) => s.pendingAsk)
  const pendingPlan = useAppStore((s) => s.pendingPlan)
  const pendingApproval=useAppStore(s=>s.pendingApproval)
  const activeSessionId = useAppStore((s) => s.activeSessionId)
  const assistantName = useAppStore(s=>s.activeSession?.assistantName)
  const assistantId = useAppStore(s=>s.activeSession?.assistantId)
  const presentation = useAssistantPresentation(assistantId)
  const sessionAsk = pendingAsk && pendingAsk.sessionId === activeSessionId ? pendingAsk : null
  const sessionPlan = pendingPlan && pendingPlan.sessionId === activeSessionId ? pendingPlan : null
  const hasLiveContent = isRunning && currentSegments.length > 0
  if (!hasLiveContent && !isRunning && !sessionPlan && !sessionAsk) {
    // Render a small spacer so virtuoso has something to anchor against and
    // the last message has breathing room above the input box.
    return <div className="h-8" aria-hidden />
  }
  return (
    <div className="chat-message-width max-w-[820px] mx-auto px-6 pb-8">
      {(hasLiveContent || isRunning) && (
        <div className="studio-assistant-live animate-fade-in flex">
          <div className="shrink-0 mt-0.5">
            <div
              className="studio-live-avatar flex items-center justify-center font-mono font-bold select-none"
              style={assistantName?assistantMarkStyle(assistantId||assistantName,presentation.color):{ backgroundColor: 'color-mix(in srgb, var(--theme-primary) 16%, transparent)', color: 'var(--theme-primary)', boxShadow: 'inset 0 1px 0 0 var(--sheen)' }}
              aria-hidden
            >{assistantName ? <AssistantGlyph name={assistantName} icon={presentation.icon} size={16}/> : <BrandMark size={16} />}</div>
          </div>
          <div className="min-w-0 flex-1 studio-live-content">
            <div className="assistant-role">{assistantName || 'Codemaxxing'}</div>
            {currentSegments.map((seg, i) => {
              const isTail = i === currentSegments.length - 1
              const stagger = Math.min(i, 5) * 50
              const segClass = `animate-segment-in ${isTail ? 'segment-live' : ''}`
              const segStyle = { ['--stagger-delay' as string]: `${stagger}ms` } as React.CSSProperties
              if (seg.kind === 'thinking') {
                return (
                  <div key={seg.id} className={segClass} style={segStyle}>
                    <ThinkingBlock text={seg.content} live={isTail} />
                  </div>
                )
              }
              if (seg.kind === 'tool') {
                return (
                  <div key={seg.id} className={segClass} style={segStyle}>
                    <ToolCallBlock call={seg.call} />
                  </div>
                )
              }
              const display = normalizeStreamingText(seg.content)
              // After normalization the segment may be empty (whitespace-only
              // chunk between two tool calls, etc.). Skip rendering rather
              // than emitting an empty div that contributes nothing but a
              // small slice of vertical space + space-y-2 gap.
              if (!display) return null
              return (
                <div
                  key={seg.id}
                  className={`studio-stream-text whitespace-pre-wrap ${segClass}`}
                  style={{ color: 'var(--theme-text)', ...segStyle }}
                >
                  {display}
                </div>
              )
            })}
            {isRunning && <WorkingIndicator key={activeSessionId} segments={currentSegments} waitingFor={sessionAsk?'Waiting for your answer':pendingApproval?.sessionId===activeSessionId?'Waiting for your approval':null}/>}
          </div>
        </div>
      )}
      {sessionPlan && <PlanBanner plan={sessionPlan.plan} />}
      {sessionAsk && <AskUserPrompt key={sessionAsk.askId} ask={sessionAsk} />}
    </div>
  )
})

/** Top spacer so the first message bubble doesn't crash into the title bar. */
const ChatHeader = React.memo(function ChatHeader() {
  return <div className="h-8" aria-hidden />
})

export type ComposerDraft = { sessionId: string; text: string }

export function ChatArea({ draftRequest, onOpenDesktop, compactBrowser = false, hideSuggestions = false }: { hideSuggestions?:boolean; draftRequest?: ComposerDraft; onOpenDesktop?: (prompt: string) => void; compactBrowser?: boolean } = {}) {
  const activeSession = useAppStore((s) => s.activeSession)
  const switchingModel = useAppStore(s=>s.modelSwitching)
  const switchingSession = useAppStore(s=>s.loading)
  const browserCompact = compactBrowser || activeSession?.mode === 'browser'
  const isRunning = useAppStore((s) => s.isRunning)
  const sendMessage = useAppStore((s) => s.sendMessage)
  const abortCurrent = useAppStore((s) => s.abortCurrent)
  const setActiveSessionMode = useAppStore((s) => s.setActiveSessionMode)
  const sessionId = activeSession?.id ?? ''
  const { draft, ready: draftReady, issue: draftIssue, ingesting } = useComposer(sessionId)
  const input = draft.text
  const attachments = draft.images
  const [googleConnected,setGoogleConnected]=useState(false)
  useEffect(()=>{
    let disposed=false, generation=0
    const refresh=async()=>{
      const current=++generation
      try{
        const result=await window.electron.google.status()
        if(!disposed&&current===generation)setGoogleConnected(result.ok&&(result.emailConnected||result.calendarConnected))
      }catch{if(!disposed&&current===generation)setGoogleConnected(false)}
    }
    void refresh()
    const unsubscribe=window.electron.google?.onChanged(()=>void refresh())
    return ()=>{disposed=true;unsubscribe?.()}
  },[])
  const connectionRequested=googleConnected&&requestsConnectedAccount(input)
  const privateConnected=activeSession?.privateWorkspace===true
  const localProvider=!!activeSession&&isLocalConnectionProvider(activeSession.provider)
  // Every callback closes over this session ID. An async decode completing
  // after navigation therefore appends to its origin, never the active chat.
  const setInput = useCallback((next: React.SetStateAction<string>) => changeComposer(sessionId, d => ({
    ...d, text: typeof next === 'function' ? next(d.text) : next,
  })), [sessionId])
  const setAttachments = useCallback((next: React.SetStateAction<ImageAttachment[]>) => changeComposer(sessionId, d => ({
    ...d, images: typeof next === 'function' ? next(d.images) : next,
  })), [sessionId])
  const beginAttachment = useCallback(()=>beginComposerIngest(sessionId),[sessionId])
  const setAttachmentError = useCallback((error?: string) => changeComposer(sessionId, d => ({ ...d, error })), [sessionId])
  const [dragOver, setDragOver] = useState(false)
  const dragDepthRef = useRef(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const creatorReferenceInput = useRef<HTMLInputElement>(null)
  const addCreatorReferences = useCallback(async(files:File[])=>{
    if(activeSession?.mode!=='creator'||!draftReady||isRunning||!sessionId||files.length===0)return
    const done=beginAttachment()
    try{
      const result=await importCreatorReferences(files)
      // Every update is bound to the originating session (including after navigating away).
      if(result.draft)setInput(prev=>[prev.trimEnd(),result.draft].filter(Boolean).join('\n\n'))
      setAttachmentError(result.errors.length?result.errors.join(' '):undefined)
    }finally{done()}
  },[activeSession?.mode,draftReady,isRunning,sessionId,beginAttachment,setInput,setAttachmentError])
  const consumedDraft = useRef<ComposerDraft | undefined>(undefined)
  // A page action stages a prompt for review instead of sending automatically.
  // Preserve anything already typed, and never insert into a different chat.
  useEffect(() => {
    if (!draftReady || !draftRequest || draftRequest === consumedDraft.current || draftRequest.sessionId !== activeSession?.id) return
    consumedDraft.current = draftRequest
    setInput(current => current.trim() ? `${current.trimEnd()}

${draftRequest.text}` : draftRequest.text)
    inputRef.current?.focus()
  }, [draftRequest, activeSession?.id, draftReady, setInput])
  const virtuosoRef = useRef<VirtuosoHandle | null>(null)
  // Underlying scroller. Virtuoso's scrollToIndex aligns to a row, but the
  // live stream renders inside Footer (below the last row), so during a stream
  // we need to push scrollTop to scrollHeight directly to keep the tail
  // visible. scrollToIndex can't reach the Footer.
  const scrollerRef = useRef<HTMLElement | null>(null)
  const followRafRef = useRef<number | null>(null)

  // User intent. False = pin to bottom on every layout change. True = user
  // has scrolled up and we should leave them alone until they come back down.
  //
  // CRITICAL ASYMMETRY (this is where the old "sometimes stops following"
  // bug lived): the flag is SET only from real user input — wheel-up, a
  // scrollbar/touch drag — never from `scroll` events. Virtuoso fires
  // programmatic scrolls when it re-measures and anchors rows; classifying
  // those as user intent disengaged auto-follow mid-stream with no way back
  // (the follow scheduler bails when the flag is true, so nothing ever
  // scrolled us down again). `scroll` events may only CLEAR the flag when
  // the viewport reaches the bottom; worst case of that rule is we keep
  // following, which is the desired default.
  const userScrolledAwayRef = useRef(false)
  // True while a pointer is held down on the scroller (scrollbar drag or
  // touch pan) — the one case where a `scroll` event IS user input.
  const pointerDownRef = useRef(false)
  // Distance-to-bottom under which scrolling re-engages auto-follow. Generous
  // so trackpad inertia that lands "almost at bottom" still re-sticks.
  const NEAR_BOTTOM_PX = 48

  // rAF-coalesced two-frame scroll-to-bottom. Two frames because Virtuoso
  // measures variable-height rows over multiple frames (first frame renders
  // a row invisibly to measure it, second frame applies the height). Writing
  // scrollTop = scrollHeight on TWO consecutive frames catches both fast
  // cases (tokens streaming into stable layout) and slow cases (new row
  // insertion, tool-call block expansion, image loads).
  //
  // Gates inside the rAF on userScrolledAwayRef so a stale schedule that
  // queued before the user scrolled up doesn't yank them back when it fires.
  const scheduleFollow = useCallback(() => {
    if (followRafRef.current != null) return
    if (userScrolledAwayRef.current) return
    followRafRef.current = requestAnimationFrame(() => {
      const el1 = scrollerRef.current
      if (el1 && !userScrolledAwayRef.current) el1.scrollTop = el1.scrollHeight
      followRafRef.current = requestAnimationFrame(() => {
        followRafRef.current = null
        const el2 = scrollerRef.current
        if (el2 && !userScrolledAwayRef.current) el2.scrollTop = el2.scrollHeight
      })
    })
  }, [])

  // Subscribe to live state imperatively so token deltas don't re-render
  // ChatArea (which would in turn cause Virtuoso to reconcile every token —
  // visibly choppy on long streams). The Footer subscribes via its own
  // selector. Up here we only need to drive scroll. ResizeObserver
  // (attached in handleScrollerRef below) handles content-size changes
  // that don't have a corresponding store event — but we keep this
  // subscription as a redundant trigger to belt-and-suspenders against
  // the case where ResizeObserver doesn't fire promptly.
  useEffect(() => {
    const unsub = useAppStore.subscribe((state, prev) => {
      const liveChanged =
        state.currentSegments !== prev.currentSegments ||
        state.pendingAsk !== prev.pendingAsk ||
        state.pendingPlan !== prev.pendingPlan ||
        state.isRunning !== prev.isRunning
      if (liveChanged) scheduleFollow()
    })
    return () => {
      unsub()
      if (followRafRef.current != null) {
        cancelAnimationFrame(followRafRef.current)
        followRafRef.current = null
      }
    }
  }, [scheduleFollow])

  const handleSend = useCallback(() => {
    if (useAppStore.getState().modelSwitching || useAppStore.getState().activeSessionId !== sessionId) return
    if (!sessionId || !draftReady || isRunning || composerIngesting(sessionId)) return
    const current = currentComposer(sessionId)
    if (current.pending) return
    const trimmed = current.text.trim()
    if (!trimmed && !current.images.length) return
    const attempt = { id: crypto.randomUUID(), payload: { text: current.text, images: current.images } }
    userScrolledAwayRef.current = false
    scheduleFollow()
    changeComposer(sessionId, d => ({ ...d, text: '', images: [], pending: attempt, error: undefined }))
    void sendMessage(trimmed, current.images, sessionId).then(accepted => {
      changeComposer(sessionId, d => {
        if (d.pending?.id !== attempt.id) return d
        if (accepted) return { ...d, pending: undefined }
        return { ...d, pending: undefined,
          text: [attempt.payload.text, d.text].filter(Boolean).join('\n\n'),
          images: [...attempt.payload.images, ...d.images],
          error: 'Message was not confirmed. Your draft is restored. Check the conversation before retrying.',
        }
      })
    }).catch(() => changeComposer(sessionId, d => d.pending?.id === attempt.id ? {
      ...d, pending: undefined, text: [attempt.payload.text, d.text].filter(Boolean).join('\n\n'),
      images: [...attempt.payload.images, ...d.images], error: 'Could not send. Check the conversation before retrying.',
    } : d))
  }, [sessionId, draftReady, isRunning, sendMessage, scheduleFollow])

  useEffect(() => {
    inputRef.current?.focus()
    // Re-stick to bottom when switching sessions — previous session's scroll
    // state shouldn't bleed over and silently suppress auto-scroll here.
    userScrolledAwayRef.current = false
    // Snap to the end of the new session's history on the next paint. Wait
    // two frames so Virtuoso has measured rows for the new data set; one
    // frame is sometimes not enough on the very first session paint.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = scrollerRef.current
      if (el) el.scrollTop = el.scrollHeight
    }))
  }, [activeSession?.id])


  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  // ── Drag-and-drop file attachment ──
  // Uses counter ref to avoid flicker when dragging over child elements
  // (dragenter/leave fire on each child boundary). File paths are resolved
  // via webUtils.getPathForFile which works in Electron 32+.
  const resolveDroppedPaths = useCallback((files: FileList | File[] | null): string[] => {
    if (!files) return []
    const list = Array.isArray(files) ? files : Array.from(files)
    if (list.length === 0) return []
    const paths: string[] = []
    const api = (window as any).electron?.files?.getPathForFile
    for (const f of list) {
      let p = ''
      if (typeof api === 'function') {
        try { p = api(f) } catch { /* noop */ }
      }
      // Fallback for older Electron or browser mock
      if (!p) p = (f as any).path ?? ''
      if (p) paths.push(p)
    }
    return paths
  }, [])

  const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragOver(true)
  }, [])
  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragOver(false)
  }, [])
  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }, [])
  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = 0
    setDragOver(false)
    if (!draftReady || !sessionId || isRunning) return

    const allFiles = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : []
    const imageFiles = imageFilesFrom(allFiles)

    // Two flavors of drop:
    //   1. Image files → attach inline, just like a paste from the clipboard.
    //   2. Anything else → keep the legacy "@path" mention behavior.
    // We split rather than choose-one so dragging a mix of an image plus a
    // .ts file does the right thing for both.
    if (imageFiles.length > 0) {
      const done = beginAttachment()
      void (async () => {
        try {
          const next = await processImageFiles(imageFiles)
          if (next.length > 0) setAttachments(prev => [...prev, ...next])
          if (next.length < imageFiles.length) setAttachmentError('Some images could not be attached. Use a supported image under 8 MB.')
        } finally { done() }
      })()
    }

    let nonImageFiles = allFiles.filter(f => !imageFiles.includes(f))
    if(activeSession?.mode==='creator'){
      const references=nonImageFiles.filter(f=>isCreatorReferenceName(f.name))
      if(references.length)void addCreatorReferences(references)
      nonImageFiles=nonImageFiles.filter(f=>!references.includes(f))
    }
    if (nonImageFiles.length === 0) return
    if (activeSession?.mode === 'chat') { setAttachmentError('Chat currently supports images only. For project files, use an Agent session.'); return }

    const paths = resolveDroppedPaths(nonImageFiles)
    if (paths.length === 0) { setAttachmentError('Could not attach these files. Use images, or choose files in an Agent project.'); return }

    // Convert absolute paths into @mentions. If the file is inside the session
    // cwd, use a relative path; otherwise, use the absolute path.
    const cwd = activeSession?.cwd ?? ''
    const mentions = paths.flatMap((p) => {
      const relative = cwd ? relativePathWithin(cwd, p) : null
      if (relative !== null) return ['@' + (relative || '.')]
      if(activeSession?.mode==='creator'){setAttachmentError('Files outside this project cannot be accessed by the agent. Attach a text reference, or choose a recordings folder containing the media.');return []}
      return ['@' + p]
    })
    if(!mentions.length)return
    const insertion = mentions.join(' ') + ' '
    setInput((prev) => {
      if (!prev) return insertion
      const needsSpace = !prev.endsWith(' ') && !prev.endsWith('\n')
      return prev + (needsSpace ? ' ' : '') + insertion
    })
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (el) {
        el.focus()
        el.selectionStart = el.selectionEnd = el.value.length
        el.style.height = 'auto'
        el.style.height = Math.min(el.scrollHeight, 220) + 'px'
      }
    })
  }, [resolveDroppedPaths, activeSession?.cwd, activeSession?.mode, setInput, setAttachments, setAttachmentError, beginAttachment, draftReady, sessionId, isRunning, addCreatorReferences])

  const isEmpty = activeSession && activeSession.messages.length === 0 && !isRunning
  // Stable empty array so Virtuoso doesn't churn its keys when there's no
  // active session yet (initial render between init() resolving and the user
  // picking a session).
  const messages = useMemo<ChatMessage[]>(
    () => activeSession?.messages ?? [],
    [activeSession?.messages],
  )

  // Wire the intent listeners + content observer on the actual scroller:
  //
  //   1. `wheel` (deltaY < 0) → user is scrolling up → disengage follow
  //      immediately. Wheel-down doesn't need handling: if it reaches the
  //      bottom, the scroll handler below re-engages.
  //   2. `pointerdown`/`pointerup` → tracks scrollbar drags and touch pans;
  //      while the pointer is down, `scroll` events count as user input and
  //      classify by distance (drag up → away, drag to bottom → re-engage).
  //   3. `scroll` → with no pointer down, only ever CLEARS the away flag
  //      (distance ≤ NEAR_BOTTOM_PX). Programmatic writes and Virtuoso's
  //      internal anchoring adjustments land here; they must never be able
  //      to disengage follow (that was the stuck-scroll bug).
  //   4. ResizeObserver on the content element → schedules a follow on every
  //      layout change: token growth, tool-call expansion, image loads,
  //      message promotion from the live Footer into the list. This is the
  //      primary follow driver; the store subscription above is a redundant
  //      belt-and-suspenders trigger.
  const detachIntentListenerRef = useRef<(() => void) | null>(null)
  const [showJump,setShowJump]=useState(false)
  const handleScrollerRef = useCallback((el: HTMLElement | Window | null) => {
    if (detachIntentListenerRef.current) {
      detachIntentListenerRef.current()
      detachIntentListenerRef.current = null
    }
    const next = (el && el !== window) ? (el as HTMLElement) : null
    scrollerRef.current = next
    if (!next) return

    const distanceToBottom = () => next.scrollHeight - next.scrollTop - next.clientHeight

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) userScrolledAwayRef.current = true
    }
    const onPointerDown = () => { pointerDownRef.current = true }
    const onPointerUp = () => { pointerDownRef.current = false }
    const onScroll = () => {
      const distance = distanceToBottom()
      setShowJump(previous=>previous===(distance>160)?previous:distance>160)
      if (distance <= NEAR_BOTTOM_PX) {
        // Reached the bottom by any means — re-engage following.
        userScrolledAwayRef.current = false
      } else if (pointerDownRef.current) {
        // Scrollbar drag / touch pan away from the bottom — user intent.
        userScrolledAwayRef.current = true
      }
      // Otherwise: programmatic or anchor-correction scroll. Leave intent alone.
    }
    next.addEventListener('wheel', onWheel, { passive: true })
    next.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    next.addEventListener('scroll', onScroll, { passive: true })

    // Observe the inner content element's size. Virtuoso renders a single
    // child as the scroll content; that's what we observe.
    let ro: ResizeObserver | null = null
    const inner = next.firstElementChild as HTMLElement | null
    if (inner && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        // Hand off to the rAF-coalesced scheduler. scheduleFollow re-checks
        // userScrolledAwayRef inside the rAF, so a resize fired after the
        // user scrolled up doesn't yank them back.
        scheduleFollow()
      })
      ro.observe(inner)
    }

    detachIntentListenerRef.current = () => {
      next.removeEventListener('wheel', onWheel)
      next.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      next.removeEventListener('scroll', onScroll)
      if (ro) ro.disconnect()
    }
  }, [scheduleFollow])

  // Tear down on unmount.
  useEffect(() => () => {
    if (detachIntentListenerRef.current) {
      detachIntentListenerRef.current()
      detachIntentListenerRef.current = null
    }
  }, [])
  const renderItem = useCallback(
    (_idx: number, msg: ChatMessage) => (
      <div className="chat-message-width max-w-[820px] mx-auto px-6">
        <MessageBubble message={msg} />
      </div>
    ),
    [],
  )
  const computeKey = useCallback((_idx: number, msg: ChatMessage) => msg.id, [])
  const virtuosoComponents = useMemo(
    () => ({ Header: ChatHeader, Footer: ChatFooter }),
    [],
  )
  const viewportPad = useMemo(() => ({ top: 200, bottom: 800 }), [])

  return (
    <div
      className={`chat-surface studio-chat flex-1 flex flex-col h-full relative ${isEmpty ? "chat-is-empty" : ""} ${browserCompact ? "chat-in-browser" : ""}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div
          className="absolute inset-3 rounded-2xl z-30 pointer-events-none flex items-center justify-center animate-fade-in"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--theme-primary) 12%, transparent)',
            border: '2px dashed color-mix(in srgb, var(--theme-primary) 60%, transparent)',
          }}
        >
          <div
            className="flex items-center gap-3 px-5 py-3 rounded-xl text-[14px] font-medium"
            style={{
              backgroundColor: 'var(--theme-bg-raised, var(--theme-bg-subtle))',
              border: '1px solid var(--theme-hairline-strong)',
              color: 'var(--theme-primary)',
            }}
          >
            <Upload size={16} />
            <span>Drop image to attach · drop file for @reference</span>
          </div>
        </div>
      )}
      <div className={`chat-transcript min-h-0 ${isEmpty ? "" : "flex-1 mask-fade-top"}`}>
        {isEmpty ? (
          <EmptyState
            assistantName={activeSession?.assistantName}
            assistantId={activeSession?.assistantId}
            mode={browserCompact ? 'browser' : activeSession?.mode === 'creator' ? 'creator' : activeSession?.mode === 'chat' ? 'chat' : 'code'}
            onPick={(label) => { setInput(label); inputRef.current?.focus() }}
          />
        ) : (
          <Virtuoso
            // Re-mount per session so initialTopMostItemIndex re-fires and the
            // viewport snaps to the end of the new session's history without
            // any imperative juggling.
            key={activeSession?.id ?? 'no-session'}
            ref={virtuosoRef}
            scrollerRef={handleScrollerRef}
            data={messages}
            // Land at the most recent message on first paint. Virtuoso clamps
            // -1 to "nothing scrolled", so empty-but-mounted is fine too.
            initialTopMostItemIndex={Math.max(0, messages.length - 1)}
            // Deliberately OFF. Virtuoso's follower aligns to the last list
            // row, but our live stream renders in the Footer BELOW that row —
            // the two targets differ by the footer height, so with both
            // active each scroll corrected the other (visible up/down jitter
            // while streaming). The imperative scheduleFollow loop is the
            // single scroll authority; it targets true scrollHeight and the
            // ResizeObserver fires on every relevant layout change, including
            // a message graduating from the Footer into messages[].
            followOutput={false}
            // Overscan by ~1 viewport so animate-segment-in animations on
            // newly-promoted messages aren't visibly clipped by the recycler.
            increaseViewportBy={viewportPad}
            style={{ height: '100%' }}
            components={virtuosoComponents}
            itemContent={renderItem}
            computeItemKey={computeKey}
          />
        )}
      </div>

      <div className="chat-composer shrink-0 relative">
        <div
          className="studio-composer-fade absolute inset-x-0 -top-6 h-6 pointer-events-none"
          style={{
            background:
              'linear-gradient(to bottom, transparent, color-mix(in srgb, var(--theme-bg) 85%, transparent))',
          }}
        />
        {!isEmpty && showJump && <button className="studio-jump-button focus-ring" title="Jump to latest message" aria-label="Jump to latest message" onClick={()=>{userScrolledAwayRef.current=false;setShowJump(false);scheduleFollow()}}><ArrowDown size={17}/></button>}
        <div className="chat-composer-inner max-w-[820px] mx-auto px-6 pb-4">
          {(draftIssue || draft.error) && <div role="alert" className="text-[12px] px-3 py-2 flex gap-2 items-center" style={{color:'var(--theme-warning)'}}><span className="flex-1">{draftIssue || draft.error}</span>{!draftIssue && <button className="toolbar-chip px-2 py-1" onClick={()=>setAttachmentError(undefined)}>Dismiss</button>}</div>}
          {draft.pending && !isRunning && <div role="status" className="flex items-center gap-2 text-[12px] px-3 py-2" style={{color:'var(--theme-warning)'}}>
            An earlier send may not have completed. Check history before retrying.
            <button className="toolbar-chip px-2 py-1" onClick={() => changeComposer(sessionId, d => d.pending ? {
              ...d, text: [d.pending.payload.text, d.text].filter(Boolean).join('\n\n'), images: [...d.pending.payload.images,...d.images], pending: undefined,
            } : d)}>Restore draft</button>
            <button className="toolbar-chip px-2 py-1" onClick={() => changeComposer(sessionId, d => ({...d,pending:undefined}))}>Dismiss</button>
          </div>}
          {activeSession&&activeSession.mode!=='creator'&&(googleConnected||privateConnected)&&<div className="flex items-center gap-2 px-2 pb-2 text-[11px]" style={{color:'var(--theme-muted)'}}>
            {privateConnected?<><ShieldCheck size={14}/><span>Private Google conversation · local models only. Start a new chat for file edits, shell, web or cloud AI.</span></>:<>
              <button type="button" disabled={isRunning||switchingModel||!draftReady} className="toolbar-chip focus-ring flex items-center gap-1 px-2 py-1" title="Use connected Gmail and Calendar in this chat" onClick={()=>{setInput(v=>/^@google(?:\s|$)/i.test(v.trim())?v:'@google '+v);inputRef.current?.focus()}}><CalendarDays size={13}/> Google</button>
              {connectionRequested&&<span role="status">{localProvider?'This request makes the conversation private and local-only. File edits, shell and web tools stay off.':'Select a local model before accessing Gmail or Calendar.'}</span>}
            </>}
          </div>}
          {activeSession?.mode==='creator'&&<div className="flex items-center gap-2 px-2 pb-2 text-[11px]" style={{color:'var(--theme-muted)'}}>
            <input ref={creatorReferenceInput} type="file" multiple accept={CREATOR_REFERENCE_ACCEPT} hidden aria-label="Choose Creator reference files" onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void addCreatorReferences(files)}}/>
            <button type="button" disabled={isRunning||switchingModel||switchingSession||!draftReady||ingesting||!!draft.pending} className="toolbar-chip focus-ring flex shrink-0 items-center gap-1 px-2 py-1" onClick={()=>creatorReferenceInput.current?.click()} title="Choose text instructions from any folder; review them in your draft before sending"><Paperclip size={13}/> Add reference files</button>
            <span>Import editing instructions from anywhere. Text is added to this local chat draft; no wider folder access.</span>
          </div>}
          <InputArea
            key={sessionId}
            value={input}
            onChange={setInput}
            onKeyDown={handleKeyDown}
            onSend={handleSend}
            onStop={abortCurrent}
            disabled={isRunning||switchingModel||switchingSession||!draftReady||!!draft.pending}
            isLoading={isRunning}
            inputRef={inputRef}
            cwd={activeSession?.cwd ?? null}
            attachments={attachments}
            onAttachmentsChange={setAttachments}
            onAttachmentError={setAttachmentError}
            beginAttachment={beginAttachment}
            ingesting={ingesting}
            mode={activeSession?.mode === 'chat' ? 'chat' : 'code'}
            // Browser sessions aren't agent/chat — hide the toggle so it can't
            // flip the session out of browser mode.
            onToggleMode={browserCompact || activeSession?.mode === 'creator'
              ? undefined
              : () => { void setActiveSessionMode(activeSession?.mode === 'chat' ? 'code' : 'chat') }}
            modelPicker={!browserCompact && activeSession ? <AssistantModelPicker variant="composer" label="Change composer provider and model"/> : null}
            onOpenDesktop={browserCompact ? undefined : onOpenDesktop}
            placeholder={browserCompact ? "Ask about the page…" : undefined}
          />
          <RuntimeIndicator compact={browserCompact}/>
          {isEmpty && !browserCompact && !hideSuggestions && <StarterSuggestions mode={activeSession?.mode==='creator'?'creator':activeSession?.mode==='chat'?'chat':'code'} onPick={label=>{setInput(label);inputRef.current?.focus()}}/>}
        </div>
      </div>
    </div>
  )
}
