/**
 * Authoritative tool-call facts, recorded by the runtime rather than inferred
 * from the model's prose. Legacy text adapters only earn a successful mutation
 * from a known native success receipt; arbitrary stdout, MCP text and unknown
 * extensions are not proof of an effect.
 *
 * Never put arguments, tool content, raw errors, paths, account names, URLs, or
 * the model's claims into a fact or completion footer.
 */
export type ActionOutcomeStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'denied' | 'unverified'
export type ActionOutcomeKind = 'action' | 'observation'

/** An extension dispatcher's explicit result. Not a claim made by a model. */
export interface StructuredToolResult {
  ok: boolean
  message?: string
  status?: 'ok' | 'success' | 'succeeded' | 'paused' | 'scheduled' | 'active' | 'pending' | 'denied' | 'failed' | 'error'
  action?: string
  task?: { enabled: boolean }
}
export interface ToolOutcomeEvent {
  id: string
  name: string
  args?: Record<string, unknown>
  status: 'pending' | 'running' | 'done' | 'error' | 'denied' | 'interrupted'
  result?: unknown
}
export interface ActionOutcome {
  readonly id: string
  readonly name: string
  readonly kind: ActionOutcomeKind
  readonly status: ActionOutcomeStatus
  readonly fact: string
}

interface Descriptor {
  label: string
  kind: ActionOutcomeKind
  /** Explicit receipt emitted by the native dispatcher, not arbitrary prose. */
  receipt?: RegExp
  success?: string
}
const observation = (label: string): Descriptor => ({label,kind:'observation'})
const action = (label:string,receipt?:RegExp,success?:string):Descriptor=>({label,kind:'action',receipt,success})

const hasOwn=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key)

