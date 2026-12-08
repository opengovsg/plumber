import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import type { PutObjectCommandInput } from '@aws-sdk/client-s3'
import { Settings as LuxonSettings } from 'luxon'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { answeringS3Client } from '@/test/answering-s3-client'
import { recordingKnex } from '@/test/recording-knex'

import { archiveExecution } from '../archive-execution'
import {
  S3_PREFIX_EXECUTIONS,
  S3_PREFIX_TEST_EXECUTIONS,
} from '../build-s3-key'
import type { ExecutionRow, ExecutionStepRow } from '../types'

vi.mock('./logger')

// TZ formatting replicated here (see appConfig) as tests don't load the app
// config module.
beforeAll(() => {
  LuxonSettings.defaultZone = 'Asia/Singapore'
  LuxonSettings.defaultLocale = 'en-SG'
})

const mockExecution: ExecutionRow = {
  id: 'exec-1',
  flowId: 'flow-1',
  status: 'success',
  testRun: false,
  internalId: null,
  createdAt: '2025-01-15T00:00:00.000Z',
  updatedAt: '2025-01-15T00:00:00.000Z',
  deletedAt: null,
}

const mockSteps: ExecutionStepRow[] = [
  {
    id: 'step-1',
    executionId: 'exec-1',
    stepId: 'step-def-1',
    appKey: 'formsg',
    key: 'trigger',
    jobId: null,
    status: 'success',
    dataIn: { foo: 'bar' },
    dataOut: { result: 'ok' },
    errorDetails: null,
    metadata: {},
    createdAt: '2025-01-15T00:00:01.000Z',
    updatedAt: '2025-01-15T00:00:01.000Z',
    deletedAt: null,
  },
]

const makeS3 = ({
  contentLength = 42,
  headError,
}: { contentLength?: number; headError?: Error } = {}) => {
  const puts: PutObjectCommandInput[] = []

  const client = answeringS3Client((command) => {
    if (command instanceof PutObjectCommand) {
      puts.push(command.input)

      return { $metadata: {} }
    }

    if (command instanceof HeadObjectCommand) {
      if (headError) {
        throw headError
      }

      return { ContentLength: contentLength, $metadata: {} }
    }

    throw new Error('archiveExecution sent an unexpected S3 command')
  })

  return { client, puts }
}

interface WriterSteps {
  count: string
  latest: Date | null
}

// What the writer holds for the run when the delete transaction rechecks it.
const makeKnex = (
  current: WriterSteps = {
    count: String(mockSteps.length),
    latest: new Date(mockSteps[0].createdAt),
  },
) =>
  recordingKnex(({ statement }) =>
    statement.includes('max(created_at)') ? { rows: [current] } : {},
  )

const statementsOf = (queries: { statement: string }[]) =>
  queries.map(({ statement }) => statement)

const baseOpts = {
  dryRun: false,
  bucket: 'plumber-archive-test',
  runAt: '2025-01-15T00:00:00.000Z',
}

