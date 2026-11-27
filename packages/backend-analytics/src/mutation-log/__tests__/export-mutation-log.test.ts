import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  GetQueryResultsCommand,
  StartQueryCommand,
} from '@aws-sdk/client-cloudwatch-logs'
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { localDirCompletionStore } from '../../completion-stores'
import { loadJobState, readJobState } from '../../day-completion'
import { localDirSink } from '../../export-silver-tables'
import logger from '../../logger'
import { answeringLogsClient } from '../../test/answering-logs-client'
import { answeringS3Client } from '../../test/answering-s3-client'
import {
  exportMutationLog,
  exportMutationLogToDir,
  logsInsightsFetcher,
  MUTATION_LOG_ROW_GROUP_SIZE,
  MUTATION_LOG_TABLE,
  sortForFlowSearch,
  writeMutationLogDays,
} from '../export-mutation-log'
import type {
  FetchDayLines,
  ResolveFlowIds,
  ResolveUserIds,
} from '../export-mutation-log'
import { MUTATION_LOG_QUERY } from '../fetch-mutation-lines'
import type { MutationLogRow } from '../parse-mutation-line'

vi.mock(import('../../logger'))

let dir: string | undefined

afterEach(async () => {
  vi.clearAllMocks()

  if (dir) {
    await rm(dir, { recursive: true, force: true })
    dir = undefined
  }
})

const noUsers = async () => new Map<string, string>()
const noFlows = async () => new Map<string, string>()
const state = readJobState([])

