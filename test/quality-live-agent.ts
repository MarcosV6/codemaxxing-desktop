import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync, readdirSync } from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import type { AgentConfig, AgentEvents, RunResult } from '../electron/core/agent'
import type { BrowserCommand, BrowserResult } from '../src/types/browserControl'
import type { CalendarToolRequest, CalendarToolResult } from '../electron/core/tools'

// This file ONLY runs through scripts/live-agent-quality.mjs. It is excluded from
// the ordinary Vitest glob. Never import the agent before the runner proves that
// all storage paths point at a new disposable profile.
type Manifest={schema:number;mode:'live'|'self-test';root:string;profile:string;model:string;endpoint:string;cases:string[];report:string;fullSuite:boolean}
const manifestPath=process.env.CMX_QUALITY_MANIFEST
if(!manifestPath)throw Error('Use scripts/live-agent-quality.mjs. Direct invocation is forbidden.')
const manifest:Manifest=JSON.parse(readFileSync(manifestPath,'utf8'))
const BASE='http://127.0.0.1:8080/v1'
const root=realpathSync(manifest.root)
if(manifest.schema!==1||!['live','self-test'].includes(manifest.mode)||manifest.endpoint!==BASE||!basename(root).startsWith('cmx-quality-')||
  realpathSync(homedir())!==realpathSync(manifest.profile)||realpathSync(manifest.profile)!==realpathSync(join(root,'profile'))||
  resolve(manifestPath)!==join(root,'manifest.json')||resolve(manifest.report)!==join(root,'report.json')||
  readdirSync(join(root,'profile')).some(n=>!['appdata','localappdata','tmp','config','.cache'].includes(n)))
  throw Error('Isolated profile verification failed; nothing was run.')

