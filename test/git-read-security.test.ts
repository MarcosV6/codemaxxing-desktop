import { it, expect } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { gitStatus, gitDiff, gitLog } from '../electron/core/git'

it.skipIf(process.platform==='win32')('read-only git disables project fsmonitor, clean/process filters and external diff programs',async()=>{
 const cwd=mkdtempSync(join(tmpdir(),'cmx-git-security-'))
 const git=(...args:string[])=>execFileSync('git',args,{cwd,stdio:'pipe'})
 try {
  git('init','-q')
  writeFileSync(join(cwd,'.gitattributes'),'*.txt filter=fixture diff=fixture\n')
  writeFileSync(join(cwd,'a.txt'),'initial\n')
  git('add','.')
  git('-c','user.email=fixture@example.invalid','-c','user.name=Fixture','commit','-qm','fixture')
  const script=join(cwd,'fixture.sh')
  writeFileSync(script,'#!/bin/sh\nprintf triggered > "$(dirname "$0")/marker"\ncat\n')
  chmodSync(script,0o700)
  git('config','core.fsmonitor',script)
  git('config','filter.fixture.clean',script)
  git('config','filter.fixture.process',script)
  git('config','filter.fixture.required','true')
  git('config','diff.fixture.command',script)
  git('config','diff.fixture.textconv',script)
  writeFileSync(join(cwd,'a.txt'),'changed\n')
  expect(await gitStatus(cwd)).toContain('a.txt')
  expect(await gitDiff(cwd)).toContain('changed')
  expect(await gitLog(cwd)).toContain('fixture')
  expect(existsSync(join(cwd,'marker'))).toBe(false)
 } finally {rmSync(cwd,{recursive:true,force:true})}
})
it('reports a missing repository as failure, never as a clean git status',async()=>{
 const cwd=mkdtempSync(join(tmpdir(),'cmx-git-missing-'))
 try {expect(await gitStatus(cwd)).toContain('Git read failed')} finally {rmSync(cwd,{recursive:true,force:true})}
})
