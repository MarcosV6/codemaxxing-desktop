import { SessionPermissionButton } from '../Shared/SessionPermissionButton'
import React, { useRef, useEffect, useMemo, useState, useCallback } from 'react'
import {
  ArrowUp, Cpu, Monitor, Square, Plus,
  GitCompare, GitBranch, History, GitCommit, Upload, Undo2,
  DollarSign, Archive, Bookmark, BookOpen, Sparkles, Brain,
  Database, Bot, Clock, Settings, HelpCircle, FileCog,
  FileText, Folder, AtSign, Paperclip, X, StickyNote, Mail, CalendarDays, ImageIcon as LucideImageIcon,
} from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import type { ImageAttachment } from '../../types'
import {
  imagesFromClipboard,
  imageFilesFrom,
  processImageFiles,
} from '../../utils/imageAttach'

type LucideIcon = React.ComponentType<{ size?: number; strokeWidth?: number; className?: string; style?: React.CSSProperties }>

interface InputAreaProps {
  value: string
  onChange: (value: string) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onSend: () => void
  onStop?: () => Promise<void> | void
  disabled: boolean
  isLoading: boolean
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  cwd?: string | null
  /** Image attachments staged for the next send. Owned by the parent so
   *  the value survives across re-renders and so drag-drop handlers
   *  outside this component can also append to it. */
  attachments?: ImageAttachment[]
  onAttachmentsChange?: React.Dispatch<React.SetStateAction<ImageAttachment[]>>
  onAttachmentError?: (message?: string) => void
  beginAttachment?: () => (()=>void)
  ingesting?: boolean
  /** Active session mode — drives the Agent|Chat segmented toggle. */
  mode?: 'code' | 'chat'
  /** Flip the active session between Agent (code) and Chat mode. */
  onToggleMode?: () => void
  /** Current model id, shown as a read-only chip in the composer footer. */
  modelLabel?: string | null
  modelPicker?: React.ReactNode
  onOpenDesktop?: (prompt: string) => void
  placeholder?: string
}

interface SlashCommand {
  name: string
  description: string
  args?: string
  icon: LucideIcon
}

const SLASH_COMMANDS: SlashCommand[] = [
  { name: 'init',        description: 'Scaffold a CODEMAXXING.md project-rules file',                                              icon: FileCog },
  { name: 'diff',        description: 'Show git diff',                                   args: '[staged]',                         icon: GitCompare },
  { name: 'status',      description: 'Show git status',                                                                           icon: GitBranch },
  { name: 'log',         description: 'Show recent commits',                             args: '[n]',                              icon: History },
  { name: 'commit',      description: 'Stage all and commit',                            args: '<message>',                        icon: GitCommit },
  { name: 'push',        description: 'Push to remote',                                                                            icon: Upload },
  { name: 'undo',        description: 'Undo the last commit (keep changes)',                                                       icon: Undo2 },
  { name: 'cost',        description: 'Show session token usage and cost',                                                         icon: DollarSign },
  { name: 'compact',     description: 'Summarize old history into a fresh session',      args: '[keep]',                           icon: Archive },
  { name: 'checkpoint',  description: 'Save a chat snapshot',                       args: '[label]',                          icon: Bookmark },
  { name: 'checkpoints', description: 'Browse saved chat snapshots',                                                                  icon: BookOpen },
  { name: 'skills',      description: 'Show active skill packs',                                                                   icon: Sparkles },
  { name: 'think',       description: 'Set reasoning effort',                            args: '<off|low|medium|high|max>',        icon: Brain },
  { name: 'memory',      description: 'Recall scoped memory or share an explicit global item', args: '[query | global | share ID]',                          icon: Database },
  { name: 'bg',          description: 'Open scheduled workspace background runs',                                                             icon: Bot },
  { name: 'schedule',    description: 'Turn a prompt into a scheduled task draft', args: '[what to do]', icon: Clock },
  { name: 'cron',        description: 'Open scheduled tasks drawer',                                                               icon: Clock },
  { name: 'cookbook',    description: 'Open Local Models discovery',                                          icon: BookOpen },
  { name: 'compare',     description: 'Run one prompt across multiple models, side-by-side',                                       icon: GitCompare },
  { name: 'research',    description: 'Deep web research → a cited report',                                                        icon: Sparkles },
  { name: 'notes',       description: 'Quick notes & tasks',                                                                       icon: StickyNote },
  { name: 'docs',        description: 'AI-assisted documents editor',                                                              icon: FileText },
  { name: 'email',       description: 'IMAP inbox — read & send mail',                                                             icon: Mail },
  { name: 'calendar',    description: 'CalDAV calendar — upcoming events',                                                         icon: CalendarDays },
  { name: 'settings',    description: 'Open settings',                                                                             icon: Settings },
  { name: 'help',        description: 'List all slash commands',                                                                   icon: HelpCircle },
]

