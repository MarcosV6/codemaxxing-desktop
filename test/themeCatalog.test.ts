import { describe, it, expect } from 'vitest'
import { FEATURED_THEME_KEYS, partitionThemes } from '../src/utils/themeCatalog'
import type { Theme } from '../src/types'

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
