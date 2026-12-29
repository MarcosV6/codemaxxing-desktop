import { describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { ClaudeTerminalHost, checkedTerminalCwd } from '../electron/core/claudeTerminal'
import { OFFICIAL_COPILOT_WINGET_ARGS, COPILOT_WORKSPACE_NOTICE } from '../electron/core/copilotCode'
import { OAuthRefreshCoordinator } from '../electron/core/oauthSession'
import type { AuthCredential } from '../electron/core/auth'
import type { IPty } from 'node-pty'

vi.mock('electron',()=>({shell:{},safeStorage:{isEncryptionAvailable:()=>false}}))

describe('official Copilot connection',()=>{
  it('retires private token exchange without contacting an endpoint and rejects old token and key routes',async()=>{
    const {PROVIDERS,credentialDisplay,copilotDeviceFlow,saveApiKey}=await import('../electron/core/auth')
    const fetch=vi.spyOn(globalThis,'fetch')
    try{
      await expect(copilotDeviceFlow()).rejects.toThrow(COPILOT_WORKSPACE_NOTICE)
      expect(()=>saveApiKey('copilot','fixture-token','https://api.githubcopilot.com')).toThrow(COPILOT_WORKSPACE_NOTICE)
      expect(PROVIDERS.find(p=>p.id==='copilot')).toMatchObject({workspaceOnly:true,methods:[],baseUrl:''})
      const legacy:AuthCredential={provider:'copilot',method:'oauth',baseUrl:'https://api.githubcopilot.com',apiKey:'fixture-secret',refreshToken:'fixture-refresh',createdAt:'fixture'}
      expect(credentialDisplay(legacy)).toMatchObject({legacyCopilot:true})
      expect(JSON.stringify(credentialDisplay(legacy))).not.toContain('fixture-secret')
      const refresh=vi.fn(),write=vi.fn()
      const auth=new OAuthRefreshCoordinator({read:()=>legacy,refresh,write})
      expect(await auth.current('copilot')).toBeUndefined()
      expect(await auth.forAgent('copilot',legacy.baseUrl,legacy.apiKey,true)).toBeUndefined()
      expect(refresh).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }finally{fetch.mockRestore()}
  })
  it('launches only the native CLI and official installer without hidden token, permissions, shell or model arguments',async()=>{
    const pty:Pick<IPty,'write'|'resize'|'kill'|'onData'|'onExit'>={write:vi.fn(),resize:vi.fn(),kill:vi.fn(),onData:()=>({dispose:vi.fn()}),onExit:()=>({dispose:vi.fn()})}
    const executable=resolve('fixture-copilot'),installer=resolve('fixture-winget')
    const spawn=vi.fn(async()=>pty)
    const host=new ClaudeTerminalHost(async()=>executable,spawn,async()=>installer,OFFICIAL_COPILOT_WINGET_ARGS,'GitHub Copilot')
    const input={id:'copilot-test-session-01',cwd:tmpdir(),cols:100,rows:30}
    const events={data:vi.fn(),exit:vi.fn()}
    await host.start(input,events)
    expect(spawn).toHaveBeenCalledExactlyOnceWith(executable,checkedTerminalCwd(tmpdir()),{cols:100,rows:30},[])
    expect(host.stop(input.id)).toBe(true)
    await host.start(input,events,'install')
    expect(spawn).toHaveBeenLastCalledWith(installer,checkedTerminalCwd(tmpdir()),{cols:100,rows:30},['install','--id','GitHub.Copilot','--exact'])
    expect(host.stop(input.id)).toBe(true)
  })
})
