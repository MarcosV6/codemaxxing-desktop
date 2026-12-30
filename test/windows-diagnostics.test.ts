import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isWorkspaceLocationDiagnostic, parseWindowsNetstatDiagnostic, windowsNetstatExecutable, filterWindowsNetstatOutput } from '../electron/core/windowsDiagnostics'
vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
vi.mock('../electron/core/oauthCredentials.js', () => ({ oauthCredentials: { forAgent: vi.fn().mockResolvedValue(undefined) } }))
import { CodingAgent } from '../electron/core/agent'
import { executeTool, TaskTracker } from '../electron/core/tools'
import { requiresSessionApproval } from '../electron/core/sessionPermissions'

const command = 'netstat -ano | findstr "LISTENING" | findstr ":8000 :8080 :3000 :5500"'

describe('trusted read-only Windows port diagnostics', () => {
  it('parses the exact reported netstat command into fixed argv and filters', () => {
    expect(parseWindowsNetstatDiagnostic(command, 'win32')).toEqual({
      argv: ['-ano'], listeningOnly: true, ports: ['8000', '8080', '3000', '5500'],
    })
    expect(parseWindowsNetstatDiagnostic('NETSTAT.EXE -a -n -o', 'win32')).toEqual({
      argv: ['-ano'], listeningOnly: false, ports: [],
    })
    expect(parseWindowsNetstatDiagnostic(command, 'linux')).toBeNull()
  })
  it('rejects extra commands, interpolation, unknown switches and nonnumeric ports', () => {
    for (const bad of [
      command + ' & whoami', command + '\n', command + ' > output.txt', command + ' || echo done',
      command + '| powershell', 'cmd /c ' + command, 'netstat -abno', 'netstat -a', 'netstat -ano 1',
      'netstat -aan', 'netstat -ano | findstr "%PATH%"', 'netstat -ano | findstr ":70000"',
      'netstat -ano | findstr ":0"', 'netstat -ano | findstr ":80|calc"', 'netstat -ano | findstr /R "."',
      '.\\netstat.exe -ano', 'netstat -ano | findstr "LISTENING" & rem "', 'netstat -ano | findstr ":8000" | findstr ":8080"',
    ]) expect(parseWindowsNetstatDiagnostic(bad, 'win32'), bad).toBeNull()
  })
  it('executes only an absolute system binary and applies literal filters in-process', () => {
    expect(windowsNetstatExecutable('C:\\Windows')).toBe('C:\\Windows\\System32\\netstat.exe')
    expect(windowsNetstatExecutable('.')).toBeNull()
    expect(windowsNetstatExecutable('\\\\server\\share')).toBeNull()
    const d = parseWindowsNetstatDiagnostic(command, 'win32')!
    const selected = 'TCP    0.0.0.0:8080   0.0.0.0:0    LISTENING    1234'
    expect(filterWindowsNetstatOutput([
      'Active Connections', selected, 'TCP 127.0.0.1:8080 127.0.0.1:1234 ESTABLISHED 1234',
      'TCP 127.0.0.1:80800 0.0.0.0:0 LISTENING 1234',
      'TCP 127.0.0.1:443 0.0.0.0:0 LISTENING 1234',
    ].join('\r\n'), d)).toBe(selected)
  })
  it('returns the project working directory without launching a shell', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'codemaxxing-location-'))
    try {
      expect(isWorkspaceLocationDiagnostic('pwd', 'linux')).toBe(true)
      expect(isWorkspaceLocationDiagnostic('Get-Location', 'win32')).toBe(true)
      expect(isWorkspaceLocationDiagnostic('cd', 'win32')).toBe(true)
      expect(isWorkspaceLocationDiagnostic('cd', 'linux')).toBe(false)
      for (const bad of ['pwd -L','pwd & whoami','Get-Location; Get-Content .env','cd ..','pwd\n']) {
        expect(isWorkspaceLocationDiagnostic(bad, 'win32'), bad).toBe(false)
      }
      expect(requiresSessionApproval('trusted','run_command',{command:'pwd'},cwd)).toBe(false)
      expect(requiresSessionApproval('ask','run_command',{command:'pwd'},cwd)).toBe(true)
      expect(await executeTool('run_command',{command:'pwd'},{cwd,taskTracker:new TaskTracker()})).toBe(realpathSync(cwd)+'\n')
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  })
  it.skipIf(process.platform !== 'win32')('runs the real Windows diagnostic through the tool executor', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'codemaxxing-native-netstat-'))
    try {
      const result = await executeTool('run_command', { command }, { cwd, taskTracker:new TaskTracker() })
      expect(result).not.toMatch(/^(?:Command failed|Diagnostic unavailable|Command timed out)/)
      // A host with none of these listening ports legitimately returns no rows.
      expect(result === '(no output)' || result.split('\n').every(line => /LISTENING/i.test(line))).toBe(true)
    } finally { rmSync(cwd, { recursive:true, force:true }) }
  })
  it('runs a trusted diagnostic through the agent, asking for the next arbitrary command', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'codemaxxing-agent-diagnostic-'))
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status:404 })))
      const approved: string[] = []
      const onToolCall = vi.fn()
      const agent = new CodingAgent({ provider:'openai',model:'local-demo',baseUrl:'http://127.0.0.1:1234/v1',apiKey:'not-needed',cwd,systemPrompt:'Test',messages:[],mode:'code',sessionPermission:()=> 'trusted' }, {
        onToolCall,
        onToolApproval:async call=>{approved.push(call.id);return 'no'},
      })
      const call=(id:string,command:string)=>({id,type:'function',function:{name:'run_command',arguments:JSON.stringify({command})}})
      const diagnostic = process.platform === 'win32' ? command : 'pwd'
      vi.spyOn(agent as any,'streamOpenAI')
        .mockResolvedValueOnce({text:'',calls:[call('safe',diagnostic),call('gated',diagnostic+' & echo must not run')]})
        .mockResolvedValueOnce({text:'Done',calls:[]})
      await agent.run('Check local development ports')
      expect(approved).toEqual(['gated'])
      expect(onToolCall).toHaveBeenCalledWith(expect.objectContaining({id:'safe',status:'done'}))
      expect(onToolCall).toHaveBeenCalledWith(expect.objectContaining({id:'gated',status:'denied'}))
    } finally { vi.unstubAllGlobals();rmSync(cwd,{recursive:true,force:true}) }
  })
  it('retains ask-first, Creator, unrelated shell and non-Windows gates', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'codemaxxing-port-diagnostic-'))
    try {
      expect(requiresSessionApproval('trusted', 'run_command', { command }, cwd)).toBe(process.platform !== 'win32')
      expect(requiresSessionApproval('ask', 'run_command', { command }, cwd)).toBe(true)
      expect(requiresSessionApproval('trusted', 'run_command', { command }, cwd, true)).toBe(true)
      expect(requiresSessionApproval('trusted', 'run_background_command', { command }, cwd)).toBe(true)
      expect(requiresSessionApproval('trusted', 'run_command', { command: command + ' & del test.txt' }, cwd)).toBe(true)
      expect(requiresSessionApproval('trusted', 'run_command', { command: 'npm run dev' }, cwd)).toBe(true)
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  })
})
