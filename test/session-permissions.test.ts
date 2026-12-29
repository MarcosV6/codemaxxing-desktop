import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname, parse } from 'node:path'
import { requiresSessionApproval, canTrustWorkspace } from '../electron/core/sessionPermissions'
let cwd: string
beforeEach(()=>{cwd=mkdtempSync(join(tmpdir(),'cm-perms-'));writeFileSync(join(cwd,'existing.txt'),'head\nhello\nfooter')})
afterEach(()=>rmSync(cwd,{recursive:true,force:true}))
describe('session-scoped permission policy',()=>{
  it('asks by default but allows ordinary reads',()=>{
    expect(requiresSessionApproval('ask','read_file',{path:'existing.txt'},cwd)).toBe(false)
    expect(requiresSessionApproval('ask','write_file',{path:'new.txt',content:'hi'},cwd)).toBe(true)
  })
  it('allows routine creations and focused edits when explicitly trusted',()=>{
    expect(requiresSessionApproval('trusted','write_file',{path:'new.txt',content:'hi'},cwd)).toBe(false)
    expect(requiresSessionApproval('trusted','edit_file',{path:'existing.txt',oldText:'hello',newText:'world'},cwd)).toBe(false)
  })
  it('keeps external and dangerous actions gated',()=>{
    for(const name of ['run_command','run_background_command','kill_bash','git_commit','email_send','calendar_add','browser_click','browser_type','document_write','mcp_unknown','forget','notebook_edit']) expect(requiresSessionApproval('trusted',name,{},cwd)).toBe(true)
    for(const path of ['../outside.txt','.git/config','existing.txt','.env','secrets/file']) expect(requiresSessionApproval('trusted','write_file',{path,content:'hi'},cwd)).toBe(true)
    expect(requiresSessionApproval('trusted','edit_file',{path:'existing.txt',oldText:'hello',newText:''},cwd)).toBe(true)
    expect(requiresSessionApproval('trusted','edit_file',{path:'existing.txt',oldText:'hello',newText:'bye',replaceAll:true},cwd)).toBe(true)
  })
  it('requires approval for non-read HTTP requests even in trusted mode',()=>{
    expect(requiresSessionApproval('ask','web_fetch',{url:'https://example.com'},cwd)).toBe(false)
    expect(requiresSessionApproval('trusted','web_fetch',{url:'https://example.com',method:'POST'},cwd)).toBe(true)
    expect(requiresSessionApproval('trusted','web_fetch',{url:'https://example.com',headers:{Authorization:'test'}},cwd)).toBe(true)
  })
  it('rejects home folder and linked workspace paths',()=>{
    expect(canTrustWorkspace(homedir())).toBe(false)
    expect(canTrustWorkspace(dirname(homedir()))).toBe(false)
    expect(canTrustWorkspace(parse(homedir()).root)).toBe(false)
    mkdirSync(join(cwd,'target'))
    symlinkSync(join(cwd,'target'),join(cwd,'link'),'junction')
    expect(requiresSessionApproval('trusted','write_file',{path:'link/create.txt',content:'hi'},cwd)).toBe(true)
  })
})
