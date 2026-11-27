import { tool } from 'ai'
import type { Tool } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const mocks = vi.hoisted(() => ({
  http: vi.fn<(typeof import('@/helpers/logger'))['default']['http']>(),
  warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    http: mocks.http,
    warn: mocks.warn,
  },
}))

import {
  GITBOOK_TOOL_TIMEOUT_MS,
  GITBOOK_UNAVAILABLE_MESSAGE,
  wrapMcpToolsWithUsageLogs,
} from '../mcp-tool-usage-log'

type ToolExecute = NonNullable<Tool['execute']>

const TOOL_CALL_OPTIONS = { toolCallId: 'tool-call-1', messages: [] }

describe(wrapMcpToolsWithUsageLogs, () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('logs success with tool name, args, and source', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        list_apps: {
          execute: vi.fn<ToolExecute>().mockResolvedValue([{ key: 'formsg' }]),
        },
      },
      { source: 'plumber', traceId: 'trace-1', userId: 'user@example.com' },
    )

    await tools.list_apps.execute({}, TOOL_CALL_OPTIONS)

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'mcp-tool',
        tool: 'list_apps',
        source: 'plumber',
        traceId: 'trace-1',
        userId: 'user@example.com',
        args: {},
        status: 'success',
      }),
    )
    expect(mocks.http.mock.calls[0][0]).toHaveProperty(
      'response-time',
      expect.any(Number),
    )
  })

  it('logs error status when execute returns { error }', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        create_tile: {
          execute: vi
            .fn<ToolExecute>()
            .mockResolvedValue({ error: 'Unable to create tile' }),
        },
      },
      { source: 'plumber', traceId: 'trace-2' },
    )

    await expect(
      tools.create_tile.execute({ name: 'Leave' }, TOOL_CALL_OPTIONS),
    ).resolves.toStrictEqual({ error: 'Unable to create tile' })

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'mcp-tool',
        tool: 'create_tile',
        status: 'error',
        args: { name: 'Leave' },
      }),
    )
    expect(mocks.warn).not.toHaveBeenCalled()
  })

  it('logs error status and warns when execute throws', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        create_pipe: {
          execute: vi
            .fn<ToolExecute>()
            .mockRejectedValue(new Error('Must be contiguous')),
        },
      },
      { source: 'plumber', traceId: 'trace-3' },
    )

    await expect(
      tools.create_pipe.execute({ name: 'Pipe' }, TOOL_CALL_OPTIONS),
    ).rejects.toThrow('Must be contiguous')

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'mcp-tool',
        tool: 'create_pipe',
        source: 'plumber',
        status: 'error',
      }),
    )
    expect(mocks.warn).toHaveBeenCalledWith('MCP tool failed', {
      tool: 'create_pipe',
      traceId: 'trace-3',
      error: 'Must be contiguous',
    })
  })

  it('logs the raw error and returns a readable result when a gitbook tool throws', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        search_documentation: {
          execute: vi
            .fn<ToolExecute>()
            .mockRejectedValue(new Error('MCP error: socket hang up')),
        },
      },
      { source: 'gitbook', traceId: 'trace-7' },
    )

    await expect(
      tools.search_documentation.execute(
        {
          query: 'how to send sms',
        },
        TOOL_CALL_OPTIONS,
      ),
    ).resolves.toStrictEqual({ error: GITBOOK_UNAVAILABLE_MESSAGE })

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: 'search_documentation',
        source: 'gitbook',
        status: 'error',
      }),
    )
    expect(mocks.warn).toHaveBeenCalledWith('MCP tool failed', {
      tool: 'search_documentation',
      traceId: 'trace-7',
      error: 'MCP error: socket hang up',
    })
  })

  it('skips later gitbook calls in the same chat message after one fails', async () => {
    const getPage = vi.fn<ToolExecute>()

    const tools = wrapMcpToolsWithUsageLogs(
      {
        search_documentation: {
          execute: vi
            .fn<ToolExecute>()
            .mockRejectedValue(new Error('HTTP 504')),
        },
        get_page: { execute: getPage },
      },
      { source: 'gitbook', traceId: 'trace-10' },
    )

    await tools.search_documentation.execute({}, TOOL_CALL_OPTIONS)

    await expect(
      tools.get_page.execute({}, TOOL_CALL_OPTIONS),
    ).resolves.toStrictEqual({
      error: GITBOOK_UNAVAILABLE_MESSAGE,
    })
    expect(getPage).not.toHaveBeenCalled()
    expect(mocks.http).toHaveBeenLastCalledWith(
      expect.objectContaining({ tool: 'get_page', status: 'error' }),
    )
  })

  it('keeps calling plumber tools after one fails', async () => {
    const listApps = vi.fn<ToolExecute>().mockResolvedValue([])

    const tools = wrapMcpToolsWithUsageLogs(
      {
        create_pipe: {
          execute: vi
            .fn<ToolExecute>()
            .mockRejectedValue(new Error('Must be contiguous')),
        },
        list_apps: { execute: listApps },
      },
      { source: 'plumber', traceId: 'trace-11' },
    )

    await expect(
      tools.create_pipe.execute({}, TOOL_CALL_OPTIONS),
    ).rejects.toThrow()
    await tools.list_apps.execute({}, TOOL_CALL_OPTIONS)

    expect(listApps).toHaveBeenCalledOnce()
  })

  describe('gitbook timeout', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('returns a readable result when a gitbook tool call hangs', async () => {
      const tools = wrapMcpToolsWithUsageLogs(
        {
          search_documentation: {
            execute: vi
              .fn<ToolExecute>()
              .mockReturnValue(new Promise(() => {})),
          },
        },
        { source: 'gitbook', traceId: 'trace-8' },
      )

      const result = tools.search_documentation.execute({}, TOOL_CALL_OPTIONS)
      await vi.advanceTimersByTimeAsync(GITBOOK_TOOL_TIMEOUT_MS)

      await expect(result).resolves.toStrictEqual({
        error: GITBOOK_UNAVAILABLE_MESSAGE,
      })
      expect(mocks.warn).toHaveBeenCalledWith('MCP tool failed', {
        tool: 'search_documentation',
        traceId: 'trace-8',
        error: `Timed out after ${GITBOOK_TOOL_TIMEOUT_MS}ms`,
      })
    })

    it('does not time out plumber tool calls', async () => {
      let resolve: (value: unknown) => void = () => {}

      const tools = wrapMcpToolsWithUsageLogs(
        {
          create_pipe: {
            execute: vi.fn<ToolExecute>().mockReturnValue(
              new Promise((r) => {
                resolve = r
              }),
            ),
          },
        },
        { source: 'plumber', traceId: 'trace-9' },
      )

      const result = tools.create_pipe.execute({}, TOOL_CALL_OPTIONS)
      await vi.advanceTimersByTimeAsync(GITBOOK_TOOL_TIMEOUT_MS * 2)
      resolve({ id: 'flow-1' })

      await expect(result).resolves.toStrictEqual({ id: 'flow-1' })
      expect(mocks.warn).not.toHaveBeenCalled()
    })
  })

  it('redacts free-form parameters and unknown keys, keeps ids', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        update_step_parameters: {
          execute: vi.fn<ToolExecute>().mockResolvedValue({ ok: true }),
        },
      },
      { source: 'plumber', traceId: 'trace-5' },
    )

    await tools.update_step_parameters.execute(
      {
        pipe_id: 'flow-1',
        step_id: 'step-1',
        connection_id: 'conn-1',
        parameters: {
          message: 'NRIC S1234567A',
          body: 'secret text',
          rowData: [{ columnId: 'col-1', value: 'alice' }],
        },
        parameter_labels: { message: 'NRIC' },
        query: 'how to send sms',
      },
      TOOL_CALL_OPTIONS,
    )

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        args: {
          pipe_id: 'flow-1',
          step_id: 'step-1',
          connection_id: 'conn-1',
          parameters: {
            message: '[redacted]',
            body: '[redacted]',
            rowData: [{ columnId: '[redacted]', value: '[redacted]' }],
          },
          parameter_labels: { message: '[redacted]' },
          query: '[redacted]',
        },
      }),
    )
  })

  it('redacts nested create_pipe step parameters and keeps app keys', async () => {
    const tools = wrapMcpToolsWithUsageLogs(
      {
        create_pipe: {
          execute: vi.fn<ToolExecute>().mockResolvedValue({ id: 'flow-1' }),
        },
      },
      { source: 'plumber', traceId: 'trace-6' },
    )

    await tools.create_pipe.execute(
      {
        name: 'Leave pipe',
        steps: [
          {
            app_key: 'formsg',
            trigger_key: 'newSubmission',
            parameters: { formId: 'abc' },
          },
          {
            app_key: 'postman',
            action_key: 'sendTransactionalEmail',
            parameters: { destinationEmail: 'user@example.com' },
          },
        ],
      },
      TOOL_CALL_OPTIONS,
    )

    expect(mocks.http).toHaveBeenCalledWith(
      expect.objectContaining({
        args: {
          name: 'Leave pipe',
          steps: [
            {
              app_key: 'formsg',
              trigger_key: 'newSubmission',
              parameters: { formId: '[redacted]' },
            },
            {
              app_key: 'postman',
              action_key: 'sendTransactionalEmail',
              parameters: { destinationEmail: '[redacted]' },
            },
          ],
        },
      }),
    )
  })

  it('leaves tools without execute unchanged', () => {
    const passthrough = tool({
      description: 'Search the documentation',
      inputSchema: z.object({ query: z.string() }),
    })

    const tools = wrapMcpToolsWithUsageLogs(
      { search_documentation: passthrough },
      { source: 'gitbook', traceId: 'trace-4' },
    )

    expect(tools.search_documentation).toBe(passthrough)
  })
})
