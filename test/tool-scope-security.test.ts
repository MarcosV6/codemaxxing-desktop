import { beforeEach, afterEach, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, existsSync, linkSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { executeTool } from '../electron/core/tools'
import { requiresSessionApproval } from '../electron/core/sessionPermissions'
let root: string, cwd: string, outside: string
beforeEach(()=>{
 root=mkdtempSync(join(tmpdir(),'cm-scope-'));cwd=join(root,'project');outside=join(root,'outside')
 mkdirSync(cwd);mkdirSync(outside);writeFileSync(join(outside,'fixture.txt'),'OUTSIDE_SYNTHETIC');writeFileSync(join(outside,'fixture.svg'),'<svg/>');writeFileSync(join(cwd,'inside.txt'),'INSIDE_SYNTHETIC')
 symlinkSync(outside,join(cwd,'linked'),'junction')
})
afterEach(()=>rmSync(root,{recursive:true,force:true}))
it('stops recursive search/list and glob escapes, but reads legitimate in-project files',async()=>{
 const ctx={cwd} as any
 expect(await executeTool('search_files',{path:'.',pattern:'OUTSIDE_SYNTHETIC'},ctx)).not.toContain('OUTSIDE_SYNTHETIC')
 expect(await executeTool('list_files',{path:'.',recursive:true},ctx)).not.toContain('fixture.txt')
 expect(await executeTool('glob',{path:'.',pattern:'linked/**/*.txt'},ctx)).not.toContain('fixture.txt')
 expect(await executeTool('glob',{path:'..',pattern:'**/*.txt'},ctx)).toContain('escapes project root')
 expect(await executeTool('read_file',{path:'linked/fixture.txt'},ctx)).toContain('escapes project root')
 expect(await executeTool('read_file',{path:'inside.txt'},ctx)).toBe('INSIDE_SYNTHETIC')
})
it('rejects out-of-project absolute image paths and symlinked writes',async()=>{
 const ctx={cwd} as any
 expect(await executeTool('view_image',{path:join(outside,'fixture.svg')},ctx)).toContain('escapes project root')
 expect(await executeTool('view_image',{path:'linked/fixture.svg'},ctx)).toContain('escapes project root')
 expect(await executeTool('write_file',{path:'linked/new.txt',content:'fixture'},ctx)).toContain('escapes project root')
 expect(existsSync(join(outside,'new.txt'))).toBe(false)
 writeFileSync(join(cwd,'test.svg'),'<svg/>')
 expect(JSON.parse(await executeTool('view_image',{path:join(cwd,'test.svg')},ctx)).base64).toBe(Buffer.from('<svg/>').toString('base64'))
})
it('requires approval for nonordinary HTTP reads and unknown mutating actions',()=>{
 expect(requiresSessionApproval('ask','web_fetch',{url:'https://example.com',method:'POST'},cwd)).toBe(true)
 expect(requiresSessionApproval('trusted','web_fetch',{url:'https://example.com',headers:{a:'b'}},cwd)).toBe(true)
 expect(requiresSessionApproval('trusted','mcp_fixture',{},cwd)).toBe(true)
})

it('never treats a hardlinked existing file as a routine edit or writes through its outside inode', async()=>{
 const target=join(outside,'fixture.txt');writeFileSync(target,'head\nhello\nfooter')
 linkSync(target,join(cwd,'hardlink.txt'))
 const args={path:'hardlink.txt',oldText:'hello',newText:'world'}
 expect(requiresSessionApproval('trusted','edit_file',args,cwd)).toBe(true)
 expect(await executeTool('edit_file',args,{cwd} as any)).toContain('linked')
 expect(await executeTool('write_file',{path:'hardlink.txt',content:'changed'},{cwd} as any)).toContain('linked')
 expect(readFileSync(target,'utf8')).toBe('head\nhello\nfooter')
})
