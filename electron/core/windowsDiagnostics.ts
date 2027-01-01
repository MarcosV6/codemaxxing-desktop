import { win32 } from 'node:path'

/** Trusted-mode compatibility for a narrow, read-only diagnostic command.
 * Reconstruct argv from known flags; never execute the supplied shell string
 * or invoke findstr, PATH-resolved commands, redirects, or project scripts. */
export interface WindowsNetstatDiagnostic {
  readonly argv: readonly string[]
  readonly listeningOnly: boolean
  readonly ports: readonly string[]
  readonly format?: 'tcp-listener-table'
}

export function isWorkspaceLocationDiagnostic(command: unknown, platform = process.platform): boolean {
  if (typeof command !== 'string') return false
  // Return the actual working directory directly, not a shell alias.
  const match = /^[ \t]*(pwd|Get-Location|cd)[ \t]*$/i.exec(command)
  return Boolean(match && match[0] === command && (match[1].toLowerCase() === 'pwd' || platform === 'win32'))
}

export function parseWindowsNetstatDiagnostic(command: unknown, platform = process.platform): WindowsNetstatDiagnostic | null {
  if (platform !== 'win32' || typeof command !== 'string' || command.length > 512) return null
  // Some providers emit the PowerShell equivalent instead of netstat. Accept
  // only this read-only pipeline shape, extracting numeric ports. Never run the
  // model's PowerShell, aliases, profiles, or project-controlled scripts.
  const tcp = /^[ \t]*powershell(?:\.exe)?(?:[ \t]+-NoProfile)?[ \t]+-Command[ \t]+"[ \t]*Get-NetTCPConnection[ \t]+-State[ \t]+Listen[ \t]*\|[ \t]*Where-Object[ \t]*\{[ \t]*\$_\.LocalPort[ \t]+-in[ \t]+([0-9]{1,5}(?:[ \t]*,[ \t]*[0-9]{1,5}){0,15})[ \t]*\}[ \t]*\|[ \t]*Select-Object[ \t]+LocalAddress[ \t]*,[ \t]*LocalPort[ \t]*,[ \t]*OwningProcess[ \t]*\|[ \t]*Format-Table(?:[ \t]+-AutoSize)?[ \t]*"[ \t]*$/i.exec(command)
  if (tcp && tcp[0] === command) {
    const ports = tcp[1].split(',').map(port => String(Number(port.trim())))
    if (ports.some(port => Number(port) <= 0 || Number(port) > 65535)) return null
    return { argv: ['-ano'], listeningOnly: true, ports: [...new Set(ports)], format: 'tcp-listener-table' }
  }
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

/** A structured read-only alternative to model-generated shell pipelines. */
export function localPortDiagnosticCommand(ports: unknown, platform = process.platform): string | null {
  if (platform !== 'win32' || !Array.isArray(ports) || ports.length < 1 || ports.length > 16 ||
      ports.some(port => typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)) return null
  return 'powershell -Command "Get-NetTCPConnection -State Listen | Where-Object {$_.LocalPort -in ' +
    [...new Set(ports)].join(',') + '} | Select-Object LocalAddress,LocalPort,OwningProcess | Format-Table"'
}

export function windowsNetstatExecutable(root: unknown): string | null {
  // A fixed OS path, never a project-local executable or PATH lookup.
  if (typeof root !== 'string' || !/^[A-Za-z]:\\[^:*?"<>|\r\n]+$/.test(root)) return null
  const resolved = win32.resolve(root)
  if (resolved.toLowerCase() !== win32.normalize(root).replace(/\\$/, '').toLowerCase()) return null
  return win32.join(resolved, 'System32', 'netstat.exe')
}

export function filterWindowsNetstatOutput(output: string, diagnostic: WindowsNetstatDiagnostic): string {
  if (diagnostic.format === 'tcp-listener-table') {
    // Reconstruct only the three requested columns from the local TCP socket,
    // never match the remote port or print unrelated connections.
    const rows = []
    for (const line of output.split(/\r?\n/)) {
      const row = /^[ \t]*TCP[ \t]+(\S+)[ \t]+(\S+)[ \t]+LISTENING[ \t]+([0-9]+)[ \t]*$/i.exec(line)
      if (!row) continue
      const local = /^(.*):([0-9]+)$/.exec(row[1])
      if (!local || !diagnostic.ports.includes(local[2])) continue
      const address = local[1].replace(/^\[(.*)\]$/, '$1')
      rows.push(`${address.padEnd(40)} ${local[2].padStart(9)} ${row[3].padStart(13)}`)
    }
    return ['LocalAddress'.padEnd(40) + ' ' + 'LocalPort'.padStart(9) + ' ' + 'OwningProcess'.padStart(13), ...rows].join('\n')
  }
  if (!diagnostic.listeningOnly && diagnostic.ports.length === 0) return output
  return output.split(/\r?\n/).filter(line =>
    (!diagnostic.listeningOnly || /\bLISTENING\b/i.test(line)) &&
    (diagnostic.ports.length === 0 || diagnostic.ports.some(port => {
      // Match a complete numeric port, not :80800 for :8080.
      return new RegExp(':' + port + '(?![0-9])').test(line)
    }))
  ).join('\n')
}
