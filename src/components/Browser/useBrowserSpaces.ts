import { browserHttpUrl, type BrowserResult } from '../../types/browserControl'
import { useCallback, useRef, useState } from 'react'

/** A saved site — a pinned favorite or an entry inside a folder. */
export interface BrowserSite { id: string; title: string; url: string }
/** A named, collapsible group of saved sites. */
export interface BrowserFolder { id: string; name: string; sites: BrowserSite[]; collapsed?: boolean }
export interface BrowserSpaces { pins: BrowserSite[]; folders: BrowserFolder[] }

const KEY = 'browser-spaces-v1'
const uid = () => Math.random().toString(36).slice(2, 9)

/** New users start with a CLEAN browser — no canned pins or folders. The
 *  start page invites them to add their own shortcuts. */
function defaults(): BrowserSpaces {
  return { pins: [], folders: [] }
}

function load(): BrowserSpaces {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return defaults()
    const p = JSON.parse(raw)
    return {
      pins: Array.isArray(p?.pins) ? p.pins : [],
      folders: Array.isArray(p?.folders) ? p.folders : [],
    }
  } catch {
    return defaults()
  }
}

/**
 * Pinned sites + folders for the saved-sites panel / new-tab page. Persisted to
 * localStorage. Call once (in BrowserMode) and pass the state + actions down —
 * a second hook instance would not stay live-synced with the first.
 */
export function useBrowserSpaces() {
  const [spaces, setSpaces] = useState<BrowserSpaces>(load)
  const current = useRef(spaces)
  const mutate = useCallback((fn:(state:BrowserSpaces)=>BrowserSpaces) => {
    const next=fn(current.current)
    // Persist before reporting success; leave the current UI intact if storage fails.
    try { localStorage.setItem(KEY,JSON.stringify(next)) } catch { return false }
    current.current=next
    setSpaces(next)
    return true
  },[])

  const pinSite = useCallback((site: { title: string; url: string }) => mutate((s) => {
    if (!site.url || s.pins.some((p) => p.url === site.url)) return s
    return { ...s, pins: [...s.pins, { id: uid(), title: site.title || site.url, url: site.url }] }
  }), [mutate])

  const unpin = useCallback((id: string) => mutate((s) => ({ ...s, pins: s.pins.filter((p) => p.id !== id) })), [mutate])

  const addFolder = useCallback((name: string) => mutate((s) => (
    name.trim() ? { ...s, folders: [...s.folders, { id: uid(), name: name.trim(), sites: [] }] } : s
  )), [mutate])

  const removeFolder = useCallback((id: string) => mutate((s) => ({ ...s, folders: s.folders.filter((f) => f.id !== id) })), [mutate])

  const toggleFolder = useCallback((id: string) => mutate((s) => ({
    ...s,
    folders: s.folders.map((f) => (f.id === id ? { ...f, collapsed: !f.collapsed } : f)),
  })), [mutate])

  const addSiteToFolder = useCallback((folderId: string, site: { title: string; url: string }) => mutate((s) => ({
    ...s,
    folders: s.folders.map((f) => {
      if (f.id !== folderId) return f
      if (!site.url || f.sites.some((x) => x.url === site.url)) return f
      return { ...f, sites: [...f.sites, { id: uid(), title: site.title || site.url, url: site.url }], collapsed: false }
    }),
  })), [mutate])

  const removeSiteFromFolder = useCallback((folderId: string, siteId: string) => mutate((s) => ({
    ...s,
    folders: s.folders.map((f) => (f.id === folderId ? { ...f, sites: f.sites.filter((x) => x.id !== siteId) } : f)),
  })), [mutate])

  const agentBookmarks = useCallback((operation:string|undefined, targetId:string|undefined, tab:{url:string;title?:string}):BrowserResult=>{
    const s=current.current
    if(operation==='list')return {ok:true,text:JSON.stringify({pins:s.pins,folders:s.folders}).slice(0,16000)}
    if(operation==='save'){
      const url=browserHttpUrl(tab.url)
      if(!url)return {ok:false,error:'Open a normal HTTP(S) page before saving it.'}
      if(s.pins.some(pin=>pin.url===url))return {ok:true,text:'Already saved to Pinned shortcuts.'}
      if(!pinSite({url,title:(tab.title||url).slice(0,200)}))return {ok:false,error:'Could not persist the favorite.'}
      return {ok:true,text:'Saved to Pinned shortcuts: '+(tab.title||url)}
    }
    if(operation==='remove'){
      if(!targetId||!s.pins.some(pin=>pin.id===targetId))return {ok:false,error:'No pinned favorite matches that ID.'}
      return unpin(targetId)?{ok:true,text:'Removed the pinned favorite.'}:{ok:false,error:'Could not persist the removal.'}
    }
    return {ok:false,error:'Unknown bookmark operation.'}
  },[pinSite,unpin])
  return { spaces, pinSite, unpin, addFolder, removeFolder, toggleFolder, addSiteToFolder, removeSiteFromFolder, agentBookmarks }
}
