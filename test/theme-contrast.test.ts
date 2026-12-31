import {describe,expect,it} from 'vitest'
import { BUILTIN_THEMES } from '../src/utils/builtinThemes'
import { FEATURED_THEME_KEYS } from '../src/utils/themeCatalog'
import { accentForeground,contrastRatio,mixHex,readableForeground } from '../src/utils/themeContrast'
describe('studio accessible semantic contrast',()=>{
 it('maintains readability on main, subtle and raised surfaces across the curated themes',()=>{
  const themes=BUILTIN_THEMES.filter(t=>FEATURED_THEME_KEYS.some(k=>k===t.key))
  expect(themes).toHaveLength(11)
  for(const t of themes){
   const v=t.colors,bg=v.bg!,raised=v.bgRaised??mixHex(bg,t.isLight?'#000000':'#ffffff',t.isLight ? .03 : .08)
   for(const color of [v.muted,v.error,v.warning,v.success]) {
    const backgrounds=[bg,raised,v.bgSubtle??bg]
    const fg=readableForeground(color,backgrounds)
    for(const b of backgrounds)expect(contrastRatio(fg,b)).toBeGreaterThanOrEqual(4.5)
   }
   expect(contrastRatio(accentForeground(v.primary,t.isLight?'#ffffff':'#10161a'),v.primary)).toBeGreaterThanOrEqual(4.5)
  }
 })
})
