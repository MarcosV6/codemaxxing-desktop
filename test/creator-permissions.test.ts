import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {buildCreatorStep,canTrustCreatorStep,creatorRenderRequested,runCreatorStep} from '../electron/core/creatorSteps'
import {canTrustSession,requiresSessionApproval} from '../electron/core/sessionPermissions'
let root:string,cwd:string,source:string,project:string
const endpoint='http://127.0.0.1:8080/v1',model='qwen4'
const step=(args:Record<string,unknown>)=>buildCreatorStep(args,cwd,endpoint,model)
const trusted=(args:Record<string,unknown>)=>canTrustCreatorStep(args,cwd,endpoint,model)
function prepared(){mkdirSync(project);writeFileSync(join(project,'manifest.json'),JSON.stringify({source,frame_interval:30,status:'prepared'}))}
beforeEach(()=>{root=mkdtempSync(join(tmpdir(),'cm-creator-trust-'));cwd=join(root,'recordings');mkdirSync(cwd);source=join(cwd,'recording.mp4');writeFileSync(source,'synthetic');project=join(cwd,'Creator-demo')})
afterEach(()=>{vi.unstubAllEnvs();rmSync(root,{recursive:true,force:true})})
describe('creator session permissions',()=>{
  it('accepts dedicated Creator and code sessions, not chat/browser or home',()=>{
    expect(canTrustSession('creator',cwd)).toBe(true);expect(canTrustSession('code',cwd)).toBe(true)
    expect(canTrustSession('chat',cwd)).toBe(false);expect(canTrustSession('browser',cwd)).toBe(false)
    expect(canTrustSession('creator',homedir())).toBe(false)
  })
  it('trusts new local Creator project steps with literal argv, no shell or provider override',()=>{
    expect(trusted({action:'check'})).toBe(true)
    expect(trusted({action:'inspect',source})).toBe(true)
    const args={action:'prepare',source,project,frame_interval:30}
    expect(step(args)).toEqual({action:'prepare',trusted:true,argv:['prepare','--source',source,'--project',project,'--frame-interval','30']})
    prepared()
    const brief='hello "; echo fail >&2 && rm -rf /"'
    const plan=step({action:'plan',project,brief,vision:true})
    expect(plan.trusted).toBe(true);expect(plan.argv).toContain(brief)
    expect(plan.argv).toContain(endpoint);expect(plan.argv).toContain(model)
    expect(trusted({action:'plan',project,endpoint:'https://example.org/v1'})).toBe(false)
    expect(trusted({action:'prepare',source,project,unknown:'--unsafe'})).toBe(false)
    const transcript=join(cwd,'transcript.json');writeFileSync(transcript,'[]')
    expect(trusted({action:'transcribe',source,project,transcript_json:transcript})).toBe(true)
  })
  it('executes the real bundled check as a direct subprocess or reports missing local setup',async()=>{
    vi.stubEnv('CODEMAXXING_CREATOR_SCRIPT',resolve('creator/creator.py'))
    const result=await runCreatorStep({action:'check'},cwd,endpoint,model)
    expect(result).toMatch(/"faster_whisper": (true|false)|Python not found outside the project/)
    const blocked=await runCreatorStep({action:'inspect',source:join(root,'outside.mp4')},cwd,endpoint,model)
    expect(blocked).toMatch(/Creator step blocked/)
  })
  it('requires independent review for existing plan/output and explicit render request',()=>{
    prepared();writeFileSync(join(project,'edit-plan.json'),'{}')
    expect(trusted({action:'plan',project})).toBe(false)
    expect(trusted({action:'prepare',source,project})).toBe(false)
    expect(trusted({action:'render',project,review_name:'Review-new'})).toBe(true)
    mkdirSync(join(project,'Review'))
    expect(trusted({action:'render',project})).toBe(false)
    expect(trusted({action:'render',project,resume:true})).toBe(false)
    expect(trusted({action:'render',project,review_name:'Review-2',outro:source})).toBe(false)
    expect(creatorRenderRequested('Please render the reviewed edit plan')).toBe(true)
    expect(creatorRenderRequested('Inspect the files and do not render')).toBe(false)
    expect(creatorRenderRequested('Plan a video')).toBe(false)
  })
  it('refuses path escapes, symlinks, unrelated media and forged manifests',()=>{
    const outside=join(root,'elsewhere.mp4');writeFileSync(outside,'fixture')
    expect(trusted({action:'inspect',source:outside})).toBe(false)
    expect(trusted({action:'prepare',source,project:root})).toBe(false)
    symlinkSync(root,join(cwd,'link'),'junction')
    expect(trusted({action:'inspect',source:join(cwd,'link','elsewhere.mp4')})).toBe(false)
    expect(trusted({action:'prepare',source,project:join(cwd,'link')})).toBe(false)
    prepared();writeFileSync(join(project,'manifest.json'),JSON.stringify({source:outside,frame_interval:30}))
    expect(trusted({action:'plan',project})).toBe(false)
  })
  it('trusts ordinary text creation only, preserves gated edits and shell commands',()=>{
    expect(requiresSessionApproval('trusted','write_file',{path:'notes.md',content:'fixture'},cwd,true)).toBe(false)
    for(const path of ['recording.mp4','Creator-demo/edit-plan.json','Creator-demo/Review/notes.md','Creator-demo/manifest.json'])expect(requiresSessionApproval('trusted','write_file',{path,content:'fixture'},cwd,true)).toBe(true)
    expect(requiresSessionApproval('trusted','run_command',{command:'python arbitrary.py'},cwd,true)).toBe(true)
    expect(requiresSessionApproval('ask','write_file',{path:'notes.md',content:'fixture'},cwd,true)).toBe(true)
  })
})
