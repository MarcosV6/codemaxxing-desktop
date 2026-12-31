import { describe, expect, it, vi } from 'vitest'
import { browserHttpUrl, BROWSER_TOOL_NAMES } from '../src/types/browserControl'
import { executeTool, FILE_TOOLS, TaskTracker } from '../electron/core/tools'

describe('browser tool bridge contracts',()=>{
  it('advertises all supported control tools, never an arbitrary script tool',()=>{
    const offered=FILE_TOOLS.map(t=>t.function.name)
    for(const name of BROWSER_TOOL_NAMES)expect(offered).toContain(name)
    expect(offered).not.toContain('browser_exec')
  })
  it('validates operation, ID and selector before reaching the renderer',async()=>{
    const browserCommand=vi.fn().mockResolvedValue({ok:true,text:'fixture'})
    const ctx={cwd:'.',taskTracker:new TaskTracker(),browserCommand}
    expect(await executeTool('browser_tabs',{operation:'close'},ctx)).toContain('Error')
    expect(await executeTool('browser_tabs',{operation:'other'},ctx)).toContain('Error')
    expect(await executeTool('browser_bookmarks',{operation:'remove'},ctx)).toContain('Error')
    expect(await executeTool('browser_select',{selector:'select'},ctx)).toContain('Error')
    for(const url of ['file:///tmp/a','javascript:alert(1)','https://user:pass@example.test/'])expect(await executeTool('browser_navigate',{url},ctx)).toContain('Error')
    expect(browserCommand).not.toHaveBeenCalled()
    expect(await executeTool('browser_bookmarks',{operation:'save'},ctx)).toBe('fixture')
    expect(browserCommand).toHaveBeenLastCalledWith(expect.objectContaining({action:'bookmarks',operation:'save'}))
    expect(await executeTool('browser_tabs',{operation:'switch',targetId:'tab_fixture'},ctx)).toBe('fixture')
    expect(browserCommand).toHaveBeenLastCalledWith(expect.objectContaining({action:'tabs',operation:'switch',targetId:'tab_fixture'}))
    expect(await executeTool('browser_inspect',{},ctx)).toBe('fixture')
    expect(browserCommand).toHaveBeenLastCalledWith(expect.objectContaining({action:'inspect'}))
    expect(browserHttpUrl('https://example.test')).toBe('https://example.test/')
  })
})