const DESCRIPTORS: Readonly<Record<string,Descriptor>> = Object.freeze({
  read_file: observation('File read'),
  list_files: observation('File listing'),
  search_files: observation('File search'),
  inspect_local_ports: observation('Port inspection'),
  view_image: observation('Image inspection'),
  screenshot_preview: observation('Preview screenshot'),
  browser_read: observation('Browser page read'),
  browser_screenshot: observation('Browser screenshot'),
  browser_inspect: observation('Browser inspection'),
  pixel_match: observation('Visual comparison'),
  document_read: observation('Document read'),
  document_list: observation('Document listing'),
  notes_list: observation('Notes and tasks listing'),
  email_search: observation('Email search'),
  email_read: observation('Email read'),
  calendar_list: observation('Calendar lookup'),
  glob: observation('Path matching'),
  web_fetch: observation('Page retrieval'),
  web_search: observation('Web search'),
  think: observation('Reasoning step'),
  ask_user: observation('Question'),
  bash_output: observation('Background command observation'),
  recall: observation('Memory lookup'),
  git_status: observation('Git status'),
  git_diff: observation('Git diff'),
  git_log: observation('Git history'),
  plugin_wikipedia_search: observation('Wikipedia search'),
  plugin_github_repo: observation('Public repository lookup'),
  plugin_us_weather: observation('Weather lookup'),
  schedule_list: observation('Schedule listing'),
  write_file: action('File write', /^✅ Wrote \d+ bytes to /, 'File write completed.'),
  copy_file: action('Exact file copy', /^✅ Copied \d+ bytes exactly \(SHA-256 verified\) to /, 'File copied byte-for-byte and verified by SHA-256.'),
  edit_file: action('File edit', /^✅ Edited /, 'File edit completed.'),
  notebook_edit: action('Notebook edit', /^✅ Notebook /, 'Notebook edit completed.'),
  run_command: action('Command'), // An arbitrary command's stdout is not proof of an external effect.
  run_background_command: action('Background command', /^✅ Started in background \(id /, 'Background process started; its eventual result is not yet verified.'),
  kill_bash: action('Stop background command', /^Sent SIGTERM to /, 'Termination signal sent; process exit has not been verified.'),
  open_preview: action('Preview open', /^Local server responded at [^\r\n]+; opened the Preview panel\./, 'Local preview responded and was opened; rendering still needs verification.'),
  browser_navigate: action('Browser navigation', /^Opened in the browser — /, 'Browser navigation completed; page-level outcomes are not verified.'),
  browser_click: action('Browser click', /^Clicked\. Use browser_read or browser_screenshot/, 'Browser click completed; resulting page or external effect still needs verification.'),
  browser_type: action('Browser input', /^Typed(?:\. Use browser_type| and submitted\. Now on:)/, 'Browser input completed; any external submission outcome still needs verification.'),
  browser_scroll: action('Browser scroll', /^Scrolled /, 'Browser scroll completed.'),
  browser_history: action('Browser history navigation', /^Done\. /, 'Browser history navigation completed; resulting page still needs verification.'),
  browser_select: action('Browser selection', /^Done\. /, 'Browser selection completed; resulting page still needs verification.'),
  document_write: action('Document update', /^Updated "/, 'Document updated.'),
  document_append: action('Document append', /^Appended to "/, 'Document appended.'),
  document_create: action('Document creation', /^Created "/, 'Document created.'),
  note_add: action('Note creation', /^Added note: "/, 'Note created.'),
  task_add: action('Task creation', /^Added task: "/, 'Task created.'),
  task_toggle: action('Task toggle', /^Toggled the task\.$/, 'Task toggled.'),
  email_send: action('Email send', /^Email sent to /, 'Email provider reported the message sent; recipient delivery has not been verified.'),
  calendar_add: action('Calendar addition', /^Added "[\s\S]*" to your calendar\.$/, 'Calendar provider reported the event added.'),
  create_task: action('Work checklist creation', /^Task #\d+ created\.$/, 'Work checklist item created.'),
  update_task: action('Work checklist update', /^Task #\d+ updated to /, 'Work checklist item updated.'),
  exit_plan_mode: action('Plan capture', /^Plan captured\. Ready to execute:/, 'Plan captured; planned actions are not yet performed.'),
  remember: action('Memory save', /^Saved memory #\d+ /, 'Memory saved.'),
  forget: action('Memory removal', /^Forgot memory #\d+\.$/, 'Memory removed.'),
  git_commit: action('Git commit', /^\[[^\r\n\]]{1,200} [a-f0-9]{7,40}\] /i, 'Git commit created locally; pushing was not verified.'),
  creator_step: action('Creator step', /^Creator step completed\.$/, 'Creator step completed; exported content still needs inspection.'),
  schedule_create: action('Schedule creation'),
  schedule_pause: action('Schedule pause'),
  schedule_resume: action('Schedule resume'),
})

function getDescriptor(name:string,args?:Record<string,unknown>):Descriptor {
  if(name==='browser_tabs'){
    if(args?.operation==='list')return observation('Browser tab listing')
    if(args?.operation==='open')return action('Browser tab open',/^Browser open completed\./,'Browser tab opened.')
    if(args?.operation==='switch')return action('Browser tab switch',/^Browser switch completed\./,'Browser tab switched.')
    if(args?.operation==='close')return action('Browser tab close',/^Browser close completed\./,'Browser tab closed.')
    return action('Browser tab operation')
  }
  if(name==='browser_bookmarks'){
    if(args?.operation==='list')return observation('Browser favorite listing')
    if(args?.operation==='save')return action('Browser favorite save',/^(?:Already saved to Pinned shortcuts\.|Saved to Pinned shortcuts: )/,'Browser favorite saved.')
    if(args?.operation==='remove')return action('Browser favorite removal',/^Removed the pinned favorite\.$/,'Browser favorite removed.')
    return action('Browser favorite operation')
  }
  return hasOwn(DESCRIPTORS,name)?DESCRIPTORS[name]:action('External or unrecognized tool')
}

const SCHEDULE_TOOL_NAMES = new Set(['schedule_list','schedule_create','schedule_pause','schedule_resume'])
function safeToolName(name:string):string {
  return hasOwn(DESCRIPTORS,name)||name==='browser_tabs'||name==='browser_bookmarks'?name:'external_tool'
}
function safeCallId(id:string):string {
  // Provider call IDs are correlation keys, not user-visible facts. Bound them
  // before passing across IPC; omit controls or object-shaped IDs.
  return typeof id==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(id)?id:'unknown_call'
}
function structuredResult(name:string,result:unknown):StructuredToolResult|null {
  let value:unknown=result
  // Legacy schedule bridge may serialize its authoritative typed result before
  // passing it to this classifier. Never parse arbitrary MCP/file/web text as
  // a trusted success receipt. Bound the parse to prevent unbounded allocation.
  if(typeof value==='string'&&SCHEDULE_TOOL_NAMES.has(name)&&value.length<=256*1024){
    try{ value=JSON.parse(value) }catch{return null}
  }
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  if(!hasOwn(value,'ok')||typeof (value as StructuredToolResult).ok!=='boolean')return null
  return value as StructuredToolResult
}

function classifySchedule(name:string,result:StructuredToolResult|null):{status:ActionOutcomeStatus;fact?:string}{
  if(!result)return {status:'unverified'}
  if(result.status==='denied')return {status:'denied'}
  if(result.status==='pending')return {status:'pending'}
  if(!result.ok||result.status==='error'||result.status==='failed')return {status:'failed'}
  if(result.action!==name.slice('schedule_'.length))return {status:'unverified'}
  if(name==='schedule_list')return {status:'succeeded'}
  // A persisted scheduler row, not success-looking prose, proves the state.
  if(typeof result.task?.enabled!=='boolean')return {status:'unverified'}
  if(name==='schedule_create')return {status:'succeeded',fact: result.task.enabled
    ? 'Schedule saved and enabled.' : 'Schedule saved and paused; it will not run until resumed.'}
  if(name==='schedule_pause'&&result.task.enabled===false)return {status:'succeeded',fact:'Schedule paused.'}
  if(name==='schedule_resume'&&result.task.enabled===true)return {status:'succeeded',fact:'Schedule resumed.'}
  return {status:'unverified'}
}

/** Only anchored native negative receipts; do not scan arbitrary documents,
 * web page contents, command output bodies, or error-like words in a diff. */
function failureReceipt(result:string,name:string):ActionOutcomeStatus|null {
  const text=result.trimStart().slice(0,1200)
  if(!text)return null
  // read_file returns arbitrary file bytes, and ask_user returns arbitrary
  // human text. A file beginning with "Error:" or a reply beginning with
  // "Could not" is still an observation, not a tool failure. Restrict these
  // legacy adapters to their own specific failure receipts.
  if(name==='read_file'){
    if(/^(?:Error: (?:Missing required 'path' argument\.|Empty or missing path argument|Path argument must be a string|Path escapes project root:|File not found:|Expected an ordinary file\.|File exceeds the 10 MiB read limit\.)|Error reading file:)/.test(text))return 'failed'
    return null
  }
  if(name==='ask_user'){
    return /^(?:Error: question is required\.|Error: ask_user is not available in this environment\.)$/.test(text)?'failed':null
  }
  if(/^(?:Interrupted before a result was recorded|Canceled before execution|Cancelled before execution|Command cancelled before it started|Creator step cancelled before starting)/i.test(text))return 'unverified'
  if(/^(?:Permission changed before the action ran|Creator step changed or requires approval|Tool call '[^\r\n]+' (?:was denied|blocked)|Blocked:)/i.test(text))return 'denied'
  if(/^(?:Error(?::|\s(?:reading|writing|editing|copying|listing|searching|viewing|globbing|fetching|saving|recalling))|Could not\b|Failed to\b|Command (?:failed|timed out|cancelled|canceled|exceeded)|Diagnostic unavailable:|Invalid or unsupported port diagnostic:|Creator step (?:blocked|failed|cancelled)|Creator toolkit not installed\.|Browser action failed:|MCP tool error\b|Git read failed:|git (?:add|commit) failed:|Unknown tool:|Plugin request failed:|Plugin is disabled\.|Unknown plugin\.|Preview not ready\b|Search cancelled\.|Preview check cancelled\.|Memory unavailable\b|The .{1,80} workspace is not available in this environment\.|The built-in browser is not available in this environment\.|Google email is not available in this conversation\.|Preview(?: screenshot)? is not available in this environment\.|Pixel-match is not available in this environment\.|This is a persistent development server\.|Provide both valid start and end ISO dates)/i.test(text))return 'failed'
  if(name==='web_fetch'&&/^HTTP [45]\d{2}\b/.test(text))return 'failed'
  if(name==='update_task'&&/^Task #\d+ not found\.$/.test(text))return 'failed'
  if(name==='forget'&&/^Memory #-?\d+ not found in this scope\.$/.test(text))return 'failed'
  if(name.startsWith('plugin_')&&/^(?:Enter a public search query|Provide a public GitHub owner|Only public repositories|Provide valid city latitude|No supported US forecast)/.test(text))return 'failed'
  return null
}

function statusFact(descriptor:Descriptor,status:ActionOutcomeStatus,successFact?:string):string {
  switch(status){
    case 'pending':return descriptor.label+' is awaiting approval; completion is not confirmed.'
    case 'running':return descriptor.label+' is in progress; completion is not confirmed.'
    case 'denied':return descriptor.label+' was denied or blocked before execution.'
    case 'failed':return descriptor.kind==='observation'?descriptor.label+' failed; this is not an empty result.':descriptor.label+' did not complete successfully; do not assume the requested effect occurred.'
    case 'unverified':return descriptor.label+' has no verified completion result; check before retrying or claiming success.'
    case 'succeeded':return successFact??descriptor.success??(descriptor.kind==='observation'?descriptor.label+' returned.':descriptor.label+' completed.')
  }
}

export function classifyToolOutcome(event:ToolOutcomeEvent):ActionOutcome {
  const name=event.name
  const descriptor=getDescriptor(name,event.args)
  let status:ActionOutcomeStatus
  let successFact:string|undefined
  if(event.status==='pending'||event.status==='running'||event.status==='denied')status=event.status
  else if(event.status==='interrupted')status='unverified'
  else if(event.status==='error')status='failed'
  else {
    const structured=structuredResult(name,event.result)
    if(SCHEDULE_TOOL_NAMES.has(name)){
      // Handle ordinary runtime failures even if an adapter did not emit the
      // expected structured schedule response.
      const negative=typeof event.result==='string'?failureReceipt(event.result,name):null
      const classification:{status:ActionOutcomeStatus;fact?:string}=structured?classifySchedule(name,structured):{status:negative??'unverified'}
      status=classification.status;successFact=classification.fact
    }else if(structured){
      if(structured.status==='denied')status='denied'
      else if(structured.status==='pending')status='pending'
      else if(!structured.ok||structured.status==='failed'||structured.status==='error')status='failed'
      // A trusted extension returning ok:true is still insufficient proof of
      // an unrecognized side effect. Unrecognized tools are deliberately not
      // described as successful.
      else status=descriptor.kind==='observation'||descriptor.receipt?'succeeded':'unverified'
    }else if(typeof event.result==='string'){
      const negative=failureReceipt(event.result,name)
      if(negative)status=negative
      else if(descriptor.kind==='observation')status='succeeded'
      else status=descriptor.receipt?.test(event.result.trimStart())?'succeeded':'unverified'
    }else status='unverified'
  }
  return Object.freeze({id:safeCallId(event.id),name:safeToolName(name),kind:descriptor.kind,status,fact:statusFact(descriptor,status,successFact)})
}

const MAX_LEDGER_ENTRIES=512
const MAX_SUMMARY_LINES=20
export class ActionOutcomeLedger {
  private readonly outcomes=new Map<string,ActionOutcome>()
  private omittedActions=0
  record(event:ToolOutcomeEvent):ActionOutcome {
    const outcome=classifyToolOutcome(event)
    // Invocation ID is the actual provider's correlation key, not a display label.
    // A denied/pending/running update for the same call must not overshadow an
    // already recorded terminal result if an event arrives late.
    const previous=this.outcomes.get(event.id)
    if(previous && !['pending','running'].includes(previous.status) && ['pending','running'].includes(outcome.status))return previous
    if(!previous&&this.outcomes.size>=MAX_LEDGER_ENTRIES){
      // Preserve actionable outcomes over ordinary reads if a run is very long.
      const observationKey=[...this.outcomes].find(([,value])=>value.kind==='observation')?.[0]
      if(observationKey===undefined && outcome.kind==='observation')return outcome
      const old=observationKey??this.outcomes.keys().next().value
      if(old!==undefined){
        if(this.outcomes.get(old)?.kind==='action')this.omittedActions++
        this.outcomes.delete(old)
      }
    }
    this.outcomes.set(event.id,outcome)
    return outcome
  }
  snapshot():ActionOutcome[]{
    const retained=[...this.outcomes.values()]
    if(this.omittedActions>0)retained.unshift(Object.freeze({id:'omitted-action-outcomes',name:'external_tool',kind:'action',status:'unverified',fact:'Additional older action results are in tool-call history; this receipt is limited to retained calls.'}))
    return retained
  }
  summary():string{return formatVerifiedActionSummary(this.snapshot())}
}

/**
 * The model may claim success despite a denied/failed action, or incorrectly
 * say approval is pending after the tool persisted a schedule. Keep model
 * prose intact but append a separate, authoritative runtime-generated receipt.
 * No summaries for successful routine reads (including empty calendar/search
 * results). Failed or interrupted lookups are retained so a model cannot turn
 * a disconnected calendar or rejected read into a claim of nothing found.
 */
export function formatVerifiedActionSummary(outcomes:readonly ActionOutcome[]):string {
  const counts=new Map<string,number>()
  for(const outcome of outcomes){if(outcome.kind==='action'||outcome.status!=='succeeded')counts.set(outcome.fact,(counts.get(outcome.fact)??0)+1)}
  if(!counts.size)return ''
  const facts=[...counts.entries()]
  const lines=facts.slice(0,MAX_SUMMARY_LINES).map(([fact,count])=>'- '+fact+(count>1?' ('+count+' calls)':''))
  if(facts.length>MAX_SUMMARY_LINES)lines.push('- Additional action outcomes are available in the tool-call history.')
  return '**Verified action and lookup status** (the runtime results below override conflicting wording from the model):\n'+lines.join('\n')
}
export function withVerifiedActionSummary(text:string,outcomes:readonly ActionOutcome[]):string {
  const summary=formatVerifiedActionSummary(outcomes)
  return summary?text+(text?'\n\n':'')+summary:text
}