interface FileHit {
  path: string
  name: string
  dir: boolean
  ext: string
}

function parseSlashPrefix(value: string): { prefix: string } | null {
  if (!value.startsWith('/')) return null
  // Only show popup while typing the command name itself (no space yet)
  const firstSpace = value.indexOf(' ')
  const firstNewline = value.indexOf('\n')
  if (firstSpace !== -1 || firstNewline !== -1) return null
  return { prefix: value.slice(1).toLowerCase() }
}

/** Parse an @mention trigger at the caret — returns null if no active @ token.
 *  Rules: `@` must be at start-of-line or preceded by whitespace; token
 *  continues until whitespace. Caret must sit within the token. */
function parseMentionAtCaret(value: string, caret: number): { start: number; end: number; query: string } | null {
  if (caret <= 0) return null
  // Scan back from caret-1 for `@`, stopping at whitespace
  let i = caret - 1
  while (i >= 0) {
    const ch = value[i]
    if (ch === '@') {
      const before = i === 0 ? ' ' : value[i - 1]
      if (!/[\s]/.test(before)) return null
      // Find end of token: next whitespace after caret
      let end = caret
      while (end < value.length && !/\s/.test(value[end])) end++
      const query = value.slice(i + 1, end)
      return { start: i, end, query }
    }
    if (/[\s]/.test(ch)) return null
    i--
  }
  return null
}

function iconForFile(f: FileHit): LucideIcon {
  if (f.dir) return Folder
  return FileText
}

