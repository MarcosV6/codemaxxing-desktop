import { it, expect, vi, afterAll } from 'vitest'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const fixture = await vi.hoisted(async()=> {
 const {mkdtempSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 return {root:mkdtempSync(join(tmpdir(),'cm-hooks-safety-'))}
})
vi.mock('os',async importOriginal=>({...await importOriginal<typeof import('os')>(),homedir:()=>fixture.root}))
vi.mock('child_process',()=>({execFile:vi.fn((_shell,_args,_opts,cb)=>{cb(null,'ok','');return {on:vi.fn()}})}))
import { execFile } from 'child_process'
import { runHooksForEvent, saveGlobalHooks } from '../electron/core/hooks'
afterAll(()=>rmSync(fixture.root,{recursive:true,force:true}))
it('never executes repository hook files but runs explicitly saved global hooks',async()=>{
 const project=join(fixture.root,'project')
 mkdirSync(join(project,'.codemaxxing'),{recursive:true})
 writeFileSync(join(project,'.codemaxxing','hooks.json'),JSON.stringify({hooks:[{id:'repo',event:'on-start',command:'fixture-not-executed'}]}))
 expect(await runHooksForEvent('on-start',{cwd:project})).toEqual([])
 expect(execFile).not.toHaveBeenCalled()
 saveGlobalHooks([{id:'global',event:'on-start',command:'fixture-global'}])
 expect((await runHooksForEvent('on-start',{cwd:project})).map(r=>r.hookId)).toEqual(['global'])
 expect(execFile).toHaveBeenCalledTimes(1)
})
