import { isRoutineBrowserAction, isAutoBrowserAction, type SessionPermission } from '../../src/types/browserControl.js'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, parse } from 'node:path'
import { homedir } from 'node:os'
import { isWorkspaceLocationDiagnostic, parseWindowsNetstatDiagnostic, localPortDiagnosticCommand } from './windowsDiagnostics.js'

export type { SessionPermission } from '../../src/types/browserControl.js'
const nonMutating = new Set([
  'read_file','list_files','search_files','glob','web_fetch','web_search','view_image','think','recall',
  'git_status','git_diff','git_log','bash_output','ask_user','create_task','update_task','exit_plan_mode',
  'browser_read','browser_screenshot','browser_inspect','document_list','document_read','notes_list','email_search','email_read','calendar_list',
  'screenshot_preview',
])

export function canTrustWorkspace(cwd: string): boolean {
  try {
    const root = realpathSync(cwd === '~' ? homedir() : cwd)
    const home = realpathSync(homedir())
    const homeRelativeToRoot = relative(root, home)
    const containsHome = !isAbsolute(homeRelativeToRoot) && homeRelativeToRoot !== '..' && !homeRelativeToRoot.startsWith('../') && !homeRelativeToRoot.startsWith('..\\')
    return lstatSync(root).isDirectory() && root !== parse(root).root && !containsHome
  } catch { return false }
}

// Conservative: no shell scripts, network actions, external services, deletions,
// bulk replacements, overwrite writes, symlinks, or hidden/config paths.
export function routineWorkspaceEdit(name: string, args: Record<string, unknown>, cwd: string): boolean {
  if (!['write_file','edit_file'].includes(name) || !canTrustWorkspace(cwd)) return false
  const raw = args.path ?? args.file_path ?? args.filepath ?? args.filename
  if (typeof raw !== 'string' || !raw || raw.startsWith('~')) return false
  try {
    const root = realpathSync(cwd)
    const target = resolve(cwd, raw)
    const rel = relative(resolve(cwd), target)
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) return false
    const parts = rel.split(/[\\/]/)
    if (parts.some(p => p.startsWith('.') || ['node_modules','secrets','credentials'].includes(p.toLowerCase()))) return false
    let probe = target
    while (!existsSync(probe)) {
      if (dirname(probe) === probe) return false
      probe = dirname(probe)
    }
    const actual = relative(root,realpathSync(probe))
    if (actual === '..' || actual.startsWith('../') || actual.startsWith('..\\') || isAbsolute(actual)) return false
    // Reject symlink/junction components rather than trust redirected paths.
    let cursor = target
    while (cursor !== resolve(cwd)) {
      try { if(lstatSync(cursor).isSymbolicLink()) return false } catch { /* new path */ }
      cursor = dirname(cursor)
    }
    if (name === 'write_file') return !existsSync(target) && typeof (args.content ?? args.text ?? args.data) === 'string'
    if (args.replaceAll || !existsSync(target) || !lstatSync(target).isFile() || lstatSync(target).nlink !== 1 || lstatSync(target).size > 1_000_000) return false
    const oldText = args.oldText, newText = args.newText
    if (typeof oldText !== 'string' || typeof newText !== 'string' || !oldText.trim() || !newText.trim()) return false
    const content = readFileSync(target,'utf8')
    return content.includes(oldText) && content.indexOf(oldText) === content.lastIndexOf(oldText) && content.trim() !== oldText.trim()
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

export function requiresSessionApproval(mode: SessionPermission, name: string, args: Record<string, unknown>, cwd: string, creator = false, browser = false): boolean {
  // web_fetch supports arbitrary HTTP methods and headers, so only ordinary
  // read requests can use the no-approval path.
  if (name === 'web_fetch') {
    const method = String(args.method ?? 'GET').toUpperCase()
    const headers = args.headers
    return !['GET', 'HEAD'].includes(method) || (headers != null && (typeof headers !== 'object' || Object.keys(headers).length > 0))
  }
  if (nonMutating.has(name)) return false
  if (['browser_tabs','browser_bookmarks'].includes(name) && args.operation === 'list') return false
  if (browser && mode === 'browser-auto' && isAutoBrowserAction(name,args)) return false
  if (browser && mode === 'trusted' && isRoutineBrowserAction(name,args)) return false
  // Trusted coding sessions may inspect the workspace location and numeric Windows sockets/PIDs.
  // The dispatcher runs these diagnostics with fixed executable/argv; Creator
  // and all other shell commands retain their explicit approval gate.
  if (mode === 'trusted' && !creator && !browser && name === 'inspect_local_ports' && canTrustWorkspace(cwd) && localPortDiagnosticCommand(args.ports)) return false
  if (mode === 'trusted' && !creator && !browser && name === 'run_command' && canTrustWorkspace(cwd) && (isWorkspaceLocationDiagnostic(args.command) || parseWindowsNetstatDiagnostic(args.command))) return false
  if (creator && ['write_file','edit_file'].includes(name)) {
    const raw=args.path??args.file_path??args.filepath??args.filename
    // Only ordinary new text notes/metadata and focused textual edits can
    // qualify. Media, previous render records and source contents still ask.
    if(typeof raw!=='string'||!['.txt','.md','.json','.srt','.vtt','.csv'].includes(extname(raw).toLowerCase()))return true
    if(raw.split(/[\\/]/).some(part=>/^review/i.test(part)||/^manifest\.json$/i.test(part)||/^edit-plan\.json$/i.test(part)))return true
  }
  return browser || mode !== 'trusted' || !routineWorkspaceEdit(name,args,cwd)
}
