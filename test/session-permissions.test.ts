import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync, linkSync, readFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname, parse } from 'node:path'
import { requiresSessionApproval, canTrustWorkspace, canTrustSession, canUseSessionPermission, decideSessionPermission } from '../electron/core/sessionPermissions'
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


describe('structured decisions from the capability registry',()=>{
  it('denies unknown and unavailable tools rather than making an overrideable approval prompt',()=>{
    expect(decideSessionPermission('trusted','unknown_action',{},cwd)).toMatchObject({decision:'deny',code:'unknown-tool'})
    expect(decideSessionPermission('trusted','read_file',{path:'existing.txt'},cwd,{registered:false})).toMatchObject({decision:'deny',code:'unknown-tool'})
    expect(decideSessionPermission('trusted','mcp_registered_tool',{},cwd,{registered:true})).toMatchObject({decision:'ask',code:'registered-extension'})
    expect(decideSessionPermission('trusted','schedule_list',{},cwd,{registered:true})).toMatchObject({decision:'allow',code:'read-only'})
    for(const name of ['schedule_create','schedule_pause','schedule_resume']) expect(decideSessionPermission('trusted',name,{},cwd,{registered:true})).toMatchObject({decision:'ask',code:'persistent-change'})
    expect(decideSessionPermission('trusted','schedule_list',{},cwd)).toMatchObject({decision:'deny',code:'unknown-tool'})
  })
  it('keeps a private connected-account run isolated even with a stale trusted grant',()=>{
    const context={privateWorkspace:true,registered:true}
    for(const name of ['schedule_list','schedule_create','run_command','browser_read','web_search','web_fetch','remember','write_file','mcp_fixture']) expect(decideSessionPermission('trusted',name,{},cwd,context)).toMatchObject({decision:'deny',code:'private-workspace'})
    expect(decideSessionPermission('trusted','calendar_list',{},cwd,context)).toMatchObject({decision:'allow',code:'read-only'})
    expect(decideSessionPermission('trusted','calendar_add',{},cwd,context)).toMatchObject({decision:'ask',code:'external-action'})
    expect(decideSessionPermission('trusted','read_file',{path:'existing.txt'},cwd,context)).toMatchObject({decision:'allow',code:'read-only'})
  })
  it('describes bounded ordinary writes and asks on protected files, large edits and bulk rewrites',()=>{
    const decide=(name:string,args:Record<string,unknown>)=>decideSessionPermission('trusted',name,args,cwd)
    expect(decide('write_file',{path:'src/new.ts',content:'export const value = 1'})).toMatchObject({decision:'allow',code:'trusted-workspace-edit'})
    expect(decide('write_file',{path:'src/auth/handler.ts',content:'export const value = 1'})).toMatchObject({decision:'allow',code:'trusted-workspace-edit'})
    for(const path of ['Credentials.json','private-key.txt','secrets/app.txt','server.pem','.env.local','auth.json','tokens.json']) expect(decide('write_file',{path,content:'fixture'})).toMatchObject({decision:'ask',code:'credential-related'})
    for(const path of ['scripts/run.ps1','build.sh','package.json','.github/workflows/build.yml','existing.txt']) expect(decide('write_file',{path,content:'fixture'})).toMatchObject({decision:'ask',code:'unsafe-edit'})
    expect(decide('write_file',{path:'large.txt',content:'x'.repeat(1_000_001)})).toMatchObject({decision:'ask',code:'unsafe-edit'})
    expect(decide('write_file',{path:'binary.txt',content:'a\0b'})).toMatchObject({decision:'ask',code:'unsafe-edit'})
    expect(decide('edit_file',{path:'existing.txt',oldText:'head\nhello\nfooter',newText:'rewritten'})).toMatchObject({decision:'ask',code:'unsafe-edit'})
    expect(decide('edit_file',{path:'existing.txt',oldText:'hello',newText:'',replaceAll:false})).toMatchObject({decision:'ask',code:'unsafe-edit'})
  })
  it('avoids a redundant permission prompt for the executor’s unique trailing-space-tolerant small edit',async()=>{
    const {executeTool}=await import('../electron/core/tools')
    writeFileSync(join(cwd,'existing.txt'),'before\nunique value  \nafter')
    const args={path:'existing.txt',oldText:'unique value',newText:'replacement'}
    // Force exact-match failure, then use the actual executor's whitespace fallback.
    args.oldText='unique value   '
    expect(decideSessionPermission('trusted','edit_file',args,cwd)).toMatchObject({decision:'allow',code:'trusted-workspace-edit'})
    expect(await executeTool('edit_file',args,{cwd} as any)).toContain('matched with trailing-whitespace tolerance')
    expect(readFileSync(join(cwd,'existing.txt'),'utf8')).toBe('before\nreplacement\nafter')
    writeFileSync(join(cwd,'existing.txt'),'before\nrepeat  \nrepeat \nafter')
    expect(decideSessionPermission('trusted','edit_file',{path:'existing.txt',oldText:'repeat   ',newText:'replacement'},cwd)).toMatchObject({decision:'ask',code:'unsafe-edit'})
  })
  it('rejects lexical and canonical escapes, and requires review for aliases of sensitive data',()=>{
    const outsideFile=join(dirname(cwd),'outside-protected-fixture.txt')
    for(const path of ['../outside.txt',outsideFile,'\u0000hidden','\\\\remote-share\\secret.txt']) expect(decideSessionPermission('trusted','write_file',{path,content:'fixture'},cwd)).toMatchObject({decision:'deny',code:'unsafe-path'})
    writeFileSync(join(cwd,'credentials.json'),'synthetic only')
    mkdirSync(join(cwd,'secrets'));writeFileSync(join(cwd,'secrets','fixture.txt'),'synthetic only')
    symlinkSync(join(cwd,'secrets'),join(cwd,'alias'),'junction')
    expect(decideSessionPermission('trusted','read_file',{path:'alias/fixture.txt'},cwd)).toMatchObject({decision:'ask',code:'credential-related'})
    expect(decideSessionPermission('trusted','read_file',{path:'credentials.json'},cwd)).toMatchObject({decision:'ask',code:'credential-related'})
    linkSync(join(cwd,'existing.txt'),join(cwd,'hard.txt'))
    expect(decideSessionPermission('trusted','read_file',{path:'hard.txt'},cwd)).toMatchObject({decision:'ask',code:'unsafe-path'})
    symlinkSync(join(cwd,'does-not-exist'),join(cwd,'dangling'),'junction')
    expect(decideSessionPermission('trusted','write_file',{path:'dangling/new.txt',content:'fixture'},cwd)).toMatchObject({decision:'deny',code:'unsafe-path'})
  })
  it('guides Creator users to attach outside instructions instead of bypassing via shell',()=>{
    const context={creator:true,registered:true}
    const outsideFile=join(dirname(cwd),'HERMES MASTER PROMPT.txt')
    expect(decideSessionPermission('trusted','read_file',{path:'existing.txt'},cwd,context)).toMatchObject({decision:'allow'})
    const rejected=decideSessionPermission('trusted','read_file',{path:outsideFile},cwd,context)
    expect(rejected).toMatchObject({decision:'deny',code:'unsafe-path'})
    expect(rejected.reason).toContain('Add reference files')
    expect(rejected.reason).toContain('Do not retry it through shell')
    expect(decideSessionPermission('trusted','run_command',{command:'type "'+outsideFile+'"'},cwd,context)).toMatchObject({decision:'ask',code:'shell-command'})
  })
  it('allows ordinary trusted local preview but not sensitive or external URLs',()=>{
    expect(decideSessionPermission('trusted','open_preview',{url:'http://localhost:3000/'},cwd)).toMatchObject({decision:'allow',code:'trusted-preview'})
    expect(decideSessionPermission('trusted','open_preview',{url:'http://localhost:3000/?token=fixture'},cwd)).toMatchObject({decision:'ask',code:'review-required'})
    expect(decideSessionPermission('trusted','open_preview',{url:'https://example.test/'},cwd)).toMatchObject({decision:'deny',code:'invalid-arguments'})
    expect(decideSessionPermission('trusted','run_command',{command:'npm run test'},cwd)).toMatchObject({decision:'ask',code:'shell-command'})
    expect(decideSessionPermission('trusted','run_command',{command:'pwd'},cwd)).toMatchObject({decision:'allow',code:'trusted-diagnostic'})
    expect(decideSessionPermission('trusted','web_fetch',{url:'http://127.0.0.1:8080/v1'},cwd)).toMatchObject({decision:'deny',code:'invalid-arguments'})
    expect(decideSessionPermission('trusted','web_fetch',{url:'https://example.test/',headers:['fixture']},cwd)).toMatchObject({decision:'ask',code:'external-action'})
  })
  it('separates explicit browser-auto from workspace trust and reviews clearly sensitive browser targets',()=>{
    const context={browser:true}
    for(const args of [{text:'Buy now'},{selector:'#deleteAccount'},{selector:'input[type=submit]'},{text:'Send message'},{text:'Sign out'},{text:'Authorize access'}]) expect(decideSessionPermission('browser-auto','browser_click',args,cwd,context)).toMatchObject({decision:'ask',code:'sensitive-browser'})
    for(const args of [{selector:'#cardNumber',text:'fixture'},{selector:'input[name=otp]',text:'fixture'},{selector:'#contact-form',text:'fixture',submit:true}]) expect(decideSessionPermission('browser-auto','browser_type',args,cwd,context)).toMatchObject({decision:'ask',code:'sensitive-browser'})
    expect(decideSessionPermission('browser-auto','browser_type',{selector:'#search-input',text:'test query',submit:true},cwd,context)).toMatchObject({decision:'allow',code:'browser-auto'})
    expect(decideSessionPermission('browser-auto','browser_click',{selector:'#reveal'},cwd,context)).toMatchObject({decision:'allow',code:'browser-auto'})
    expect(decideSessionPermission('browser-auto','browser_click',{selector:'#reveal'},cwd)).toMatchObject({decision:'ask',code:'review-required'})
    expect(decideSessionPermission('browser-auto','write_file',{path:'new.txt',content:'fixture'},cwd,context)).toMatchObject({decision:'ask',code:'untrusted-workspace'})
  })
})
