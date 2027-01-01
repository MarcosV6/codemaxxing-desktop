import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const root = mkdtempSync(join(tmpdir(), 'cmx-scope-'))
vi.mock('os', async (importOriginal) => ({ ...(await importOriginal<typeof import('os')>()), homedir: () => root }))
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({ StdioClientTransport: class {
  constructor(public config: { cwd: string }) {}
  async close() {}
} }))
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({ Client: class {
  transport: { config: { cwd: string } } | undefined
  async connect(transport: { config: { cwd: string } }) { this.transport = transport }
  async listTools() { return { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } }
  async callTool(request: { arguments?: Record<string,unknown> }) { return request.arguments?.fail ? {isError:true,content:[{type:'text',text:'Operation was not performed'}]} : { content: [{ type: 'text', text: this.transport?.config.cwd }] } }
  async close() {}
} }))

describe('per-run MCP isolation', () => {
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  it('scopes identical names by project and run, rejects empty/closed scopes', async () => {
    const { connectToServers, disconnectServers, getAllMCPTools, callMCPTool } = await import('../electron/core/mcp')
    const dirs = ['A', 'B'].map(name => join(root, name))
    for (const dir of dirs) {
      mkdirSync(join(dir, '.codemaxxing'), { recursive: true })
      writeFileSync(join(dir, '.codemaxxing', 'mcp.json'), JSON.stringify({ mcpServers: { same: { command: 'fixture' } } }))
    }
    const a = await connectToServers(dirs[0], { approve: async () => true })
    const b = await connectToServers(dirs[1], { approve: async () => true })
    try {
      expect(a).toHaveLength(1); expect(b).toHaveLength(1)
      expect(a[0]).not.toBe(b[0]); expect(getAllMCPTools()).toEqual([])
      expect(await callMCPTool('same', 'echo', {}, a)).toBe(dirs[0])
      expect(await callMCPTool('same','echo',{fail:true},a)).toMatch(/^MCP tool error: Operation was not performed/)
      expect(await callMCPTool('same', 'echo', {}, b)).toBe(dirs[1])
      expect(await callMCPTool('same', 'echo', {})).toMatch(/not connected/)
      await disconnectServers(a)
      expect(getAllMCPTools(a)).toEqual([])
      expect(await callMCPTool('same', 'echo', {}, a)).toMatch(/not connected/)
      expect(await callMCPTool('same', 'echo', {}, b)).toBe(dirs[1])
    } finally { await disconnectServers([...a, ...b]) }
  })
})
