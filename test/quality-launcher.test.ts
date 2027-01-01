import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const launcher=fileURLToPath(new URL('../scripts/live-agent-quality.mjs',import.meta.url))
// Never start model requests in the default CI suite. Only exercise argument
// rejection that must happen before creating a profile or launching Vitest.
describe('live quality launcher safety gate',()=>{
 it.each([
   [],
   ['--live'],
   ['--live','--model','qwen4','--endpoint','https://example.test/v1'],
   ['--live','--model','qwen4','--endpoint','http://192.168.1.4:8080/v1'],
   ['--live','--model','qwen4','--endpoint','http://user:token@127.0.0.1:8080/v1'],
   ['--live','--model','qwen4','--endpoint','http://127.0.0.1:8080/admin'],
   ['--self-test','--model','qwen4'],
   ['--self-test','--endpoint','http://127.0.0.1:8080/v1'],
   ['--self-test','--live'],
   ['--self-test','--case','not-a-case'],
 ])('refuses invalid invocation %j',(...args)=>{
   const result=spawnSync(process.execPath,[launcher,...args],{encoding:'utf8',timeout:5000,windowsHide:true})
   expect(result.status).toBe(2)
   expect(result.stdout).not.toContain('Quality harness:')
   expect(result.stderr).toContain('Usage:')
 })
})