describe(archiveExecution, () => {
  it('non-test executions use executions/ key prefix', async () => {
    const s3 = makeS3()
    const { db: knexClient } = makeKnex()

    await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    const [put] = s3.puts

    expect(put.Bucket).toBe('plumber-archive-test')
    expect(put.Key).toMatch(new RegExp(`^${S3_PREFIX_EXECUTIONS}/`, 'u'))
  })

  it('test-run executions use test-executions/ key prefix', async () => {
    const s3 = makeS3()
    const { db: knexClient } = makeKnex()

    await archiveExecution({ ...mockExecution, testRun: true }, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    const [put] = s3.puts

    expect(put.Key).toMatch(new RegExp(`^${S3_PREFIX_TEST_EXECUTIONS}/`, 'u'))
  })

  it('returns archived and deletes from DB on success', async () => {
    const s3 = makeS3()
    const { db: knexClient, queries } = makeKnex()

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    expect(result).toBe('archived')
    expect(statementsOf(queries)).toStrictEqual([
      'BEGIN;',
      'select id from executions where id = $1 for update',
      'select count(*) as count, max(created_at) as latest from execution_steps where execution_id = $1',
      'delete from execution_steps where execution_id = $1',
      'delete from executions where id = $1',
      expect.stringContaining('update flows'),
      'COMMIT;',
    ])
    expect(queries[3].bindings).toStrictEqual(['exec-1'])
    expect(queries[4].bindings).toStrictEqual(['exec-1'])
  })

  it('keeps a run whose writer has a step on or after the analytics floor', async () => {
    const { db: knexClient, queries } = makeKnex({
      count: '2',
      latest: new Date('2026-11-20T00:00:00.000Z'),
    })

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: makeS3().client,
      knexClient,
      keepFrom: new Date('2026-11-20T00:00:00.000Z'),
    })

    expect(result).toBe('held')
    expect(statementsOf(queries)).not.toContainEqual(
      expect.stringContaining('delete from'),
    )
  })

  it('skips a run that gained a step after its steps were read', async () => {
    const { db: knexClient, queries } = makeKnex({
      count: '2',
      latest: new Date(mockSteps[0].createdAt),
    })

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: makeS3().client,
      knexClient,
    })

    expect(result).toBe('skipped')
    expect(statementsOf(queries)).not.toContainEqual(
      expect.stringContaining('delete from'),
    )
  })

  it('returns archived but skips DB delete when dryRun=true', async () => {
    const s3 = makeS3()
    const { db: knexClient, queries } = makeKnex()

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      dryRun: true,
      s3Client: s3.client,
      knexClient,
    })

    expect(result).toBe('archived')
    expect(queries).toStrictEqual([])
  })

  it('returns skipped and does not delete when HeadObject ContentLength is 0', async () => {
    const s3 = makeS3({ contentLength: 0 })
    const { db: knexClient, queries } = makeKnex()

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    expect(result).toBe('skipped')
    expect(queries).toStrictEqual([])
  })

  it('returns skipped and does not delete when HeadObject throws', async () => {
    const { db: knexClient, queries } = makeKnex()
    const s3 = makeS3({ headError: new Error('S3 503') })

    const result = await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    expect(result).toBe('skipped')
    expect(queries).toStrictEqual([])
  })

  describe('archived-at metadata', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('is stamped in SGT (UTC+8), not UTC', async () => {
      // 2025-01-15T00:00:00Z UTC = 2025-01-15T08:00:00+08:00 SGT
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2025-01-15T00:00:00.000Z'))

      const s3 = makeS3()
      const { db: knexClient } = makeKnex()

      await archiveExecution(mockExecution, mockSteps, {
        ...baseOpts,
        s3Client: s3.client,
        knexClient,
      })

      const [put] = s3.puts

      expect(put.Metadata?.['archived-at']).toBe(
        '2025-01-15T08:00:00.000+08:00',
      )
    })

    it('correctly crosses midnight — UTC 16:00 is next SGT day', async () => {
      // 2025-01-15T16:00:00Z UTC = 2025-01-16T00:00:00+08:00 SGT
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2025-01-15T16:00:00.000Z'))

      const s3 = makeS3()
      const { db: knexClient } = makeKnex()

      await archiveExecution(mockExecution, mockSteps, {
        ...baseOpts,
        s3Client: s3.client,
        knexClient,
      })

      const [put] = s3.puts

      expect(put.Metadata?.['archived-at']).toBe(
        '2025-01-16T00:00:00.000+08:00',
      )
    })
  })

  it('builds the correct S3 key', async () => {
    const s3 = makeS3()
    const { db: knexClient } = makeKnex()

    await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    const [put] = s3.puts

    expect(put.Key).toBe(
      `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-1.json.gz`,
    )
  })

  it('increments archived_execution_count for non-test executions', async () => {
    const s3 = makeS3()
    const { db: knexClient, queries } = makeKnex()

    await archiveExecution(mockExecution, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    const increments = queries.filter(({ statement }) =>
      statement.startsWith('update flows'),
    )

    expect(statementsOf(increments)).toStrictEqual([
      'update flows set archived_execution_count = archived_execution_count + $1 where id = $2',
    ])
    expect(increments[0].bindings).toStrictEqual([1, 'flow-1'])
  })

  it('does not increment archived_execution_count for test-run executions', async () => {
    const s3 = makeS3()
    const { db: knexClient, queries } = makeKnex()

    await archiveExecution({ ...mockExecution, testRun: true }, mockSteps, {
      ...baseOpts,
      s3Client: s3.client,
      knexClient,
    })

    expect(statementsOf(queries)).not.toContainEqual(
      expect.stringContaining('update flows'),
    )
    expect(statementsOf(queries)).toContain(
      'delete from executions where id = $1',
    )
  })
})