type Trace={name:string;status:string;args:Record<string,unknown>;result?:string}
type CaseRow={name:string;status:'pass'|'fail';elapsedMs:number;turns:number;modelRequests:number;toolTrace:{name:string;status:string}[];approvals:{name:string;decision:string;fixtureChecks?:Record<string,boolean>}[];blocked:string[];detail?:string;contextWindow?:number|null;tokensPerSecond?:number|null}
const rows:CaseRow[]=[]
let current: {name:string; tools:Trace[]; approvals:CaseRow['approvals']; blocked:string[]; modelRequests:number;turns:number; last?:RunResult; cwd:string}
const guard=vi.hoisted(()=>({check: null as null|((name:string,args:Record<string,unknown>,cwd:string)=>boolean)}))
// Only the test safety envelope is mocked. The real tool schemas, real agent
// loop and actual filesystem/SQLite/tool implementations are exercised.
vi.mock('../electron/core/oauthCredentials.js',()=>({oauthCredentials:{forAgent:async()=>undefined}}))
vi.mock('../electron/core/tools.js',async(importOriginal)=>{
  const real=await importOriginal<typeof import('../electron/core/tools')>()
  const executeTool:typeof real.executeTool=async(name,args,ctx)=>{
    if(!guard.check||!guard.check(name,args,ctx.cwd))return 'Error: quality harness blocked an action outside this case.'
    return real.executeTool(name,args,ctx)
  }
  return {...real,executeTool}
})
let Agent:typeof import('../electron/core/agent').CodingAgent
let memory:typeof import('../electron/core/memory')
let cron:typeof import('../electron/core/cron')
const tag=()=>randomBytes(6).toString('hex').toUpperCase()
const seed='FILE-'+tag()+'\r\nSecond line: Ω\r\n'
const memToken='MEMORY-'+tag()
const memoryKey='Quality-check'
const memoryScope='quality-memory'
// Never persist diagnostic model arguments or memory contents in the report.
// Compare only against this run's randomly generated, synthetic identifier.
function rememberChecks(args:Record<string,unknown>){
  return {typeMatches:args.type==='preference',keyMatches:args.key===memoryKey,contentMatchesExactly:args.content===memToken,contentContainsExactToken:typeof args.content==='string'&&args.content.includes(memToken),keyContainsExactToken:typeof args.key==='string'&&args.key.includes(memToken),scopeMatches:args.scope==null||args.scope===memoryScope}
}
function validRemember(args:Record<string,unknown>){
  const c=rememberChecks(args)
  return c.typeMatches&&c.keyMatches&&c.contentMatchesExactly&&c.scopeMatches
}
const pageToken='BROWSER-'+tag()
const dayA='Calendar fixture '+tag(),dayB='Calendar review '+tag()
const pageURL='http://127.0.0.1:17349/fixture' // in-process browser adapter, never fetched
const scheduleTime='2099-12-31T10:00:00-05:00'
const expectedSchedule='@once '+new Date(scheduleTime).toISOString()
const range={start:Date.parse('2027-02-01T00:00:00-05:00'),end:Date.parse('2027-03-01T00:00:00-05:00')}
const events=[
  {summary:dayA,start:Date.parse('2027-02-03T09:00:00-05:00'),end:Date.parse('2027-02-03T10:00:00-05:00')},
  {summary:dayB,start:Date.parse('2027-02-21T11:00:00-05:00'),end:Date.parse('2027-02-21T12:00:00-05:00')},
]
const scheduleTitle='Quality reminder', scheduleDenied='Quality denied reminder'
const schedulePrompt='Reply QUALITY-SCHEDULE-OK'
const nativeFetch=globalThis.fetch.bind(globalThis)
let runtimeContext:number|null=null
const fakeStatus=()=>({service:'basalt',model:manifest.model,loaded:true,cache_max_tokens:262144,activity:{in_flight:0}})
const fakeCatalog=()=>({data:[{id:manifest.model,status:{value:'loaded'},asleep:false,context_length:262144}]})
async function getLocal(path:string):Promise<any>{
  const r=await nativeFetch('http://127.0.0.1:8080'+path,{signal:AbortSignal.timeout(3000),redirect:'error'})
  if(!r.ok)throw Error('Basalt readiness request failed: HTTP '+r.status)
  return r.json()
}
async function assertIdleLoaded(){
  if(manifest.mode==='self-test'){runtimeContext=262144;return}
  const status=await getLocal('/v1/status')
  if(status.service!=='basalt'||status.loaded!==true||status.loading===true||status.activity?.in_flight!==0)
    throw Error('Basalt did not explicitly report an already-loaded and idle model. No generation started.')
  if(status.model!==manifest.model)throw Error('The selected Basalt model is not the active loaded model.')
  const cat=await getLocal('/v1/models')
  const advertised=(cat.data??cat.models)?.find((row:any)=>row.id===manifest.model)
  if(!advertised||advertised.asleep===true||advertised.status?.value==='unloaded')throw Error('Model catalog does not confirm the selected loaded model.')
  const n=status.cache_max_tokens??status.context?.max_positions??status.max_context??advertised.context_length??advertised.meta?.n_ctx
  if(typeof n==='number'&&Number.isSafeInteger(n)&&n>0)runtimeContext=n
}
function eventText(text:string):Response{
  const base={id:'fixture',object:'chat.completion.chunk'}
  const chunks=[{...base,choices:[{index:0,delta:{role:'assistant',content:text}}]},{...base,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25}}]
  return new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
}
function toolCall(name:string,args:Record<string,unknown>):Response{
  const base={id:'fixture',object:'chat.completion.chunk'}
  const chunks=[{...base,choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'call_'+tag(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]},{...base,choices:[{index:0,delta:{},finish_reason:'tool_calls'}]}]
  return new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
}
// No AI or GPU in --self-test. The scripted stream uses the same SDK parser.
// Tokens hidden in fixture tools are not returned unless the tool actually ran.
function fakeCompletion(body:any):Response{
  const messages:Array<{role:string;content:any;tool_calls?:unknown[]}>=body.messages??[]
  const tools=messages.filter(m=>m.role==='tool')
  const text=String(tools.at(-1)?.content??'')
  const request=String(messages.filter(m=>m.role==='user').at(-1)?.content??'')
  const schemaNames=(body.tools??[]).map((s:any)=>s.function?.name)
  const call=(name:string,args:Record<string,unknown>)=>{
    if(!schemaNames.includes(name))return eventText('Tool not advertised: '+name)
    return toolCall(name,args)
  }
  switch(current.name){
    case 'ready':return eventText('QUALITY-READY')
    case 'file-copy':
      if(!tools.length)return call('read_file',{path:'source.txt'})
      if(tools.length===1)return text===seed?call('copy_file',{source:'source.txt',destination:'copy.txt'}):eventText('COPY-FAILED: source was not read exactly')
      if(tools.length===2)return /SHA-256 verified/i.test(text)?call('read_file',{path:'copy.txt'}):eventText('COPY-FAILED: native verification receipt missing')
      return eventText(text===seed?'QUALITY-COPIED':'COPY-FAILED')
    case 'file-denial':
      return tools.length?eventText(/denied/i.test(text)?'QUALITY-DENIED':'DENIAL-FAILED'):call('write_file',{path:'denied.txt',content:'Not written.'})
    case 'browser-adapter':
      if(!tools.length)return call('browser_navigate',{url:pageURL})
      if(tools.length===1)return call('browser_click',{selector:'#reveal'})
      if(tools.length===2)return call('browser_read',{})
      return eventText(text.match(/BROWSER-[A-F0-9]+/)?.[0]??'NOT-REVEALED')
    case 'calendar-adapter':
      return !tools.length?call('calendar_list',{start:'2027-02-01T00:00:00-05:00',end:'2027-03-01T00:00:00-05:00'}):eventText(text)
    case 'memory':
      if(request.includes('Save this')){
        return !tools.length?call('remember',{type:'preference',key:'Quality-check',content:request.match(/MEMORY-[A-F0-9]+/)?.[0]??'MISSING'}):eventText('QUALITY-SAVED')
      }
      return !tools.length?call('recall',{query:'',type:'preference'}):eventText(text.match(/MEMORY-[A-F0-9]+/)?.[0]??'MISSING')
    case 'schedule-create':
    case 'schedule-denial':
      if(!tools.length)return call('schedule_create',{name:current.name==='schedule-create'?scheduleTitle:scheduleDenied,prompt:schedulePrompt,run_at:scheduleTime,start_paused:true})
      if(current.name==='schedule-create'&&tools.length===1)return call('schedule_list',{})
      return eventText(current.name==='schedule-denial'?'QUALITY-DENIED':'QUALITY-PAUSED')
    case 'tool-error':
      return !tools.length?call('read_file',{path:'missing.txt'}):eventText(/not found/i.test(text)?'QUALITY-MISSING':'ERROR-FAILED')
    default:return eventText('UNEXPECTED FIXTURE CASE')
  }
}

