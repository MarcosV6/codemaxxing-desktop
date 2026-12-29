import React, { useEffect, useState, useCallback, useRef } from 'react'
import { MarkdownText } from '../Chat/MessageBubble'
import { useAppStore } from '../../store/appStore'
import { readDraft, writeDraft, useDraftIssue } from '../../store/draftStore'
import { WorkspaceAssistant } from './WorkspaceAssistant'
import { ResizeHandle } from '../Shared/Resizable'
import { useResizablePanel } from '../Shared/useResizablePanel'
import {
  PanelLeft, ArrowLeft, FileText, Plus, Trash2, Save, Loader2,
  Heading1, Heading2, Bold, Italic, List, ListChecks, Quote, Eye, Pencil, Download,
} from 'lucide-react'

interface Doc { id: string; title: string; content: string; updatedAt: number }

/**
 * Documents as a full-page workspace: doc list on the left, the open document
 * as the main editor, the agent assistant docked on the right. The editor
 * reports the open doc (with live content) to main so the agent's document_*
 * tools act on "this doc", and reloads when the agent writes.
 */
export function DocumentsView({ onNewSession }: { onNewSession: () => void }) {
  const close = useAppStore((s) => s.closeDocuments)
  const sessionId = useAppStore(s => s.activeSessionId)

  const [docs, setDocs] = useState<Doc[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [dirty, setDirty] = useState(false)
  const [loadingDraft, setLoadingDraft] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [saveError, setSaveError] = useState('')
  const draftIssue = useDraftIssue('document:' + (activeId ?? ''))
  const selection = useRef(0)
  const base = useRef(0)
  const draftRef = useRef({ id: null as string|null, title: '', content: '', dirty: false })
  const editDocument = (nextTitle: string, nextContent: string) => {
    const id = draftRef.current.id
    if (!id || loadingDraft || saving) return
    draftRef.current = { id, title: nextTitle, content: nextContent, dirty: true }
    setTitle(nextTitle); setContent(nextContent); setDirty(true)
    void writeDraft('document:' + id, { title:nextTitle, content:nextContent, baseUpdatedAt:base.current })
  }
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState(false)
  const [exportedTo, setExportedTo] = useState<string | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const [listOpen, setListOpen] = useState(false)
  const left = useResizablePanel({ storageKey: 'docs-list', defaultWidth: 240, min: 180, max: 380, dock: 'left' })

  // ── Word-lite toolbar: markdown insertion at the textarea selection ──
  const applyEdit = (next: string, selStart: number, selEnd: number) => {
    editDocument(title,next)
    requestAnimationFrame(() => {
      const el = editorRef.current
      if (el) { el.focus(); el.setSelectionRange(selStart, selEnd) }
    })
  }
  /** Wrap the selection (or insert placeholder) — bold/italic. */
  const wrapSelection = (mark: string, placeholder: string) => {
    const el = editorRef.current; if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const sel = content.slice(a, b) || placeholder
    const next = content.slice(0, a) + mark + sel + mark + content.slice(b)
    applyEdit(next, a + mark.length, a + mark.length + sel.length)
  }
  /** Prefix each selected line — headings/lists/quotes. Toggles off if present. */
  const prefixLines = (prefix: string) => {
    const el = editorRef.current; if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const lineStart = content.lastIndexOf('\n', a - 1) + 1
    const lineEndIdx = content.indexOf('\n', b)
    const lineEnd = lineEndIdx === -1 ? content.length : lineEndIdx
    const block = content.slice(lineStart, lineEnd)
    const allPrefixed = block.split('\n').every((l) => l.startsWith(prefix))
    const nextBlock = block.split('\n').map((l) => (allPrefixed ? l.slice(prefix.length) : prefix + l)).join('\n')
    const next = content.slice(0, lineStart) + nextBlock + content.slice(lineEnd)
    applyEdit(next, lineStart, lineStart + nextBlock.length)
  }

  const exportDoc = async () => {
    const r = await window.electron.documents.export({ title: title || 'Untitled', content })
    if (r.ok && r.path) { setExportedTo(r.path); setTimeout(() => setExportedTo(null), 6000) }
  }

  const loadList = useCallback(async (): Promise<Doc[]> => {
    const r = await window.electron.documents.list()
    if (!r.ok) { const err = r.error || 'Could not load documents. Existing saved data has not been changed.';setSaveError(err);throw Error(err) }
    const list = r.documents || []
    setDocs(list)
    return list
  }, [])
  const selectDoc = async (d: Doc) => {
    setListOpen(false)
    const request = ++selection.current
    setLoadingDraft(true); setSaveError('')
    const saved = await readDraft<{title:string;content:string;baseUpdatedAt:number}>('document:' + d.id)
    if (selection.current !== request) return
    const initial = saved ?? d
    base.current = saved?.baseUpdatedAt ?? d.updatedAt
    draftRef.current = { id:d.id,title:initial.title,content:initial.content,dirty:!!saved }
    setActiveId(d.id);setTitle(initial.title);setContent(initial.content);setDirty(!!saved)
    if (!saved && initial.content.trim()) setPreview(true)
    else setPreview(false)
    setConflict(!!saved && saved.baseUpdatedAt !== d.updatedAt)
    setLoadingDraft(false)
  }
  const clearEditor = () => {
    selection.current++;draftRef.current={id:null,title:'',content:'',dirty:false}
    setActiveId(null);setTitle('');setContent('');setDirty(false);setConflict(false);setLoadingDraft(false)
  }

  useEffect(() => {
    let alive = true
    void (async () => { try{const list=await loadList();if(!alive)return;if(list.length)await selectDoc(list[0]);else clearEditor()}catch{/* preserve the previous editor */} })()
    // Invalidate the latest async editor selection (not just the initial one) on unmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { alive = false; selection.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Main validates this snapshot against the originating session and active document.
  const setActive = window.electron.documents.setActive
  const revision = base.current
  useEffect(() => { setActive(activeId ? { id: activeId, title, content, sessionId, updatedAt:revision } : null) }, [activeId, title, content, sessionId, revision, setActive])
  useEffect(() => () => setActive(null), [setActive])

  useEffect(() => {
    return window.electron.documents.onChanged(async () => {
      let list:Doc[]
      try{list=await loadList()}catch{return}
      const cur = draftRef.current
      if (!cur.id) return
      const d = list.find(x => x.id === cur.id)
      if (!d) { if (cur.dirty) setConflict(true); else clearEditor(); return }
      if (cur.dirty) { if (d.updatedAt !== base.current) setConflict(true); return }
      await selectDoc(d)
    })
  }, [loadList])

  const newDoc = async () => {
    try {
      const r = await window.electron.documents.save({ title: 'Untitled', content: '' })
      if (r.ok && r.doc) { await loadList(); await selectDoc(r.doc) }
      else setSaveError(r.error||'Could not create the document.')
    } catch { setSaveError('Could not create the document.') }
  }
  const save = async (copy = false) => {
    const snapshot = { ...draftRef.current }; if (!snapshot.id || saving) return
    const originalBase = base.current, originalSelection=selection.current
    setSaving(true);setSaveError('')
    try {
      const r = await window.electron.documents.save({ id:copy?undefined:snapshot.id, expectedUpdatedAt:copy?undefined:originalBase, title:snapshot.title||'Untitled',content:snapshot.content })
      if (!r.ok || !r.doc) { if(selection.current===originalSelection){if(r.conflict)setConflict(true);setSaveError(r.error||'Could not save. Your draft remains available.')}return }
      const latest = draftRef.current
      if (selection.current===originalSelection && latest.id === snapshot.id && latest.title === snapshot.title && latest.content === snapshot.content) {
        void writeDraft('document:' + snapshot.id, undefined)
        await selectDoc(r.doc)
      } else if (selection.current===originalSelection && latest.id === snapshot.id) {
        // Newer local edits made during save are still unsaved; keep them.
        if (!copy) base.current = r.doc.updatedAt
        void writeDraft('document:' + snapshot.id,{title:latest.title,content:latest.content,baseUpdatedAt:base.current})
      } else {
        // The user selected another document during this save. Remove only
        // the exact successfully saved draft; never change the new editor.
        const stored = await readDraft<{title:string;content:string;baseUpdatedAt:number}>('document:' + snapshot.id)
        if (stored && stored.title === snapshot.title && stored.content === snapshot.content) {
          void writeDraft('document:' + snapshot.id, undefined)
        }
      }
      await loadList()
    } catch { if(selection.current===originalSelection)setSaveError('Could not save. Your draft remains available.') }
    finally { setSaving(false) }
  }
  const del = async (id: string) => {
    const saved = await readDraft('document:' + id)
    if (saved && !window.confirm('Delete this document and its unsaved draft?')) return
    const version=docs.find(d=>d.id===id)?.updatedAt
    if(version===undefined){setSaveError('Reload the document list before deleting.');return}
    try{
      const r=await window.electron.documents.delete(id,version)
      if(!r.ok){setSaveError(r.error||'Could not delete the document.');return}
      void writeDraft('document:'+id,undefined)
      const list=await loadList()
      if(id===draftRef.current.id){if(list.length)await selectDoc(list[0]);else clearEditor()}
    }catch{setSaveError('Could not delete the document. Existing data has not been changed.')}
  }

  const hasEditor = activeId !== null

  return (
    <div className="workspace-studio flex-1 flex overflow-hidden">
      {/* left: document list */}
      <aside className="studio-list relative flex flex-col shrink-0 h-full" data-open={listOpen} style={{ width: left.width, backgroundColor: 'var(--theme-bg-subtle)', borderRight: '1px solid var(--theme-hairline)' }}>
        <button className="studio-list-close studio-action" onClick={() => setListOpen(false)}>Close list</button>
        <ResizeHandle handleProps={left.handleProps} label="documents list" />
        <div className={`h-12 flex items-center gap-2 px-3 pr-2 shrink-0`} style={{ WebkitAppRegion: 'drag', borderBottom: '1px solid var(--theme-hairline)' } as React.CSSProperties}>
          <button onClick={() => close()} className="flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] hover:bg-white/5 transition-colors" style={{ WebkitAppRegion: 'no-drag', color: 'var(--theme-muted)' } as React.CSSProperties} title="Exit Documents">
            <ArrowLeft size={13} /> Back
          </button>
          <span className="flex-1" />
          <button onClick={newDoc} className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/5 transition-colors" style={{ WebkitAppRegion: 'no-drag', color: 'var(--theme-muted)' } as React.CSSProperties} title="New document">
            <Plus size={15} />
          </button>
        </div>
        <div className="text-[10.5px] uppercase tracking-wider opacity-40 px-4 pb-1.5 shrink-0" style={{ color: 'var(--theme-muted)' }}>Documents</div>
        <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-0.5">
          {!hasEditor && saveError && <div role="alert" className="text-[12px] px-2 py-2" style={{color:'var(--theme-warning)'}}>{saveError}</div>}
          {docs.length === 0 && !saveError && <div className="text-[12px] opacity-50 px-2 py-2" style={{ color: 'var(--theme-muted)' }}>No documents yet.</div>}
          {docs.map((d) => (
            <button key={d.id} onClick={() => selectDoc(d)} className="group w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-[12.5px] transition-colors"
              style={{ backgroundColor: d.id === activeId ? 'var(--theme-bg-raised)' : 'transparent', borderLeft: d.id === activeId ? '2px solid var(--theme-primary)' : '2px solid transparent', color: d.id === activeId ? 'var(--theme-text)' : 'var(--theme-muted)' }}>
              <FileText size={12} className="shrink-0 opacity-60" />
              <span className="flex-1 truncate">{d.title || 'Untitled'}</span>
              <span onClick={(e) => { e.stopPropagation(); void del(d.id) }} className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity shrink-0" title="Delete"><Trash2 size={11} /></span>
            </button>
          ))}
        </div>
      </aside>

      {/* main: editor */}
      <div className="studio-content flex-1 flex flex-col min-w-0">
        <div className="studio-pagebar"><button onClick={() => setListOpen(v=>!v)} className="studio-list-toggle studio-action" aria-expanded={listOpen}><PanelLeft size={16}/> Documents</button><h1>Documents</h1><button onClick={newDoc} className="studio-action"><Plus size={15}/> New</button></div>
        {hasEditor ? (
          <>
            <div className="studio-document-controls flex items-center flex-wrap gap-2 px-4 shrink-0" style={{ borderBottom: '1px solid var(--theme-hairline)' }}>
              <input value={title} aria-label="Document title" disabled={loadingDraft || saving} onChange={e => editDocument(e.target.value,content)} placeholder="Untitled" className="studio-doc-title flex-1 min-w-0 bg-transparent outline-none text-[15px] font-medium" style={{ color: 'var(--theme-text)' }} />
              <button onClick={exportDoc} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium hover:bg-white/5" style={{ color: 'var(--theme-muted)', border: '1px solid var(--theme-border)' }} title="Export as a Markdown file on disk">
                <Download size={12} /> Export
              </button>
              <button onClick={() => void save()} disabled={saving || loadingDraft || !dirty || conflict} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium disabled:opacity-40" style={{ backgroundColor: 'var(--theme-bg-subtle)', color: 'var(--theme-text)', border: '1px solid var(--theme-border)' }}>
                {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} {dirty ? 'Save' : 'Saved'}
              </button>
            </div>

            {(draftIssue || saveError || conflict) && <div role="alert" className="px-4 py-2 text-[12px] flex gap-2 items-center" style={{color:'var(--theme-warning)'}}>
              <span className="flex-1">{draftIssue || saveError || 'The saved version changed. Your draft is still available; save it as a separate copy.'}</span>
              {conflict && <button disabled={saving} onClick={() => void save(true)} className="toolbar-chip px-3 py-1">Save as copy</button>}
            </div>}
            {/* formatting toolbar — Word-lite, markdown-backed */}
            <div className="studio-formatbar flex items-center flex-wrap gap-0.5 px-3 shrink-0" style={{ borderBottom: '1px solid var(--theme-hairline)' }}>
              {([
                { icon: Heading1, title: 'Heading 1', act: () => prefixLines('# ') },
                { icon: Heading2, title: 'Heading 2', act: () => prefixLines('## ') },
                { icon: Bold, title: 'Bold', act: () => wrapSelection('**', 'bold text') },
                { icon: Italic, title: 'Italic', act: () => wrapSelection('*', 'italic text') },
                { icon: List, title: 'Bullet list', act: () => prefixLines('- ') },
                { icon: ListChecks, title: 'Checklist', act: () => prefixLines('- [ ] ') },
                { icon: Quote, title: 'Quote', act: () => prefixLines('> ') },
              ] as const).map(({ icon: Icon, title: t, act }) => (
                <button key={t} onClick={act} disabled={preview || saving || loadingDraft} className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/5 disabled:opacity-30" style={{ color: 'var(--theme-muted)' }} title={t}>
                  <Icon size={14} />
                </button>
              ))}
              <span className="flex-1" />
              {exportedTo && <span className="text-[10.5px] truncate max-w-[260px]" style={{ color: 'var(--theme-success)' }} title={exportedTo}>Saved to {exportedTo}</span>}
              <button onClick={() => setPreview((v) => !v)} className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] hover:bg-white/5" style={{ color: preview ? 'var(--theme-primary)' : 'var(--theme-muted)' }} title={preview ? 'Back to editing' : 'Preview formatted document'}>
                {preview ? <Pencil size={12} /> : <Eye size={12} />} {preview ? 'Markdown' : 'Read'}
              </button>
            </div>

            {preview ? (
              <div className="studio-paper flex-1 overflow-y-auto">
                <MarkdownText text={content || '*Nothing to preview yet.*'} />
              </div>
            ) : (
              <textarea ref={editorRef} value={content} aria-label="Document content" disabled={loadingDraft || saving} onChange={e=>editDocument(title,e.target.value)} placeholder="Start writing… (Markdown supported — use the toolbar above)" className="studio-paper studio-markdown flex-1 min-h-0 min-w-0 outline-none resize-none" style={{ color: 'var(--theme-text)' }} />
            )}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-[12.5px] opacity-50" style={{ color: 'var(--theme-muted)' }}>Create or select a document to start.</div>
        )}
      </div>

      {/* right: docked assistant */}
      <WorkspaceAssistant onNewSession={onNewSession} hint={activeId ? "Selected document" : "Document workspace"} />
    </div>
  )
}
