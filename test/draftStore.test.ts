import { describe, expect, it } from 'vitest'
import { beginComposerIngest, changeComposer, composerIngesting, currentComposer, readDraft, removeComposer } from '../src/store/draftStore'

describe('session-owned draft state', () => {
  it('keeps exact text and attachments associated with the originating session', async () => {
    await readDraft('composer:test-A'); await readDraft('composer:test-B')
    changeComposer('test-A',d=>({...d,text:'draft A'}))
    const complete = beginComposerIngest('test-A')
    changeComposer('test-B',d=>({...d,text:'draft B'}))
    changeComposer('test-A',d=>({...d,images:[...d.images,{id:'a',mediaType:'image/png',dataUrl:'data:image/png;base64,AAAA'}]}))
    complete()
    expect(currentComposer('test-A')).toMatchObject({text:'draft A',images:[{id:'a'}]})
    expect(currentComposer('test-B')).toMatchObject({text:'draft B',images:[]})
    expect(composerIngesting('test-A')).toBe(false)
  })
  it('does not resurrect a deleted conversation from a late decode', async () => {
    changeComposer('test-deleted',d=>({...d,text:'draft'}))
    await removeComposer('test-deleted')
    changeComposer('test-deleted',d=>({...d,text:'late decode'}))
    expect(currentComposer('test-deleted').text).toBe('')
  })
})
