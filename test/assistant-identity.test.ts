import { describe, expect, it } from 'vitest'
import { assistantColor, assistantColors, assistantIsPinned, assistantInitials, assistantLogos, parseAssistantPreferences } from '../src/utils/assistantIdentity'

describe('assistant logo preferences', () => {
  it('preserves existing colors and pins and reads newly saved logos by stable assistant id', () => {
    const legacy = { assistant1: { pinned: true, color: 4 }, assistant2: { color: 1, icon: 'moon' } }
    const parsed = parseAssistantPreferences(JSON.stringify(legacy))
    expect(parsed).toEqual(legacy)
    expect(assistantColor(parsed.assistant1.color, 'assistant1')).toBe(assistantColors[4])
    expect(assistantLogos.find(logo => logo.id === parsed.assistant2.icon)?.Icon).toBeTruthy()
  })
  it('surfaces new or legacy assistants by default and respects explicit unpin',()=>{expect(assistantIsPinned()).toBe(true);expect(assistantIsPinned({color:1})).toBe(true);expect(assistantIsPinned({pinned:false})).toBe(false)})
  it('falls back cleanly if storage is missing or corrupted; IDs are unique', () => {
    for (const bad of ['','garbage','[]','null','true']) expect(parseAssistantPreferences(bad)).toEqual({})
    expect(parseAssistantPreferences('{"bad":{"color":90,"icon":"missing","pinned":"yes"},"ok":{"icon":"initials"}}')).toEqual({bad:{},ok:{icon:'initials'}})
    expect(assistantColor(undefined,'assistant1')).toEqual(assistantColor(99,'assistant1'))
    expect(assistantInitials('  Rune  Prime ')).toBe('RP')
    expect(assistantInitials('')).toBe('AI')
    expect(new Set(assistantLogos.map(x=>x.id)).size).toBe(assistantLogos.length)
  })
})
