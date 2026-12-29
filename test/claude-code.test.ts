import { describe, expect, it } from 'vitest'
import { nativeClaudeLaunch, parseClaudeCodeStatus } from '../electron/core/claudeCode'
import { loginAnthropicOAuth } from '../electron/core/anthropicOAuth'
import { resolve } from 'node:path'

describe('official Claude Code handoff',()=>{
  it('reports only minimal status without displaying account or credentials',()=>{
    expect(parseClaudeCodeStatus(JSON.stringify({loggedIn:true,authMethod:'claude.ai',email:'private@test.example',accessToken:'secret',configDirectory:'private'}))).toEqual({installed:true,loggedIn:true,subscription:true})
    expect(parseClaudeCodeStatus('{"loggedIn":false,"authMethod":"none"}')).toEqual({installed:true,loggedIn:false,subscription:false})
    expect(parseClaudeCodeStatus('{"loggedIn":true,"authMethod":"api_key"}')).toEqual({installed:true,loggedIn:true,subscription:false})
    expect(parseClaudeCodeStatus('invalid')).toEqual({installed:true})
  })
  it('launches the native client in a terminal without embedding executable path in shell code or capturing tokens',()=>{
    const executable=resolve('test dir','claude')
    const win=nativeClaudeLaunch(executable,'win32')
    expect(win.command).toBe('powershell.exe')
    expect(win.args.join(' ')).toContain('Start-Process -FilePath $env:CMX_CLAUDE_CODE_EXECUTABLE')
    expect(win.args.join(' ')).not.toContain(executable)
    expect(nativeClaudeLaunch(executable,'linux')).toEqual({command:'x-terminal-emulator',args:['-e',executable]})
    expect(nativeClaudeLaunch(executable,'darwin').args.join(' ')).not.toContain(executable)
    expect(()=>nativeClaudeLaunch('claude','win32')).toThrow('absolute')
  })
  it('retired OAuth entry point cannot exchange or save credentials',async()=>{
    await expect(loginAnthropicOAuth()).rejects.toThrow('official Claude Code client')
  })
})
