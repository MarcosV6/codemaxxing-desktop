import type { Theme } from '../types'

/** Intentional first-run collection. Existing theme IDs remain selectable:
 * legacy is a presentation category, not a migration or deletion. */
export const FEATURED_THEME_KEYS = [
  'codemaxxing', 'light', 'paper', 'high-contrast-light', 'ember',
  'rose-pine', 'tokyo-night', 'tui', 'cyberpunk-neon',
] as const

export function partitionThemes(themes: Theme[]): { featured: Theme[]; legacy: Theme[] } {
  const featured = FEATURED_THEME_KEYS.flatMap(key => {
    const match = themes.find(theme => theme.key === key)
    return match ? [match] : []
  })
  const set = new Set<string>(FEATURED_THEME_KEYS)
  return { featured, legacy: themes.filter(theme => !set.has(theme.key ?? '')) }
}
