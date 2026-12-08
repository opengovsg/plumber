import type { JSONRPCMessage, JSONRPCResponse, MCPTransport } from '@ai-sdk/mcp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

vi.mock(import('@ai-sdk/mcp'), async (importOriginal) => ({
  ...(await importOriginal()),
  experimental_createMCPClient:
    vi.fn<(typeof import('@ai-sdk/mcp'))['experimental_createMCPClient']>(),
}))

import { experimental_createMCPClient } from '@ai-sdk/mcp'

import {
  connectGitbookMcp,
  GITBOOK_CONNECT_TIMEOUT_MS,
} from '../connect-gitbook-mcp'

type McpClient = Awaited<ReturnType<typeof experimental_createMCPClient>>

const initializeParams = z.object({ protocolVersion: z.string() })

const GITBOOK_TOOLS = {
  tools: [{ name: 'search_documentation', inputSchema: { type: 'object' } }],
}

// Answers the MCP handshake and tools/list in memory, so a real client runs without calling GitBook.
const inMemoryGitbook = (
  listTools: () => Promise<JSONRPCResponse['result']>,
): MCPTransport => {
  const transport: MCPTransport = {
    start: () => Promise.resolve(),
    close: () => Promise.resolve(),
    send: async (message: JSONRPCMessage) => {
      if (!('method' in message) || !('id' in message)) {
        return
      }

      const { id } = message

      if (message.method === 'initialize') {
        const { protocolVersion } = initializeParams.parse(message.params)

        transport.onmessage?.({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'gitbook', version: '1.0.0' },
          },
        })

        return
      }

      try {
        transport.onmessage?.({ jsonrpc: '2.0', id, result: await listTools() })
      } catch (error) {
        transport.onmessage?.({
          jsonrpc: '2.0',
          id,
          error: { code: -32_000, message: String(error) },
        })
      }
    },
  }

  return transport
}

const connectInMemory = async (
  listTools: () => Promise<JSONRPCResponse['result']>,
): Promise<McpClient> => {
  const actual =
    await vi.importActual<typeof import('@ai-sdk/mcp')>('@ai-sdk/mcp')

  return actual.experimental_createMCPClient({
    transport: inMemoryGitbook(listTools),
  })
}

describe(connectGitbookMcp, () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns the client and its tools', async () => {
    const client = await connectInMemory(() => Promise.resolve(GITBOOK_TOOLS))
    const close = vi.spyOn(client, 'close')

    vi.mocked(experimental_createMCPClient).mockResolvedValue(client)

    const connection = await connectGitbookMcp()

    expect(connection.client).toBe(client)
    expect(Object.keys(connection.tools)).toStrictEqual([
      'search_documentation',
    ])
    expect(close).not.toHaveBeenCalled()
  })

  it('times out when the client never connects, and closes it if it connects later', async () => {
    let connect: (client: McpClient) => void = () => {}

    vi.mocked(experimental_createMCPClient).mockReturnValue(
      new Promise((resolve) => {
        connect = resolve
      }),
    )

    const result = connectGitbookMcp()

    const assertion = expect(result).rejects.toThrow(
      `Timed out after ${GITBOOK_CONNECT_TIMEOUT_MS}ms`,
    )

    await vi.advanceTimersByTimeAsync(GITBOOK_CONNECT_TIMEOUT_MS)
    await assertion

    const lateClient = await connectInMemory(() =>
      Promise.resolve({ tools: [] }),
    )

    const close = vi.spyOn(lateClient, 'close')
    connect(lateClient)
    await vi.runAllTimersAsync()

    expect(close).toHaveBeenCalledOnce()
  })

  it('closes a client that connects after the timeout even if listing tools fails', async () => {
    let connect: (client: McpClient) => void = () => {}

    vi.mocked(experimental_createMCPClient).mockReturnValue(
      new Promise((resolve) => {
        connect = resolve
      }),
    )

    const result = connectGitbookMcp()
    const assertion = expect(result).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(GITBOOK_CONNECT_TIMEOUT_MS)
    await assertion

    const lateClient = await connectInMemory(() =>
      Promise.reject(new Error('HTTP 504')),
    )

    const close = vi.spyOn(lateClient, 'close')
    connect(lateClient)
    await vi.runAllTimersAsync()

    expect(close).toHaveBeenCalledOnce()
  })

  it('times out and closes the client when listing tools hangs', async () => {
    const client = await connectInMemory(() => new Promise(() => {}))
    const close = vi.spyOn(client, 'close')
    vi.mocked(experimental_createMCPClient).mockResolvedValue(client)

    const result = connectGitbookMcp()

    const assertion = expect(result).rejects.toThrow(
      `Timed out after ${GITBOOK_CONNECT_TIMEOUT_MS}ms`,
    )

    await vi.advanceTimersByTimeAsync(GITBOOK_CONNECT_TIMEOUT_MS)
    await assertion

    expect(close).toHaveBeenCalledOnce()
  })

  it('closes the client when listing tools fails', async () => {
    const client = await connectInMemory(() =>
      Promise.reject(new Error('HTTP 504')),
    )

    const close = vi.spyOn(client, 'close')
    vi.mocked(experimental_createMCPClient).mockResolvedValue(client)

    await expect(connectGitbookMcp()).rejects.toThrow('HTTP 504')
    expect(close).toHaveBeenCalledOnce()
  })
})
