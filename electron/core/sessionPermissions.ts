import { isRoutineBrowserAction, isAutoBrowserAction, browserHttpUrl, BROWSER_TOOL_NAMES, type SessionPermission } from '../../src/types/browserControl.js'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, parse, sep, win32, join } from 'node:path'
import { homedir } from 'node:os'
import { isWorkspaceLocationDiagnostic, parseWindowsNetstatDiagnostic, localPortDiagnosticCommand } from './windowsDiagnostics.js'
import { safePreviewUrl } from './previewSafety.js'
import { parsePublicWebUrl } from './publicWeb.js'
import { inspectWorkspaceCopy } from './workspaceCopy.js'

export type { SessionPermission } from '../../src/types/browserControl.js'
export type PermissionReason =
  | 'read-only' | 'run-local' | 'trusted-workspace-edit' | 'trusted-diagnostic' | 'trusted-preview'
  | 'trusted-browser' | 'browser-auto' | 'review-required' | 'external-action' | 'sensitive-browser'
  | 'private-workspace' | 'unsafe-path' | 'registered-extension' | 'unknown-tool' | 'invalid-arguments'
  | 'persistent-change' | 'credential-related' | 'unsafe-edit' | 'shell-command' | 'untrusted-workspace'
export interface PermissionDecision {
  decision: 'allow' | 'ask' | 'deny'
  /** Stable machine reason code. */
  code: PermissionReason
  /** User-facing explanation (never includes file contents or credentials). */
  reason: string
}
export interface PermissionContext {
  creator?: boolean
  browser?: boolean
  privateWorkspace?: boolean
  /** Set from the actual runtime capability registry, never from model arguments. */
  registered?: boolean
}
const allow = (code: PermissionReason, reason: string): PermissionDecision => ({ decision: 'allow', code, reason })
const ask = (code: PermissionReason, reason: string): PermissionDecision => ({ decision: 'ask', code, reason })
const deny = (code: PermissionReason, reason: string): PermissionDecision => ({ decision: 'deny', code, reason })
const readOnlyTools = new Set([
  'read_file','list_files','search_files','glob','web_search','view_image','recall',
  'git_status','git_diff','git_log','bash_output','browser_read','browser_screenshot','browser_inspect',
  'document_list','document_read','notes_list','email_search','email_read','calendar_list','screenshot_preview',
])
// These update only the current run's coordination state (not files, accounts, or scheduled jobs).
const runLocalTools = new Set(['think','ask_user','create_task','update_task','exit_plan_mode'])
const privateTools = new Set(['think','ask_user','email_search','email_read','email_send','calendar_list','calendar_add','read_file','list_files','search_files','glob'])
const browserTools = new Set<string>(BROWSER_TOOL_NAMES)
const nativeTools = new Set([
  ...readOnlyTools,...runLocalTools,...browserTools,
  'web_fetch','write_file','edit_file','copy_file','inspect_local_ports','run_command','run_background_command','kill_bash',
  'open_preview','pixel_match','document_write','document_append','document_create','note_add','task_add','task_toggle',
  'email_send','calendar_add','notebook_edit','remember','forget','git_commit','creator_step',
  'plugin_wikipedia_search','plugin_github_repo','plugin_us_weather',
])
const scheduleTools = new Set(['schedule_list','schedule_create','schedule_pause','schedule_resume'])
const workspacePathTools = new Set(['read_file','view_image','list_files','search_files','glob','write_file','edit_file','notebook_edit'])
const pathArg = (args: Record<string, unknown>): unknown => args.path ?? args.file_path ?? args.filepath ?? args.filename
const outside = (rel: string): boolean => isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')
const lstatIfPresent = (p: string) => { try { return lstatSync(p) } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null; throw err } }
const MAX_AUTOMATIC_BYTES = 1_000_000

export function canTrustWorkspace(cwd: string): boolean {
  try {
    const selected = cwd === '~' ? homedir() : cwd
    // Trusted permissions must not follow a retargetable selected junction/symlink.
    if (!lstatSync(selected).isDirectory() || lstatSync(selected).isSymbolicLink()) return false
    const root = realpathSync(selected)
    const home = realpathSync(homedir())
    return root !== parse(root).root && outside(relative(root, home))
  } catch { return false }
}

