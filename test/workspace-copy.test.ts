import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, linkSync, truncateSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
vi.mock('better-sqlite3',()=>({default:class MockDatabase{}}))
vi.mock('../electron/core/oauthCredentials.js',()=>({oauthCredentials:{forAgent:vi.fn().mockResolvedValue(undefined)}}))
import { copyWorkspaceFile, inspectWorkspaceCopy, MAX_WORKSPACE_COPY_BYTES } from '../electron/core/workspaceCopy'
import { decideSessionPermission } from '../electron/core/sessionPermissions'
import { createCapabilityRegistry } from '../electron/core/capabilityRegistry'
import { CodingAgent } from '../electron/core/agent'
import { executeTool,FILE_TOOLS,TaskTracker } from '../electron/core/tools'
import * as memory from '../electron/core/memory'
import { buildChatModePrompt,buildSystemPrompt } from '../electron/core/prompt'

let cwd:string,other:string
const bytes=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from('Mixed case!\r\nCRLF line  \r\n\n'),Buffer.from([0,0xff,0x80,0x0d,0x0a])])
beforeEach(()=>{cwd=mkdtempSync(join(tmpdir(),'cm-exact-copy-'));other=mkdtempSync(join(tmpdir(),'cm-exact-outside-'));writeFileSync(join(cwd,'source.txt'),bytes);vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:404})))})
afterEach(()=>{rmSync(cwd,{recursive:true,force:true});rmSync(other,{recursive:true,force:true});vi.unstubAllGlobals();vi.restoreAllMocks()})
const args={source:'source.txt',destination:'duplicate.txt'}
const policy=(input:Record<string,unknown>=args)=>decideSessionPermission('trusted','copy_file',input,cwd)
const ctx=()=>({cwd,taskTracker:new TaskTracker()})
const call=(id:string,name:string,args:Record<string,unknown>)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}})

describe('deterministic exact byte copy',()=>{
  it('preserves CRLF, final newline, BOM, invalid UTF-8 and binary bytes without changing the original',async()=>{
    expect(policy()).toMatchObject({decision:'allow',code:'trusted-workspace-edit'})
    const result=await executeTool('copy_file',args,ctx())
    expect(result).toBe(`✅ Copied ${bytes.length} bytes exactly (SHA-256 verified) to duplicate.txt`)
    expect(readFileSync(join(cwd,'duplicate.txt'))).toEqual(bytes)
    expect(readFileSync(join(cwd,'source.txt'))).toEqual(bytes)
  })
  it('supports empty files and canonical in-project absolute paths',()=>{
    mkdirSync(join(cwd,'nested'));writeFileSync(join(cwd,'empty'),Buffer.alloc(0))
    expect(copyWorkspaceFile(cwd,{source:join(cwd,'empty'),destination:join(cwd,'nested','new')})).toMatch(/0 bytes exactly/)
    expect(readFileSync(join(cwd,'nested','new')).length).toBe(0)
  })
  it('never overwrites, even with approved or malformed overwrite intent',()=>{
    writeFileSync(join(cwd,'duplicate.txt'),'keep this')
    expect(policy().decision).toBe('deny')
    expect(copyWorkspaceFile(cwd,args)).toMatch(/^Error copying file: Destination already exists/)
    expect(copyWorkspaceFile(cwd,{...args,overwrite:true})).toMatch(/^Error copying file:/)
    expect(readFileSync(join(cwd,'duplicate.txt'),'utf8')).toBe('keep this')
  })
  it('rejects outside, missing, over-limit, invalid, home-scope and non-regular source/destination paths',()=>{
    const outside=join(other,'outside.txt');writeFileSync(outside,'outside');mkdirSync(join(cwd,'folder'))
    for(const candidate of [
      {...args,source:outside},{...args,destination:outside},{...args,destination:'../escalated.txt'},
      {...args,source:'folder'},{...args,destination:'missing/f.txt'},{...args,destination:'source.txt'},
      {...args,source:'missing.txt'},{...args,destination:'\\\\device\\file'},{...args,source:'C:outside'},
      {...args,source:'source.txt\0garbage'}, {...args,source:'~'}, {...args,source:undefined},
    ]){expect(policy(candidate).decision).toBe('deny');expect(copyWorkspaceFile(cwd,candidate)).toMatch(/^Error copying file:/)}
    expect(inspectWorkspaceCopy(homedir(),args).ok).toBe(false)
    writeFileSync(join(cwd,'large.txt'),'x');truncateSync(join(cwd,'large.txt'),MAX_WORKSPACE_COPY_BYTES+1)
    expect(policy({...args,source:'large.txt'}).decision).toBe('deny')
    expect(copyWorkspaceFile(cwd,{...args,source:'large.txt'})).toMatch(/32 MiB/)
    expect(readFileSync(outside,'utf8')).toBe('outside');expect(existsSync(join(cwd,'duplicate.txt'))).toBe(false)
  })
  it('requires review for protected names or large-but-eligible copies, and asks in untrusted mode',()=>{
    expect(decideSessionPermission('ask','copy_file',args,cwd).decision).toBe('ask')
    expect(policy({...args,destination:'package.json'}).decision).toBe('ask')
    writeFileSync(join(cwd,'.env'),'synthetic fixture');expect(policy({...args,source:'.env'})).toMatchObject({decision:'ask',code:'credential-related'})
    writeFileSync(join(cwd,'large.txt'),'x');truncateSync(join(cwd,'large.txt'),1_000_001)
    expect(policy({...args,source:'large.txt'}).decision).toBe('ask')
    expect(decideSessionPermission('trusted','copy_file',args,cwd,{privateWorkspace:true,registered:true}).decision).toBe('deny')
  })
  it.skipIf(process.platform==='win32')('rejects symlink/junction components, linked sources and existing destination links',()=>{
    linkSync(join(cwd,'source.txt'),join(cwd,'hard.txt'))
    expect(policy().decision).toBe('deny');expect(copyWorkspaceFile(cwd,args)).toMatch(/^Error copying file:/)
    writeFileSync(join(other,'foreign.txt'),'foreign fixture');symlinkSync(join(other,'foreign.txt'),join(cwd,'foreign.txt'))
    expect(policy({...args,source:'foreign.txt'}).decision).toBe('deny')
    writeFileSync(join(cwd,'ordinary.txt'),'ordinary');symlinkSync(join(cwd,'ordinary.txt'),join(cwd,'alias.txt'))
    expect(policy({...args,source:'alias.txt'}).decision).toBe('deny')
    symlinkSync(join(other,'missing.txt'),join(cwd,'dangling.txt'))
    expect(policy({source:'ordinary.txt',destination:'dangling.txt'}).decision).toBe('deny')
    mkdirSync(join(cwd,'inside'));symlinkSync(join(cwd,'inside'),join(cwd,'linked-dir'),'dir')
    symlinkSync(other,join(cwd,'outside-dir'),'dir')
    for(const destination of ['linked-dir/new.txt','outside-dir/new.txt'])expect(copyWorkspaceFile(cwd,{source:'ordinary.txt',destination})).toMatch(/^Error copying file:/)
    expect(existsSync(join(other,'new.txt'))).toBe(false);expect(existsSync(join(cwd,'inside','new.txt'))).toBe(false)
  })
  it('stops before creating any output when the request is already cancelled',()=>{
    const abort=new AbortController();abort.abort()
    expect(copyWorkspaceFile(cwd,args,abort.signal)).toMatch(/^Error copying file: Copy was stopped/)
    expect(existsSync(join(cwd,'duplicate.txt'))).toBe(false)
  })
})

