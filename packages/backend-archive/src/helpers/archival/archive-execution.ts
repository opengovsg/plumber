import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

import type { S3Client } from '@aws-sdk/client-s3'
import { HeadObjectCommand } from '@aws-sdk/client-s3'
import type { Knex } from 'knex'
import { DateTime } from 'luxon'

import { buildS3Key } from './build-s3-key'
import logger from './logger'
import { putArchiveObject } from './s3-client'
import type { ExecutionRow, ExecutionStepRow } from './types'

const gzipAsync = promisify(gzip)

interface ArchiveOpts {
  dryRun: boolean
  bucket: string
  s3Client: S3Client
  knexClient: Knex
  runAt: string
  // Archival's analytics floor. A run with a step on or after it is kept.
  keepFrom?: Date | null
}

export const archiveExecution = async (
  execution: ExecutionRow,
  steps: ExecutionStepRow[],
  opts: ArchiveOpts,
): Promise<'archived' | 'skipped' | 'held'> => {
  const payload = JSON.stringify({ execution, steps })
  const compressed = await gzipAsync(payload)

  const { bucket } = opts
  const key = buildS3Key(execution)

  await putArchiveObject({
    s3Client: opts.s3Client,
    bucket,
    key,
    body: compressed,
    contentType: 'application/gzip',
    metadata: {
      'flow-id': execution.flowId,
      'execution-id': execution.id,
      'execution-created-at': new Date(execution.createdAt).toISOString(),
      'archived-at': DateTime.now().toISO(),
      'step-count': String(steps.length),
      'archival-run-at': opts.runAt,
    },
  })

  let head: { ContentLength?: number }

  try {
    head = await opts.s3Client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    )
  } catch (error) {
    logger.error({
      event: 'archival.execution.verify_failed',
      reason: 'head_object_threw',
      executionId: execution.id,
      key,
      err: error,
    })

    return 'skipped'
  }

  if (!head.ContentLength) {
    logger.error({
      event: 'archival.execution.verify_failed',
      reason: 'zero_content_length',
      executionId: execution.id,
      key,
    })

    return 'skipped'
  }

  if (opts.dryRun) {
    return 'archived'
  }

  return opts.knexClient.transaction(async (trx) => {
    // The steps came from the replica, and more can commit during the upload. The lock blocks new step inserts through their foreign key.
    await trx('executions').where('id', execution.id).forUpdate().select('id')

    const [current] = (await trx('execution_steps')
      .where('execution_id', execution.id)
      .count({ count: '*' })
      .max({ latest: 'created_at' })) as {
      count: string
      latest: Date | null
    }[]

    if (
      opts.keepFrom &&
      current.latest &&
      new Date(current.latest) >= opts.keepFrom
    ) {
      return 'held'
    }

    if (Number(current.count) !== steps.length) {
      logger.warn({
        event: 'archival.execution.changed',
        executionId: execution.id,
        archivedSteps: steps.length,
        currentSteps: Number(current.count),
      })

      return 'skipped'
    }

    await trx('execution_steps').where('execution_id', execution.id).delete()
    await trx('executions').where('id', execution.id).delete()

    if (!execution.testRun) {
      await trx('flows')
        .where('id', execution.flowId)
        .increment('archived_execution_count', 1)
    }

    return 'archived'
  })
}
