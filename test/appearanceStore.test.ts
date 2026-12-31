import { describe, expect, it } from 'vitest'
import { normalizeAppearance, resolveBackdrop } from '../src/store/appearanceStore'

describe('launcher appearance', () => {
  it('defaults to theme-matched static artwork and ignores invalid saved settings', () => {
    expect(normalizeAppearance(undefined)).toEqual({backdrop:'auto',motion:false})
    expect(normalizeAppearance({backdrop:'bogus',motion:'true'})).toEqual({backdrop:'auto',motion:false})
    expect(normalizeAppearance({backdrop:'grid',motion:true})).toEqual({backdrop:'grid',motion:true})
  })
  it('chooses appropriate theme-matched launch art, never removing existing themes', () => {
    expect(resolveBackdrop('auto','codemaxxing')).toBe('signal')
    expect(resolveBackdrop('auto','rune')).toBe('signal')
    expect(resolveBackdrop('auto','sapphire')).toBe('signal')
    expect(resolveBackdrop('auto','light')).toBe('daybreak')
    expect(resolveBackdrop('auto','paper')).toBe('vellum')
    expect(resolveBackdrop('signal','paper')).toBe('signal')
    expect(resolveBackdrop('minimal','light')).toBe('minimal')
    expect(normalizeAppearance({backdrop:'daybreak'}).backdrop).toBe('auto')
    expect(resolveBackdrop('auto','high-contrast-light')).toBe('minimal')
    expect(resolveBackdrop('auto','mono')).toBe('minimal')
    expect(resolveBackdrop('auto','tui')).toBe('terminal')
    expect(resolveBackdrop('auto','cyberpunk-neon')).toBe('grid')
    expect(resolveBackdrop('auto','ember')).toBe('aurora')
    expect(resolveBackdrop('minimal','codemaxxing')).toBe('minimal')
  })
})