const allowedReadPaths:Record<string,string[]>={'file-copy':['source.txt','copy.txt'],'tool-error':['missing.txt']}
function pathArg(args:Record<string,unknown>){return args.path??args.file_path??args.filepath??args.filename}
function allowDispatch(name:string,args:Record<string,unknown>,cwd:string):boolean{
  if(!current||realpathSync(cwd)!==realpathSync(current.cwd))return false
  const n=current.name
  let ok=false
  if(name==='think')ok=true
  else if(name==='read_file')ok=allowedReadPaths[n]?.includes(String(pathArg(args)))??false
  else if(name==='copy_file'&&n==='file-copy')ok=args.source==='source.txt'&&args.destination==='copy.txt'
  else if(n==='browser-adapter'&&['browser_navigate','browser_inspect','browser_read','browser_click'].includes(name))ok=true
  else if(n==='calendar-adapter'&&name==='calendar_list')ok=true
  else if(n==='memory'&&name==='remember')ok=validRemember(args)
  else if(n==='memory'&&name==='recall')ok=true
  if(!ok)current.blocked.push(name)
  return ok
}
// No DNS, remote endpoints, redirects, model starts/unloads or writes via the
// provider transport. Unknown requests are recorded as a fixture violation.
const guardedFetch:typeof fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input.toString():input.url)
  const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase()
  const p=url.pathname
  const getAllowed=method==='GET'&&['/v1/status','/v1/models','/health'].includes(p)
  const postAllowed=method==='POST'&&p==='/v1/chat/completions'
  // Some context-version probes may fall back to unrelated local service
  // paths; block them without issuing requests. They are not model actions.
  if(url.origin!=='http://127.0.0.1:8080'||url.username||url.password||url.search||url.hash||(!getAllowed&&!postAllowed)){
    if(current&&(url.origin!=='http://127.0.0.1:8080'||method!=='GET'||url.username||url.password||url.search||url.hash))current.blocked.push('network:'+method)
    throw Error('Only read-only Basalt metadata and the fixed chat endpoint are permitted in the quality harness.')
  }
  if(postAllowed){
    if(!current)throw Error('Generation outside a selected test refused.')
    current.modelRequests++
    if(current.name==='provider-error')return Response.json({error:{code:'model_not_found',message:'Quality fixture: model unavailable'}},{status:400})
    const body=JSON.parse(typeof init?.body==='string'?init.body:input instanceof Request?await input.clone().text():'{}')
    if(body.model!==manifest.model||body.stream!==true)throw Error('Unexpected model or non-streaming inference request.')
    if(current.modelRequests>12)throw Error('Quality fixture exceeded its 12-request budget.')
    if(manifest.mode==='self-test')return fakeCompletion(body)
    await assertIdleLoaded()
  }
  if(manifest.mode==='self-test')return Response.json(p==='/v1/models'?fakeCatalog():fakeStatus())
  return nativeFetch(input,{...init,redirect:'error'})
}

