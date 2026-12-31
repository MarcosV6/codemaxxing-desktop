import { describe, it, expect } from 'vitest'
import { FEATURED_THEME_KEYS, partitionThemes } from '../src/utils/themeCatalog'
import type { Theme } from '../src/types'
import { BUILTIN_THEMES } from '../src/utils/builtinThemes'

describe('theme curation', () => {
  const themes = [...FEATURED_THEME_KEYS, 'hot-dog', 'acid', 'nord', 'future-theme'].map(key => ({ key, name: key } as Theme))
  it('preserves the curated order and no legacy key is lost', () => {
    const {featured,legacy} = partitionThemes([...themes].reverse())
    expect(featured.map(t=>t.key)).toEqual([...FEATURED_THEME_KEYS])
    expect(legacy.map(t=>t.key)).toEqual(['future-theme','nord','acid','hot-dog'])
    expect(new Set([...featured,...legacy].map(t=>t.key)).size).toBe(themes.length)
  })
  it('keeps the accessible high-contrast theme in the default collection', () => {
    expect(FEATURED_THEME_KEYS).toContain('high-contrast-light')
    expect(partitionThemes([])).toEqual({featured:[],legacy:[]})
  })
})

describe('built-in theme compatibility and Rune', () => {
  it('offers exactly eleven curated themes while retaining all fourteen retired IDs', () => {
    const { featured, legacy } = partitionThemes(BUILTIN_THEMES)
    expect(featured.map(theme => theme.key)).toEqual([...FEATURED_THEME_KEYS])
    expect(featured).toHaveLength(11)
    expect(legacy.map(theme => theme.key)).toEqual([
      'github-light', 'solarized-light', 'dracula', 'gruvbox', 'nord',
      'mono', 'solarized', 'hacker', 'catppuccin', 'one-dark',
      'synthwave', 'blood-moon', 'hot-dog', 'acid',
    ])
    expect(new Set(BUILTIN_THEMES.map(theme => theme.key)).size).toBe(25)
    expect(BUILTIN_THEMES.find(theme => theme.key === 'hot-dog')?.name).toBe('Hot Dog')
  })

  it.each(['rune','sapphire'])('keeps %s text and accents readable on dark workspace surfaces', (key) => {
    const rune = BUILTIN_THEMES.find(theme => theme.key === key)!
    expect(rune.name.toLowerCase()).toBe(key)
    expect(rune.isLight).toBeFalsy()
    expect(rune.tui).toBeFalsy()
    const c = rune.colors
    function luminance(hex: string): number {
      const [r, g, b] = (hex.match(/[\da-f]{2}/gi) ?? []).map(channel => {
        const s = parseInt(channel, 16) / 255
        return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4
      })
      return .2126 * r + .7152 * g + .0722 * b
    }
    function contrast(a: string, b: string): number {
      const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
      return (hi + .05) / (lo + .05)
    }
    for (const surface of [c.bg!, c.bgSubtle!, c.bgRaised!, c.bubble!]) {
      for (const ink of [c.text, c.muted, c.primary, c.secondary, c.tool, c.toolResult, c.warning, c.error, c.success, c.userInput, c.response]) {
        expect(contrast(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(contrast(c.primary, '#101518')).toBeGreaterThanOrEqual(4.5)
  })
})