interface WorkspacePath { target: string; root: string; parts: string[]; linked: boolean; exists: boolean }
/** Resolve only paths inside the chosen canonical workspace, including nonexistent
 * targets. Inspect each existing component without following a dangling link.
 * The executor independently checks containment again before actual I/O. */
function inspectWorkspacePath(cwd: string, raw: unknown): WorkspacePath | null {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || Array.from(raw).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || /^[\\/]{2}/.test(raw)) return null
  try {
    if (process.platform !== 'win32' && win32.isAbsolute(raw) && !isAbsolute(raw)) return null
    const expanded = raw === '~' ? homedir() : raw.startsWith('~/') || raw.startsWith('~\\') ? join(homedir(),raw.slice(2)) : raw
    const selected = resolve(cwd), root = realpathSync(selected), target = resolve(selected, expanded)
    const rel = relative(selected, target)
    if (outside(rel)) return null
    const parts = rel.split(sep).filter(Boolean)
    // NTFS alternate streams, DOS devices, and stripped suffixes can alias a
    // different file than the one displayed in approval UI. Refuse on Windows.
    if (process.platform === 'win32' && parts.some(p => /[:*?"<>|]/.test(p) || /[ .]$/.test(p) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p))) return null
    const canonicalParts: string[] = []
    let probe = selected, linked = lstatSync(selected).isSymbolicLink(), exists = true
    for (const part of parts) {
      probe = resolve(probe, part)
      const stat = lstatIfPresent(probe)
      if (!stat) { exists = false; break }
      if (stat.isSymbolicLink()) linked = true
      const actual = relative(root, realpathSync(probe))
      if (outside(actual)) return null
      if (stat.isSymbolicLink()) {
        // A harmless-looking link may resolve to a credential or protected
        // config path inside the project. Classify the real path too.
        for (const part of actual.split(sep).filter(Boolean)) if (!parts.includes(part)) canonicalParts.push(part)
      }
    }
    return { target, root, parts: [...parts, ...canonicalParts], linked, exists }
  } catch { return null }
}

/** Conservative names that may contain credentials or auth state. Do not show
 * their contents in approval. Ordinary workspace search is still scoped by
 * the executor; this is a direct-file boundary, not a secret scanner. */
function credentialPath(parts: string[]): boolean {
  return parts.some(p => /^(?:\.env(?:\.|$)|\.ssh$|\.aws$|\.gnupg$|\.npmrc$|\.netrc$|\.pypirc$|\.git-credentials$|secrets?(?:[._-]|$)|credentials?(?:[._-]|$)|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.|$)|auth(?:[-_]token|[-_]credentials)(?:[._-]|$)|(?:private|api)[-_]keys?(?:[._-]|$)|(?:auth|oauth|tokens?|passwords?)\.(?:json|ini|ya?ml|toml|txt)$|\.codemaxxing(?:-mac)?$|\.hermes$)/i.test(p) || /\.(?:pem|key|pfx|p12|kdbx|keystore)$/i.test(p))
}
// Lexical path-name hint only, for callers that need to exclude obvious
// credential files from a broad search. Symlinks and real paths must still
// be validated by the actual filesystem boundary.
export function isCredentialLikeWorkspacePath(path: string): boolean {
  return credentialPath(path.split(/[\\/]+/).filter(Boolean))
}
function protectedEditPath(parts: string[]): boolean {
  return credentialPath(parts) || parts.some(p => p.startsWith('.') || ['node_modules','dist-electron'].includes(p.toLowerCase()) || /\.(?:sh|bash|zsh|fish|ps1|cmd|bat|vbs|reg|exe|dll|so|dylib|msi|com|lnk|desktop|appimage|jar)$/i.test(p) || /^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|dockerfile(?:\..*)?|makefile|justfile|procfile)$/i.test(p))
}

/** Exact unique matches or the same unambiguous trailing-whitespace fallback
 * used by executeTool('edit_file'). Never auto-approve a whole-file rewrite. */
function uniqueFocusedEdit(content: string, oldText: string): boolean {
  if (content.includes(oldText)) return content.indexOf(oldText) === content.lastIndexOf(oldText) && content.trim() !== oldText.trim()
  const trimEnd = (line: string) => line.replace(/[ \t]+$/, '')
  const lines = content.split('\n'), oldLines = oldText.split('\n').map(trimEnd)
  // Bound comparison cost before trying the whitespace fallback. Larger or
  // whole-file replacements can still be reviewed explicitly.
  if (oldLines.length >= lines.length || oldLines.length > 2_000 || lines.length * oldLines.length > 4_000_000) return false
  let count = 0
  for (let i = 0; i + oldLines.length <= lines.length; i++) {
    if (oldLines.every((line, j) => trimEnd(lines[i + j]) === line) && ++count > 1) return false
  }
  return count === 1
}

