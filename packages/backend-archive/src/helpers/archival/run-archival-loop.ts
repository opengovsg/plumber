import '@/types/luxon-extensions'
import { DateTime } from 'luxon'
import pLimit from 'p-limit'

import { archiveExecution } from './archive-execution'
import { archivalConfig } from './config'
import { archivalDb, archivalDbReader } from './db'
import logger from './logger'
import { archiveS3Client, putArchiveObject } from './s3-client'
import type { ExecutionRow, ExecutionStepRow } from './types'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// A run created, or with a step, on or after keepFrom still counts in an execution day not yet final.
const atOrAfter = (at: string | Date, keepFrom: Date) =>
  new Date(at) >= keepFrom

export const runArchivalLoop = async (
  signal: AbortSignal,
  { keepFrom = null }: { keepFrom?: Date | null } = {},
): Promise<void> => {
  const {
    archiveDryRun: dryRun,
    archiveRetentionDays: retentionDays,
    archiveBatchSize: batchSize,
    archiveBatchSleepMs: sleepMs,
    archiveBucket,
    archiveDeletedFlowsOnly,
    archiveTestRuns,
    archiveIntraBatchConcurrency,
    archiveMaxRuntimeMs,
  } = archivalConfig

  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - retentionDays)

  // Pages oldest first, so a run cut short by the runtime limit leaves only newer rows behind.
  // createdAt is Postgres text, because a JS Date drops microseconds and would re-select the last row.
  let cursor: { createdAt: string; id: string } | null = null
  let totalArchived = 0
  let totalTestArchived = 0
  let totalSkipped = 0
  let totalHeld = 0

  // IMPORTANT: store counts, not IDs. A flow can own 100k+ executions, and logging every ID
  // produced multi-MB lines that stdout could not flush before the process exited.
  const archivedByFlow = new Map<
    string,
    { executionsCount: number; testExecutionsCount: number }
  >()

  // SGT date (yyyy-MM-dd) -> appKey -> key -> count
  const stepCounts = new Map<string, Map<string, Map<string, number>>>()
  let nullStepCount = 0
  const startedAt = Date.now()
  const runAt = new Date(startedAt).toISOString()

  while (!signal.aborted) {
    if (
      archiveMaxRuntimeMs > 0 &&
      Date.now() - startedAt >= archiveMaxRuntimeMs
    ) {
      logger.info({
        event: 'archival.run.max_runtime_reached',
        maxRuntimeMs: archiveMaxRuntimeMs,
        durationMs: Date.now() - startedAt,
      })
      break
    }

    // When archiveDeletedFlowsOnly is set we skip the full three-branch OR
    // entirely — just a single whereIn on deleted flows. This avoids asking
    // Postgres to plan a complex multi-branch query when the full query will
    // be filtered down to the same deleted-flows set anyway.
    //
    // Note: this subquery is evaluated live per batch, not snapshotted at run
    // start. A flow soft-deleted mid-run will have its executions ahead of the
    // cursor picked up by later batches, with no cutoff check. Retries are therefore
    // not fully idempotent with respect to the deleted-flows set — but this is
    // harmless since already-archived rows are removed from source, making
    // double-archiving impossible.
    const deletedFlowsSubquery = archivalDbReader('flows')
      .select('id')
      .whereNotNull('deleted_at')

    let eligibilityQuery

    if (archiveDeletedFlowsOnly) {
      const base = archivalDbReader('executions').select(
        'executions.id as id',
        'executions.flow_id as flowId',
        'executions.status as status',
        'executions.test_run as testRun',
        'executions.internal_id as internalId',
        'executions.created_at as createdAt',
        'executions.updated_at as updatedAt',
        'executions.deleted_at as deletedAt',
      )

      if (archiveTestRuns) {
        eligibilityQuery = base.where((builder) => {
          builder
            .where((b) => b.whereIn('flow_id', deletedFlowsSubquery))
            .orWhere((b) =>
              b
                .where('test_run', true)
                .where('executions.created_at', '<', cutoff),
            )
        })
      } else {
        eligibilityQuery = base.whereIn('flow_id', deletedFlowsSubquery)
      }
    } else {
      eligibilityQuery = archivalDbReader('executions')
        .select(
          'executions.id as id',
          'executions.flow_id as flowId',
          'executions.status as status',
          'executions.test_run as testRun',
          'executions.internal_id as internalId',
          'executions.created_at as createdAt',
          'executions.updated_at as updatedAt',
          'executions.deleted_at as deletedAt',
        )
        .where((builder) => {
          builder
            // Deleted-flow executions: archived immediately — no cutoff, no status check.
            // The flow is already gone from the UI; retention age is irrelevant.
            .where((b) => b.whereIn('flow_id', deletedFlowsSubquery))
            // Non-test executions on active flows: terminal status + past cutoff.
            .orWhere((b) =>
              b
                .where('test_run', false)
                .where('executions.created_at', '<', cutoff)
                .whereIn('status', ['success', 'failure']),
            )
            // Test executions on active flows: past cutoff only.
            .orWhere((b) =>
              b
                .where('test_run', true)
                .where('executions.created_at', '<', cutoff),
            )
        })
    }

    // TODO(perf): the batch query still hits `flows` twice via subqueries
    // (deleted_at, archiveDisabled). If batch times climb, add a partial index
    // on `(id) WHERE config->>'archiveDisabled' = 'true'` for the JSONB filter.
    const rows = (await eligibilityQuery
      .select(
        archivalDbReader.raw(
          'executions.created_at::text as "cursorCreatedAt"',
        ),
      )
      // Never archive the designated test execution of any flow (deleted or active).
      // LEFT JOIN anti-join: cheaper than NOT IN (subquery) when the flows table grows.
      // IMPORTANT: it needs the index on flows.test_execution_id. A hash anti-join loses
      // the index order, and every batch would then sort all executions past the cursor.
      .leftJoin('flows as f_tex', 'executions.id', 'f_tex.test_execution_id')
      .whereNull('f_tex.test_execution_id')
      .modify((qb) => {
        if (cursor) {
          qb.whereRaw(
            '(executions.created_at, executions.id) > (?::timestamptz, ?::uuid)',
            [cursor.createdAt, cursor.id],
          )
        }
      })
      // Exclude flows with archiveDisabled set in flow config. Applies to all
      // flows (active and deleted) so rehydrated executions are protected until
      // the operator clears the flag.
      .whereNotIn(
        'flow_id',
        archivalDbReader('flows')
          .select('id')
          .whereRaw(`config->>'archiveDisabled' = 'true'`),
      )
      .orderBy([
        { column: 'executions.created_at' },
        { column: 'executions.id' },
      ])
      .limit(batchSize)) as (ExecutionRow & { cursorCreatedAt: string })[]

    const last = rows.at(-1)

    if (!last) {
      break
    }

    // Cursor advances regardless of outcome. Failed executions stay eligible and are
    // retried on the next scheduled run.
    cursor = { createdAt: last.cursorCreatedAt, id: last.id }

    const batch: ExecutionRow[] = rows.map(
      ({ cursorCreatedAt: _cursorCreatedAt, ...execution }) => execution,
    )

    let batchArchived = 0
    let batchSkipped = 0
    let batchHeld = 0

    const limit = pLimit(archiveIntraBatchConcurrency)

    const results = await Promise.allSettled(
      batch.map((execution) =>
        limit(async () => {
          if (signal.aborted) {
            return {
              execution,
              outcome: 'skipped' as const,
              steps: [] as ExecutionStepRow[],
            }
          }

          // Decided before the step read, which loads every payload.
          if (keepFrom && atOrAfter(execution.createdAt, keepFrom)) {
            return {
              execution,
              outcome: 'held' as const,
              steps: [] as ExecutionStepRow[],
            }
          }

          try {
            // LEFT JOIN steps to fill in app_key/key for old rows that predate
            // the denormalised columns being added to execution_steps.
            // TODO: once all pre-denormalisation rows have been archived, drop the
            // LEFT JOIN and COALESCE and select app_key/key directly from execution_steps.
            const steps = (await archivalDbReader('execution_steps')
              .select(
                'execution_steps.id',
                'execution_steps.execution_id as executionId',
                'execution_steps.step_id as stepId',
                archivalDbReader.raw(
                  'COALESCE(execution_steps.app_key, steps.app_key) as "appKey"',
                ),
                archivalDbReader.raw(
                  'COALESCE(execution_steps.key, steps.key) as "key"',
                ),
                'execution_steps.job_id as jobId',
                'execution_steps.status',
                'execution_steps.data_in as dataIn',
                'execution_steps.data_out as dataOut',
                'execution_steps.error_details as errorDetails',
                'execution_steps.metadata',
                'execution_steps.created_at as createdAt',
                'execution_steps.updated_at as updatedAt',
                'execution_steps.deleted_at as deletedAt',
              )
              .leftJoin('steps', 'execution_steps.step_id', 'steps.id')
              .where('execution_steps.execution_id', execution.id)
              .orderBy('execution_steps.created_at')) as ExecutionStepRow[]

            if (
              keepFrom &&
              steps.some((step) => atOrAfter(step.createdAt, keepFrom))
            ) {
              return {
                execution,
                outcome: 'held' as const,
                steps: [] as ExecutionStepRow[],
              }
            }

            const outcome = await archiveExecution(execution, steps, {
              dryRun,
              bucket: archiveBucket,
              s3Client: archiveS3Client,
              knexClient: archivalDb,
              runAt,
              keepFrom,
            })

            return { execution, outcome, steps }
          } catch (error) {
            logger.error({
              event: 'archival.execution.error',
              executionId: execution.id,
              err: error,
            })

            return {
              execution,
              outcome: 'skipped' as const,
              steps: [] as ExecutionStepRow[],
            }
          }
        }),
      ),
    )

    for (const [index, settled] of results.entries()) {
      if (settled.status === 'rejected') {
        batchSkipped++
        logger.error({
          event: 'archival.execution.error',
          executionId: batch[index].id,
          err: settled.reason,
        })
        continue
      }

      const { execution, outcome, steps } = settled.value

      if (outcome === 'archived') {
        batchArchived++

        const entry = archivedByFlow.get(execution.flowId) ?? {
          executionsCount: 0,
          testExecutionsCount: 0,
        }

        if (execution.testRun) {
          entry.testExecutionsCount++
          totalTestArchived++
        } else {
          entry.executionsCount++
        }

        archivedByFlow.set(execution.flowId, entry)

        if (!execution.testRun) {
          for (const step of steps) {
            if (step.appKey && step.key) {
              // Partition by SGT so usage rollups match user-reported run times.
              const date = DateTime.fromJSDate(
                new Date(step.createdAt),
              ).toPlumberFormat('yyyy-MM-dd')

              const appMap =
                stepCounts.get(date) ?? new Map<string, Map<string, number>>()

              const keyMap =
                appMap.get(step.appKey) ?? new Map<string, number>()

              keyMap.set(step.key, (keyMap.get(step.key) ?? 0) + 1)
              appMap.set(step.appKey, keyMap)
              stepCounts.set(date, appMap)
            } else {
              nullStepCount++
            }
          }
        }
      } else if (outcome === 'held') {
        batchHeld++
      } else {
        batchSkipped++
      }
    }

    totalArchived += batchArchived
    totalSkipped += batchSkipped
    totalHeld += batchHeld

    logger.info({
      event: 'archival.batch.complete',
      batchArchived,
      batchSkipped,
      batchHeld,
      cursor,
      durationMs: Date.now() - startedAt,
    })

    // A short batch already read to the end of the index. Another query would repeat that scan.
    if (rows.length < batchSize) {
      break
    }

    if (!signal.aborted && sleepMs > 0) {
      await sleep(sleepMs)
    }
  }

  for (const [flowId, counts] of archivedByFlow) {
    logger.info({ event: 'archival.flow.archived', flowId, ...counts })
  }

  const stepCountsObj: Record<
    string,
    Record<string, Record<string, number>>
  > = {}

  for (const [date, appMap] of stepCounts) {
    const appObj: Record<string, Record<string, number>> = {}

    for (const [appKey, keyMap] of appMap) {
      appObj[appKey] = Object.fromEntries(keyMap)
    }

    stepCountsObj[date] = appObj
  }

  const durationMs = Date.now() - startedAt

  const counts = {
    executions_archived: totalArchived,
    real_executions_archived: totalArchived - totalTestArchived,
    test_executions_archived: totalTestArchived,
    executions_skipped: totalSkipped,
    executions_held_for_analytics: totalHeld,
    durationMs,
  }

  // Write the summary before logging completion, so run.complete only appears
  // once nothing else can fail.
  try {
    await putArchiveObject({
      s3Client: archiveS3Client,
      bucket: archiveBucket,
      key: `_meta/runs/${runAt}.json`,
      body: JSON.stringify({
        runAt,
        dryRun,
        executionsArchived: totalArchived,
        realExecutionsArchived: totalArchived - totalTestArchived,
        testExecutionsArchived: totalTestArchived,
        executionsSkipped: totalSkipped,
        executionsHeldForAnalytics: totalHeld,
        flowsAffected: archivedByFlow.size,
        stepCounts: stepCountsObj,
        nullStepCount,
        durationMs,
      }),
      contentType: 'application/json',
    })
  } catch (error) {
    // The executions are already archived, so this log is the only remaining record of the run's counts.
    logger.error({
      event: 'archival.run.meta_write_failed',
      ...counts,
      err: error,
    })
    throw error
  }

  logger.info({ event: 'archival.run.complete', ...counts })
}
