import { win32 } from 'node:path'

/** Trusted-mode compatibility for a narrow, read-only diagnostic command.
 * Reconstruct argv from known flags; never execute the supplied shell string
 * or invoke findstr, PATH-resolved commands, redirects, or project scripts. */
export interface WindowsNetstatDiagnostic {
  readonly argv: readonly string[]
  readonly listeningOnly: boolean
  readonly ports: readonly string[]
}

export function isWorkspaceLocationDiagnostic(command: unknown, platform = process.platform): boolean {
  if (typeof command !== 'string') return false
  // Return the actual working directory directly, not a shell alias.
  const match = /^[ \t]*(pwd|Get-Location|cd)[ \t]*$/i.exec(command)
  return Boolean(match && match[0] === command && (match[1].toLowerCase() === 'pwd' || platform === 'win32'))
}

export function parseWindowsNetstatDiagnostic(command: unknown, platform = process.platform): WindowsNetstatDiagnostic | null {
  if (platform !== 'win32' || typeof command !== 'string' || command.length > 512) return null
  // Only horizontal ASCII whitespace. No shell escaping, interpolation,
  // control characters, concatenation, or regex syntax.
  const match = /^[ \t]*netstat(?:\.exe)?[ \t]+(-[ano]{1,3}(?:[ \t]+-[ano]{1,3}){0,2})(?:[ \t]*\|[ \t]*findstr(?:\.exe)?[ \t]+"(LISTENING)")?(?:[ \t]*\|[ \t]*findstr(?:\.exe)?[ \t]+"(:[0-9]{1,5}(?:[ \t]+:[0-9]{1,5}){0,15})")?[ \t]*$/i.exec(command)
  // JS $ also matches before a final newline. The entire original command
  // must match, including its final character.
  if (!match || match[0] !== command) return null
  const flags = match[1].toLowerCase().replace(/[- \t]/g, '')
  if (new Set(flags).size !== flags.length || !flags.includes('n')) return null
  // -n prevents name resolution. -a lists connections/listeners; -o is PID.
  const ports = match[3]?.split(/[ \t]+/).map(port => port.slice(1)) ?? []
  if (ports.some(port => Number(port) <= 0 || Number(port) > 65535)) return null
  return { argv: ['-' + flags], listeningOnly: Boolean(match[2]), ports }
}

export function windowsNetstatExecutable(root: unknown): string | null {
  // A fixed OS path, never a project-local executable or PATH lookup.
  if (typeof root !== 'string' || !/^[A-Za-z]:\\[^:*?"<>|\r\n]+$/.test(root)) return null
  const resolved = win32.resolve(root)
  if (resolved.toLowerCase() !== win32.normalize(root).replace(/\\$/, '').toLowerCase()) return null
  return win32.join(resolved, 'System32', 'netstat.exe')
}

export function filterWindowsNetstatOutput(output: string, diagnostic: WindowsNetstatDiagnostic): string {
  if (!diagnostic.listeningOnly && diagnostic.ports.length === 0) return output
  return output.split(/\r?\n/).filter(line =>
    (!diagnostic.listeningOnly || /\bLISTENING\b/i.test(line)) &&
    (diagnostic.ports.length === 0 || diagnostic.ports.some(port => {
      // Match a complete numeric port, not :80800 for :8080.
      return new RegExp(':' + port + '(?![0-9])').test(line)
    }))
  ).join('\n')
}