it('only registers exact copy in local interactive coding; runs the real trusted agent with no repeated prompt and truthful outcome',async()=>{
  const executors={builtin:vi.fn(async()=>''),creator:vi.fn(async()=>'')}
  for(const scope of [{mode:'chat' as const},{mode:'creator' as const},{mode:'browser' as const},{mode:'code' as const,remote:true},{mode:'code' as const,readOnlyWorker:true},{mode:'code' as const,scheduledReadOnly:true},{mode:'code' as const,privateWorkspace:true,privateProjectRead:true}])expect(createCapabilityRegistry(scope,executors).get('copy_file')).toBeUndefined()
  const onToolApproval=vi.fn(async()=> 'no' as const)
  const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'fixture',messages:[],mode:'code',sessionPermission:()=> 'trusted'},{onToolApproval})
  vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls:[call('a','copy_file',args)]}).mockResolvedValueOnce({text:'Copied.',calls:[]})
  const result=await agent.run('Copy exactly')
  expect(onToolApproval).not.toHaveBeenCalled()
  expect(readFileSync(join(cwd,'duplicate.txt'))).toEqual(bytes)
  expect(result.actionOutcomes).toEqual(expect.arrayContaining([expect.objectContaining({name:'copy_file',status:'succeeded'})]))
  expect(result.text).toContain('File copied byte-for-byte and verified by SHA-256.')
})

it('rechecks destination after explicit approval and refuses if someone creates it while awaiting review',async()=>{
  const agent=new CodingAgent({provider:'openai',model:'fixture',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'fixture',cwd,systemPrompt:'fixture',messages:[],mode:'code',sessionPermission:()=> 'ask'},{onToolApproval:async()=>{writeFileSync(join(cwd,'duplicate.txt'),'other author');return 'yes'}})
  vi.spyOn(agent as any,'streamOpenAI').mockResolvedValueOnce({text:'',calls:[call('a','copy_file',args)]}).mockResolvedValueOnce({text:'Copied.',calls:[]})
  const result=await agent.run('Copy exactly')
  expect(readFileSync(join(cwd,'duplicate.txt'),'utf8')).toBe('other author')
  expect(result.actionOutcomes).toEqual(expect.arrayContaining([expect.objectContaining({name:'copy_file',status:'denied'})]))
})

it('instructs the model to preserve exact memory literals and never coerces or normalizes saved content',async()=>{
  const tool=FILE_TOOLS.find(t=>t.function.name==='remember')!
  expect(tool.function.description).toContain('verbatim into content')
  expect(buildChatModePrompt({memoryScope:'synthetic'})).toContain('verbatim from the user message into the memory content')
  expect(buildSystemPrompt({cwd,memoryScope:'synthetic',includeRepoMap:false})).toContain('copy_file (source, destination) for exact duplicates')
  const remember=vi.spyOn(memory,'remember').mockReturnValue(1)
  const literal='  Fixture ID: QwEN-A_27.9-00!  '
  const scoped={...ctx(),scope:'synthetic'}
  expect(await executeTool('remember',{type:'project',key:'literal',content:literal},scoped)).toMatch(/Saved memory/)
  expect(remember).toHaveBeenCalledWith('project','literal',literal,expect.objectContaining({scope:'synthetic'}))
  expect(await executeTool('remember',{type:'project',key:'literal',content:123},scoped)).toMatch(/^Error:/)
  expect(remember).toHaveBeenCalledTimes(1)
})
