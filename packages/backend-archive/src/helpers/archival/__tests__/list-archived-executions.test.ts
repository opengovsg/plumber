import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import type { ListObjectsV2CommandInput } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'

import { answeringS3Client } from '@/test/answering-s3-client'

import { S3_PREFIX_EXECUTIONS } from '../build-s3-key'
import { listArchivedExecutions } from '../list-archived-executions'

const baseOpts = { bucket: 'plumber-archive-executions-test' }

const makeMockS3 = (pages: { keys: string[]; hasMore: boolean }[]) => {
  const lists: ListObjectsV2CommandInput[] = []

  const client = answeringS3Client((command) => {
    if (!(command instanceof ListObjectsV2Command)) {
      throw new TypeError(
        'listArchivedExecutions sent an unexpected S3 command',
      )
    }

    lists.push(command.input)
    const page = pages[lists.length - 1]

    return {
      Contents: page.keys.map((key) => ({ Key: key })),
      NextContinuationToken: page.hasMore ? `token-${lists.length}` : undefined,
      $metadata: {},
    }
  })

  return { client, lists }
}

describe(listArchivedExecutions, () => {
  it('returns execution IDs extracted from S3 keys', async () => {
    const s3 = makeMockS3([
      {
        keys: [
          `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-a.json.gz`,
          `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-b.json.gz`,
        ],
        hasMore: false,
      },
    ])

    const ids = await listArchivedExecutions('flow-1', {
      ...baseOpts,
      s3Client: s3.client,
    })

    expect(ids).toStrictEqual(['exec-a', 'exec-b'])
  })

  it('uses the correct prefix and bucket', async () => {
    const s3 = makeMockS3([{ keys: [], hasMore: false }])
    await listArchivedExecutions('flow-1', {
      ...baseOpts,
      s3Client: s3.client,
    })
    const [list] = s3.lists
    expect(list.Prefix).toBe(`${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/`)
    expect(list.Bucket).toBe('plumber-archive-executions-test')
  })

  it('paginates until NextContinuationToken is absent', async () => {
    const s3 = makeMockS3([
      {
        keys: [
          `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-a.json.gz`,
        ],
        hasMore: true,
      },
      {
        keys: [
          `${S3_PREFIX_EXECUTIONS}/flow_id=flow-1/year=2025/month=01/execution_id=exec-b.json.gz`,
        ],
        hasMore: false,
      },
    ])

    const ids = await listArchivedExecutions('flow-1', {
      ...baseOpts,
      s3Client: s3.client,
    })

    expect(ids).toStrictEqual(['exec-a', 'exec-b'])
    expect(
      s3.lists.map(({ ContinuationToken }) => ContinuationToken),
    ).toStrictEqual([undefined, 'token-1'])
  })

  it('returns empty array when no objects exist', async () => {
    const s3 = makeMockS3([{ keys: [], hasMore: false }])

    const ids = await listArchivedExecutions('flow-1', {
      ...baseOpts,
      s3Client: s3.client,
    })

    expect(ids).toStrictEqual([])
  })
})
