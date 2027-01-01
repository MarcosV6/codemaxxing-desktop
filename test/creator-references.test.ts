import { describe, expect, it, vi } from 'vitest'
import { importCreatorReferences, isCreatorReferenceName } from '../src/utils/creatorReferences'

function file(name:string,text:string|Uint8Array,size?:number){
  const data=typeof text==='string'?new TextEncoder().encode(text):text
  return {name,size:size??data.byteLength,arrayBuffer:vi.fn(async()=>data.slice().buffer as ArrayBuffer)}
}
describe('Creator user-selected references',()=>{
  it('imports the exact two text snapshots from user-selected files without paths or tool access',async()=>{
    const prompt=file('HERMES MASTER PROMPT.txt','Use 9:16 shorts.\r\nKeep the dialogue. 🌙')
    const tools=file('LOCAL TOOLS.txt','Do not overwrite.\nFFmpeg is installed.')
    const result=await importCreatorReferences([prompt,tools])
    expect(result.errors).toEqual([])
    expect(result.count).toBe(2)
    expect(result.draft).toContain('does not grant access to other files')
    expect(JSON.parse(result.draft.slice(result.draft.indexOf('\n')+1))).toEqual([
      {name:prompt.name,text:'Use 9:16 shorts.\r\nKeep the dialogue. 🌙'},
      {name:tools.name,text:'Do not overwrite.\nFFmpeg is installed.'},
    ])
  })
  it('does not read forbidden file names, binaries, oversized or excessively large batches',async()=>{
    const secret=file('credentials.json','private')
    const script=file('run.ps1','echo hi')
    const path=file('../outside.txt','private')
    const big=file('large.txt','small',131073)
    const invalid=file('broken.txt',new Uint8Array([255,255]))
    const nul=file('binary.txt','no\0')
    const good=file('notes.md','A useful note.')
    const result=await importCreatorReferences([secret,script,path,big,invalid,nul,good])
    expect(result.count).toBe(1)
    expect(result.errors).toHaveLength(6)
    for(const f of [secret,script,path,big])expect(f.arrayBuffer).not.toHaveBeenCalled()
    expect(result.draft).not.toContain('private')
    const three=Array.from({length:3},(_,i)=>file(`file-${i}.txt`,'a'.repeat(131072)))
    const bounded=await importCreatorReferences(three)
    expect(bounded.count).toBe(2)
    expect(three[2].arrayBuffer).not.toHaveBeenCalled()
  })
  it('rejects unsupported, hidden, credential-like, or path-shaped names',()=>{
    for(const name of ['.env','tokens.json','secret.txt','private-key.txt','C:\\test.txt','/test.txt','notes.exe'])expect(isCreatorReferenceName(name)).toBe(false)
    expect(isCreatorReferenceName('HERMES MASTER PROMPT.TXT')).toBe(true)
    expect(isCreatorReferenceName('LOCAL TOOLS.txt')).toBe(true)
  })
})
