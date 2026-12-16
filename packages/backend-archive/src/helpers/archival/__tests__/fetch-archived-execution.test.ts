import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import type {
  GetObjectCommandOutput,
  ListObjectsV2CommandInput,
} from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'

import { answeringS3Client } from '@/test/answering-s3-client'

import { S3_PREFIX_EXECUTIONS } from '../build-s3-key'
import { fetchArchivedExecution } from '../fetch-archived-execution'
import type { ArchivedPayload } from '../types'

const gzipAsync = promisify(gzip)

const mockPayload: ArchivedPayload = {
  execution: {
    id: 'exec-1',
    flowId: 'flow-1',
    status: 'success',
    testRun: false,
    internalId: null,
    createdAt: '2025-01-15T00:00:00.000Z',
    updatedAt: '2025-01-15T00:00:00.000Z',
    deletedAt: null,
  },
  steps: [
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
  ],
}

const HIVE_KEY = `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-1.json.gz`

// A real Blob with the SDK's stream helpers, as GetObject returns in a browser runtime.
const objectBody = (
  bytes: Uint8Array,
): NonNullable<GetObjectCommandOutput['Body']> => {
  const blob = new Blob([bytes])

  return Object.assign(blob, {
    transformToByteArray: async () => new Uint8Array(await blob.arrayBuffer()),
    transformToString: () => blob.text(),
    transformToWebStream: () => blob.stream(),
  })
}

const makeS3 = ({ keys, body }: { keys: string[]; body?: Uint8Array }) => {
  const lists: ListObjectsV2CommandInput[] = []

  const client = answeringS3Client((command) => {
    if (command instanceof ListObjectsV2Command) {
      lists.push(command.input)

      return {
        Contents: keys.map((Key) => ({ Key })),
        NextContinuationToken: undefined,
        $metadata: {},
      }
    }

    if (command instanceof GetObjectCommand) {
      return { Body: body && objectBody(body), $metadata: {} }
    }

    throw new Error('fetchArchivedExecution sent an unexpected S3 command')
  })

  return { client, lists }
}

const makeMockS3 = async (payload: ArchivedPayload | string) =>
  makeS3({
    keys: [HIVE_KEY],
    body: await gzipAsync(
      typeof payload === 'string' ? payload : JSON.stringify(payload),
    ),
  })

const baseOpts = { bucket: 'plumber-archive-executions-test' }

describe(fetchArchivedExecution, () => {
  it('fetches, decompresses and parses the S3 payload', async () => {
    const s3 = await makeMockS3(mockPayload)

    const result = await fetchArchivedExecution('flow-1', 'exec-1', {
      ...baseOpts,
      s3Client: s3.client,
    })

    expect(result.execution.id).toBe('exec-1')
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].id).toBe('step-1')
  })

  it('keeps archived data out of the error for invalid JSON', async () => {
    const s3 = await makeMockS3('{"execution":{"note":"private user text"')

    const error = await fetchArchivedExecution('flow-1', 'exec-1', {
      ...baseOpts,
      s3Client: s3.client,
    }).catch((error_: Error) => error_)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      `Archived payload is not valid JSON: ${HIVE_KEY}`,
    )
    expect(`${(error as Error).stack}`).not.toContain('private user text')
    expect((error as Error).cause).toBeUndefined()
  })

  it('keeps archived values out of the error for a schema mismatch', async () => {
    const s3 = await makeMockS3(
      JSON.stringify({ ...mockPayload, execution: 'private user text' }),
    )

    const error = await fetchArchivedExecution('flow-1', 'exec-1', {
      ...baseOpts,
      s3Client: s3.client,
    }).catch((error_: Error) => error_)

    expect((error as Error).message).toBe(
      `Archived payload does not match the schema at execution: ${HIVE_KEY}`,
    )
    expect(`${(error as Error).stack}`).not.toContain('private user text')
  })

  it('calls ListObjectsV2Command with the correct prefix', async () => {
    const s3 = await makeMockS3(mockPayload)
    await fetchArchivedExecution('flow-1', 'exec-1', {
      ...baseOpts,
      s3Client: s3.client,
    })
    const [list] = s3.lists
    expect(list.Prefix).toBe(`${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/`)
    expect(list.Bucket).toBe('plumber-archive-executions-test')
  })

  it('throws when S3 response has no body', async () => {
    const s3 = makeS3({ keys: [HIVE_KEY] })

    await expect(
      fetchArchivedExecution('flow-1', 'exec-1', {
        ...baseOpts,
        s3Client: s3.client,
      }),
    ).rejects.toThrow('S3 object has no body')
  })

  it('throws when execution key is not found (404)', async () => {
    const s3 = makeS3({ keys: [] })

    await expect(
      fetchArchivedExecution('flow-1', 'exec-1', {
        ...baseOpts,
        s3Client: s3.client,
      }),
    ).rejects.toThrow(
      'Archived execution not found: flowId=flow-1 executionId=exec-1',
    )
  })
})
