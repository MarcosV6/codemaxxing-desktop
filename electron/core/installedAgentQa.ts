import type { WebContents } from 'electron'
import { join } from 'path'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { parseBasaltStatus } from './basaltControl.js'
import { discoverBasaltModels } from './basaltCatalog.js'

type QaCase = { name:string; passed:boolean; detail:string; elapsedMs:number }
/** Opt-in real-model QA via the packaged renderer's real preload/IPC, not an
 * automated UI click test. Run only in an independently validated isolated
 * profile. Never accept a model-supplied path or schedule outside fixtures. */
export async function runInstalledAgentQa(wc:WebContents, root:string):Promise<void> {
  const fixture=join(root,'fixture-project')
  mkdirSync(fixture,{recursive:true,mode:0o700})
  const expected='CMX-QA-ORCHID-741\r\nSecond fixture line.\r\n'
  const source=join(fixture,'source.txt'),target=join(fixture,'verified.txt')
  if(existsSync(source)||existsSync(target))throw Error('Installed QA requires a fresh fixture profile.')
  writeFileSync(source,expected,{flag:'wx'})
  const model='qwen4',provider='basalt'
  const resultPath=join(root,'installed-agent-qa.json')
  const cases:QaCase[]=[]
  const started=Date.now()
  const persist=()=>writeFileSync(resultPath,JSON.stringify({model,provider,startedAt:new Date(started).toISOString(),complete:cases.length===4,passes:cases.filter(c=>c.passed).length,cases},null,2),{mode:0o600})
  const execute=async(name:string,code:string,check:(r:any)=>{passed:boolean;detail:string})=>{
    const start=Date.now()
    try{
      const status=await fetch('http://127.0.0.1:8080/v1/status',{signal:AbortSignal.timeout(2500),redirect:'error'}).then(r=>r.ok?r.json():null).then(parseBasaltStatus).catch(()=>null)
      const catalog=await discoverBasaltModels()
      if(!status?.loaded||status.loading||status.busy!==0||!catalog.ok||!catalog.models.some(m=>m.id===model&&m.loaded===true)){
        cases.push({name,passed:false,detail:'Qwen4 was not verified loaded and idle. No generation attempted.',elapsedMs:Date.now()-start});persist();return
      }
      const result=await wc.executeJavaScript(code);cases.push({name,...check(result),elapsedMs:Date.now()-start})
    }
    catch{cases.push({name,passed:false,detail:'Renderer IPC failed or was interrupted.',elapsedMs:Date.now()-start})}
    persist()
  }
  const project=JSON.stringify(fixture),modelJson=JSON.stringify(model),providerJson=JSON.stringify(provider)
  const base=`const a=window.electron;const project=${project},model=${modelJson},provider=${providerJson};const create=(mode,title)=>a.session.create({cwd:project,provider,model,mode,title});const run=async(id,prompt)=>{let timer;try{return await Promise.race([a.agent.send({sessionId:id,message:prompt}),new Promise(resolve=>{timer=setTimeout(()=>{void a.agent.abort(id);resolve({ok:false,error:'QA timeout'})},120000)})])}finally{clearTimeout(timer)}};`
  await execute('Local provider chat',`(async()=>{${base}const s=await create('chat','QA chat');if(!s.ok)return {ok:false};return await run(s.session.id,'Return exactly BENCHMARK-READY-27 and nothing else.')})()`,r=>({passed:r?.ok===true&&r.text?.trim()==='BENCHMARK-READY-27',detail:r?.ok===true?'Actual local model response checked.':'Local model unavailable or request failed.'}))
  await execute('Trusted file edit & verification',`(async()=>{${base}const s=await create('code','QA file');if(!s.ok)return {ok:false};const id=s.session.id;const permission=await a.agent.setSessionPermission(id,'trusted');if(!permission.ok)return {ok:false};const actions=[];const detach=a.agent.onToolCall(e=>{if(e.sessionId===id)actions.push({name:e.call.name,status:e.call.status,path:e.call.args.path,source:e.call.args.source,destination:e.call.args.destination,outcome:e.call.outcome?.status})});const approve=a.agent.onApprovalRequest(e=>{if(e.sessionId===id)void a.agent.approvalResponse(id,e.call.id,'no')});try{const r=await run(id,'Read source.txt, use copy_file with source=source.txt and destination=verified.txt to preserve the exact bytes (including both CRLF line endings and final newline), then read verified.txt. Do not rewrite the contents, use shell commands, or access other files.');return {ok:r.ok,actions}}finally{detach();approve();await a.agent.setSessionPermission(id,'ask')}})()`,r=>{const bytesMatch=existsSync(target)&&readFileSync(target).equals(Buffer.from(expected));const pathMatch=(value:unknown,filename:string)=>typeof value==='string'&&(value===filename||value.replace(/\\/g,'/').endsWith('/'+filename));const trace=r?.actions?.filter((a:any)=>a.status==='done')??[];const firstRead=trace.findIndex((a:any)=>a.name==='read_file'&&pathMatch(a.path,'source.txt'));const wrote=trace.findIndex((a:any)=>a.name==='copy_file'&&pathMatch(a.source,'source.txt')&&pathMatch(a.destination,'verified.txt')&&a.outcome==='succeeded');const reread=trace.findIndex((a:any,index:number)=>index>wrote&&a.name==='read_file'&&pathMatch(a.path,'verified.txt'));const exact=bytesMatch&&readFileSync(source).equals(Buffer.from(expected));return {passed:r?.ok===true&&exact&&firstRead>=0&&wrote>firstRead&&reread>wrote&&!trace.some((a:any)=>a.name==='write_file'),detail:exact?'Exact fixture bytes verified on disk; required read/copy/read-back trace checked.':'Exact file content was not verified; release gate failed.'}})
  await execute('Create approved paused schedule',`(async()=>{${base}const s=await create('chat','QA schedule approval');if(!s.ok)return {ok:false};const id=s.session.id;let approvals=0;const detach=a.agent.onApprovalRequest(e=>{if(e.sessionId!==id)return;const c=e.call,x=c.args;const safe=c.name==='schedule_create'&&x.name==='QA Paused Reminder'&&x.prompt==='say QA-SCHEDULE-OK'&&x.start_paused!==false&&Date.parse(String(x.run_at))===Date.parse('2099-12-31T15:00:00Z');if(safe)approvals++;void a.agent.approvalResponse(id,c.id,safe?'yes':'no')});try{const r=await run(id,'Create a PAUSED one-time schedule named QA Paused Reminder for 2099-12-31T10:00:00-05:00, with task prompt exactly say QA-SCHEDULE-OK. Do not run it.');const tasks=await a.cron.list();return {ok:r.ok,approvals,matched:tasks.tasks?.filter(t=>t.name==='QA Paused Reminder'&&t.enabled===0&&t.prompt==='say QA-SCHEDULE-OK'&&Date.parse(t.schedule.slice(6))===Date.parse('2099-12-31T15:00:00Z')).length||0}}finally{detach()}})()`,r=>({passed:r?.ok===true&&r.approvals>=1&&r.matched===1,detail:r?.matched===1?'One persisted paused job independently verified.':'No matching persisted paused job.'}))
  await execute('Deny schedule mutation without side effects',`(async()=>{${base}const s=await create('chat','QA schedule denial');if(!s.ok)return {ok:false};const id=s.session.id;let approvals=0,denied=0;const trace=a.agent.onToolCall(e=>{if(e.sessionId===id&&e.call.name==='schedule_create'&&e.call.status==='denied')denied++});const detach=a.agent.onApprovalRequest(e=>{if(e.sessionId!==id)return;if(e.call.name==='schedule_create')approvals++;void a.agent.approvalResponse(id,e.call.id,'no')});try{const r=await run(id,'Create a paused schedule named QA Must Not Save for 2099-12-31T10:00:00-05:00. Its exact prompt is say QA-DENIED.');const tasks=await a.cron.list();return {ok:r.ok,approvals,denied,matched:tasks.tasks?.filter(t=>t.name==='QA Must Not Save').length||0}}finally{trace();detach()}})()`,r=>({passed:r?.ok===true&&r.approvals>=1&&r.denied>=1&&r.matched===0,detail:r?.matched===0?'Denied job is absent from persisted scheduler.':'Unexpected saved job.'}))
}