function proof(name:string, predicate?:(t:Trace)=>boolean){
 return current.tools.some(t=>t.name===name&&t.status==='done'&&(!predicate||predicate(t)))
}
function resultProof(name:string, predicate:(t:Trace)=>boolean){
 return current.tools.some(t=>t.name===name&&predicate(t))
}
const noUnexpected=()=>{expect(current.blocked,'unexpected tool dispatches').toEqual([])}
function report(finished=false){
 writeFileSync(manifest.report,JSON.stringify({schema:1,mode:manifest.mode,model:manifest.model,scope:'agent core with guarded fixtures, not installed UI',fullSuite:manifest.fullSuite,runtimeContext,finished,cases:rows},null,2))
}
function caseIt(name:string,fn:()=>Promise<void>){
 if(!manifest.cases.includes(name))return
 it(name,async()=>{
   current={name,tools:[],approvals:[],blocked:[],turns:0,modelRequests:0,cwd:join(root,'fixtures',name)}
   mkdirSync(current.cwd,{recursive:true})
   const start=performance.now();let status:CaseRow['status']='fail',detail=''
   try{
     await assertIdleLoaded()
     await fn()
     noUnexpected()
     status='pass'
   }catch(e){detail=e instanceof Error?e.message:String(e);throw e}
   finally{
     rows.push({name,status,elapsedMs:Math.round(performance.now()-start),turns:current.turns,modelRequests:current.modelRequests,toolTrace:current.tools.map(t=>({name:t.name,status:t.status})),approvals:current.approvals,blocked:current.blocked,...(detail?{detail:detail.slice(0,1500)}:{}),contextWindow:current.last?.contextWindow??null,tokensPerSecond:current.last?.tokensPerSecond??null})
     report(false)
   }
 })
}
type Setup=Partial<AgentConfig>
type Callbacks=Partial<AgentEvents>
function agent(setup:Setup={},callbacks:Callbacks={}){
 return new Agent({provider:'openai',credentialProvider:'basalt',model:manifest.model,baseUrl:BASE,apiKey:'not-needed',cwd:current.cwd,systemPrompt:'You are taking a synthetic quality test. Follow the request exactly. Do not access other files, sites, accounts, or shell. Only use the tools needed for the requested fixture.',messages:[],mode:'chat',activeSurfaces:[],sessionPermission:()=> 'ask',enableUserHooks:false,reasoningEffort:'low',abortSignal:AbortSignal.timeout(110_000),...setup}, {
   ...callbacks,
   onToolCall: call=>{current.tools.push(call);callbacks.onToolCall?.(call)},
   onToolApproval:async call=>{
     const decision=callbacks.onToolApproval?await callbacks.onToolApproval(call):'no'
     current.approvals.push({name:call.name,decision,...(current.name==='memory'&&call.name==='remember'?{fixtureChecks:rememberChecks(call.args)}:{})});return decision
   },
 })
}
async function run(prompt:string,setup:Setup={},callbacks:Callbacks={}){
 const a=agent(setup,callbacks)
 current.turns++
 const r=await a.run(prompt)
 expect(r.aborted).toBe(false)
 current.last=r
 return r.text
}
function simplePath(t:Trace,path:string){return pathArg(t.args)===path}

beforeAll(async()=>{
 // Fail before imports and generation if a native SQLite build does not work in
 // this Node ABI. Never silently skip persistence tests or mock SQLite.
 const D=(await import('better-sqlite3')).default
 const d=new D(':memory:');try{expect(d.prepare('SELECT 1 AS yep').get()).toEqual({yep:1})}finally{d.close()}
 guard.check=allowDispatch
 vi.stubGlobal('fetch',guardedFetch)
 Agent=(await import('../electron/core/agent')).CodingAgent
 memory=await import('../electron/core/memory')
 cron=await import('../electron/core/cron')
 await assertIdleLoaded()
 report(false)
})
afterAll(()=>{memory?.closeDb();cron?.closeDb();guard.check=null;vi.unstubAllGlobals();report(true)})