// Conservative: no shell scripts, network actions, external services, deletions,
// bulk replacements, overwrite writes, symlinks, credential/config paths, or binary files.
export function routineWorkspaceEdit(name: string, args: Record<string, unknown>, cwd: string): boolean {
  if (!['write_file','edit_file'].includes(name) || !canTrustWorkspace(cwd)) return false
  const raw = pathArg(args)
  if (typeof raw !== 'string' || raw.startsWith('~')) return false
  const path = inspectWorkspacePath(cwd, raw)
  if (!path || !path.parts.length || path.linked || protectedEditPath(path.parts)) return false
  try {
    if (name === 'write_file') {
      const content = args.content ?? args.text ?? args.data
      return !path.exists && typeof content === 'string' && !content.includes('\0') && Buffer.byteLength(content,'utf8') <= MAX_AUTOMATIC_BYTES
    }
    if (args.replaceAll || !path.exists) return false
    const st = lstatSync(path.target)
    if (!st.isFile() || st.nlink !== 1 || st.size > MAX_AUTOMATIC_BYTES) return false
    const oldText = args.oldText, newText = args.newText
    if (typeof oldText !== 'string' || typeof newText !== 'string' || !oldText.trim() || !newText.trim() || oldText === newText || Buffer.byteLength(oldText,'utf8') > MAX_AUTOMATIC_BYTES || newText.includes('\0') || Buffer.byteLength(newText,'utf8') > MAX_AUTOMATIC_BYTES) return false
    const content = readFileSync(path.target,'utf8')
    return !content.includes('\0') && !content.includes('\uFFFD') && uniqueFocusedEdit(content,oldText)
  } catch { return false }
}

export function canTrustSession(mode: string, cwd: string): boolean {
  return mode === 'browser' || (mode === 'code' || mode === 'creator') && canTrustWorkspace(cwd)
}
export function canUseSessionPermission(permission: SessionPermission, mode: string, cwd: string, privateWorkspace = false): boolean {
  if (permission === 'ask') return true
  if (privateWorkspace) return false
  return permission === 'browser-auto' ? mode === 'browser' : permission === 'trusted' && canTrustSession(mode,cwd)
}

function sensitiveBrowserTarget(name: string, args: Record<string, unknown>): boolean {
  if (!['browser_click','browser_type','browser_select'].includes(name)) return false
  // Only classify model-provided target metadata here. Renderer must independently
  // inspect the actual live DOM element because CSS can conceal sensitive labels.
  const labels = [args.selector, name === 'browser_click' ? args.text : undefined]
    .filter((v): v is string => typeof v === 'string').join(' ').replace(/([a-z])([A-Z])/g,'$1 $2')
    .replace(/[^a-z0-9]+/gi,' ').toLowerCase()
  if (/\b(?:password|passwd|passcode|otp|2fa|mfa|credential|credentials|secret|token|pin|cvv|cvc|payment|pay|checkout|purchase|buy|order|confirm|send|delete|remove|unsubscribe|subscribe|withdraw|transfer|authorize|allow|consent|logout|login|register|sign\s*(?:in|up|out)|credit\s*card|card\s*number|one\s*time\s*code|cc\s*(?:number|exp|csc)|account\s*(?:delete|remove|change|settings))\b/.test(labels)) return true
  // Search submits are common harmless browser operations; all other apparent
  // form submissions still need review. Live DOM semantics are checked again.
  const search = /\b(?:search|query|q)\b/.test(labels)
  return !search && (name === 'browser_type' && args.submit === true || /\bsubmit\b/.test(labels))
}
function ordinaryPreviewUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url.trim()) return false
  try { const safe = new URL(safePreviewUrl(url)); return !safe.search && !safe.hash && safe.hostname !== '[::1]' } catch { return false }
}
function ordinaryWebRead(args: Record<string, unknown>): boolean {
  const method = String(args.method ?? 'GET').toUpperCase()
  const h = args.headers
  return ['GET','HEAD'].includes(method) && (h == null || !Array.isArray(h) && typeof h === 'object' && Object.keys(h).length === 0)
}

