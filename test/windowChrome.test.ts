import { describe, it, expect } from 'vitest'
import { getCaptionStyle, captionContrast, validCaptionStyle, captionReserve } from '../src/utils/windowChrome'
import { BUILTIN_THEMES } from '../src/utils/builtinThemes'

describe('Windows integrated title bar', () => {
  it('matches the workspace header and provides legible native symbols on every palette', () => {
    for (const theme of BUILTIN_THEMES) {
      const style = getCaptionStyle(theme.key, theme.colors.bg, theme.colors.text, false)
      expect(validCaptionStyle(style)).toBe(true)
      expect(captionContrast(style.color, style.symbolColor)).toBeGreaterThanOrEqual(4.5)
      expect(style.height).toBe(52)
      expect(style.color).toBe(theme.key==='codemaxxing' ? '#151d22' : theme.colors.bg?.toLowerCase())
    }
    expect(getCaptionStyle('rune','#191724','#e9e0fb',true).height).toBe(32)
    for(const theme of BUILTIN_THEMES) {
      const browser=getCaptionStyle(theme.key,theme.colors.bgSubtle,theme.colors.text,false,true)
      expect(browser.height).toBe(40)
      expect(browser.color).toBe(theme.colors.bgSubtle?.toLowerCase())
      expect(validCaptionStyle(browser)).toBe(true)
      expect(captionContrast(browser.color,browser.symbolColor)).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('rejects unsafe or invalid renderer IPC inputs', () => {
    expect(validCaptionStyle({color:'transparent',symbolColor:'#ffffff',height:52})).toBe(false)
    expect(validCaptionStyle({color:'#ffffff',symbolColor:'#000000',height:999})).toBe(false)
    expect(validCaptionStyle(null)).toBe(false)
  })
  it('uses native geometry for DPI-aware right padding', () => {
    expect(captionReserve(1200,{x:0,width:1052})).toBe(148)
    expect(captionReserve(900,{x:0,width:762})).toBe(138)
    expect(captionReserve(900)).toBe(150)
  })
})
