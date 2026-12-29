import { describe, it, expect } from 'vitest'
import { creatorEndpoint, creatorToolAllowed, creatorClient } from '../electron/core/creator'
import { findSkill } from '../electron/core/skills'

describe('Local Creator isolation', () => {
  it('accepts loopback endpoints only, including IPv4 localhost normalization', () => {
    expect(creatorEndpoint('custom', 'http://localhost:8080/v1/')).toBe('http://127.0.0.1:8080/v1')
    expect(creatorEndpoint('lmstudio', 'http://127.0.0.1:1234/v1')).toBe('http://127.0.0.1:1234/v1')
    for (const url of ['https://example.com/v1', 'http://127.0.0.1.example.com:8080/v1', 'http://127.0.0.1:8080/v1?foo=1', 'http://127.0.0.1:8080/other']) {
      expect(() => creatorEndpoint('custom', url)).toThrow()
    }
    expect(() => creatorEndpoint('openai', 'http://127.0.0.1:8080/v1')).toThrow()
    expect(() => creatorClient('custom', 'http://example.com:8080/v1', '')).toThrow()
  })
  it('keeps public web, publishing, email, MCP and git writes out of creator tools', () => {
    expect(creatorToolAllowed('run_background_command')).toBe(true)
    expect(creatorToolAllowed('view_image')).toBe(true)
    for (const name of ['web_search', 'web_fetch', 'email_send', 'browser_navigate', 'mcp__test__upload', 'git_commit']) expect(creatorToolAllowed(name)).toBe(false)
    expect(findSkill('local-creator')?.prompt).toContain('Keep originals')
  })
})
