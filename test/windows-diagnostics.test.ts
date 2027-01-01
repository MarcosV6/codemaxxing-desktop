import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { isWorkspaceLocationDiagnostic, parseWindowsNetstatDiagnostic, windowsNetstatExecutable, filterWindowsNetstatOutput, localPortDiagnosticCommand } from '../electron/core/windowsDiagnostics'
vi.mock('better-sqlite3', () => ({ default: class MockDatabase {} }))
vi.mock('../electron/core/oauthCredentials.js', () => ({ oauthCredentials: { forAgent: vi.fn().mockResolvedValue(undefined) } }))
import { CodingAgent } from '../electron/core/agent'
import { executeTool, TaskTracker } from '../electron/core/tools'
import { requiresSessionApproval } from '../electron/core/sessionPermissions'

const command = 'netstat -ano | findstr "LISTENING" | findstr ":8000 :8080 :3000 :5500"'

const powershellCommand = 'powershell -Command "Get-NetTCPConnection -State Listen | Where-Object {$_.LocalPort -in 8000,8080,3000,5000} | Select-Object LocalAddress,LocalPort,OwningProcess | Format-Table"'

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
  it('accepts the screenshot PowerShell pipeline as a fixed netstat invocation', () => {
    expect(parseWindowsNetstatDiagnostic(powershellCommand, 'win32')).toEqual({
      argv:['-ano'], listeningOnly:true, ports:['8000','8080','3000','5000'], format:'tcp-listener-table',
    })
    expect(localPortDiagnosticCommand([8000,8080,3000,5000], 'win32')).toBe(powershellCommand)
    expect(parseWindowsNetstatDiagnostic(powershellCommand.replace('powershell -Command', 'PowerShell.exe -NoProfile -Command').replace('8000,8080','8000, 8080').replace('Format-Table','Format-Table -AutoSize'),'win32')).not.toBeNull()
    expect(parseWindowsNetstatDiagnostic(powershellCommand, 'linux')).toBeNull()
    for (const bad of [
      powershellCommand+'; whoami', powershellCommand+'\n', powershellCommand+' > log.txt',
      powershellCommand.replace('8000,8080','8000,$env:PATH'),
      powershellCommand.replace('8000,8080','8000,70000'),
      powershellCommand.replace('8000,8080','8000,0'),
      powershellCommand.replace('LocalAddress,LocalPort,OwningProcess','*'),
      powershellCommand.replace('Format-Table','Format-Table; Remove-Item x'),
      powershellCommand.replace('Get-NetTCPConnection','Get-Content'),
      powershellCommand.replace('powershell','./powershell'),
    ]) expect(parseWindowsNetstatDiagnostic(bad,'win32'),bad).toBeNull()
    for (const bad of [[], ['8000'], [0], [65536], [5.1], [NaN], [8000, '3000; calc'], Array(17).fill(1)]) expect(localPortDiagnosticCommand(bad,'win32')).toBeNull()
  })
  it('returns only the requested local TCP listener fields', () => {
    const diagnostic = parseWindowsNetstatDiagnostic(powershellCommand,'win32')!
    const output = filterWindowsNetstatOutput([
      'TCP 127.0.0.1:8000 0.0.0.0:0 LISTENING 1234',
      'TCP [::]:8080 [::]:0 LISTENING 5678',
      'TCP 127.0.0.1:443 127.0.0.1:8000 ESTABLISHED 9999',
      'TCP 0.0.0.0:443 0.0.0.0:0 LISTENING 4444',
      'UDP 0.0.0.0:8000 *:* 5555',
    ].join('\r\n'), diagnostic)
    expect(output).toMatch(/LocalAddress\s+LocalPort\s+OwningProcess/)
    expect(output).toMatch(/127\.0\.0\.1\s+8000\s+1234/)
    expect(output).toMatch(/::\s+8080\s+5678/)
    expect(output).not.toMatch(/9999|4444|5555/)
  })
  it.skipIf(process.platform !== 'win32')('finds a real disposable TCP listener through both the exact PowerShell shape and structured tool', async () => {
    const cwd = mkdtempSync(join(tmpdir(),'codemaxxing-tcp-listener-'))
    const server = createServer()
    try {
      await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
      const address=server.address()
      if (!address || typeof address === 'string') throw new Error('No TCP listener')
      const testCommand=powershellCommand.replace('8000,8080,3000,5000',String(address.port))
      const ctx={cwd,taskTracker:new TaskTracker()}
      for (const result of [await executeTool('run_command',{command:testCommand},ctx),await executeTool('inspect_local_ports',{ports:[address.port]},ctx)]) {
        expect(result).toMatch(new RegExp('127\\.0\\.0\\.1\\s+'+address.port+'\\s+'+process.pid+'(?:\\s|$)'))
      }
      expect(requiresSessionApproval('trusted','run_command',{command:testCommand},cwd)).toBe(false)
      expect(requiresSessionApproval('trusted','inspect_local_ports',{ports:[address.port]},cwd)).toBe(false)
      expect(requiresSessionApproval('ask','inspect_local_ports',{ports:[address.port]},cwd)).toBe(true)
      expect(requiresSessionApproval('trusted','inspect_local_ports',{ports:[address.port]},cwd,true)).toBe(true)
      expect(requiresSessionApproval('trusted','inspect_local_ports',{ports:[address.port]},cwd,false,true)).toBe(true)
    } finally { await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(cwd,{recursive:true,force:true}) }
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
      const diagnostic = process.platform === 'win32' ? powershellCommand : 'pwd'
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
