import type { CSSProperties } from 'react'
import { useSyncExternalStore } from 'react'
import { Atom, Bot, Code2, Compass, Film, Gamepad2, Globe2, GraduationCap, HeartPulse, Lightbulb, MoonStar, PenLine, Sparkles, Terminal, type LucideIcon } from 'lucide-react'

export const assistantColors = ['#85d9c0', '#b4a4fc', '#e3b878', '#7fa9ef', '#ec9cac', '#96c58f'] as const
export const assistantColorNames = ['Mint', 'Iris', 'Gold', 'Sky', 'Rose', 'Sage'] as const

// Stable IDs rather than icon component names keep old saved profiles safe.
export const assistantLogos = [
  { id: 'initials', label: 'Initials', Icon: null },
  { id: 'sparkles', label: 'Sparkles', Icon: Sparkles },
  { id: 'robot', label: 'Robot', Icon: Bot },
  { id: 'code', label: 'Code', Icon: Code2 },
  { id: 'terminal', label: 'Terminal', Icon: Terminal },
  { id: 'film', label: 'Film', Icon: Film },
  { id: 'globe', label: 'Globe', Icon: Globe2 },
  { id: 'compass', label: 'Compass', Icon: Compass },
  { id: 'moon', label: 'Moon', Icon: MoonStar },
  { id: 'atom', label: 'Science', Icon: Atom },
  { id: 'lightbulb', label: 'Ideas', Icon: Lightbulb },
  { id: 'pen', label: 'Writing', Icon: PenLine },
  { id: 'study', label: 'Learning', Icon: GraduationCap },
  { id: 'fitness', label: 'Fitness', Icon: HeartPulse },
  { id: 'gamepad', label: 'Gaming', Icon: Gamepad2 },
] as const satisfies readonly { id: string; label: string; Icon: LucideIcon | null }[]

export type AssistantLogoId = typeof assistantLogos[number]['id']
export type ProfilePreference = { pinned?: boolean; color?: number; icon?: AssistantLogoId }
export type ProfilePreferences = Record<string, ProfilePreference>

const profilePreferenceKey = 'cmx-studio-assistant-presentation-v1'
const preferenceEvent = 'cmx-assistant-identity'

export function parseAssistantPreferences(value: string): ProfilePreferences {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const entries = Object.entries(parsed).flatMap(([id, raw]) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
      const pref = raw as Record<string, unknown>
      const result: ProfilePreference = {}
      if (typeof pref.pinned === 'boolean') result.pinned = pref.pinned
      if (typeof pref.color === 'number' && Number.isInteger(pref.color) && assistantColors[pref.color]) result.color = pref.color
      if (typeof pref.icon === 'string' && assistantLogos.some(logo => logo.id === pref.icon)) result.icon = pref.icon as AssistantLogoId
      return [[id, result] as const]
    })
    return Object.fromEntries(entries)
  } catch { return {} }
}

function getSnapshot() {
  try { return localStorage.getItem(profilePreferenceKey) || '{}' } catch { return '{}' }
}
function subscribe(listener: () => void) {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === profilePreferenceKey || event.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(preferenceEvent, listener)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(preferenceEvent, listener)
  }
}
export function readAssistantPreferences() { return parseAssistantPreferences(getSnapshot()) }
export function writeAssistantPreferences(next: ProfilePreferences) {
  try {
    localStorage.setItem(profilePreferenceKey, JSON.stringify(next))
    window.dispatchEvent(new Event(preferenceEvent))
  } catch { /* visual editing still works in the current pane */ }
}
export function useAssistantPreferences():ProfilePreferences {
  const stored=useSyncExternalStore(subscribe,getSnapshot,()=>'{}')
  return parseAssistantPreferences(stored)
}
export function useAssistantPresentation(id?: string | null): ProfilePreference {
  // The serialized storage snapshot is a primitive and stable between writes.
  const stored = useSyncExternalStore(subscribe, getSnapshot, () => '{}')
  return id ? parseAssistantPreferences(stored)[id] || {} : {}
}
export const assistantIsPinned=(pref?:ProfilePreference)=>pref?.pinned!==false
export function assistantColor(pick: number | undefined, id: string): string {
  if (typeof pick === 'number' && assistantColors[pick]) return assistantColors[pick]
  return assistantColors[[...id].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%assistantColors.length]
}
export function assistantInitials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(w=>[...w][0]?.toUpperCase()||'').join('')||'AI'
}
export function assistantMarkStyle(id: string, color?: number): CSSProperties {
  const tint = assistantColor(color, id)
  return {
    color: `color-mix(in srgb, ${tint} 65%, var(--theme-text))`,
    backgroundColor: `color-mix(in srgb, ${tint} 14%, var(--theme-bg))`,
    border: `1px solid color-mix(in srgb, ${tint} 32%, transparent)`,
  }
}