/** Single decision source: allow, request explicit review, or reject. A caller
 * must still enforce advertised capabilities and revalidate after awaiting UI
 * approval/hooks. Passing a model-provided registry flag is not authorized. */
export function decideSessionPermission(mode: SessionPermission, name: string, args: Record<string, unknown>, cwd: string, context: PermissionContext = {}): PermissionDecision {
  const {creator=false,browser=false,privateWorkspace=false,registered}=context
  if (registered === false || !nativeTools.has(name) && !(registered === true)) return deny('unknown-tool','This tool is not available in the current session.')
  if (privateWorkspace && !privateTools.has(name)) return deny('private-workspace','Private connected-account chats cannot use unrelated tools or send their data to other services.')
  // A stale or incompatible auto grant never extends into another mode.
  if (privateWorkspace || mode === 'browser-auto' && !browser || mode !== 'trusted' && mode !== 'browser-auto') mode='ask'
  if (scheduleTools.has(name)) {
    if (registered !== true) return deny('unknown-tool','Scheduling is not available in this session.')
    return name === 'schedule_list' ? allow('read-only','List schedules in the available scope without changing them.') : ask('persistent-change','Creating, pausing or resuming a schedule changes future activity; review this action once.')
  }
  if (name === 'copy_file') {
    if (creator || browser) return deny('unknown-tool','Exact file copy is available only in a dedicated local coding session.')
    const checked=inspectWorkspaceCopy(cwd,args)
    if (!checked.ok) return deny('unsafe-path',checked.reason)
    const {root,sourceParts,destinationParts,sourceStat}=checked.plan
    if (credentialPath(sourceParts) || credentialPath(destinationParts) || isCredentialLikeWorkspacePath(root)) return ask('credential-related','This copy may involve credentials or authentication data. Review both file paths before copying.')
    if (mode!=='trusted' || !canTrustWorkspace(cwd)) return ask('untrusted-workspace','Review this exact new-file copy before it runs.')
    if (protectedEditPath(sourceParts) || protectedEditPath(destinationParts) || sourceStat.size>MAX_AUTOMATIC_BYTES) return ask('unsafe-edit','Copying protected/configuration files or larger data needs explicit review.')
    return allow('trusted-workspace-edit','Copy an ordinary small unlinked project file to an exclusive new in-project path. Actual bytes will be verified.')
  }
  if (workspacePathTools.has(name)) {
    const optional = ['list_files','search_files','glob'].includes(name)
    const supplied = pathArg(args)
    const raw = optional && (supplied == null || supplied === '') ? '.' : supplied
    const path = inspectWorkspacePath(cwd, raw)
    if (!path) return deny('unsafe-path',creator && name === 'read_file'
      ? 'This reference is invalid, inaccessible, or outside the selected Creator workspace. Do not retry it through shell or another tool. Ask the user to select Add reference files to import the text, or place it inside their project.'
      : 'The requested path is invalid, inaccessible, or outside the selected workspace. Do not work around this denial through another tool; ask the user to select the correct project.')
    if (credentialPath(path.parts) || isCredentialLikeWorkspacePath(path.root)) return ask('credential-related','This path may contain credentials or authentication data; review before reading or changing it.')
    if (name === 'read_file' || name === 'view_image') {
      if (path.linked) return ask('unsafe-path','The file is reached through a linked path; review its destination before reading it.')
      if (path.exists) {
        try { if (lstatSync(path.target).nlink > 1) return ask('unsafe-path','The file has multiple hard links; review before reading it.') } catch { return deny('unsafe-path','The requested file is unavailable.') }
      }
    }
  }
  if (name === 'web_fetch') {
    try { if (typeof args.url !== 'string') throw Error(); parsePublicWebUrl(args.url) } catch { return deny('invalid-arguments','Public web research requires an ordinary public HTTP(S) URL without credentials or custom ports.') }
    return ordinaryWebRead(args) ? allow('read-only','Read a public web page without custom headers or changes.') : ask('external-action','HTTP methods or custom headers can send information or change remote state; review the request.')
  }
  if (readOnlyTools.has(name)) return allow('read-only','Read-only action in the current capability scope.')
  if (runLocalTools.has(name)) return allow('run-local','Coordination inside this run; no account, file, or scheduled changes.')
  if (browserTools.has(name)) {
    if (['browser_tabs','browser_bookmarks'].includes(name) && args.operation === 'list') return allow('read-only','Read the current browser tabs or saved sites.')
    if (name === 'browser_navigate' && !browserHttpUrl(args.url)) return deny('invalid-arguments','Browser navigation requires a valid HTTP(S) URL without embedded credentials.')
    if (sensitiveBrowserTarget(name,args)) return ask('sensitive-browser','This target may submit, purchase, authenticate, or change account data; complete sensitive actions explicitly in the page.')
    if (browser && mode === 'browser-auto' && isAutoBrowserAction(name,args)) return allow('browser-auto','Ordinary navigation or interaction under this conversation’s browser-auto grant; the page rechecks the resolved control.')
    if (browser && mode === 'trusted' && isRoutineBrowserAction(name,args)) return allow('trusted-browser','Routine browser navigation or tab management under this conversation’s trust grant.')
    return ask('review-required','This browser action is not covered by the current conversation’s browser permission.')
  }
  if (name === 'run_command' || name === 'inspect_local_ports') {
    if (mode === 'trusted' && !creator && !browser && canTrustWorkspace(cwd)) {
      const diagnostic = name === 'inspect_local_ports' ? localPortDiagnosticCommand(args.ports) : isWorkspaceLocationDiagnostic(args.command) || parseWindowsNetstatDiagnostic(args.command)
      if (diagnostic) return allow('trusted-diagnostic','A fixed read-only workspace or local-port diagnostic; no model-supplied shell execution.')
    }
    return ask('shell-command','Commands can execute code or affect files and services; this command is not an approved fixed diagnostic.')
  }
  if (['run_background_command','kill_bash'].includes(name)) return ask('shell-command','Starting or stopping a process can affect the computer; review this action.')
  if (name === 'open_preview') {
    try { if (typeof args.url !== 'string') throw Error(); safePreviewUrl(args.url) } catch { return deny('invalid-arguments','Preview requires a valid local HTTP(S) development URL.') }
    if (mode === 'trusted' && !creator && !browser && canTrustWorkspace(cwd) && ordinaryPreviewUrl(args.url)) return allow('trusted-preview','Open the isolated local development preview under this workspace’s trust grant.')
    return ask('review-required','Opening this preview is not covered by routine workspace trust.')
  }
  if (['write_file','edit_file'].includes(name)) {
    if (mode !== 'trusted' || browser || !canTrustWorkspace(cwd)) return ask('untrusted-workspace','A file change requires review unless this dedicated workspace is explicitly trusted.')
    const path = inspectWorkspacePath(cwd,pathArg(args))
    if (!path || !path.parts.length) return deny('unsafe-path','File changes must target a valid file inside the selected workspace.')
    if (creator && (!['.txt','.md','.json','.srt','.vtt','.csv'].includes(extname(path.target).toLowerCase()) || path.parts.some(p=>/^review/i.test(p)||/^manifest\.json$/i.test(p)||/^edit-plan\.json$/i.test(p)))) return ask('unsafe-edit','Creator output, source media, and existing render plans must be reviewed.')
    if (routineWorkspaceEdit(name,args,cwd)) return allow('trusted-workspace-edit','Ordinary new file or single focused edit in your trusted workspace.')
    return ask('unsafe-edit','Overwrite, bulk or ambiguous edit, protected/configuration path, linked file, or large change needs review.')
  }
  if (['email_send','calendar_add','git_commit'].includes(name)) return ask('external-action','This can send information, change your account, or record a commit; review the action once.')
  if (['document_write','document_append','document_create','note_add','task_add','task_toggle','notebook_edit','remember','forget'].includes(name)) return ask('persistent-change','This changes saved data; review it before it is applied.')
  if (nativeTools.has(name)) return ask('review-required','This action is not covered by the automatic permission grant.')
  return ask('registered-extension','This registered extension may have external or persistent effects; review the exact call.')
}

/** Compatibility for old call sites/tests: anything other than allow requires
 * review there. The structured dispatcher uses deny as terminal, not an ask. */
export function requiresSessionApproval(mode: SessionPermission, name: string, args: Record<string, unknown>, cwd: string, creator = false, browser = false): boolean {
  return decideSessionPermission(mode,name,args,cwd,{creator,browser}).decision !== 'allow'
}
