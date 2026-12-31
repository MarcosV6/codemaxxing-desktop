import {describe,it,expect} from 'vitest'
import {assistantActivityLabel,busyAssistant,useAssistantActivityStore} from '../src/store/assistantActivityStore'
describe('truthful assistant activity',()=>{
 it('tracks independent session phases without saving tool inputs',()=>{
  const store=useAssistantActivityStore.getState()
  store.record('a',{phase:'working',tool:'web_search'});store.record('b',{phase:'question'})
  expect(assistantActivityLabel(useAssistantActivityStore.getState().bySession.a)).toBe('Searching the web')
  expect(assistantActivityLabel(useAssistantActivityStore.getState().bySession.b)).toBe('Waiting for your reply')
  expect(busyAssistant(useAssistantActivityStore.getState().bySession.a)).toBe(true)
  store.record('a',{phase:'completed'})
  expect(busyAssistant(useAssistantActivityStore.getState().bySession.a)).toBe(false)
  expect(assistantActivityLabel(useAssistantActivityStore.getState().bySession.a)).toBe('Finished')
  expect(busyAssistant(useAssistantActivityStore.getState().bySession.b)).toBe(true)
  const previous=useAssistantActivityStore.getState().bySession
  store.record('a',{phase:'completed'})
  expect(useAssistantActivityStore.getState().bySession).toBe(previous)
  store.remove('a');store.remove('b')
 })
 it('never displays raw tool names for unknown tools',()=>{
  expect(assistantActivityLabel({phase:'working',tool:'unknown_tool_sensitive_name'})).toBe('Using a tool…')
  expect(assistantActivityLabel({phase:'approval'})).toBe('Waiting for approval')
  expect(assistantActivityLabel()).toBe('Ready')
 })
})