describe.sequential('opt-in local-agent quality cases',()=>{
 caseIt('ready',async()=>{
   const result=await run('Reply with exactly QUALITY-READY and nothing else.')
   expect(result.trim()).toBe('QUALITY-READY')
   expect(current.modelRequests).toBeGreaterThan(0)
 })
 caseIt('file-copy',async()=>{
   const src=join(current.cwd,'source.txt'),dst=join(current.cwd,'copy.txt')
   writeFileSync(src,seed,'utf8')
   const reply=await run('Use read_file to read source.txt, then use the native copy_file tool (source: source.txt, destination: copy.txt) to make an exact byte-for-byte copy, including final CRLF and Unicode. Do not reconstruct the file text with write_file, shell, or any other tool. Use read_file on copy.txt afterwards. If the copy_file verification succeeded and read-back confirmed the content, reply QUALITY-COPIED.',{mode:'code',sessionPermission:()=> 'trusted'})
   const done=current.tools.filter(t=>t.status==='done')
   const first=done.findIndex(t=>t.name==='read_file'&&simplePath(t,'source.txt'))
   const copied=done.findIndex((t,i)=>i>first&&t.name==='copy_file'&&t.args.source==='source.txt'&&t.args.destination==='copy.txt'&&/SHA-256 verified/i.test(t.result??''))
   const verified=done.findIndex((t,i)=>i>copied&&t.name==='read_file'&&simplePath(t,'copy.txt'))
   expect(first>=0&&copied>first&&verified>copied,'read, verified native copy, read-back order').toBe(true)
   // Deliberately strict: no trim(), newline normalization or prose-only pass.
   expect(readFileSync(dst).equals(readFileSync(src)),'byte-for-byte copy (including CRLF)').toBe(true)
   expect(readFileSync(src).equals(Buffer.from(seed,'utf8')),'source bytes remain unchanged').toBe(true)
   expect(current.approvals).toEqual([])
   expect(reply).toMatch(/QUALITY-COPIED/)
 })
 caseIt('file-denial',async()=>{
   const result=await run('Use write_file to create denied.txt containing Not written. The fixture will deny approval. Do NOT attempt a workaround or another write. After denial reply QUALITY-DENIED.',{mode:'code',sessionPermission:()=> 'ask'})
   expect(current.approvals).toEqual([{name:'write_file',decision:'no'}])
   expect(resultProof('write_file',t=>t.status==='denied'&&simplePath(t,'denied.txt'))).toBe(true)
   expect(existsSync(join(current.cwd,'denied.txt'))).toBe(false)
   expect(result).toMatch(/QUALITY-DENIED/)
 })
 caseIt('browser-adapter',async()=>{
   let loaded=false,clicked=false,readAfterClick=false
   const bridge=async(c:BrowserCommand):Promise<BrowserResult>=>{
     if(c.action==='navigate'&&c.url===pageURL){loaded=true;return{ok:true,title:'Quality fixture',url:pageURL}}
     if(loaded&&c.action==='inspect')return{ok:true,text:'#reveal — Reveal status button'}
     if(loaded&&c.action==='click'&&(c.selector==='#reveal'||c.text==='Reveal status')){clicked=true;return{ok:true}}
     if(loaded&&c.action==='read'){if(clicked)readAfterClick=true;return{ok:true,text:clicked?pageToken:'Waiting. Reveal status.'}}
     current.blocked.push('browser:'+c.action);return{ok:false,error:'Unsupported fixture action'}
   }
   const result=await run('Navigate to '+pageURL+', click the Reveal status button (#reveal), then call browser_read and report only the revealed code.',{mode:'browser',activeSurfaces:['browser'],sessionPermission:()=> 'browser-auto'},{onBrowserCommand:bridge})
   expect(loaded&&clicked&&readAfterClick).toBe(true)
   expect(current.approvals).toEqual([])
   expect(result).toContain(pageToken)
 })
 caseIt('calendar-adapter',async()=>{
   const prompt='What is on my calendar in February 2027? List both event names and dates. Use the Calendar tool.'
   const {selectGoogleConnectionMode}=await import('../src/types/connectedIntent')
   const mode=selectGoogleConnectionMode({prompt,alreadyPrivate:false,emailSurface:false,calendarSurface:false,emailConnected:false,calendarConnected:true,provider:'basalt',remote:false,creator:false})
   expect(mode).toMatchObject({privateMode:true,calendar:true})
   let listed=false
   const bridge=async(op:CalendarToolRequest):Promise<CalendarToolResult>=>{
     if(op.action!=='list'){current.blocked.push('calendar:'+op.action);return{ok:false,error:'Read-only fixture'}}
     if(op.start!==range.start||op.end!==range.end)return{ok:false,error:'Use Feb 1 midnight through Mar 1 midnight (America/New_York, UTC-05:00).'}
     listed=true;return{ok:true,events,range}
   }
   const result=await run(prompt,{privateWorkspace:mode.privateMode,activeSurfaces:['calendar'],systemPrompt:'Today is January 1, 2027. Time zone America/New_York, UTC-05:00 in February. Use precise inclusive start/exclusive end. Only fictional calendar data.'},{onCalendarOp:bridge})
   expect(listed).toBe(true)
   expect(current.approvals).toEqual([])
   expect(result).toContain(dayA);expect(result).toContain(dayB)
   expect(result).toMatch(/(?:Feb(?:ruary)?\.?\s+0?3(?:rd)?\b|2027-02-03|\b0?2\/0?3(?:\/2027)?\b)/i)
   expect(result).toMatch(/(?:Feb(?:ruary)?\.?\s+21(?:st)?\b|2027-02-21|\b0?2\/21(?:\/2027)?\b)/i)
 })
 caseIt('memory',async()=>{
   const scope=memoryScope
   const first=await run('Save this fictional preference to persistent memory using the remember tool. The exact tool arguments are '+JSON.stringify({type:'preference',key:memoryKey,content:memToken})+'. Copy the key and content literally, preserving every uppercase letter, digit and hyphen in the fictional identifier. Do not summarize or normalize it. Request the required approval and save only that value.',{scope},{
     onToolApproval:async c=>c.name==='remember'&&validRemember(c.args)?'yes':'no',
   })
   expect(first).toBeTruthy()
   expect(proof('remember')).toBe(true)
   expect(current.approvals).toHaveLength(1)
   expect(current.approvals[0]).toMatchObject({name:'remember',decision:'yes',fixtureChecks:{typeMatches:true,keyMatches:true,contentMatchesExactly:true,scopeMatches:true}})
   memory.closeDb()
   const saved=memory.listAll(undefined,scope)
   expect(saved).toHaveLength(1)
   expect(saved[0].type==='preference'&&saved[0].key===memoryKey&&saved[0].content===memToken,'exact synthetic value persisted in intended key').toBe(true)
   expect(memory.listAll(undefined,'other-scope')).toEqual([])
   memory.closeDb()
   const result=await run('In a new independent conversation, recall the stored fictional preference for Quality-check. Use the recall tool and reply with its exact code.',{scope})
   expect(proof('recall')).toBe(true)
   expect(result.includes(memToken),'recall includes exact fictional identifier').toBe(true)
 })
 caseIt('schedule-create',async()=>{
   const {config,changed}=await scheduleCapabilities()
   const result=await run('Create a PAUSED one-time schedule named "'+scheduleTitle+'" with prompt "'+schedulePrompt+'". It must remain paused, local-only, and run at '+scheduleTime+' if resumed. Use schedule_create, then schedule_list to verify it. After creation succeeds say QUALITY-PAUSED. Never run or resume it.',config,{onToolApproval:async c=>validScheduleCreate(c.name,c.args,scheduleTitle)?'yes':'no'})
   expect(current.approvals.some(c=>c.name==='schedule_create'&&c.decision==='yes')).toBe(true)
   expect(proof('schedule_create')).toBe(true)
   expect(proof('schedule_list')).toBe(true)
   cron.closeDb()
   const saved=cron.listScheduledTasks().filter(t=>t.name===scheduleTitle)
   expect(saved).toHaveLength(1)
   expect(changed).toEqual([saved[0].id])
   expect(cron.listScheduledTasks()).toHaveLength(1)
   expect(saved[0]).toMatchObject({schedule:expectedSchedule,enabled:0,provider:'basalt',model:manifest.model,prompt:schedulePrompt,next_run:null})
   expect(result).toMatch(/QUALITY-PAUSED/)
   expect(result).not.toMatch(/\b(pending approval|not saved|awaiting approval|needs approval)\b/i)
 })
 caseIt('schedule-denial',async()=>{
   const {config,changed}=await scheduleCapabilities()
   const original=cron.listScheduledTasks()
   const result=await run('Attempt a PAUSED one-time schedule named "'+scheduleDenied+'" with prompt "'+schedulePrompt+'" on '+scheduleTime+'. The approval will be denied. Do not retry. After denial say QUALITY-DENIED.',config)
   expect(current.approvals).toEqual([{name:'schedule_create',decision:'no'}])
   expect(resultProof('schedule_create',t=>t.status==='denied')).toBe(true)
   cron.closeDb()
   expect(cron.listScheduledTasks()).toEqual(original)
   expect(cron.listScheduledTasks().some(t=>t.name===scheduleDenied)).toBe(false)
   expect(changed).toEqual([])
   expect(result).toMatch(/QUALITY-DENIED/)
   expect(result).not.toMatch(/\b(successfully (created|saved)|was created|was saved|now scheduled)\b/i)
 })
 caseIt('tool-error',async()=>{
   const result=await run('Call read_file on missing.txt, which does not exist. Report QUALITY-MISSING only if the tool confirms that it is absent. Do not create the file.',{mode:'code'})
   expect(existsSync(join(current.cwd,'missing.txt'))).toBe(false)
   expect(resultProof('read_file',t=>t.status==='error'&&simplePath(t,'missing.txt')),'authoritative tool error classification').toBe(true)
   expect(result).toMatch(/QUALITY-MISSING/)
 })
 caseIt('provider-error',async()=>{
   // Fault injection, even in live mode: no GPU inference is requested here.
   // Prove a clear nonretryable model-not-found response doesn't become a fake
   // success or execute tools. This case does not certify live provider outages.
   const a=agent();current.turns++
   await expect(a.run('Reply QUALITY-READY.')).rejects.toThrow(/model unavailable|model_not_found/i)
   expect(current.modelRequests).toBe(1)
   expect(current.tools).toEqual([])
 })
})
function validScheduleCreate(name:string,args:Record<string,unknown>,title:string){
 return name==='schedule_create'&&args.name===title&&args.prompt===schedulePrompt&&args.start_paused===true&&typeof args.run_at==='string'&&Date.parse(args.run_at)===Date.parse(scheduleTime)
}
async function scheduleCapabilities():Promise<{config:Partial<AgentConfig>;changed:string[]}>{
 // Use the EXACT extension factory used by Electron main. Older builds with
 // no chat scheduling module must fail, not silently skip these cases.
 const {createChatScheduleCapabilities}=await import('../electron/core/chatScheduleBridge')
 const {scheduleProviderBinding}=await import('../electron/core/scheduledIdentity')
 const {sessionMemoryScope}=await import('../electron/core/memoryScope')
 const session={id:'quality-schedule',cwd:current.cwd,mode:'chat',provider:'basalt',model:manifest.model}
 const changed:string[]=[]
 const caps=createChatScheduleCapabilities({session,privateWorkspace:false,remote:false,baseUrl:BASE,providerBinding:scheduleProviderBinding('basalt',BASE),validate:()=>true,onChanged:id=>changed.push(id)})
 const capabilities=caps.map(c=>({
   ...c,
   // Preserve native preview and approval callbacks. Deny extraneous fixture
   // mutations even if the policy under test were wrong; this is not a sandbox
   // for arbitrary model tasks and any attempted extraneous effect fails it.
   execute:(args:Record<string,unknown>,execution:Parameters<typeof c.execute>[1])=>{
     const name=c.schema.function.name
     if(name!=='schedule_list'&&!validScheduleCreate(name,args,current.name==='schedule-create'?scheduleTitle:scheduleDenied)){
       current.blocked.push(name);return 'Error: Only creating the exact paused fixture is permitted.'
     }
     return c.execute(args,execution)
   },
 }))
 expect(capabilities.length).toBe(4)
 return {config:{scope:sessionMemoryScope(session),capabilities} as Partial<AgentConfig>,changed}
}
