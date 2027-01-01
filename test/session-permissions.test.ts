import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname, parse } from 'node:path'
import { requiresSessionApproval, canTrustWorkspace, canTrustSession, canUseSessionPermission } from '../electron/core/sessionPermissions'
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
  it('uses browser-scoped trust with no project directory, never trusting form writes or shell',()=>{
    expect(canTrustSession('browser',homedir())).toBe(true)
    const approval=(name:string,args:Record<string,unknown>,mode:'ask'|'trusted'='trusted')=>requiresSessionApproval(mode,name,args,cwd,false,true)
    for(const [name,args] of [['browser_navigate',{url:'https://example.test/'}],['browser_scroll',{direction:'down'}],['browser_tabs',{operation:'open'}],['browser_tabs',{operation:'switch',targetId:'tab_a'}],['browser_bookmarks',{operation:'save'}]] as const){expect(approval(name,args)).toBe(false);expect(approval(name,args,'ask')).toBe(true)}
    for(const [name,args] of [['browser_navigate',{url:'file:///test'}],['browser_click',{}],['browser_type',{submit:true}],['browser_select',{}],['browser_tabs',{operation:'close'}],['browser_bookmarks',{operation:'remove'}],['browser_history',{operation:'reload'}],['write_file',{path:'new.txt',content:'hi'}],['run_command',{command:'pwd'}]] as const)expect(approval(name,args)).toBe(true)
    expect(approval('browser_tabs',{operation:'list'},'ask')).toBe(false)
    expect(approval('browser_bookmarks',{operation:'list'},'ask')).toBe(false)
    expect(approval('browser_inspect',{},'ask')).toBe(false)
    expect(requiresSessionApproval('trusted','browser_tabs',{operation:'open'},cwd)).toBe(true)
  })
  it('enables interactive browser actions only under an explicit browser-auto grant',()=>{
    expect(canUseSessionPermission('browser-auto','browser',homedir())).toBe(true)
    for(const mode of ['code','chat','creator'])expect(canUseSessionPermission('browser-auto',mode,cwd)).toBe(false)
    expect(canUseSessionPermission('browser-auto','browser',cwd,true)).toBe(false)
    const actions: [string,Record<string,unknown>][]=[
      ['browser_click',{selector:'#search'}],['browser_click',{text:'Next'}],
      ['browser_type',{selector:'#q',text:'fixture',submit:true}],
      ['browser_select',{selector:'#choice',value:'b'}],
      ['browser_tabs',{operation:'close',targetId:'tab_fixture'}],
      ['browser_history',{operation:'back'}],['browser_history',{operation:'reload'}],
    ]
    for(const [name,args] of actions){
      expect(requiresSessionApproval('browser-auto',name,args,cwd,false,true)).toBe(false)
      expect(requiresSessionApproval('trusted',name,args,cwd,false,true)).toBe(true)
      expect(requiresSessionApproval('ask',name,args,cwd,false,true)).toBe(true)
      expect(requiresSessionApproval('browser-auto',name,args,cwd,false,false)).toBe(true)
    }
    for(const [name,args] of [['browser_navigate',{url:'file:///secret'}],['browser_click',{}],['browser_type',{selector:'#q',text:123}],['browser_bookmarks',{operation:'remove',targetId:'pin_fixture'}],['run_command',{command:'echo fixture'}],['email_send',{}],['calendar_add',{}],['web_fetch',{url:'https://example.test',method:'POST'}]] as [string,Record<string,unknown>][])expect(requiresSessionApproval('browser-auto',name,args,cwd,false,true)).toBe(true)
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
