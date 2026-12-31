import { create } from 'zustand'

export const BACKDROP_OPTIONS = ['auto', 'signal', 'aurora', 'grid', 'terminal', 'minimal'] as const
export type BackdropChoice = typeof BACKDROP_OPTIONS[number]
export type BackdropStyle = Exclude<BackdropChoice, 'auto'> | 'daybreak' | 'vellum'
export type LauncherAppearance = { backdrop: BackdropChoice; motion: boolean }
const STORAGE = 'cmx-launcher-appearance-v1'

export function normalizeAppearance(value: unknown): LauncherAppearance {
  const raw = value && typeof value === 'object' ? value as Partial<LauncherAppearance> : {}
  return { backdrop: BACKDROP_OPTIONS.includes(raw.backdrop as BackdropChoice) ? raw.backdrop! : 'auto', motion: raw.motion === true }
}

export function resolveBackdrop(choice: BackdropChoice, theme: string | undefined): BackdropStyle {
  if (choice !== 'auto') return choice
  switch (theme) {
    case 'mono': case 'high-contrast-light': return 'minimal'
    case 'cyberpunk-neon': case 'synthwave': return 'grid'
    case 'hacker': case 'tui': return 'terminal'
    case 'light': return 'daybreak'
    case 'paper': return 'vellum'
    case 'codemaxxing': case 'rune': case 'sapphire': case undefined: return 'signal'
    default: return 'aurora'
  }
}

function loadAppearance(): LauncherAppearance {
  try { return normalizeAppearance(JSON.parse(localStorage.getItem(STORAGE) || '{}')) }
  catch { return normalizeAppearance(null) }
}
function saveAppearance(value: LauncherAppearance) {
  try { localStorage.setItem(STORAGE, JSON.stringify(value)) } catch { /* optional device preference */ }
}

interface AppearanceStore extends LauncherAppearance {
  setBackdrop: (backdrop: BackdropChoice) => void
  setMotion: (motion: boolean) => void
}

export const useAppearanceStore = create<AppearanceStore>((set, get) => ({
  ...loadAppearance(),
  setBackdrop(backdrop) {
    const next = normalizeAppearance({ backdrop, motion: get().motion })
    saveAppearance(next); set(next)
  },
  setMotion(motion) {
    const next = normalizeAppearance({ backdrop: get().backdrop, motion })
    saveAppearance(next); set(next)
  },
}))
