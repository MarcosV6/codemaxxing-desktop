import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { ImageAttachment } from '../types'

export interface ComposerPayload { text: string; images: ImageAttachment[] }
export interface ComposerSnapshot extends ComposerPayload {
  pending?: { id: string; payload: ComposerPayload }
  error?: string
}
type RecordValue = ComposerSnapshot | { title: string; content: string; baseUpdatedAt: number }

const DB_NAME = 'codemaxxing-local-drafts'
const STORE = 'drafts'
let dbPromise: Promise<IDBDatabase> | undefined
function database() {
  if (!dbPromise) dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('Local draft storage is unavailable')); return }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local drafts'))
  })
  return dbPromise
}

type Entry = { value: RecordValue | undefined; loaded: boolean; revision: number; issue?: string; ingesting?: number }
const entries = new Map<string, Entry>()
const listeners = new Map<string, Set<() => void>>()
const writes = new Map<string, Promise<void>>()
const EMPTY: Entry = { value: undefined, loaded: false, revision: 0 }
const deletedComposers = new Set<string>()
const emptyComposer: ComposerSnapshot = { text: '', images: [] }
const emit = (key: string) => listeners.get(key)?.forEach(l => l())
const entry = (key: string) => entries.get(key) ?? EMPTY

export async function readDraft<T extends RecordValue>(key: string): Promise<T | undefined> {
  const existing = entry(key)
  if (existing.loaded) return existing.value as T | undefined
  try {
    const db = await database()
    const value = await new Promise<RecordValue | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result as RecordValue | undefined)
      request.onerror = () => reject(request.error)
    })
    // A user edit/clear may have happened during hydration. Never replace it.
    if (!entry(key).loaded) { entries.set(key, { value, loaded: true, revision: 0 }); emit(key) }
  } catch {
    if (!entry(key).loaded) { entries.set(key, { ...EMPTY, loaded: true, issue: 'Draft storage unavailable. Changes will last only while this app is open.' }); emit(key) }
  }
  return entry(key).value as T | undefined
}

export function writeDraft<T extends RecordValue>(key: string, value: T | undefined) {
  const prev = entry(key)
  const revision = prev.revision + 1
  entries.set(key, { value, loaded: true, revision, issue: prev.issue, ingesting: prev.ingesting })
  emit(key)
  // Serialize per-key writes; older commits can never overtake newer edits.
  const persist = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    // Superseded pending writes don't need to serialize large images again.
    if (entry(key).revision !== revision) return
    try {
      const db = await database()
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite')
        const store = transaction.objectStore(STORE)
        if (value === undefined) store.delete(key)
        else store.put(value, key)
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      const current = entry(key)
      if (current.revision === revision && current.issue) { entries.set(key, { ...current, issue: undefined }); emit(key) }
    } catch {
      const current = entry(key)
      if (current.revision === revision) { entries.set(key, { ...current, issue: 'Could not save this draft locally. Keep the app open or copy your text before leaving.' }); emit(key) }
    }
  })
  writes.set(key, persist)
  void persist.finally(() => { if (writes.get(key) === persist) writes.delete(key) })
  return persist
}

export function composerKey(sessionId: string) { return 'composer:' + sessionId }
export function currentComposer(sessionId: string): ComposerSnapshot { return (entry(composerKey(sessionId)).value as ComposerSnapshot | undefined) ?? emptyComposer }
export function changeComposer(sessionId: string, update: (draft: ComposerSnapshot) => ComposerSnapshot) {
  if (!sessionId || deletedComposers.has(sessionId)) return
  void writeDraft(composerKey(sessionId), update(currentComposer(sessionId)))
}
export function beginComposerIngest(sessionId: string) {
  const key = composerKey(sessionId)
  const update = (delta:number) => { const current=entry(key); entries.set(key,{...current,ingesting:Math.max(0,(current.ingesting??0)+delta)});emit(key) }
  update(1); let finished=false
  return ()=>{if(!finished){finished=true;update(-1)}}
}
export function composerIngesting(sessionId: string) { return (entry(composerKey(sessionId)).ingesting??0)>0 }
export function removeComposer(sessionId: string) { deletedComposers.add(sessionId); return writeDraft(composerKey(sessionId), undefined) }
export function useComposer(sessionId: string) {
  const key = composerKey(sessionId)
  const subscribe = useCallback((listener: () => void) => {
    let set = listeners.get(key); if (!set) { set = new Set(); listeners.set(key, set) }
    set.add(listener); return () => { set!.delete(listener); if (!set!.size) listeners.delete(key) }
  }, [key])
  const getSnapshot = useCallback(() => entry(key), [key])
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => { if (sessionId) void readDraft(key) }, [sessionId, key])
  return { draft: (state.value as ComposerSnapshot | undefined) ?? emptyComposer, ready: state.loaded, issue: state.issue, ingesting: !!state.ingesting }
}

export function useDraftIssue(key: string) {
  const subscribe = useCallback((listener: () => void) => {
    let set = listeners.get(key); if (!set) { set = new Set(); listeners.set(key, set) }
    set.add(listener); return () => { set!.delete(listener); if (!set!.size) listeners.delete(key) }
  }, [key])
  const getSnapshot = useCallback(() => entry(key), [key])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).issue
}