describe(writeMutationLogDays, () => {
  it("fills a deleted step's pipe from its step id", async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mutation-log-'))
    const STEP = 'aaaaaaaa-0000-4000-8000-000000000001'

    const resolveFlowIds = vi.fn<ResolveFlowIds>(
      async () => new Map([[STEP, 'f1']]),
    )

    await writeMutationLogDays({
      fetchDayLines: async () => ({
        // The editor's DeleteStepButton payload, which has no pipe id.
        mutationLines: [
          {
            timestamp: '2026-11-04 16:00:01.000',
            query:
              'mutation DeleteStep($input: DeleteStepInput!) { deleteStep(input: $input) { id } }',
            variables: `{'input':{'ids':['${STEP.toUpperCase()}'],'flow':{'updatedAt':'2026-11-04T15:59:00.000Z'}}}`,
            userId: 'user-1',
            status: '200',
          },
        ],
        mcpToolLines: [],
        queries: 0,
        bytesScanned: 0,
      }),
      resolveUserIds: noUsers,
      resolveFlowIds,
      sink: localDirSink(dir),
      days: ['2026-11-05'],
      state,
    })

    // An uppercase id is looked up in Postgres's lowercase form and logged as sent.
    expect(resolveFlowIds).toHaveBeenCalledWith([STEP])

    const file = await readFile(
      path.join(dir, 'bronze/mutation_log/day=2026-11-05/current.parquet'),
    )

    await expect(
      parquetReadObjects({ file: toArrayBuffer(file) }),
    ).resolves.toStrictEqual([
      expect.objectContaining({
        operation: 'deleteStep',
        step_id: STEP.toUpperCase(),
        flow_id: 'f1',
      }),
    ])
  })

  it('writes AI builder edits beside the GraphQL mutations', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mutation-log-'))

    const event = JSON.stringify({
      level: 'http',
      message: {
        event: 'mcp-tool',
        source: 'plumber',
        tool: 'delete_step',
        userId: 'Officer@Agency.gov.sg',
        status: 'success',
        args: { pipe_id: 'f1', step_id: 's1' },
      },
    })

    const resolveUserIds = vi.fn<ResolveUserIds>(
      async () => new Map([['officer@agency.gov.sg', 'user-1']]),
    )

    await writeMutationLogDays({
      fetchDayLines: async () => ({
        mutationLines: [],
        mcpToolLines: [{ timestamp: '2026-11-04 16:00:02.000', event }],
        queries: 0,
        bytesScanned: 0,
      }),
      resolveUserIds,
      state,
      resolveFlowIds: noFlows,
      sink: localDirSink(dir),
      days: ['2026-11-05'],
    })

    const file = await readFile(
      path.join(dir, 'bronze/mutation_log/day=2026-11-05/current.parquet'),
    )

    await expect(
      parquetReadObjects({ file: toArrayBuffer(file) }),
    ).resolves.toStrictEqual([
      expect.objectContaining({
        operation: 'mcp:delete_step',
        flow_id: 'f1',
        step_id: 's1',
        user_id: 'user-1',
        http_status: 200n,
      }),
    ])
    expect(resolveUserIds).toHaveBeenCalledWith(['officer@agency.gov.sg'])
  })

  it('writes one file per day with the logged mutations', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mutation-log-'))

    const fetchDayLines = vi.fn<FetchDayLines>(async () => ({
      mutationLines: [
        {
          timestamp: '2026-11-04 16:00:01.000',
          query: 'mutation U($input: X!) { updateFlow(input: $input) { id } }',
          variables: "{'input':{'id':'f1','name':'Private name'}}",
          userId: 'user-1',
          status: '200',
        },
        {
          timestamp: 'garbage',
          query: null,
          variables: null,
          userId: null,
          status: null,
        },
      ],
      mcpToolLines: [],
      queries: 0,
      bytesScanned: 0,
    }))

    await writeMutationLogDays({
      fetchDayLines,
      resolveUserIds: noUsers,
      resolveFlowIds: noFlows,
      sink: localDirSink(dir),
      days: ['2026-11-05'],
      state,
    })

    expect(fetchDayLines).toHaveBeenCalledWith({
      startMs: Date.parse('2026-11-04T16:00:00.000Z'),
      endMs: Date.parse('2026-11-05T16:00:00.000Z'),
    })

    const file = await readFile(
      path.join(dir, 'bronze/mutation_log/day=2026-11-05/current.parquet'),
    )

    const rows = await parquetReadObjects({
      file: file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    })

    expect(rows).toStrictEqual([
      {
        ts: new Date('2026-11-04T16:00:01.000Z'),
        user_id: 'user-1',
        operation: 'updateFlow',
        flow_id: 'f1',
        step_id: null,
        table_id: null,
        connection_id: null,
        app_key: null,
        action_key: null,
        resource_id: null,
        http_status: 200n,
      },
    ])

    const edits = await parquetReadObjects({
      file: toArrayBuffer(
        await readFile(
          path.join(dir, 'silver/flow_edit_daily/day=2026-11-05.parquet'),
        ),
      ),
    })

    expect(edits).toStrictEqual([
      {
        day: new Date('2026-11-04T16:00:00.000Z'),
        flow_id: 'f1',
        user_id: 'user-1',
        operation: 'updateFlow',
        edits: 1n,
        first_edit_at: new Date('2026-11-04T16:00:01.000Z'),
        last_edit_at: new Date('2026-11-04T16:00:01.000Z'),
      },
    ])
  })

  const statsClient = (mcpStatistics: { bytesScanned?: number }) =>
    answeringLogsClient((command) => {
      if (command instanceof StartQueryCommand) {
        return {
          queryId:
            command.input.queryString === MUTATION_LOG_QUERY
              ? 'mutations'
              : 'mcp',
          $metadata: {},
        }
      }
      if (command instanceof GetQueryResultsCommand) {
        return {
          status: 'Complete',
          results: [],
          statistics:
            command.input.queryId === 'mutations'
              ? { bytesScanned: 300 }
              : mcpStatistics,
          $metadata: {},
        }
      }
      throw new Error('unexpected command')
    })

  it("logs the bytes scanned and query count of both of the day's queries", async () => {
    await writeMutationLogDays({
      fetchDayLines: logsInsightsFetcher(
        statsClient({ bytesScanned: 200 }),
        'server',
      ),
      resolveUserIds: noUsers,
      resolveFlowIds: noFlows,
      sink: async () => {},
      days: ['2026-11-05'],
      state,
    })

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.mutation_log.day.scanned',
        day: '2026-11-05',
        queries: 2,
        bytesScanned: 500,
      }),
    )
  })

  it('logs unknown bytes scanned when one query returns no statistics', async () => {
    await writeMutationLogDays({
      fetchDayLines: logsInsightsFetcher(statsClient({}), 'server'),
      resolveUserIds: noUsers,
      resolveFlowIds: noFlows,
      sink: async () => {},
      days: ['2026-11-05'],
      state,
    })

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.mutation_log.day.scanned',
        queries: 2,
        bytesScanned: null,
      }),
    )
  })

  it('logs the scan even when the day fails to upload', async () => {
    await expect(
      writeMutationLogDays({
        fetchDayLines: logsInsightsFetcher(
          statsClient({ bytesScanned: 200 }),
          'server',
        ),
        resolveUserIds: noUsers,
        resolveFlowIds: noFlows,
        sink: async () => {
          throw new Error('S3 unavailable')
        },
        days: ['2026-11-05'],
        state,
      }),
    ).rejects.toThrow('1 day(s) failed')

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.mutation_log.day.scanned',
        day: '2026-11-05',
        queries: 2,
        bytesScanned: 500,
      }),
    )
  })

  it('marks a day done only after both files are written', async () => {
    const written: string[] = []

    const write = (failOn: string | null) =>
      writeMutationLogDays({
        fetchDayLines: async () => ({
          mutationLines: [],
          mcpToolLines: [],
          queries: 0,
          bytesScanned: 0,
        }),
        resolveFlowIds: noFlows,
        resolveUserIds: noUsers,
        sink: async (key) => {
          if (failOn && key.startsWith(failOn)) {
            throw new Error('upload failed')
          }

          written.push(key)
        },
        days: ['2026-11-05'],
        state,
        source: 'nightly',
      })

    await expect(write('silver/flow_edit_daily/')).rejects.toThrow(
      'mutation_log: 1 day(s) failed: 2026-11-05',
    )
    expect(written).toStrictEqual([
      'bronze/mutation_log/day=2026-11-05/current.parquet',
    ])

    written.length = 0
    await write(null)
    expect(written).toStrictEqual([
      'bronze/mutation_log/day=2026-11-05/current.parquet',
      'silver/flow_edit_daily/day=2026-11-05.parquet',
      'bronze/_completion/mutation_log/day=2026-11-05.v3.json',
    ])
  })
})