export function InputArea({
  value,
  onChange,
  onKeyDown,
  onSend,
  onStop,
  disabled,
  isLoading,
  inputRef,
  cwd,
  attachments,
  onAttachmentsChange,
  onAttachmentError,
  beginAttachment,
  ingesting,
  mode,
  onToggleMode,
  modelLabel,
  modelPicker,
  onOpenDesktop,
  placeholder,
}: InputAreaProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [caret, setCaret] = useState(0)
  const [fileHits, setFileHits] = useState<FileHit[]>([])
  const [fileSearching, setFileSearching] = useState(false)
  const [attachBusy, setAttachBusy] = useState(false)
  const [stopping,setStopping]=useState(false)
  const [actionsOpen,setActionsOpen]=useState(false)
  const actionsRef=useRef<HTMLDivElement>(null)
  const addButtonRef=useRef<HTMLButtonElement>(null)
  const openCompare=useAppStore(s=>s.openCompare)
  const openResearch=useAppStore(s=>s.openResearch)
  const activeSessionId=useAppStore(s=>s.activeSessionId)
  useEffect(()=>{setActionsOpen(false)},[activeSessionId,disabled,isLoading])
  useEffect(()=>{
    if(!actionsOpen)return
    const outside=(e:MouseEvent)=>{if(!actionsRef.current?.contains(e.target as Node))setActionsOpen(false)}
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setActionsOpen(false);addButtonRef.current?.focus()}}
    window.addEventListener('mousedown',outside);window.addEventListener('keydown',esc)
    return()=>{window.removeEventListener('mousedown',outside);window.removeEventListener('keydown',esc)}
  },[actionsOpen])
  const stopTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
  useEffect(()=>{if(!isLoading){setStopping(false);if(stopTimer.current)clearTimeout(stopTimer.current)}},[isLoading])
  useEffect(()=>()=>{if(stopTimer.current)clearTimeout(stopTimer.current)},[])
  const stop=async()=>{
    if(stopping||!onStop)return
    setStopping(true)
    try { await onStop() } catch { setStopping(false);return }
    stopTimer.current=setTimeout(()=>setStopping(false),1800)
  }
  const liveAttachments = attachments ?? []
  const hasAttachments = liveAttachments.length > 0

  const addAttachments = useCallback(async (files: File[]) => {
    if (files.length === 0 || !onAttachmentsChange) return
    const done=beginAttachment?.()
    setAttachBusy(true)
    try {
      const next = await processImageFiles(files)
      if (next.length > 0) {
        onAttachmentsChange(prev => [...prev, ...next])
      }
      if (next.length < files.length) onAttachmentError?.('Some images could not be attached. Use a supported image under 8 MB.')
    } finally {
      done?.();setAttachBusy(false)
    }
  }, [onAttachmentsChange, onAttachmentError, beginAttachment])

  const removeAttachment = useCallback((id: string) => {
    if (!onAttachmentsChange) return
    onAttachmentsChange(prev => prev.filter(a => a.id !== id))
  }, [onAttachmentsChange])

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imgs = imagesFromClipboard(e)
    if (imgs.length === 0) return // let the default text-paste happen
    e.preventDefault()
    void addAttachments(imgs)
  }, [addAttachments])

  const handlePickFiles = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const all = Array.from(e.target.files ?? [])
    const files = imageFilesFrom(all)
    if (all.length > files.length) onAttachmentError?.('Only image attachments are supported by the picker. Non-image files were not attached.')
    void addAttachments(files)
    // Reset so picking the same file twice in a row still fires onChange.
    if (e.target) e.target.value = ''
  }, [addAttachments, onAttachmentError])

  useEffect(() => {
    if (inputRef) {
      inputRef.current = textareaRef.current
    }
  }, [inputRef])

  // ── Popups state ──
  const slashState = parseSlashPrefix(value)
  const mentionState = useMemo(
    () => (!slashState ? parseMentionAtCaret(value, caret) : null),
    [value, caret, slashState],
  )

  const slashMatches = useMemo(() => {
    if (!slashState) return []
    const p = slashState.prefix
    return SLASH_COMMANDS.filter(c => c.name.startsWith(p)).slice(0, 8)
  }, [slashState])

  useEffect(() => { setSelectedIdx(0) }, [slashState?.prefix, mentionState?.query])

  // ── File search (debounced) ──
  useEffect(() => {
    if (!mentionState || !cwd) { setFileHits([]); return }
    let cancelled = false
    setFileSearching(true)
    const q = mentionState.query
    const id = setTimeout(async () => {
      try {
        const api = (window as any).electron?.files
        if (!api?.search) { setFileHits([]); setFileSearching(false); return }
        const res = await api.search({ cwd, query: q, limit: 12 })
        if (cancelled) return
        setFileHits(res?.ok && res.files ? res.files : [])
      } catch {
        if (!cancelled) setFileHits([])
      } finally {
        if (!cancelled) setFileSearching(false)
      }
    }, 70)
    return () => { cancelled = true; clearTimeout(id) }
  }, [mentionState?.query, cwd, mentionState])

  const slashPopupOpen = slashMatches.length > 0
  const mentionPopupOpen = !!mentionState && !slashPopupOpen && (fileHits.length > 0 || fileSearching)

  const acceptSlashSuggestion = useCallback((cmd: SlashCommand) => {
    onChange('/' + cmd.name + (cmd.args ? ' ' : ''))
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 220) + 'px'
      el.focus()
      el.selectionStart = el.selectionEnd = el.value.length
    })
  }, [onChange])

  const acceptFileSuggestion = useCallback((file: FileHit) => {
    if (!mentionState) return
    const inserted = file.dir ? `@${file.path}/` : `@${file.path} `
    const next = value.slice(0, mentionState.start) + inserted + value.slice(mentionState.end)
    const nextCaret = mentionState.start + inserted.length
    onChange(next)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 220) + 'px'
      el.focus()
      el.selectionStart = el.selectionEnd = nextCaret
      setCaret(nextCaret)
    })
  }, [mentionState, onChange, value])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashPopupOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIdx((i) => (i + 1) % slashMatches.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIdx((i) => (i - 1 + slashMatches.length) % slashMatches.length)
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        acceptSlashSuggestion(slashMatches[selectedIdx])
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        const cmd = slashMatches[selectedIdx]
        if (cmd && value.toLowerCase() === '/' + cmd.name) {
          // Exact match — fall through to normal send
        } else if (cmd) {
          e.preventDefault()
          acceptSlashSuggestion(cmd)
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onChange('')
        return
      }
    } else if (mentionPopupOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIdx((i) => (i + 1) % Math.max(1, fileHits.length))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIdx((i) => (i - 1 + Math.max(1, fileHits.length)) % Math.max(1, fileHits.length))
        return
      }
      if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && fileHits[selectedIdx]) {
        e.preventDefault()
        acceptFileSuggestion(fileHits[selectedIdx])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        // Collapse popup by deleting the @ so parseMentionAtCaret returns null.
        // Simpler: move caret outside the mention token by inserting a space.
        if (mentionState) {
          const next = value.slice(0, mentionState.end) + ' ' + value.slice(mentionState.end)
          onChange(next)
          requestAnimationFrame(() => {
            const el = textareaRef.current
            if (!el) return
            el.selectionStart = el.selectionEnd = mentionState.end + 1
            setCaret(mentionState.end + 1)
          })
        }
        return
      }
    }
    if ((attachBusy || ingesting) && e.key==='Enter' && !e.shiftKey) { e.preventDefault(); return }
    onKeyDown(e)
  }

  const handleSend = () => {
    if (!disabled && !isLoading && !attachBusy && !ingesting && (value.trim() || hasAttachments)) {
      onSend()
    }
  }

  // Allow sending image-only messages — same as Claude Desktop / ChatGPT.
  const canSend = !disabled && !isLoading && !attachBusy && !ingesting && (!!value.trim() || hasAttachments)

  const syncCaret = () => {
    const el = textareaRef.current
    if (el) setCaret(el.selectionStart ?? el.value.length)
  }

  return (
    <div className="relative">
      {slashPopupOpen && (
        <div
          className="absolute bottom-full left-0 right-0 mb-2 rounded-xl overflow-hidden shadow-lg z-10"
          style={{
            backgroundColor: 'var(--theme-bg-raised, var(--theme-bg-subtle))',
            border: '1px solid var(--theme-hairline-strong)',
          }}
        >
          <div className="px-3 py-1.5 text-[10.5px] uppercase tracking-wider opacity-50" style={{ color: 'var(--theme-muted)' }}>
            Slash commands
          </div>
          <div className="max-h-[280px] overflow-y-auto pb-1">
            {slashMatches.map((cmd, i) => {
              const isActive = i === selectedIdx
              const Icon = cmd.icon
              return (
                <button
                  key={cmd.name}
                  onMouseDown={(e) => { e.preventDefault(); acceptSlashSuggestion(cmd) }}
                  onMouseEnter={() => setSelectedIdx(i)}
                  className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] transition-colors ${isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}
                >
                  <Icon
                    size={12}
                    strokeWidth={1.8}
                    style={{ color: isActive ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                  />
                  <span className="font-mono" style={{ color: isActive ? 'var(--theme-primary)' : 'var(--theme-text)' }}>
                    /{cmd.name}
                  </span>
                  {cmd.args && (
                    <span className="font-mono text-[11px] opacity-50" style={{ color: 'var(--theme-muted)' }}>
                      {cmd.args}
                    </span>
                  )}
                  <span className="ml-auto text-[11.5px] opacity-70 truncate" style={{ color: 'var(--theme-muted)' }}>
                    {cmd.description}
                  </span>
                </button>
              )
            })}
          </div>
          <div
            className="px-3 py-1.5 text-[10.5px] opacity-50 flex items-center gap-3"
            style={{ borderTop: '1px solid var(--theme-hairline)', color: 'var(--theme-muted)' }}
          >
            <span>↑↓ navigate</span>
            <span>⇥ complete</span>
            <span>⏎ run</span>
            <span>⎋ clear</span>
          </div>
        </div>
      )}

      {mentionPopupOpen && (
        <div
          className="absolute bottom-full left-0 right-0 mb-2 rounded-xl overflow-hidden shadow-lg z-10"
          style={{
            backgroundColor: 'var(--theme-bg-raised, var(--theme-bg-subtle))',
            border: '1px solid var(--theme-hairline-strong)',
          }}
        >
          <div className="px-3 py-1.5 text-[10.5px] uppercase tracking-wider opacity-50 flex items-center gap-1.5" style={{ color: 'var(--theme-muted)' }}>
            <AtSign size={10} strokeWidth={2} />
            <span>Files</span>
            {mentionState?.query && (
              <span className="opacity-70 normal-case tracking-normal">· matching "{mentionState.query}"</span>
            )}
            {fileSearching && <span className="opacity-60 normal-case tracking-normal">· searching…</span>}
          </div>
          <div className="max-h-[280px] overflow-y-auto pb-1">
            {fileHits.length === 0 && !fileSearching && (
              <div className="px-3 py-2 text-[12px] opacity-60" style={{ color: 'var(--theme-muted)' }}>
                No matches. Try a different query or check the working directory.
              </div>
            )}
            {fileHits.map((f, i) => {
              const isActive = i === selectedIdx
              const Icon = iconForFile(f)
              const parent = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
              return (
                <button
                  key={f.path}
                  onMouseDown={(e) => { e.preventDefault(); acceptFileSuggestion(f) }}
                  onMouseEnter={() => setSelectedIdx(i)}
                  className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] transition-colors ${isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}
                >
                  <Icon
                    size={12}
                    strokeWidth={1.8}
                    style={{ color: isActive ? 'var(--theme-primary)' : 'var(--theme-muted)' }}
                  />
                  <span className="font-mono truncate" style={{ color: isActive ? 'var(--theme-primary)' : 'var(--theme-text)' }}>
                    {f.name}{f.dir ? '/' : ''}
                  </span>
                  {parent && (
                    <span className="font-mono text-[11px] opacity-50 truncate" style={{ color: 'var(--theme-muted)' }}>
                      {parent}
                    </span>
                  )}
                  {f.ext && (
                    <span className="ml-auto font-mono text-[10.5px] opacity-60" style={{ color: 'var(--theme-muted)' }}>
                      .{f.ext}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <div
            className="px-3 py-1.5 text-[10.5px] opacity-50 flex items-center gap-3"
            style={{ borderTop: '1px solid var(--theme-hairline)', color: 'var(--theme-muted)' }}
          >
            <span>↑↓ navigate</span>
            <span>⇥ insert</span>
            <span>⏎ insert</span>
            <span>⎋ dismiss</span>
          </div>
        </div>
      )}

      <div
        className="input-shell studio-composer-shell relative transition-all duration-150"
        style={{
          backgroundColor: 'var(--theme-bg-raised)',
          border: '1px solid var(--theme-hairline-strong)',
        }}
      >
        {(hasAttachments || attachBusy) && (
          <div
            className="studio-attachment-list"
            style={{ borderBottom: '1px solid var(--theme-hairline)' }}
          >
            {liveAttachments.map((att) => (
              <div
                key={att.id}
                className="studio-attachment group/att flex items-center gap-2 rounded-lg animate-segment-in"
                style={{
                  backgroundColor: 'var(--theme-bg-subtle)',
                  border: '1px solid var(--theme-hairline)',
                }}
                title={att.name || `${att.width}×${att.height}`}
              >
                <img
                  src={att.dataUrl}
                  alt={att.name ?? 'attachment'}
                  className="block h-10 w-10 object-cover shrink-0"
                  draggable={false}
                />
                <div className="flex flex-col min-w-0 max-w-[140px] py-1">
                  <span className="text-[11.5px] truncate" style={{ color: 'var(--theme-text)' }}>
                    {att.name || 'image'}
                  </span>
                  <span className="text-[10.5px] opacity-60 font-mono" style={{ color: 'var(--theme-muted)' }}>
                    {att.width && att.height ? `${att.width}×${att.height}` : 'image'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  className="studio-remove-attachment focus-ring"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    border: '1px solid var(--theme-hairline-strong)',
                    color: 'var(--theme-muted)',
                  }}
                  title="Remove attachment" aria-label={`Remove ${att.name||'image'}`}
                >
                  <X size={9} strokeWidth={2.5} />
                </button>
              </div>
            ))}
            {attachBusy && (
              <div
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11.5px] font-mono"
                style={{
                  backgroundColor: 'var(--theme-bg-subtle)',
                  border: '1px dashed var(--theme-hairline-strong)',
                  color: 'var(--theme-muted)',
                }}
              >
                <LucideImageIcon size={11} className="animate-pulse" />
                processing…
              </div>
            )}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleFileInput}
        />
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length) }}
          onKeyDown={handleKeyDown}
          onKeyUp={syncCaret}
          onClick={syncCaret}
          onSelect={syncCaret}
          onPaste={handlePaste}
          placeholder={isLoading ? 'Working on your request…' : placeholder ?? (mode === 'chat' ? 'Ask anything…' : 'Describe a task or ask a question…')}
          aria-label="Message Codemaxxing"
          disabled={disabled || isLoading}
          className="composer-textarea studio-composer-textarea w-full bg-transparent resize-none outline-none"
          style={{
            color: 'var(--theme-text)',
          }}
          rows={1}
          onInput={(e) => {
            const target = e.target as HTMLTextAreaElement
            target.style.height = 'auto'
            target.style.height = Math.min(target.scrollHeight, 220) + 'px'
          }}
        />
        <div className="studio-composer-actions">
          <div className="studio-composer-start">
            <div className="studio-chat-add" ref={actionsRef}>
              <button type="button" ref={addButtonRef} onClick={()=>setActionsOpen(v=>!v)} disabled={disabled||isLoading}
                className="studio-action-icon focus-ring studio-add-trigger" title="Add to chat" aria-label="Add to chat" aria-expanded={actionsOpen}>
                <Plus size={19} strokeWidth={1.8}/>
              </button>
              {actionsOpen&&<div className="studio-add-menu" role="group" aria-label="Chat actions">
                <span className="studio-add-label">ADD TO CHAT</span>
                <button type="button" onClick={()=>{setActionsOpen(false);handlePickFiles()}}><Paperclip size={17}/><span>Attach image<small>Add a picture to this message</small></span></button>
                {onOpenDesktop&&<button type="button" onClick={()=>{setActionsOpen(false);onOpenDesktop(value)}}><Monitor size={17}/><span>Desktop control<small>Assist with tasks on your screen</small></span></button>}
                <div className="studio-add-divider"/>
                <button type="button" onClick={()=>{setActionsOpen(false);openResearch(value)}}><Sparkles size={17}/><span>Deep research<small>Research a question and cite sources</small></span></button>
                <button type="button" onClick={()=>{setActionsOpen(false);openCompare(value)}}><GitCompare size={17}/><span>Compare models<small>Side-by-side responses or council</small></span></button>
                <p>Review the prompt and model before running.</p>
              </div>}
            </div>
            {modelPicker ? <div className="studio-composer-model">{modelPicker}</div> : modelLabel && <span className="studio-composer-model-label" title={`Current model · ${modelLabel}`}>
              <Cpu size={13}/><span>{modelLabel}</span>
            </span>}
          </div>
          <div className="studio-composer-end">
            {onToggleMode && mode && <div className="mode-switch studio-mode-switch" role="group" aria-label="Conversation mode" title="Agent runs tools and edits files. Chat is conversation-only.">
              {(['code','chat'] as const).map(m=><button key={m} type="button" disabled={disabled||isLoading} aria-pressed={mode===m}
                onClick={()=>{if(mode!==m)onToggleMode()}} className={`focus-ring ${mode===m?'is-active':''}`}>{m==='code'?'Agent':'Chat'}</button>)}
            </div>}
            <SessionPermissionButton />
            {isLoading && onStop ? <button type="button" onClick={()=>void stop()} disabled={stopping}
              className="studio-send-button studio-stop-button focus-ring" aria-label="Stop generation" title="Stop generation">
              <Square size={13} fill="currentColor"/><span>{stopping?'Stopping…':'Stop'}</span>
            </button> : <button type="button" onClick={handleSend} disabled={!canSend}
              className="send-button studio-send-button focus-ring" aria-label="Send message" title="Send (Enter)">
              <ArrowUp size={19} strokeWidth={2.4}/>
            </button>}
          </div>
        </div>
      </div>
    </div>
  )
}