const toArrayBuffer = (file: Buffer): ArrayBuffer =>
  file.buffer.slice(
    file.byteOffset,
    file.byteOffset + file.byteLength,
  ) as ArrayBuffer

const row = (flowId: string | null, ms: number): MutationLogRow => ({
  ts: new Date(ms),
  user_id: null,
  operation: 'updateFlow',
  flow_id: flowId,
  step_id: null,
  table_id: null,
  connection_id: null,
  app_key: null,
  action_key: null,
  resource_id: null,
  http_status: 200,
})

describe(sortForFlowSearch, () => {
  it('orders by flow_id, then time, with rows without a pipe last', () => {
    const rows = [row(null, 1), row('b', 2), row('a', 3), row('a', 1)]

    expect(
      sortForFlowSearch(rows).map((r) => [r.flow_id, r.ts.getTime()]),
    ).toStrictEqual([
      ['a', 1],
      ['a', 3],
      ['b', 2],
      [null, 1],
    ])
  })
})

describe('the mutation log file layout', () => {
  it('writes sorted row groups with flow_id statistics and a bloom filter', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mutation-log-'))
    const lineCount = MUTATION_LOG_ROW_GROUP_SIZE * 2 + 500

    const lines = Array.from({ length: lineCount }, (_, i) => ({
      timestamp: '2026-11-04 16:00:01.000',
      query: 'mutation U($input: X!) { updateFlow(input: $input) { id } }',
      // Unsorted on purpose: the writer must sort.
      variables: `{'input':{'id':'flow-${String((i * 7919) % lineCount).padStart(5, '0')}'}}`,
      userId: 'user-1',
      status: '200',
    }))

    await writeMutationLogDays({
      fetchDayLines: async () => ({
        mutationLines: lines,
        mcpToolLines: [],
        queries: 0,
        bytesScanned: 0,
      }),
      resolveUserIds: noUsers,
      resolveFlowIds: noFlows,
      sink: localDirSink(dir),
      days: ['2026-11-05'],
      state,
    })

    const file = await readFile(
      path.join(dir, 'bronze/mutation_log/day=2026-11-05/current.parquet'),
    )

    const metadata = parquetMetadata(toArrayBuffer(file))

    const flowColumn = metadata.schema
      .slice(1)
      .findIndex((element) => element.name === 'flow_id')

    const groups = metadata.row_groups.map(
      (group) => group.columns[flowColumn].meta_data,
    )

    expect(metadata.row_groups).toHaveLength(3)
    expect(
      groups.every((meta) => meta?.bloom_filter_offset !== undefined),
    ).toBe(true)

    const ranges = groups.map((meta) => [
      String(meta?.statistics?.min_value),
      String(meta?.statistics?.max_value),
    ])

    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i - 1][1].localeCompare(ranges[i][0])).toBeLessThan(0)
    }
  })
})

const unexpectedCommand = () => {
  throw new Error('exportMutationLog sent an unexpected AWS command')
}

describe(exportMutationLog, () => {
  const logsClient = answeringLogsClient(unexpectedCommand)
  const s3Client = answeringS3Client(unexpectedCommand)

  it.each(['development', 'uat'])(
    'reads nothing when APP_ENV is %s',
    async (appEnv) => {
      const logsSend = vi.spyOn(logsClient, 'send')

      await exportMutationLog({
        db: {} as never,
        logsClient,
        s3Client,
        appEnv,
        bucket: 'bucket',
        logGroup: 'server',
        days: ['2026-11-05'],
      })

      expect(logsSend).not.toHaveBeenCalled()
    },
  )

  it('fails in prod without a log group', async () => {
    await expect(
      exportMutationLog({
        db: {} as never,
        logsClient,
        s3Client,
        appEnv: 'prod',
        bucket: 'bucket',
        logGroup: undefined,
        days: ['2026-11-05'],
      }),
    ).rejects.toThrow('ANALYTICS_REQUEST_LOG_GROUP')
  })
})

describe(exportMutationLogToDir, () => {
  it('marks each written day complete in the folder', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mutation-log-'))

    await exportMutationLogToDir({
      dir,
      fetchDayLines: async () => ({
        mutationLines: [],
        mcpToolLines: [],
        queries: 0,
        bytesScanned: 0,
      }),
      resolveFlowIds: noFlows,
      resolveUserIds: noUsers,
      days: ['2026-11-04', '2026-11-05'],
    })

    const { completions, startDay } = await loadJobState(
      localDirCompletionStore(dir),
      MUTATION_LOG_TABLE,
      '2026-11-05',
    )

    expect(startDay).toBe('2026-11-04')
    expect(completions.map(({ day }) => day).sort()).toStrictEqual([
      '2026-11-04',
      '2026-11-05',
    ])
  })
})
